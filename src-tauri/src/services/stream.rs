//! FFmpeg による直接 RTMP 配信および音声デコードキャッシュサービス
use super::lcd_sync::{ASSET_REVISION, AUDIO_BLOBS_CACHE};
use super::process_path::{resolve_executable_in_path, verify_sidecar_executable};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

/// 配信映像の横幅 (720p)
pub(crate) const VIDEO_WIDTH: usize = 1280;
/// 配信映像の縦幅 (720p)
pub(crate) const VIDEO_HEIGHT: usize = 720;
/// 配信映像のフレームレート
const VIDEO_FPS: u64 = 15;
/// 1フレームあたりのRGBAバイト数 (1280 * 720 * 4 = 3,686,400)
pub(crate) const FRAME_BYTE_LEN: usize = VIDEO_WIDTH * VIDEO_HEIGHT * 4;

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
/// FFmpeg 音声デコード時の最大 PCM 出力バイト数 (64 MiB、48kHz/2ch/16bit で約 5 分 49 秒分)
const MAX_DECODED_PCM_BYTES: usize = 64 * 1024 * 1024;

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

/// 現在の配信セッション
static SESSION: Mutex<Option<StreamSession>> = Mutex::new(None);
/// フロントエンド Canvas から受信した最新の RGBA フレーム (1280x720・共有参照で毎フレームコピーを回避)
static CURRENT_FRAME: LazyLock<Arc<Mutex<Arc<[u8]>>>> =
    LazyLock::new(|| Arc::new(Mutex::new(create_black_frame())));
/// 再生待ちPCMサンプルキュー (48kHz / ステレオ / i16)
static AUDIO_PCM_QUEUE: LazyLock<Arc<Mutex<VecDeque<i16>>>> =
    LazyLock::new(|| Arc::new(Mutex::new(VecDeque::new())));
/// Opusデコード済みPCMキャッシュ (`ASSET_REVISION` 連動・最大 32MB LRU)
static DECODED_AUDIO_CACHE: LazyLock<Mutex<DecodedAudioCache>> =
    LazyLock::new(|| Mutex::new(DecodedAudioCache::new(MAX_DECODED_AUDIO_CACHE_BYTES)));
/// 検出済み FFmpeg 実行パスのキャッシュ（頻繁なステータス確認での子プロセス生成を回避）
static CACHED_FFMPEG_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);

/// 不透明な黒画面フレーム (RGBA) を生成する
fn create_black_frame() -> Arc<[u8]> {
    let mut buf = vec![0u8; FRAME_BYTE_LEN];
    for chunk in buf.as_chunks_mut::<4>().0 {
        chunk[3] = 255;
    }
    Arc::from(buf)
}

/// フロントエンドから送られた 1280×720 RGBA バイト列を検証して `CURRENT_FRAME` をアトミックに差し替える
pub(crate) fn update_current_frame(rgba_bytes: &[u8]) -> Result<(), String> {
    if rgba_bytes.len() != FRAME_BYTE_LEN {
        return Err(format!(
            "LCD フレームのバイト長が不正です（期待: {FRAME_BYTE_LEN}, 実際: {}）",
            rgba_bytes.len()
        ));
    }
    // コピー自体はロック外で完了させ、ロック区間は共有参照の差し替えのみにとどめる
    let next_frame: Arc<[u8]> = Arc::from(rgba_bytes);
    let mut frame = CURRENT_FRAME
        .lock()
        .map_err(|_| "配信フレームバッファのロック取得に失敗しました".to_string())?;
    *frame = next_frame;
    Ok(())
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

/// 同梱バイナリ優先でFFmpeg実行パスを解決する（未同梱時はカレントディレクトリ除外でシステムPATHを参照）
pub fn resolve_ffmpeg_path() -> Option<PathBuf> {
    if let Ok(cache) = CACHED_FFMPEG_PATH.lock()
        && let Some(cached) = cache.as_ref()
        && cached.is_absolute()
        && cached.is_file()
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
        if let Some(verified) = verify_sidecar_executable(&direct) {
            return Some(verified);
        }
        let in_bin = dir.join("binaries").join(exe_name);
        if let Some(verified) = verify_sidecar_executable(&in_bin) {
            return Some(verified);
        }
    }

    // 開発時向け: src-tauri/binaries/ 配下のターゲットトリプル付きバイナリも探索（OS別拡張子を厳密判定）
    let dev_bin_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
    if let Ok(entries) = fs::read_dir(dev_bin_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if let Some(name) = path.file_name().and_then(|n| n.to_str())
                && name.starts_with("ffmpeg")
                && (cfg!(target_os = "windows") == name.ends_with(".exe"))
                && let Some(verified) = verify_sidecar_executable(&path)
            {
                return Some(verified);
            }
        }
    }

    // システムのPATHからカレントディレクトリ・相対要素を除外して絶対パス解決
    if let Some(candidate) = resolve_executable_in_path(exe_name) {
        let mut probe = Command::new(&candidate);
        probe
            .arg("-version")
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        apply_no_window(&mut probe);
        if probe.status().map(|s| s.success()).unwrap_or(false) {
            return Some(candidate);
        }
    }

    None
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

    let path_or_query_start = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let raw_authority = &after_scheme[..path_or_query_start];
    let remainder = &after_scheme[path_or_query_start..];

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

/// 音声バイナリを標準入力 (`pipe:0`) 経由で FFmpeg に渡し、48kHz ステレオ PCM (i16) へデコードする
///
/// 一時ファイルを作成せず、標準入力への書き込みと stderr 読み取りを別スレッドで並行処理することで
/// パイプバッファ満杯によるデッドロックを防止し、出力サイズ上限 (`MAX_DECODED_PCM_BYTES`) で OOM を防ぐ。
pub(crate) fn decode_audio_bytes_with_ffmpeg(
    ffmpeg: &Path,
    raw_bytes: Vec<u8>,
) -> Option<Vec<i16>> {
    decode_audio_bytes_with_ffmpeg_limited(ffmpeg, raw_bytes, MAX_DECODED_PCM_BYTES)
}

/// 出力バイト数上限を指定して FFmpeg による音声デコードを実行する
fn decode_audio_bytes_with_ffmpeg_limited(
    ffmpeg: &Path,
    raw_bytes: Vec<u8>,
    max_pcm_bytes: usize,
) -> Option<Vec<i16>> {
    if raw_bytes.is_empty() || max_pcm_bytes == 0 {
        return None;
    }

    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-hide_banner", "-loglevel", "error", "-i", "pipe:0"])
        .args(["-f", "s16le", "-ar", "48000", "-ac", "2", "pipe:1"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let mut child = cmd.spawn().ok()?;
    let (Some(mut stdin), Some(mut stdout)) = (child.stdin.take(), child.stdout.take()) else {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };
    let stderr = child.stderr.take();

    // 不正入力や上限超過等で FFmpeg が先に閉じた場合の BrokenPipe は正常系として吸収し、必ず drop で EOF を通知する
    let writer_handle = thread::spawn(move || -> std::io::Result<()> {
        let result = match stdin.write_all(&raw_bytes) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == ErrorKind::BrokenPipe => Ok(()),
            Err(err) => Err(err),
        };
        drop(stdin);
        result
    });

    let stderr_handle = stderr.map(|mut err_pipe| {
        thread::spawn(move || {
            let mut tail = Vec::new();
            let mut buf = [0u8; 1024];
            while let Ok(n) = err_pipe.read(&mut buf) {
                if n == 0 {
                    break;
                }
                tail.extend_from_slice(&buf[..n]);
                if tail.len() > STDERR_TAIL_LIMIT_BYTES {
                    let cut = tail.len() - STDERR_TAIL_LIMIT_BYTES;
                    tail.drain(..cut);
                }
            }
            String::from_utf8_lossy(&tail).trim().to_string()
        })
    });

    let limit = (max_pcm_bytes as u64).saturating_add(1);
    let mut pcm_bytes = Vec::new();
    let read_result = (&mut stdout).take(limit).read_to_end(&mut pcm_bytes);
    let exceeded_limit = pcm_bytes.len() > max_pcm_bytes;
    drop(stdout);
    if read_result.is_err() || exceeded_limit {
        let _ = child.kill();
    }

    let status = child.wait().ok();
    let write_result = writer_handle.join();
    let stderr_msg = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if read_result.is_err() {
        return None;
    }
    if exceeded_limit {
        log::warn!(
            "FFmpeg 音声デコード出力が上限（{max_pcm_bytes} バイト）を超えたため中断しました"
        );
        return None;
    }
    let status = status?;
    if !status.success() {
        if !stderr_msg.is_empty() {
            log::warn!("FFmpeg 音声デコードに失敗しました: {stderr_msg}");
        }
        return None;
    }
    match write_result {
        Ok(Ok(())) => {}
        Ok(Err(err)) => {
            log::warn!("FFmpeg への音声データ送出に失敗しました: {err}");
            return None;
        }
        Err(_) => return None,
    }

    let mut samples = Vec::with_capacity(pcm_bytes.len() / 2);
    for chunk in pcm_bytes.as_chunks::<2>().0 {
        samples.push(i16::from_le_bytes([chunk[0], chunk[1]]));
    }
    Some(samples)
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
    let samples = decode_audio_bytes_with_ffmpeg(&ffmpeg, raw_bytes)?;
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
                .map(|f| Arc::clone(&f))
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
#[path = "stream_tests.rs"]
mod tests;
