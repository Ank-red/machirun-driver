use super::lcd_sync::{ASSET_REVISION, AUDIO_BLOBS_CACHE, IMAGE_BLOBS_CACHE, LCD_STATE};
use crate::models::lcd::LcdServerState;
use lazy_static::lazy_static;
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

/// 配信映像の横幅 (720p)
const VIDEO_WIDTH: usize = 1280;
/// 配信映像の縦幅 (720p)
const VIDEO_HEIGHT: usize = 720;
/// 配信映像のフレームレート
const VIDEO_FPS: u64 = 15;
/// 1フレームあたりのRGBAバイト数
const FRAME_BYTE_LEN: usize = VIDEO_WIDTH * VIDEO_HEIGHT * 4;

/// 配信音声のサンプルレート (48kHz)
pub(crate) const AUDIO_SAMPLE_RATE: usize = 48_000;
/// 配信音声のチャンネル数 (ステレオ)
pub(crate) const AUDIO_CHANNELS: usize = 2;
/// 音声送出チャンク間隔 (20ms)
pub(crate) const AUDIO_CHUNK_MS: u64 = 20;
/// 20msあたりのPCMサンプル数 (i16単位)
pub(crate) const AUDIO_CHUNK_SAMPLES: usize =
    (AUDIO_SAMPLE_RATE * AUDIO_CHANNELS * AUDIO_CHUNK_MS as usize) / 1000;

/// FFmpeg の stderr 保持上限（バイト）
const STDERR_TAIL_LIMIT_BYTES: usize = 4096;

/// デコード済み PCM キャッシュの最大メモリ使用量 (32MB)
const MAX_DECODED_AUDIO_CACHE_BYTES: usize = 32 * 1024 * 1024;

/// 一時ファイル衝突防止用カウンタ
static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

/// 映像フレーム合成スレッドの世代番号（古い合成スレッドによる上書きを防止）
static FRAME_COMPOSE_GEN: AtomicU64 = AtomicU64::new(0);

/// 映像フレーム合成の新しい世代番号を発行する
fn next_compose_gen() -> u64 {
    FRAME_COMPOSE_GEN.fetch_add(1, Ordering::SeqCst) + 1
}

/// 指定された世代番号が既に古くなっているかを判定する
fn is_stale_compose_gen(compose_gen: u64) -> bool {
    FRAME_COMPOSE_GEN.load(Ordering::SeqCst) != compose_gen
}

/// `ASSET_REVISION` 連動・最大バイト数制限付き LRU 音声 PCM キャッシュ
struct DecodedAudioCache {
    revision: u64,
    max_bytes: usize,
    total_bytes: usize,
    order: VecDeque<String>,
    entries: HashMap<String, Vec<i16>>,
}

impl DecodedAudioCache {
    fn new(max_bytes: usize) -> Self {
        Self {
            revision: 0,
            max_bytes,
            total_bytes: 0,
            order: VecDeque::new(),
            entries: HashMap::new(),
        }
    }

    fn reset_if_revision_changed(&mut self, rev: u64) {
        if self.revision != rev {
            self.revision = rev;
            self.total_bytes = 0;
            self.order.clear();
            self.entries.clear();
        }
    }

    fn get(&mut self, rev: u64, key: &str) -> Option<Vec<i16>> {
        self.reset_if_revision_changed(rev);
        let samples = self.entries.get(key)?.clone();
        if let Some(pos) = self.order.iter().position(|k| k == key) {
            self.order.remove(pos);
        }
        self.order.push_back(key.to_string());
        Some(samples)
    }

    fn insert(&mut self, rev: u64, key: String, samples: Vec<i16>) {
        self.reset_if_revision_changed(rev);
        let entry_bytes = samples.len().saturating_mul(std::mem::size_of::<i16>());
        if entry_bytes == 0 || entry_bytes > self.max_bytes {
            return;
        }

        if let Some(prev) = self.entries.remove(&key) {
            self.total_bytes = self
                .total_bytes
                .saturating_sub(prev.len().saturating_mul(std::mem::size_of::<i16>()));
            if let Some(pos) = self.order.iter().position(|k| k == &key) {
                self.order.remove(pos);
            }
        }

        while self.total_bytes.saturating_add(entry_bytes) > self.max_bytes {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            if let Some(removed) = self.entries.remove(&oldest) {
                self.total_bytes = self
                    .total_bytes
                    .saturating_sub(removed.len().saturating_mul(std::mem::size_of::<i16>()));
            }
        }

        self.total_bytes = self.total_bytes.saturating_add(entry_bytes);
        self.order.push_back(key.clone());
        self.entries.insert(key, samples);
    }
}

/// フロントエンドへ返す配信ステータス情報
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StreamStatus {
    pub is_streaming: bool,
    pub rtmp_url: String,
    pub last_error: String,
    pub ffmpeg_available: bool,
}

/// 配信セッション内部状態
struct StreamSession {
    running: Arc<AtomicBool>,
    child: Arc<Mutex<Option<Child>>>,
    rtmp_url: String,
    last_error: Arc<Mutex<String>>,
    video_handle: Option<thread::JoinHandle<()>>,
    audio_handle: Option<thread::JoinHandle<()>>,
}

lazy_static! {
    /// 現在の配信セッション
    static ref SESSION: Mutex<Option<StreamSession>> = Mutex::new(None);
    /// 最新の合成済みRGBAフレーム (1280x720)
    static ref CURRENT_FRAME: Arc<Mutex<Vec<u8>>> =
        Arc::new(Mutex::new(create_black_frame()));
    /// 再生待ちPCMサンプルキュー (48kHz / ステレオ / i16)
    static ref AUDIO_PCM_QUEUE: Arc<Mutex<VecDeque<i16>>> =
        Arc::new(Mutex::new(VecDeque::new()));
    /// AVIFデコード済みRGBAキャッシュ (fileName -> RGBA)
    static ref DECODED_IMAGE_CACHE: Mutex<(u64, HashMap<String, Vec<u8>>)> =
        Mutex::new((0, HashMap::new()));
    /// Opusデコード済みPCMキャッシュ (`ASSET_REVISION` 連動・最大 32MB LRU)
    static ref DECODED_AUDIO_CACHE: Mutex<DecodedAudioCache> =
        Mutex::new(DecodedAudioCache::new(MAX_DECODED_AUDIO_CACHE_BYTES));
    /// 直近で合成したフレームの識別キー
    static ref LAST_FRAME_KEY: Mutex<String> = Mutex::new(String::new());
    /// 検出済み FFmpeg 実行パスのキャッシュ（頻繁なステータス確認での子プロセス生成を回避）
    static ref CACHED_FFMPEG_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);
}

/// 不透明な黒画面フレーム (RGBA) を生成する
fn create_black_frame() -> Vec<u8> {
    let mut buf = vec![0u8; FRAME_BYTE_LEN];
    for chunk in buf.as_chunks_mut::<4>().0 {
        chunk[3] = 255;
    }
    buf
}

/// Windows環境で子プロセスのコンソールウィンドウ非表示フラグを付与する
pub(crate) fn apply_no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

/// 同梱バイナリ優先でFFmpeg実行パスを解決する（未同梱時はシステムPATHを参照）
pub fn resolve_ffmpeg_path() -> Option<PathBuf> {
    if let Ok(cache) = CACHED_FFMPEG_PATH.lock()
        && let Some(cached) = cache.as_ref()
        && (cached.components().count() == 1 || cached.is_file())
    {
        return Some(cached.clone());
    }

    let resolved = resolve_ffmpeg_path_uncached();
    if let Some(ref path) = resolved
        && let Ok(mut cache) = CACHED_FFMPEG_PATH.lock()
    {
        *cache = Some(path.clone());
    }
    resolved
}

/// キャッシュを経由せず FFmpeg 実行パスを探索する
fn resolve_ffmpeg_path_uncached() -> Option<PathBuf> {
    let exe_name = if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };

    if let Ok(exe_path) = std::env::current_exe()
        && let Some(dir) = exe_path.parent()
    {
        let direct = dir.join(exe_name);
        if direct.is_file() {
            return Some(direct);
        }
        let in_bin = dir.join("binaries").join(exe_name);
        if in_bin.is_file() {
            return Some(in_bin);
        }
    }

    // 開発時向け: src-tauri/binaries/ 配下のターゲットトリプル付きバイナリも探索（OS別拡張子を厳密判定）
    let dev_bin_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
    if let Ok(entries) = fs::read_dir(dev_bin_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file()
                && let Some(name) = path.file_name().and_then(|n| n.to_str())
                && name.starts_with("ffmpeg")
                && (cfg!(target_os = "windows") == name.ends_with(".exe"))
            {
                return Some(path);
            }
        }
    }

    // システムのPATHにffmpegがあるか確認
    let mut probe = Command::new(exe_name);
    probe
        .arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    apply_no_window(&mut probe);
    if probe.status().map(|s| s.success()).unwrap_or(false) {
        return Some(PathBuf::from(exe_name));
    }

    None
}

/// 透過ストリーム付きAVIFと通常画像の双方に対応して1280x720 RGBAへデコードする
fn decode_image_bytes(ffmpeg: &PathBuf, temp_path: &PathBuf) -> Option<Vec<u8>> {
    // 1. AVIFのアルファ補助ストリーム (0:v:1) がある場合は alphamerge で透過合成
    let mut alpha_cmd = Command::new(ffmpeg);
    alpha_cmd
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(temp_path)
        .args([
            "-filter_complex",
            "[0:v:0][0:v:1]alphamerge,scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    apply_no_window(&mut alpha_cmd);

    if let Ok(out) = alpha_cmd.output()
        && out.status.success()
        && out.stdout.len() == FRAME_BYTE_LEN
    {
        return Some(out.stdout);
    }

    // 2. 単一ストリーム画像としてのフォールバックデコード
    let mut std_cmd = Command::new(ffmpeg);
    std_cmd
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(temp_path)
        .args([
            "-vf",
            "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    apply_no_window(&mut std_cmd);

    let out = std_cmd.output().ok()?;
    if out.status.success() && out.stdout.len() == FRAME_BYTE_LEN {
        Some(out.stdout)
    } else {
        None
    }
}

/// AVIFバイナリをFFmpegで1280x720のRGBA生データへデコードする（キャッシュ付き）
fn get_decoded_rgba(file_name: &str, rev: u64) -> Option<Vec<u8>> {
    {
        let mut cache = DECODED_IMAGE_CACHE.lock().ok()?;
        if cache.0 != rev {
            cache.0 = rev;
            cache.1.clear();
        }
        if let Some(hit) = cache.1.get(file_name) {
            return Some(hit.clone());
        }
    }

    let raw_bytes = {
        let locked = IMAGE_BLOBS_CACHE.lock().ok()?;
        locked.get(file_name).cloned()?
    };

    let ffmpeg = resolve_ffmpeg_path()?;
    let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let temp_path =
        std::env::temp_dir().join(format!("machirun_img_{}_{}.avif", std::process::id(), seq));
    fs::write(&temp_path, &raw_bytes).ok()?;

    let rgba_opt = decode_image_bytes(&ffmpeg, &temp_path);
    let _ = fs::remove_file(&temp_path);

    let rgba = rgba_opt?;
    if let Ok(mut cache) = DECODED_IMAGE_CACHE.lock()
        && cache.0 == rev
    {
        cache.1.insert(file_name.to_string(), rgba.clone());
    }

    Some(rgba)
}

/// 透過付きRGBAレイヤーをベースバッファへアルファ合成する (Source-Over)
fn blend_rgba_layer(dst: &mut [u8], src: &[u8]) {
    for (d, s) in dst
        .as_chunks_mut::<4>()
        .0
        .iter_mut()
        .zip(src.as_chunks::<4>().0)
    {
        let a = s[3] as u32;
        if a == 0 {
            continue;
        }
        if a == 255 {
            d[0] = s[0];
            d[1] = s[1];
            d[2] = s[2];
            d[3] = 255;
        } else {
            let inv = 255 - a;
            d[0] = ((s[0] as u32 * a + d[0] as u32 * inv) / 255) as u8;
            d[1] = ((s[1] as u32 * a + d[1] as u32 * inv) / 255) as u8;
            d[2] = ((s[2] as u32 * a + d[2] as u32 * inv) / 255) as u8;
            d[3] = 255;
        }
    }
}

/// テキスト内に含まれる RTMP / RTMPS URL のストリームキー・クエリ・認証情報をマスクする
/// （例: `rtmp://host/app/secret?token=1` -> `rtmp://host/app/***`）
pub(crate) fn mask_rtmp_url(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0;

    while cursor < text.len() {
        let rest = &text[cursor..];
        let next_pos = find_rtmp_scheme_offset(rest);
        let Some(rel_start) = next_pos else {
            out.push_str(rest);
            break;
        };

        out.push_str(&rest[..rel_start]);
        let url_start = cursor + rel_start;
        let url_slice = &text[url_start..];
        let url_len = url_slice
            .find(|c: char| {
                c.is_whitespace()
                    || matches!(c, '\'' | '"' | ')' | ']' | '}' | ',' | ';' | '<' | '>')
            })
            .unwrap_or(url_slice.len());
        let raw_url = &url_slice[..url_len];
        out.push_str(&mask_single_rtmp_url(raw_url));
        cursor = url_start + url_len;
    }

    out
}

/// 文字列内で最初の `rtmp://` または `rtmps://`（大小文字無視）の開始バイト位置を返す
fn find_rtmp_scheme_offset(s: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    for i in 0..bytes.len() {
        if i + 7 <= bytes.len() && bytes[i..i + 7].eq_ignore_ascii_case(b"rtmp://") {
            return Some(i);
        }
        if i + 8 <= bytes.len() && bytes[i..i + 8].eq_ignore_ascii_case(b"rtmps://") {
            return Some(i);
        }
    }
    None
}

/// 単一の RTMP / RTMPS URL を `scheme://host/app/***` 形式へマスクする
fn mask_single_rtmp_url(url: &str) -> String {
    let Some(scheme_sep) = url.find("://") else {
        return url.to_string();
    };
    let scheme = &url[..scheme_sep];
    let after_scheme = &url[scheme_sep + 3..];

    // パス・クエリ・フラグメント開始位置を探す
    let path_or_query_start = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let raw_authority = &after_scheme[..path_or_query_start];
    let remainder = &after_scheme[path_or_query_start..];

    // user:pass@host の資格情報が含まれる場合はホスト部のみ残す
    let host = match raw_authority.rsplit_once('@') {
        Some((_, h)) => h,
        None => raw_authority,
    };

    if remainder.is_empty() {
        return format!("{scheme}://{host}");
    }

    let path_only = remainder.split(['?', '#']).next().unwrap_or("");
    let segments: Vec<&str> = path_only.split('/').filter(|s| !s.is_empty()).collect();

    if segments.len() >= 2 {
        format!("{scheme}://{host}/{}/***", segments[0])
    } else if segments.len() == 1 {
        if remainder.contains('?') || remainder.contains('#') {
            format!("{scheme}://{host}/{}/***", segments[0])
        } else {
            format!("{scheme}://{host}/***")
        }
    } else {
        format!("{scheme}://{host}/***")
    }
}

/// 停留所連動レイヤーの items マップから `0 <= k <= active_idx` を満たす最大整数キーの画像 ID を O(items.len()) で探索する
fn resolve_linked_layer_item(items: &serde_json::Value, active_idx: i64) -> Option<String> {
    if active_idx < 0 {
        return None;
    }
    let map = items.as_object()?;
    let mut best: Option<(i64, &str)> = None;
    for (raw_key, val) in map {
        let Some(id) = val.as_str() else {
            continue;
        };
        if id.is_empty() || raw_key.is_empty() || !raw_key.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let Ok(key_idx) = raw_key.parse::<i64>() else {
            continue;
        };
        if key_idx >= 0 && key_idx <= active_idx && best.is_none_or(|(best_k, _)| key_idx > best_k)
        {
            best = Some((key_idx, id));
        }
    }
    best.map(|(_, id)| id.to_string())
}

/// JSON値（数値または数値文字列）からレイヤー番号を抽出する
/// （増分操作の予約語 `"+1"` は描画用インデックスではないため除外する）
fn parse_layer_index(val: Option<&serde_json::Value>) -> Option<i64> {
    match val {
        Some(serde_json::Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Some(serde_json::Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed == "+1" {
                return None;
            }
            trimmed.parse::<i64>().ok()
        }
        _ => None,
    }
}

/// 現在のLCD状態から表示すべき画像ファイル名一覧（下→上の順）を解決する
fn resolve_visible_image_files(state: &LcdServerState) -> Vec<String> {
    let mut files = Vec::new();
    let Some(preset) = state.preset.as_ref() else {
        return files;
    };

    let group_no = if state.group_no.is_empty() {
        "1"
    } else {
        state.group_no.as_str()
    };
    let Some(slide) = preset
        .get("lcdGroups")
        .and_then(|g| g.get(group_no))
        .and_then(|g| g.get("slides"))
        .and_then(|s| s.get(state.slide_idx))
    else {
        return files;
    };

    let images = preset.get("images");

    if let Some(base_id) = slide.get("baseImageId").and_then(|v| v.as_str())
        && !base_id.is_empty()
        && let Some(fname) = images
            .and_then(|m| m.get(base_id))
            .and_then(|a| a.get("fileName"))
            .and_then(|v| v.as_str())
    {
        files.push(fname.to_string());
    }

    if let (Some(visible_layers), Some(layer_slots)) = (
        slide.get("visibleLayers").and_then(|v| v.as_array()),
        preset.get("layerSlots"),
    ) {
        let overrides = slide.get("layerOverrides");

        for slot_val in visible_layers {
            let Some(slot_key) = slot_val.as_str() else {
                continue;
            };
            let Some(slot) = layer_slots.get(slot_key) else {
                continue;
            };
            let Some(items) = slot.get("items") else {
                continue;
            };

            let active_idx_val = overrides
                .and_then(|o| o.get(slot_key))
                .filter(|v| !v.is_null())
                .or_else(|| state.layer_indices.get(slot_key));

            let Some(active_idx) = parse_layer_index(active_idx_val) else {
                continue;
            };

            let linked = slot
                .get("linkedToCsvStop")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let default_id = slot
                .get("defaultItemId")
                .and_then(|v| v.as_str())
                .unwrap_or("");

            let mut hash_id = String::new();
            if !linked {
                if let Some(id) = items.get(active_idx.to_string()).and_then(|v| v.as_str())
                    && !id.is_empty()
                {
                    hash_id = id.to_string();
                }
                if hash_id.is_empty() {
                    hash_id = default_id.to_string();
                }
            } else {
                if let Some(id) = resolve_linked_layer_item(items, active_idx) {
                    hash_id = id;
                }
                if hash_id.is_empty() {
                    hash_id = default_id.to_string();
                }
            }

            if !hash_id.is_empty()
                && let Some(fname) = images
                    .and_then(|m| m.get(&hash_id))
                    .and_then(|a| a.get("fileName"))
                    .and_then(|v| v.as_str())
            {
                files.push(fname.to_string());
            }
        }
    }

    files
}

/// 現在のLCD状態から配信用フレームを再合成する
///
/// `compose_gen` が最新の `FRAME_COMPOSE_GEN` と一致しなくなった場合は古い合成結果として破棄する。
fn rebuild_frame_from_state(state: &LcdServerState, compose_gen: u64) -> bool {
    if is_stale_compose_gen(compose_gen) {
        return false;
    }

    let rev = ASSET_REVISION.load(Ordering::SeqCst);
    let files = resolve_visible_image_files(state);
    let key = format!("{}|{}", rev, files.join(","));

    if let Ok(last_key) = LAST_FRAME_KEY.lock()
        && *last_key == key
    {
        return !is_stale_compose_gen(compose_gen);
    }

    let mut composed = create_black_frame();
    let mut all_decoded = true;
    for fname in &files {
        if is_stale_compose_gen(compose_gen) {
            return false;
        }
        if let Some(layer_rgba) = get_decoded_rgba(fname, rev) {
            blend_rgba_layer(&mut composed, &layer_rgba);
        } else {
            all_decoded = false;
        }
    }

    if let Ok(mut frame) = CURRENT_FRAME.lock() {
        if is_stale_compose_gen(compose_gen) {
            return false;
        }
        *frame = composed;
    } else {
        return false;
    }

    if all_decoded && let Ok(mut last_key) = LAST_FRAME_KEY.lock() {
        if is_stale_compose_gen(compose_gen) {
            return false;
        }
        *last_key = key;
    }

    true
}

/// Ogg OpusバイナリをFFmpegで48kHzステレオPCM(i16)へデコードする（`ASSET_REVISION` 連動キャッシュ付き）
pub(crate) fn decode_opus_to_pcm(file_name: &str) -> Option<Vec<i16>> {
    let rev = ASSET_REVISION.load(Ordering::SeqCst);
    if let Ok(mut cache) = DECODED_AUDIO_CACHE.lock()
        && let Some(hit) = cache.get(rev, file_name)
    {
        return Some(hit);
    }

    let raw_bytes = {
        let locked = AUDIO_BLOBS_CACHE.lock().ok()?;
        locked.get(file_name).cloned()?
    };

    let ffmpeg = resolve_ffmpeg_path()?;
    let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let temp_path =
        std::env::temp_dir().join(format!("machirun_aud_{}_{}.opus", std::process::id(), seq));
    fs::write(&temp_path, &raw_bytes).ok()?;

    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(&temp_path)
        .args(["-f", "s16le", "-ar", "48000", "-ac", "2", "pipe:1"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);

    let output = cmd.output().ok();
    let _ = fs::remove_file(&temp_path);

    let bytes = output?.stdout;
    let mut samples = Vec::with_capacity(bytes.len() / 2);
    for chunk in bytes.as_chunks::<2>().0 {
        samples.push(i16::from_le_bytes([chunk[0], chunk[1]]));
    }
    if !samples.is_empty()
        && let Ok(mut cache) = DECODED_AUDIO_CACHE.lock()
    {
        cache.insert(rev, file_name.to_string(), samples.clone());
    }
    Some(samples)
}

/// 配信中かどうかを返す内部ヘルパー
pub(crate) fn is_streaming_now() -> bool {
    SESSION
        .lock()
        .ok()
        .and_then(|s| s.as_ref().map(|sess| sess.running.load(Ordering::SeqCst)))
        .unwrap_or(false)
}

/// 配信用音声PCMキューを新しいサンプル列で置き換える
pub(crate) fn replace_pcm_queue(samples: &[i16]) {
    if !is_streaming_now() {
        return;
    }
    if let Ok(mut queue) = AUDIO_PCM_QUEUE.lock() {
        queue.clear();
        queue.extend(samples.iter().copied());
    }
}

/// 配信用音声PCMキューを空にする
pub(crate) fn clear_pcm_queue() {
    if let Ok(mut queue) = AUDIO_PCM_QUEUE.lock() {
        queue.clear();
    }
}

/// 画像キャッシュ更新時に最新状態で配信フレームを再合成する
pub fn on_assets_updated() {
    if !is_streaming_now() {
        return;
    }
    if let Ok(mut last_key) = LAST_FRAME_KEY.lock() {
        last_key.clear();
    }
    if let Ok(locked) = LCD_STATE.lock() {
        let state_clone = locked.clone();
        let compose_gen = next_compose_gen();
        thread::spawn(move || {
            let _ = rebuild_frame_from_state(&state_clone, compose_gen);
        });
    }
}

/// フロントエンドのLCD状態同期時に呼び出し、配信中の映像フレームを更新する
pub fn on_state_synced(state: &LcdServerState) {
    if !is_streaming_now() {
        return;
    }

    let state_clone = state.clone();
    let compose_gen = next_compose_gen();
    thread::spawn(move || {
        let _ = rebuild_frame_from_state(&state_clone, compose_gen);
    });
}

/// ノンブロッキングでTCP接続を待機し、停止フラグが立ったら即座に抜ける
fn accept_with_cancel(
    listener: TcpListener,
    running: &Arc<AtomicBool>,
) -> Option<std::net::TcpStream> {
    let _ = listener.set_nonblocking(true);
    let deadline = Instant::now() + Duration::from_secs(10);

    while running.load(Ordering::SeqCst) && Instant::now() < deadline {
        match listener.accept() {
            Ok((stream, _)) => {
                let _ = stream.set_nonblocking(false);
                return Some(stream);
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(10));
            }
            Err(_) => return None,
        }
    }
    None
}

/// RTMP直接配信を開始する
pub fn start_stream_internal(rtmp_url: String) -> Result<StreamStatus, String> {
    let trimmed = rtmp_url.trim().to_string();
    if !trimmed.starts_with("rtmp://") && !trimmed.starts_with("rtmps://") {
        return Err("配信先URLは rtmp:// または rtmps:// で始まる必要があります。".to_string());
    }

    let Some(ffmpeg_path) = resolve_ffmpeg_path() else {
        return Err(
            "FFmpegが見つかりません。同梱バイナリまたはシステムのPATHを確認してください。"
                .to_string(),
        );
    };

    stop_stream_internal();

    if let Ok(mut key) = LAST_FRAME_KEY.lock() {
        key.clear();
    }
    if let Ok(locked) = LCD_STATE.lock() {
        let compose_gen = next_compose_gen();
        let _ = rebuild_frame_from_state(&locked, compose_gen);
    }
    if let Ok(mut q) = AUDIO_PCM_QUEUE.lock() {
        q.clear();
    }

    // 音声入力用のローカルTCPリスナーを確保（映像は標準入力 pipe:0 を使用）
    let audio_listener =
        TcpListener::bind("127.0.0.1:0").map_err(|e| format!("音声ソケット確保失敗: {}", e))?;
    let audio_port = audio_listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();

    let running = Arc::new(AtomicBool::new(true));
    let last_error = Arc::new(Mutex::new(String::new()));

    // FFmpeg RTMPエンコーダ子プロセス起動
    let mut cmd = Command::new(ffmpeg_path);
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        "1280x720",
        "-r",
        "15",
        "-i",
        "pipe:0",
        "-f",
        "s16le",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-i",
        &format!("tcp://127.0.0.1:{}", audio_port),
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-profile:v",
        "main",
        "-tune",
        "zerolatency",
        "-pix_fmt",
        "yuv420p",
        "-g",
        "30",
        "-b:v",
        "1500k",
        "-maxrate",
        "2000k",
        "-bufsize",
        "3000k",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-ar",
        "48000",
        "-x264-params",
        "sliced-threads=0",
        "-f",
        "flv",
        &trimmed,
    ])
    .stdin(Stdio::piped())
    .stdout(Stdio::null())
    .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| mask_rtmp_url(&format!("FFmpegの起動に失敗しました: {}", e)))?;

    let video_stdin = child.stdin.take();

    // stderr パイプ詰まり防止のため専用スレッドで継続ドレインしつつ末尾ログを保持する
    let stderr_tail = Arc::new(Mutex::new(String::new()));
    if let Some(stderr_pipe) = child.stderr.take() {
        let tail_buf = stderr_tail.clone();
        thread::spawn(move || {
            let mut reader = BufReader::new(stderr_pipe);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        if let Ok(mut guard) = tail_buf.lock() {
                            guard.push_str(&mask_rtmp_url(&line));
                            if guard.len() > STDERR_TAIL_LIMIT_BYTES {
                                let mut cut = guard.len() - STDERR_TAIL_LIMIT_BYTES;
                                while !guard.is_char_boundary(cut) {
                                    cut += 1;
                                }
                                guard.drain(..cut);
                            }
                        }
                    }
                }
            }
        });
    }

    // 映像送出スレッド (1280x720 RGBA @ 15fps -> pipe:0)
    let v_running = running.clone();
    let video_handle = thread::spawn(move || {
        let Some(mut pipe_in) = video_stdin else {
            return;
        };
        let frame_interval = Duration::from_nanos(1_000_000_000 / VIDEO_FPS);
        let mut next_tick = Instant::now();

        while v_running.load(Ordering::SeqCst) {
            let frame_bytes = CURRENT_FRAME
                .lock()
                .map(|f| f.clone())
                .unwrap_or_else(|_| create_black_frame());

            if pipe_in.write_all(&frame_bytes).is_err() {
                break;
            }

            next_tick += frame_interval;
            let now = Instant::now();
            if next_tick > now {
                thread::sleep(next_tick - now);
            } else {
                next_tick = now;
            }
        }
    });

    // 音声送出スレッド (48kHz Stereo s16le @ 20msチャンク)
    let a_running = running.clone();
    let audio_handle = thread::spawn(move || {
        let Some(mut stream) = accept_with_cancel(audio_listener, &a_running) else {
            return;
        };
        let chunk_interval = Duration::from_millis(AUDIO_CHUNK_MS);
        let mut next_tick = Instant::now();
        let mut byte_buf = vec![0u8; AUDIO_CHUNK_SAMPLES * 2];

        while a_running.load(Ordering::SeqCst) {
            byte_buf.fill(0);
            if let Ok(mut queue) = AUDIO_PCM_QUEUE.lock() {
                for i in 0..AUDIO_CHUNK_SAMPLES {
                    if let Some(sample) = queue.pop_front() {
                        let le = sample.to_le_bytes();
                        byte_buf[i * 2] = le[0];
                        byte_buf[i * 2 + 1] = le[1];
                    } else {
                        break;
                    }
                }
            }

            if stream.write_all(&byte_buf).is_err() {
                break;
            }

            next_tick += chunk_interval;
            let now = Instant::now();
            if next_tick > now {
                thread::sleep(next_tick - now);
            } else {
                next_tick = now;
            }
        }
    });

    let child_arc = Arc::new(Mutex::new(Some(child)));

    // 子プロセスの異常終了監視スレッド
    let watch_running = running.clone();
    let watch_child = child_arc.clone();
    let watch_error = last_error.clone();
    let watch_stderr = stderr_tail.clone();
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_millis(300));
            let exited = {
                let mut locked = match watch_child.lock() {
                    Ok(g) => g,
                    Err(_) => break,
                };
                match locked.as_mut() {
                    Some(c) => match c.try_wait() {
                        Ok(Some(status)) => {
                            let mut err_msg = String::new();
                            if !status.success() {
                                if let Ok(buf) = watch_stderr.lock() {
                                    err_msg = buf.trim().to_string();
                                }
                                if err_msg.is_empty() {
                                    err_msg =
                                        format!("FFmpegが終了しました (code: {:?})", status.code());
                                }
                            }
                            *locked = None;
                            Some(err_msg)
                        }
                        Ok(None) => None,
                        Err(e) => {
                            *locked = None;
                            Some(e.to_string())
                        }
                    },
                    None => Some(String::new()),
                }
            };

            if let Some(err_msg) = exited {
                let was_running = watch_running.swap(false, Ordering::SeqCst);
                if was_running
                    && !err_msg.trim().is_empty()
                    && let Ok(mut err) = watch_error.lock()
                {
                    *err = mask_rtmp_url(err_msg.trim());
                }
                break;
            }
        }
    });

    let masked_url = mask_rtmp_url(&trimmed);
    if let Ok(mut session) = SESSION.lock() {
        *session = Some(StreamSession {
            running,
            child: child_arc,
            rtmp_url: masked_url,
            last_error,
            video_handle: Some(video_handle),
            audio_handle: Some(audio_handle),
        });
    }

    Ok(get_stream_status_internal())
}

/// 実行中のRTMP配信を停止する
pub fn stop_stream_internal() -> StreamStatus {
    let taken = SESSION.lock().ok().and_then(|mut session| session.take());
    if let Some(sess) = taken {
        sess.running.store(false, Ordering::SeqCst);
        if let Ok(mut child_opt) = sess.child.lock()
            && let Some(mut child) = child_opt.take()
        {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(handle) = sess.video_handle {
            let _ = handle.join();
        }
        if let Some(handle) = sess.audio_handle {
            let _ = handle.join();
        }
    }
    clear_pcm_queue();
    let _ = next_compose_gen();
    get_stream_status_internal()
}

/// 現在のRTMP配信ステータスを取得する
pub fn get_stream_status_internal() -> StreamStatus {
    let ffmpeg_available = resolve_ffmpeg_path().is_some();
    if let Ok(session) = SESSION.lock()
        && let Some(sess) = session.as_ref()
    {
        let is_streaming = sess.running.load(Ordering::SeqCst);
        let last_error = sess
            .last_error
            .lock()
            .map(|e| mask_rtmp_url(&e))
            .unwrap_or_default();
        return StreamStatus {
            is_streaming,
            rtmp_url: mask_rtmp_url(&sess.rtmp_url),
            last_error,
            ffmpeg_available,
        };
    }
    StreamStatus {
        is_streaming: false,
        rtmp_url: String::new(),
        last_error: String::new(),
        ffmpeg_available,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn blends_transparent_and_opaque_rgba_pixels() {
        let mut dst = vec![0, 0, 200, 255, 100, 100, 100, 255, 10, 20, 30, 255];
        let src = vec![200, 0, 0, 0, 255, 0, 0, 255, 210, 20, 30, 128];

        blend_rgba_layer(&mut dst, &src);

        // 完全透明: 元ピクセルを維持
        assert_eq!(&dst[0..4], &[0, 0, 200, 255]);
        // 完全不透明: 上書き
        assert_eq!(&dst[4..8], &[255, 0, 0, 255]);
        // 半透明: アルファ合成され不透明出力
        assert_eq!(dst[11], 255);
        assert!(dst[8] > 100 && dst[8] < 120);
    }

    #[test]
    fn parses_numeric_and_string_layer_indices() {
        assert_eq!(parse_layer_index(Some(&json!(3))), Some(3));
        assert_eq!(parse_layer_index(Some(&json!(" 12 "))), Some(12));
        assert_eq!(parse_layer_index(Some(&json!("+1"))), None);
        assert_eq!(parse_layer_index(Some(&json!("invalid"))), None);
        assert_eq!(parse_layer_index(None), None);
    }

    #[test]
    fn resolves_visible_image_files_with_inheritance_and_overrides() {
        let preset = json!({
            "images": {
                "base": { "fileName": "base.avif" },
                "s0": { "fileName": "stop0.avif" },
                "s2": { "fileName": "stop2.avif" },
                "ov": { "fileName": "override.avif" }
            },
            "layerSlots": {
                "stop": {
                    "linkedToCsvStop": true,
                    "defaultItemId": "",
                    "items": { "0": "s0", "2": "s2" }
                },
                "badge": {
                    "linkedToCsvStop": false,
                    "defaultItemId": "",
                    "items": { "9": "ov" }
                }
            },
            "lcdGroups": {
                "1": {
                    "slides": [{
                        "baseImageId": "base",
                        "visibleLayers": ["stop", "badge"],
                        "layerOverrides": { "badge": 9 }
                    }]
                }
            }
        });

        let mut layer_indices = HashMap::new();
        layer_indices.insert("stop".to_string(), json!(1));
        let state = LcdServerState {
            preset: Some(preset),
            group_no: "1".to_string(),
            slide_idx: 0,
            layer_indices,
            playing_audio_files: vec![],
            audio_nonce: 0,
            asset_revision: 1,
        };

        // stop=1 は未設定のため直前の stop=0 ("stop0.avif") を継承し、badge は override=9 ("override.avif") を採用
        let files = resolve_visible_image_files(&state);
        assert_eq!(files, vec!["base.avif", "stop0.avif", "override.avif"]);
    }

    #[test]
    fn decoded_audio_cache_evicts_lru_and_resets_on_revision_change() {
        // 最大 8 バイト = i16 4 サンプル分
        let mut cache = DecodedAudioCache::new(8);
        cache.insert(1, "a.opus".to_string(), vec![1, 2]);
        cache.insert(1, "b.opus".to_string(), vec![3, 4]);
        assert_eq!(cache.get(1, "a.opus"), Some(vec![1, 2])); // a を最新に更新

        // c を入れると最も古い b が破棄され、a と c が残る
        cache.insert(1, "c.opus".to_string(), vec![5, 6]);
        assert_eq!(cache.get(1, "b.opus"), None);
        assert_eq!(cache.get(1, "a.opus"), Some(vec![1, 2]));
        assert_eq!(cache.get(1, "c.opus"), Some(vec![5, 6]));

        // 上限超過エントリは格納されない
        cache.insert(1, "huge.opus".to_string(), vec![0; 10]);
        assert_eq!(cache.get(1, "huge.opus"), None);

        // revision が変わると全クリアされる
        assert_eq!(cache.get(2, "a.opus"), None);
    }

    #[test]
    fn stale_compose_generation_does_not_overwrite_frame_or_key() {
        let stale_gen = next_compose_gen();
        let sentinel_key = format!("sentinel|{}", stale_gen);
        {
            let mut frame = CURRENT_FRAME.lock().unwrap();
            frame[0] = 42;
            frame[1] = 84;
            frame[2] = 126;
        }
        {
            let mut key = LAST_FRAME_KEY.lock().unwrap();
            *key = sentinel_key.clone();
        }

        // 新しい世代へ進んだ後では、古い世代の合成は一切反映されない
        let fresh_gen = next_compose_gen();
        assert_ne!(stale_gen, fresh_gen);

        let empty_state = LcdServerState::default();
        assert!(!rebuild_frame_from_state(&empty_state, stale_gen));

        let frame = CURRENT_FRAME.lock().unwrap();
        assert_eq!(&frame[0..3], &[42, 84, 126]);
        drop(frame);

        let key = LAST_FRAME_KEY.lock().unwrap();
        assert_eq!(*key, sentinel_key);
        drop(key);

        // 最新世代であれば正常に再合成が反映される
        assert!(rebuild_frame_from_state(&empty_state, fresh_gen));
        let updated_frame = CURRENT_FRAME.lock().unwrap();
        assert_eq!(&updated_frame[0..4], &[0, 0, 0, 255]);
    }

    #[test]
    fn resolves_huge_active_idx_in_constant_items_time() {
        let preset = json!({
            "images": {
                "s0": { "fileName": "stop0.avif" },
                "s42": { "fileName": "stop42.avif" }
            },
            "layerSlots": {
                "stop": {
                    "linkedToCsvStop": true,
                    "defaultItemId": "",
                    "items": { "0": "s0", "42": "s42" }
                }
            },
            "lcdGroups": {
                "1": {
                    "slides": [{
                        "baseImageId": "",
                        "visibleLayers": ["stop"]
                    }]
                }
            }
        });

        let mut layer_indices = HashMap::new();
        layer_indices.insert("stop".to_string(), json!(1_000_000_000i64));
        let state = LcdServerState {
            preset: Some(preset),
            group_no: "1".to_string(),
            slide_idx: 0,
            layer_indices,
            playing_audio_files: vec![],
            audio_nonce: 0,
            asset_revision: 1,
        };

        let start = Instant::now();
        let files = resolve_visible_image_files(&state);
        assert_eq!(files, vec!["stop42.avif"]);
        assert!(start.elapsed() < Duration::from_millis(100));
    }

    #[test]
    fn masks_rtmp_stream_keys_queries_and_credentials() {
        assert_eq!(
            mask_rtmp_url("rtmp://topaz.chat/live/machirun_secret_key"),
            "rtmp://topaz.chat/live/***"
        );
        assert_eq!(
            mask_rtmp_url("rtmps://ingest.example.com:1935/app/key123?token=abc"),
            "rtmps://ingest.example.com:1935/app/***"
        );
        assert_eq!(
            mask_rtmp_url("rtmp://user:pass@topaz.chat/live/secret"),
            "rtmp://topaz.chat/live/***"
        );
        assert_eq!(
            mask_rtmp_url(
                "[flv @ 0x1] Failed to open 'rtmp://topaz.chat/live/super_secret?k=1': I/O error"
            ),
            "[flv @ 0x1] Failed to open 'rtmp://topaz.chat/live/***': I/O error"
        );
        assert_eq!(mask_rtmp_url("plain error message"), "plain error message");
    }
}
