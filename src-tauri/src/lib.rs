mod mic_inject;
mod stream;
mod updater;
mod vr_overlay;

use device_query::{DeviceQuery, DeviceState, Keycode};
use lazy_static::lazy_static;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Cursor;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tiny_http::{Header, Method, Response, Server, StatusCode};

/// OBS向けローカルHTTPサーバーの待ち受けアドレス
const LCD_HTTP_BIND_ADDR: &str = "127.0.0.1:14280";

/// OBS向けローカルHTTPサーバーの固定ワーカースレッド数
const LCD_HTTP_WORKER_COUNT: usize = 4;

/// `read_raw_file` で許可する1ファイルあたりの最大読み込みサイズ (256 MiB)
const MAX_RAW_FILE_BYTES: u64 = 256 * 1024 * 1024;

/// `/` (OBS_LCD_HTML) へ付与する Content-Security-Policy ヘッダー値
/// （音声キュー再生で同一オリジン生成の Blob URL を使用するため `media-src` に `blob:` を許可）
const OBS_LCD_CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self' blob:; connect-src 'self'";

/// OBS向けローカルHTTPサーバーの稼働状態変更イベント名
const EVENT_LCD_SERVER_STATUS: &str = "machirun://lcd-server-status";

/// OBS向けローカルHTTPサーバーの稼働状態
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LcdHttpServerStatus {
    /// サーバーが正常にバインドされ待ち受け中かどうか
    pub is_running: bool,
    /// バインド先アドレス
    pub bind_address: String,
    /// バインド失敗時のエラーメッセージ（正常時は null）
    pub last_error: Option<String>,
}

/// OBSブラウザソースへ配信するクライアントHTMLテンプレート
const OBS_LCD_HTML: &str = r#"<!DOCTYPE html>
<html lang="ja">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self' blob:; connect-src 'self'">
    <title>Machirun OBS LCD</title>
    <style>
        body, html {
            align-items: center;
            background: #000;
            display: flex;
            height: 100vh;
            justify-content: center;
            margin: 0;
            overflow: hidden;
            padding: 0;
            width: 100vw;
        }
        #lcd-stage {
            background: #000;
            height: 56.25vw;
            max-height: 100vh;
            max-width: 177.78vh;
            overflow: hidden;
            position: relative;
            width: 100vw;
        }
        .lcd-layer {
            height: 100%;
            left: 0;
            object-fit: contain;
            pointer-events: none;
            position: absolute;
            top: 0;
            width: 100%;
        }
    </style>
</head>
<body>
    <div id="lcd-stage"></div>
    <audio id="obs-audio" style="display:none;"></audio>

    <script>
        const audioUrlCache = new Map();
        let lastAudioNonce = 0;
        let audioPlayToken = 0;
        let lastAssetRevision = 0;

        async function getAudioBlobUrl(fileName) {
            const cached = audioUrlCache.get(fileName);
            if (cached) return cached;
            const res = await fetch(`/audio/${encodeURIComponent(fileName)}`, { cache: 'no-store' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const buf = await res.arrayBuffer();
            const blob = new Blob([buf], { type: 'audio/ogg; codecs=opus' });
            const url = URL.createObjectURL(blob);
            audioUrlCache.set(fileName, url);
            return url;
        }

        async function playObsAudioQueue(files, token) {
            const audioElement = document.getElementById('obs-audio');
            audioElement.pause();

            // 全ファイルを並列で事前取得してBlob URL化
            const urlPromises = files.map(f => getAudioBlobUrl(f).catch(e => {
                console.error("Audio fetch error:", f, e);
                return null;
            }));

            for (const p of urlPromises) {
                if (token !== audioPlayToken) return;
                const blobUrl = await p;
                if (!blobUrl || token !== audioPlayToken) continue;

                await new Promise((resolve) => {
                    audioElement.onended = resolve;
                    audioElement.onerror = resolve;
                    audioElement.src = blobUrl;
                    audioElement.play().catch(e => {
                        console.error("Audio playback failed:", e);
                        resolve();
                    });
                });
            }
        }

        async function updateLcd() {
            try {
                const res = await fetch('/api/state', { cache: 'no-store' });
                if (!res.ok) return;
                const data = await res.json();
                const rev = data.asset_revision || 0;
                if (rev !== lastAssetRevision) {
                    for (const url of audioUrlCache.values()) {
                        URL.revokeObjectURL(url);
                    }
                    audioUrlCache.clear();
                    lastAssetRevision = rev;
                }

                const stage = document.getElementById('lcd-stage');
                const clearStage = () => {
                    stage.replaceChildren();
                    delete stage.dataset.lastSrcKey;
                };
                const preset = data.preset;

                if (!preset || !preset.lcdGroups) {
                    clearStage();
                    return;
                }

                const groupNo = data.group_no || "1";
                const slideIdx = data.slide_idx || 0;
                const layerIndices = data.layer_indices || {};
                const playingFiles = data.playing_audio_files || [];
                const nonce = data.audio_nonce || 0;

                if (playingFiles.length > 0 && nonce !== lastAudioNonce) {
                    lastAudioNonce = nonce;
                    const currentToken = ++audioPlayToken;
                    playObsAudioQueue(playingFiles, currentToken);
                }

                const group = preset.lcdGroups[groupNo];
                if (!group || !group.slides || !group.slides[slideIdx]) {
                    clearStage();
                    return;
                }
                const slide = group.slides[slideIdx];
                const layerPaths = [];

                if (slide.baseImageId && preset.images?.[slide.baseImageId]) {
                    const imgAsset = preset.images[slide.baseImageId];
                    layerPaths.push(`/image/${encodeURIComponent(imgAsset.fileName)}?rev=${rev}`);
                }

                if (slide.visibleLayers && preset.layerSlots) {
                    for (const slotKey of slide.visibleLayers) {
                        const slot = preset.layerSlots[slotKey];
                        if (!slot?.items) continue;

                        const overrideIdx = slide.layerOverrides?.[slotKey];
                        const activeIdx = overrideIdx !== undefined ? overrideIdx : layerIndices[slotKey];
                        if (activeIdx === null || activeIdx === undefined || activeIdx === "+1") continue;

                        let hashId = "";
                        if (slot.linkedToCsvStop === false) {
                            hashId = slot.items[String(activeIdx)] || slot.defaultItemId || "";
                        } else {
                            const targetIdx = Number(activeIdx);
                            if (Number.isFinite(targetIdx) && targetIdx >= 0) {
                                let bestKey = -1;
                                let bestId = "";
                                for (const [k, v] of Object.entries(slot.items)) {
                                    if (!v || !/^\d+$/.test(k)) continue;
                                    const n = Number(k);
                                    if (Number.isSafeInteger(n) && n >= 0 && n <= targetIdx && n > bestKey) {
                                        bestKey = n;
                                        bestId = v;
                                    }
                                }
                                hashId = bestId;
                            }
                            if (!hashId) hashId = slot.defaultItemId || "";
                        }

                        if (hashId && preset.images?.[hashId]) {
                            const layerAsset = preset.images[hashId];
                            layerPaths.push(`/image/${encodeURIComponent(layerAsset.fileName)}?rev=${rev}`);
                        }
                    }
                }

                const nextSrcKey = layerPaths.join('\n');
                if (stage.dataset.lastSrcKey !== nextSrcKey) {
                    const nodes = layerPaths.map((src) => {
                        const img = document.createElement('img');
                        img.className = 'lcd-layer';
                        img.alt = '';
                        img.src = src;
                        return img;
                    });
                    stage.replaceChildren(...nodes);
                    stage.dataset.lastSrcKey = nextSrcKey;
                }
            } catch (e) {
                console.error("LCD Sync Error:", e);
            }
        }

        setInterval(updateLcd, 150);
        updateLcd();
    </script>
</body>
</html>"#;

/// ローカルHTTPサーバーで保持・配信するLCDおよび音声の同期状態
#[derive(Clone, Serialize, Deserialize, Default)]
pub(crate) struct LcdServerState {
    // フィールドは既存のまま（pub(crate) を各フィールドに付与）
    pub(crate) preset: Option<serde_json::Value>,
    pub(crate) group_no: String,
    pub(crate) slide_idx: usize,
    pub(crate) layer_indices: HashMap<String, serde_json::Value>,
    #[serde(default)]
    pub(crate) playing_audio_files: Vec<String>,
    pub(crate) audio_nonce: u64,
    #[serde(default)]
    pub(crate) asset_revision: u64,
}

pub(crate) static ASSET_REVISION: AtomicU64 = AtomicU64::new(1);
static LAST_DISPATCHED_AUDIO_NONCE: AtomicU64 = AtomicU64::new(0);
static AUDIO_DISPATCH_GEN: AtomicU64 = AtomicU64::new(0);

/// 進行中のバックグラウンド音声デコードを無効化（キャンセル）する
pub(crate) fn invalidate_audio_dispatch() {
    AUDIO_DISPATCH_GEN.fetch_add(1, Ordering::SeqCst);
}

/// ステップ進行・割り込み音声のトリガーを検知し、有効な出力先（RTMP配信・マイク割り込み）へ
/// 1回のデコードで共通供給する
fn dispatch_audio_if_needed(state: &LcdServerState) {
    if state.audio_nonce == 0 || state.playing_audio_files.is_empty() {
        return;
    }

    let prev = LAST_DISPATCHED_AUDIO_NONCE.swap(state.audio_nonce, Ordering::SeqCst);
    if prev == state.audio_nonce {
        return;
    }

    if !stream::is_streaming_now() && !mic_inject::is_active() {
        return;
    }

    let playing_files = state.playing_audio_files.clone();
    let dispatch_gen = AUDIO_DISPATCH_GEN.fetch_add(1, Ordering::SeqCst) + 1;

    thread::spawn(move || {
        let mut combined = Vec::new();
        for fname in playing_files {
            if AUDIO_DISPATCH_GEN.load(Ordering::SeqCst) != dispatch_gen {
                return;
            }
            if let Some(pcm) = stream::decode_opus_to_pcm(&fname) {
                combined.extend_from_slice(&pcm);
            }
        }
        if AUDIO_DISPATCH_GEN.load(Ordering::SeqCst) != dispatch_gen {
            return;
        }
        if !combined.is_empty() {
            stream::replace_pcm_queue(&combined);
            mic_inject::replace_pcm_queue(&combined);
        }
    });
}

lazy_static! {
    pub(crate) static ref LCD_STATE: Arc<Mutex<LcdServerState>> =
        Arc::new(Mutex::new(LcdServerState::default()));
    pub(crate) static ref IMAGE_BLOBS_CACHE: Arc<Mutex<HashMap<String, Vec<u8>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    pub(crate) static ref AUDIO_BLOBS_CACHE: Arc<Mutex<HashMap<String, Vec<u8>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    /// OBS向けローカルHTTPサーバーの最新ステータス
    static ref LCD_HTTP_SERVER_STATUS: Mutex<LcdHttpServerStatus> = Mutex::new(LcdHttpServerStatus {
        is_running: false,
        bind_address: LCD_HTTP_BIND_ADDR.to_string(),
        last_error: None,
    });
}

/// フロントエンドのLCD状態をRust側のメモリへ同期するTauriコマンド
#[tauri::command]
fn sync_lcd_to_rust(mut state: LcdServerState) {
    state.asset_revision = ASSET_REVISION.load(Ordering::SeqCst);
    stream::on_state_synced(&state);
    dispatch_audio_if_needed(&state);
    if let Ok(mut locked) = LCD_STATE.lock() {
        *locked = state;
    }
}

/// RTMP直接配信を開始するTauriコマンド
#[tauri::command]
fn start_rtmp_stream(rtmp_url: String) -> Result<stream::StreamStatus, String> {
    stream::start_stream_internal(rtmp_url)
}

/// RTMP直接配信を停止するTauriコマンド
#[tauri::command]
fn stop_rtmp_stream() -> stream::StreamStatus {
    stream::stop_stream_internal()
}

/// 現在のRTMP直接配信ステータスを取得するTauriコマンド
#[tauri::command]
fn get_stream_status() -> stream::StreamStatus {
    stream::get_stream_status_internal()
}

/// RTMP配信およびマイク割り込み双方の放送音声キューと進行中デコードを一括クリアするTauriコマンド
#[tauri::command]
fn clear_broadcast_audio() {
    invalidate_audio_dispatch();
    stream::clear_pcm_queue();
    mic_inject::clear_pcm_queue();
}

/// 画像バイナリ一式をRust側のメモリキャッシュへ登録するTauriコマンド
#[tauri::command]
fn register_image_blobs(blobs: HashMap<String, Vec<u8>>) {
    ASSET_REVISION.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut locked) = IMAGE_BLOBS_CACHE.lock() {
        *locked = blobs;
    }
    stream::on_assets_updated();
}

/// 音声バイナリ一式をRust側のメモリキャッシュへ登録するTauriコマンド
#[tauri::command]
fn register_audio_blobs(blobs: HashMap<String, Vec<u8>>) {
    ASSET_REVISION.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut locked) = AUDIO_BLOBS_CACHE.lock() {
        *locked = blobs;
    }
}

/// OS 禁止文字・制御文字・Windows 予約名を無害化して安全な `.mchrn` ファイル名を生成する
fn sanitize_mchrn_filename(raw_name: &str) -> String {
    let trimmed_ext =
        if raw_name.len() >= 6 && raw_name[raw_name.len() - 6..].eq_ignore_ascii_case(".mchrn") {
            &raw_name[..raw_name.len() - 6]
        } else {
            raw_name
        };

    let mut cleaned = String::with_capacity(trimmed_ext.len());
    for ch in trimmed_ext.chars() {
        if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }

    let trimmed = cleaned.trim().trim_matches(|c: char| c == '.' || c == ' ');
    let mut base = if trimmed.is_empty() {
        "preset".to_string()
    } else {
        trimmed.to_string()
    };

    let upper = base.to_ascii_uppercase();
    let is_reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if is_reserved {
        base = format!("_{base}");
    }

    format!("{base}.mchrn")
}

/// ネイティブのファイル保存ダイアログを開き、`.mchrn` バイナリを書き出すTauriコマンド
/// （前回ディレクトリまたは OS 標準のドキュメントフォルダを初期表示する）
#[tauri::command]
async fn save_mchrn_file(
    app: AppHandle,
    default_name: String,
    default_dir: Option<String>,
    data: Vec<u8>,
) -> Result<String, String> {
    let safe_name = sanitize_mchrn_filename(&default_name);
    let doc_dir = app.path().document_dir().ok();

    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_file_name(&safe_name)
            .add_filter("Machirun Preset", &["mchrn"]);

        let mut dir_set = false;
        if let Some(dir) = default_dir.filter(|d| !d.is_empty()) {
            let dir_path = std::path::PathBuf::from(dir);
            if dir_path.exists() {
                dialog = dialog.set_directory(dir_path);
                dir_set = true;
            }
        }
        if !dir_set && let Some(dir) = doc_dir {
            dialog = dialog.set_directory(dir);
        }

        match dialog.save_file() {
            Some(path) => fs::write(&path, data)
                .map(|_| path.to_string_lossy().to_string())
                .map_err(|e| e.to_string()),
            None => Err("Cancelled".to_string()),
        }
    })
    .await
    .map_err(|e| format!("ファイル保存処理の実行に失敗しました: {e}"))?
}

/// 読み込んだファイルのパス・ファイル名・バイナリデータを返す構造体
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RawFileResult {
    path: String,
    file_name: String,
    data: Vec<u8>,
}

/// 起動時のパス一括読み込み結果（成功したファイル群と、移動・削除されたパス群）
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StartupLoadResult {
    loaded: Vec<RawFileResult>,
    missing: Vec<String>,
}

/// 1つのファイルパスから非シンボリックリンクの通常ファイルかつ上限サイズ以下であることを検証して読み込む
fn read_raw_file(path: std::path::PathBuf) -> Result<RawFileResult, String> {
    let full_path = path.to_string_lossy().to_string();
    let meta = fs::symlink_metadata(&path).map_err(|e| format!("{}: {}", full_path, e))?;
    let file_type = meta.file_type();
    if file_type.is_symlink() || !file_type.is_file() {
        return Err(format!(
            "{}: シンボリックリンクまたは通常ファイル以外は読み込めません",
            full_path
        ));
    }
    if meta.len() > MAX_RAW_FILE_BYTES {
        return Err(format!(
            "{}: ファイルサイズが上限 ({} バイト) を超えています",
            full_path, MAX_RAW_FILE_BYTES
        ));
    }

    let file_name = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    let data = fs::read(&path).map_err(|e| format!("{}: {}", full_path, e))?;
    if data.len() as u64 > MAX_RAW_FILE_BYTES {
        return Err(format!(
            "{}: ファイルサイズが上限 ({} バイト) を超えています",
            full_path, MAX_RAW_FILE_BYTES
        ));
    }

    Ok(RawFileResult {
        path: full_path,
        file_name,
        data,
    })
}

/// ネイティブダイアログで `.mchrn` ファイルを複数選択して読み込むTauriコマンド
#[tauri::command]
async fn open_mchrn_files_dialog(
    app: AppHandle,
    default_dir: Option<String>,
) -> Result<Vec<RawFileResult>, String> {
    let doc_dir = app.path().document_dir().ok();

    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new().add_filter("Machirun Preset", &["mchrn", "zip"]);

        if let Some(dir) = default_dir.filter(|d| !d.is_empty()) {
            let dir_path = std::path::PathBuf::from(dir);
            if dir_path.exists() {
                dialog = dialog.set_directory(dir_path);
            }
        } else if let Some(dir) = doc_dir {
            dialog = dialog.set_directory(dir);
        }

        match dialog.pick_files() {
            Some(paths) => {
                let mut results = Vec::new();
                for path in paths {
                    if let Ok(res) = read_raw_file(path) {
                        results.push(res);
                    }
                }
                Ok(results)
            }
            None => Ok(Vec::new()),
        }
    })
    .await
    .map_err(|e| format!("ファイル選択処理の実行に失敗しました: {e}"))?
}

/// 指定されたファイルパス配列から `.mchrn` ファイルを読み込むTauriコマンド（移動・削除されたパスも検出）
#[tauri::command]
async fn read_mchrn_files_by_paths(paths: Vec<String>) -> StartupLoadResult {
    tauri::async_runtime::spawn_blocking(move || {
        let mut loaded = Vec::new();
        let mut missing = Vec::new();

        for p in paths {
            let path_buf = std::path::PathBuf::from(&p);
            match read_raw_file(path_buf) {
                Ok(res) => loaded.push(res),
                Err(_) => missing.push(p),
            }
        }

        StartupLoadResult { loaded, missing }
    })
    .await
    .unwrap_or(StartupLoadResult {
        loaded: Vec::new(),
        missing: Vec::new(),
    })
}

/// 指定されたファイルパスへ `.mchrn` バイナリを直接上書き保存するTauriコマンド
/// （元ファイルが移動・削除されて親ディレクトリが存在しない場合はエラーを返す）
#[tauri::command]
async fn write_mchrn_file_direct(path: String, data: Vec<u8>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path_buf = std::path::PathBuf::from(&path);
        if let Some(parent) = path_buf.parent()
            && !parent.exists()
        {
            return Err("Parent directory does not exist".to_string());
        }
        fs::write(&path_buf, data)
            .map(|_| path)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("上書き保存処理の実行に失敗しました: {e}"))?
}

/// 未保存の変更が存在するかどうかのフラグ（ウィンドウ終了時の警告判定用）
static HAS_UNSAVED_CHANGES: AtomicBool = AtomicBool::new(false);
/// フロントエンドの未保存変更状態（isDirty）をRust側へ同期するTauriコマンド
#[tauri::command]
fn set_unsaved_changes(dirty: bool) {
    HAS_UNSAVED_CHANGES.store(dirty, Ordering::SeqCst);
}

/// ネイティブのYes/No確認ダイアログを表示するTauriコマンド（別スレッド実行でUIロックを防止）
#[tauri::command]
async fn confirm_unsaved_dialog(message: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        rfd::MessageDialog::new()
            .set_title("未保存の変更")
            .set_description(&message)
            .set_buttons(rfd::MessageButtons::YesNo)
            .show()
            == rfd::MessageDialogResult::Yes
    })
    .await
    .unwrap_or(false)
}

/// ローカルHTTPサーバーの稼働状態を更新し、フロントエンドへ通知する
fn update_lcd_server_status(app_handle: &AppHandle, status: LcdHttpServerStatus) {
    if let Ok(mut locked) = LCD_HTTP_SERVER_STATUS.lock() {
        *locked = status.clone();
    }
    let _ = app_handle.emit(EVENT_LCD_SERVER_STATUS, status);
}

/// OBS向けローカルHTTPサーバー (`127.0.0.1:14280`) の現在の稼働状態を取得する
#[tauri::command]
fn get_lcd_server_status() -> LcdHttpServerStatus {
    LCD_HTTP_SERVER_STATUS
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|e| e.into_inner().clone())
}

/// ローカルHTTPサーバーのレスポンス記述子（テスト容易性のため純粋構造体として定義）
#[derive(Debug, Clone, PartialEq, Eq)]
struct HttpReply {
    status: u16,
    content_type: &'static [u8],
    body: Vec<u8>,
    allow: Option<&'static [u8]>,
    csp: Option<&'static [u8]>,
}

/// DNS Rebinding およびクロスオリジンリクエストを遮断するため `Host` / `Origin` ヘッダーを検証する
fn validate_local_http_headers(host: Option<&str>, origin: Option<&str>) -> bool {
    let Some(raw_host) = host else {
        return false;
    };
    let trimmed_host = raw_host.trim();
    if !trimmed_host.eq_ignore_ascii_case("127.0.0.1:14280")
        && !trimmed_host.eq_ignore_ascii_case("localhost:14280")
    {
        return false;
    }

    if let Some(raw_origin) = origin {
        let trimmed_origin = raw_origin.trim();
        if !trimmed_origin.eq_ignore_ascii_case("http://127.0.0.1:14280")
            && !trimmed_origin.eq_ignore_ascii_case("http://localhost:14280")
        {
            return false;
        }
    }

    true
}

/// 16進文字1桁を数値へ変換する
fn parse_hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// パスセグメントを厳格にパーセントデコードする（不正エスケープ・NUL バイト・制御文字は拒否）
fn decode_percent_strict(input: &str) -> Option<String> {
    let raw = input.as_bytes();
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;

    while i < raw.len() {
        if raw[i] == b'%' {
            if i + 2 >= raw.len() {
                return None;
            }
            let hi = parse_hex_nibble(raw[i + 1])?;
            let lo = parse_hex_nibble(raw[i + 2])?;
            let decoded = (hi << 4) | lo;
            if decoded == 0 || decoded < 0x20 || decoded == 0x7f {
                return None;
            }
            out.push(decoded);
            i += 3;
        } else {
            let b = raw[i];
            if b == 0 || b < 0x20 || b == 0x7f {
                return None;
            }
            out.push(b);
            i += 1;
        }
    }

    String::from_utf8(out).ok()
}

/// URLデコード後の単一ファイル名を厳格検証する（パストラバーサル・区切り文字・制御文字を拒否）
fn validate_safe_single_filename(raw_segment: &str) -> Option<String> {
    if raw_segment.is_empty() {
        return None;
    }

    let decoded = decode_percent_strict(raw_segment)?;
    if decoded.is_empty() || decoded == "." || decoded == ".." {
        return None;
    }
    if decoded.contains('/')
        || decoded.contains('\\')
        || decoded.contains("..")
        || decoded.contains(':')
        || decoded.contains('\0')
        || decoded.chars().any(|c| c.is_control())
    {
        return None;
    }

    Some(decoded)
}

/// HTTPレスポンスヘッダー (`Content-Type`, `X-Content-Type-Options: nosniff`, `CSP` 等) を付与する
fn append_security_headers<R: std::io::Read>(
    res: &mut Response<R>,
    content_type: &[u8],
    allow: Option<&[u8]>,
    csp: Option<&[u8]>,
) {
    if let Ok(header) = Header::from_bytes(&b"Content-Type"[..], content_type) {
        res.add_header(header);
    }
    if let Ok(header) = Header::from_bytes(&b"X-Content-Type-Options"[..], &b"nosniff"[..]) {
        res.add_header(header);
    }
    if let Ok(header) = Header::from_bytes(
        &b"Cache-Control"[..],
        &b"no-store, no-cache, must-revalidate"[..],
    ) {
        res.add_header(header);
    }
    if let Some(allow_value) = allow
        && let Ok(header) = Header::from_bytes(&b"Allow"[..], allow_value)
    {
        res.add_header(header);
    }
    if let Some(csp_value) = csp
        && let Ok(header) = Header::from_bytes(&b"Content-Security-Policy"[..], csp_value)
    {
        res.add_header(header);
    }
}

/// `HttpReply` から `tiny_http::Response` を構築する（HEAD リクエスト時はボディを空にする）
fn build_http_response(reply: HttpReply, is_head: bool) -> Response<Cursor<Vec<u8>>> {
    let body = if is_head { Vec::new() } else { reply.body };
    let mut res = Response::from_data(body).with_status_code(StatusCode(reply.status));
    append_security_headers(&mut res, reply.content_type, reply.allow, reply.csp);
    res
}

/// プレーンテキストエラー用の `HttpReply` を生成する
fn text_error_reply(
    status: u16,
    message: &'static [u8],
    allow: Option<&'static [u8]>,
) -> HttpReply {
    HttpReply {
        status,
        content_type: b"text/plain; charset=utf-8",
        body: message.to_vec(),
        allow,
        csp: None,
    }
}

/// HTTPリクエストのメソッド・パス・単一ファイル名検証・ルーティングを実行する
fn route_lcd_http_request(method: &Method, raw_url: &str) -> HttpReply {
    if !matches!(method, Method::Get | Method::Head) {
        return text_error_reply(405, b"Method Not Allowed", Some(b"GET, HEAD"));
    }

    let clean_path = raw_url.split('?').next().unwrap_or("");

    if clean_path == "/" {
        return HttpReply {
            status: 200,
            content_type: b"text/html; charset=utf-8",
            body: OBS_LCD_HTML.as_bytes().to_vec(),
            allow: None,
            csp: Some(OBS_LCD_CSP.as_bytes()),
        };
    }

    if clean_path == "/api/state" {
        let json = {
            let mut locked = LCD_STATE.lock().unwrap_or_else(|e| e.into_inner());
            locked.asset_revision = ASSET_REVISION.load(Ordering::SeqCst);
            serde_json::to_vec(&*locked).unwrap_or_else(|_| b"{}".to_vec())
        };
        return HttpReply {
            status: 200,
            content_type: b"application/json; charset=utf-8",
            body: json,
            allow: None,
            csp: None,
        };
    }

    if let Some(raw_filename) = clean_path.strip_prefix("/image/") {
        let Some(filename) = validate_safe_single_filename(raw_filename) else {
            return text_error_reply(400, b"Bad Request", None);
        };
        let bytes_opt = {
            let locked = IMAGE_BLOBS_CACHE.lock().unwrap_or_else(|e| e.into_inner());
            locked.get(&filename).cloned()
        };
        return match bytes_opt {
            Some(bytes) => HttpReply {
                status: 200,
                content_type: b"image/avif",
                body: bytes,
                allow: None,
                csp: None,
            },
            None => text_error_reply(404, b"Not Found", None),
        };
    }

    if let Some(raw_filename) = clean_path.strip_prefix("/audio/") {
        let Some(filename) = validate_safe_single_filename(raw_filename) else {
            return text_error_reply(400, b"Bad Request", None);
        };
        let bytes_opt = {
            let locked = AUDIO_BLOBS_CACHE.lock().unwrap_or_else(|e| e.into_inner());
            locked.get(&filename).cloned()
        };
        return match bytes_opt {
            Some(bytes) => HttpReply {
                status: 200,
                content_type: b"audio/ogg",
                body: bytes,
                allow: None,
                csp: None,
            },
            None => text_error_reply(404, b"Not Found", None),
        };
    }

    text_error_reply(404, b"Not Found", None)
}

/// OBSブラウザソース向けのローカルHTTPサーバー (`127.0.0.1:14280`) を固定ワーカープールで起動する
fn spawn_lcd_http_server(app_handle: AppHandle) {
    thread::spawn(move || {
        let server = match Server::http(LCD_HTTP_BIND_ADDR) {
            Ok(s) => {
                update_lcd_server_status(
                    &app_handle,
                    LcdHttpServerStatus {
                        is_running: true,
                        bind_address: LCD_HTTP_BIND_ADDR.to_string(),
                        last_error: None,
                    },
                );
                Arc::new(s)
            }
            Err(e) => {
                let msg = format!(
                    "ローカルHTTPサーバー ({}) の起動に失敗しました: {}",
                    LCD_HTTP_BIND_ADDR, e
                );
                eprintln!("[LCD Server] Bind error: {}", e);
                update_lcd_server_status(
                    &app_handle,
                    LcdHttpServerStatus {
                        is_running: false,
                        bind_address: LCD_HTTP_BIND_ADDR.to_string(),
                        last_error: Some(msg),
                    },
                );
                return;
            }
        };

        for _ in 0..LCD_HTTP_WORKER_COUNT {
            let srv = Arc::clone(&server);
            thread::spawn(move || {
                while let Ok(request) = srv.recv() {
                    let host = request
                        .headers()
                        .iter()
                        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case("host"))
                        .map(|h| h.value.as_str());
                    let origin = request
                        .headers()
                        .iter()
                        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case("origin"))
                        .map(|h| h.value.as_str());

                    let method = request.method().clone();
                    let is_head = method == Method::Head;
                    let reply = if !validate_local_http_headers(host, origin) {
                        text_error_reply(403, b"Forbidden", None)
                    } else {
                        route_lcd_http_request(&method, request.url())
                    };
                    let _ = request.respond(build_http_response(reply, is_head));
                }
            });
        }
    });
}

/// 矢印キーおよび割り込みショートカットキーのグローバル入力を監視し、フロントエンドへイベントを発火するスレッドを起動する
fn spawn_global_key_listener(app_handle: AppHandle) {
    thread::spawn(move || {
        // Wayland やヘッドレス X11 環境では DeviceState::new() がパニックし得るため安全に保護する
        let Ok(device_state) = std::panic::catch_unwind(DeviceState::new) else {
            eprintln!(
                "[GlobalKey] グローバルキー監視の初期化に失敗しました（X11/入力権限を確認してください）"
            );
            return;
        };
        let watched_keys: &[(Keycode, &str)] = &[
            (Keycode::Right, "ArrowRight"),
            (Keycode::Left, "ArrowLeft"),
            (Keycode::Up, "ArrowUp"),
            (Keycode::Down, "ArrowDown"),
            (Keycode::Space, "Space"),
            (Keycode::Enter, "Enter"),
            (Keycode::Key1, "Digit1"),
            (Keycode::Key2, "Digit2"),
            (Keycode::Key3, "Digit3"),
            (Keycode::Key4, "Digit4"),
            (Keycode::Key5, "Digit5"),
            (Keycode::Key6, "Digit6"),
            (Keycode::Key7, "Digit7"),
            (Keycode::Key8, "Digit8"),
            (Keycode::Key9, "Digit9"),
        ];
        let mut prev_pressed = vec![false; watched_keys.len()];

        loop {
            let keys = device_state.get_keys();

            for (i, (keycode, code_str)) in watched_keys.iter().enumerate() {
                let is_pressed = keys.contains(keycode);
                if is_pressed && !prev_pressed[i] {
                    let _ = app_handle.emit("global-key", *code_str);
                }
                prev_pressed[i] = is_pressed;
            }

            thread::sleep(Duration::from_millis(20));
        }
    });
}

/// Tauriアプリケーションを初期化して実行するエントリーポイント
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            spawn_lcd_http_server(app.handle().clone());
            spawn_global_key_listener(app.handle().clone());
            Ok(())
        })
        .on_window_event(|_window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if HAS_UNSAVED_CHANGES.load(Ordering::SeqCst) {
                    let should_close = rfd::MessageDialog::new()
                        .set_title("未保存の変更")
                        .set_description(
                            "保存されていない変更があります。保存せずにアプリを終了しますか？",
                        )
                        .set_buttons(rfd::MessageButtons::YesNo)
                        .show()
                        == rfd::MessageDialogResult::Yes;

                    if !should_close {
                        api.prevent_close();
                        return;
                    }
                }
                stream::stop_stream_internal();
                mic_inject::stop_internal();
                vr_overlay::stop_internal();
            }
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            sync_lcd_to_rust,
            register_image_blobs,
            register_audio_blobs,
            get_lcd_server_status,
            save_mchrn_file,
            open_mchrn_files_dialog,
            read_mchrn_files_by_paths,
            write_mchrn_file_direct,
            confirm_unsaved_dialog,
            set_unsaved_changes,
            updater::check_update_with_endpoint,
            updater::install_update_with_endpoint,
            start_rtmp_stream,
            stop_rtmp_stream,
            get_stream_status,
            clear_broadcast_audio,
            mic_inject::get_mic_inject_status,
            mic_inject::list_mic_inject_targets,
            mic_inject::start_mic_inject,
            mic_inject::stop_mic_inject,
            mic_inject::set_mic_inject_volumes,
            mic_inject::play_mic_inject_test_tone,
            mic_inject::clear_mic_inject_audio,
            vr_overlay::start_vr_overlay,
            vr_overlay::stop_vr_overlay,
            vr_overlay::update_vr_overlay_config,
            vr_overlay::sync_vr_overlay_panel,
            vr_overlay::get_vr_overlay_status,
            vr_overlay::render_vr_overlay_preview,
            vr_overlay::switch_vr_overlay_peer
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find_header(res: &Response<Cursor<Vec<u8>>>, name: &str) -> Option<String> {
        res.headers()
            .iter()
            .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name))
            .map(|h| h.value.as_str().to_string())
    }

    #[test]
    fn obs_lcd_html_avoids_inner_html_and_uses_dom_apis() {
        assert!(!OBS_LCD_HTML.contains("innerHTML"));
        assert!(!OBS_LCD_HTML.contains("outerHTML"));
        assert!(!OBS_LCD_HTML.contains("insertAdjacentHTML"));
        assert!(OBS_LCD_HTML.contains("document.createElement('img')"));
        assert!(OBS_LCD_HTML.contains("replaceChildren"));
        assert!(OBS_LCD_HTML.contains("new Map()"));
        assert!(OBS_LCD_HTML.contains("Content-Security-Policy"));
        assert!(!OBS_LCD_HTML.contains("for (let i = Number(activeIdx); i >= 0; i--)"));
    }

    #[test]
    fn validates_local_http_host_and_origin_headers_strictly() {
        assert!(validate_local_http_headers(Some("127.0.0.1:14280"), None));
        assert!(validate_local_http_headers(Some("localhost:14280"), None));
        assert!(validate_local_http_headers(Some("LOCALHOST:14280"), None));
        assert!(validate_local_http_headers(
            Some("127.0.0.1:14280"),
            Some("http://127.0.0.1:14280")
        ));
        assert!(validate_local_http_headers(
            Some("localhost:14280"),
            Some("http://LOCALHOST:14280")
        ));

        // DNS Rebinding / 欠落 Host / 外部 Origin はすべて拒否
        assert!(!validate_local_http_headers(None, None));
        assert!(!validate_local_http_headers(
            Some("evil.example:14280"),
            None
        ));
        assert!(!validate_local_http_headers(Some("127.0.0.1:8080"), None));
        assert!(!validate_local_http_headers(Some("127.0.0.1"), None));
        assert!(!validate_local_http_headers(
            Some("127.0.0.1:14280"),
            Some("https://evil.example")
        ));
        assert!(!validate_local_http_headers(
            Some("127.0.0.1:14280"),
            Some("http://127.0.0.1:5173")
        ));
        assert!(!validate_local_http_headers(
            Some("127.0.0.1:14280"),
            Some("null")
        ));
    }

    #[test]
    fn sanitize_mchrn_filename_removes_forbidden_chars_and_reserved_names() {
        assert_eq!(sanitize_mchrn_filename("町林循環線"), "町林循環線.mchrn");
        assert_eq!(
            sanitize_mchrn_filename("a/b\\c:d*e?f\"g<h>i|j\x00"),
            "a_b_c_d_e_f_g_h_i_j_.mchrn"
        );
        assert_eq!(sanitize_mchrn_filename("CON"), "_CON.mchrn");
        assert_eq!(sanitize_mchrn_filename("...   "), "preset.mchrn");
        assert_eq!(sanitize_mchrn_filename("demo.mchrn"), "demo.mchrn");
    }

    #[test]
    fn read_raw_file_rejects_directories_and_non_existent_paths() {
        let dir = std::env::temp_dir();
        let err = read_raw_file(dir)
            .err()
            .expect("directory should be rejected");
        assert!(err.contains("通常ファイル以外"));
    }

    #[test]
    fn validate_safe_single_filename_decodes_and_rejects_traversal() {
        assert_eq!(
            validate_safe_single_filename("slide%2001.avif"),
            Some("slide 01.avif".to_string())
        );
        assert_eq!(
            validate_safe_single_filename("日本語_音声.opus"),
            Some("日本語_音声.opus".to_string())
        );

        assert_eq!(validate_safe_single_filename(""), None);
        assert_eq!(validate_safe_single_filename("."), None);
        assert_eq!(validate_safe_single_filename(".."), None);
        assert_eq!(validate_safe_single_filename("a/b.avif"), None);
        assert_eq!(validate_safe_single_filename("a%2fb.avif"), None);
        assert_eq!(validate_safe_single_filename("a%5cb.avif"), None);
        assert_eq!(validate_safe_single_filename("%2e%2e/secret.txt"), None);
        assert_eq!(validate_safe_single_filename("foo..bar.avif"), None);
        assert_eq!(validate_safe_single_filename("foo%00bar.avif"), None);
        assert_eq!(validate_safe_single_filename("C:test.avif"), None);
        assert_eq!(validate_safe_single_filename("%ZZbad.avif"), None);
    }

    #[test]
    fn http_router_rejects_non_get_head_with_405_and_allows_only_known_paths() {
        let post_reply = route_lcd_http_request(&Method::Post, "/api/state");
        assert_eq!(post_reply.status, 405);
        assert_eq!(post_reply.allow, Some(&b"GET, HEAD"[..]));

        let root_reply = route_lcd_http_request(&Method::Get, "/");
        assert_eq!(root_reply.status, 200);
        assert_eq!(root_reply.content_type, b"text/html; charset=utf-8");
        let root_res = build_http_response(root_reply, false);
        assert_eq!(
            find_header(&root_res, "Content-Security-Policy").as_deref(),
            Some(OBS_LCD_CSP)
        );
        assert_eq!(find_header(&root_res, "Access-Control-Allow-Origin"), None);

        let api_reply = route_lcd_http_request(&Method::Get, "/api/state?t=123");
        assert_eq!(api_reply.status, 200);
        assert_eq!(api_reply.content_type, b"application/json; charset=utf-8");

        let unknown_reply = route_lcd_http_request(&Method::Get, "/unknown/path");
        assert_eq!(unknown_reply.status, 404);
        assert_eq!(unknown_reply.content_type, b"text/plain; charset=utf-8");

        let bad_img = route_lcd_http_request(&Method::Get, "/image/%2e%2e%2fetc%2fpasswd");
        assert_eq!(bad_img.status, 400);

        let bad_audio = route_lcd_http_request(&Method::Get, "/audio/foo%00.opus");
        assert_eq!(bad_audio.status, 400);
    }

    #[test]
    fn http_router_serves_cached_assets_with_percent_decoding_and_nosniff() {
        let image_name = "http test 画像_01.avif";
        let audio_name = "http test 音声_01.opus";
        {
            let mut img_cache = IMAGE_BLOBS_CACHE.lock().unwrap();
            img_cache.insert(image_name.to_string(), vec![1, 2, 3, 4]);
        }
        {
            let mut audio_cache = AUDIO_BLOBS_CACHE.lock().unwrap();
            audio_cache.insert(audio_name.to_string(), vec![5, 6, 7, 8]);
        }

        let img_reply = route_lcd_http_request(
            &Method::Get,
            "/image/http%20test%20%E7%94%BB%E5%83%8F_01.avif?rev=9",
        );
        assert_eq!(img_reply.status, 200);
        assert_eq!(img_reply.content_type, b"image/avif");
        assert_eq!(img_reply.body, vec![1, 2, 3, 4]);

        let audio_reply = route_lcd_http_request(
            &Method::Head,
            "/audio/http%20test%20%E9%9F%B3%E5%A3%B0_01.opus",
        );
        assert_eq!(audio_reply.status, 200);
        assert_eq!(audio_reply.content_type, b"audio/ogg");

        let head_res = build_http_response(audio_reply, true);
        assert_eq!(head_res.status_code(), StatusCode(200));
        assert_eq!(
            find_header(&head_res, "X-Content-Type-Options").as_deref(),
            Some("nosniff")
        );
        assert_eq!(
            find_header(&head_res, "Content-Type").as_deref(),
            Some("audio/ogg")
        );
        assert_eq!(head_res.data_length(), Some(0));

        let err_res = build_http_response(route_lcd_http_request(&Method::Delete, "/"), false);
        assert_eq!(err_res.status_code(), StatusCode(405));
        assert_eq!(
            find_header(&err_res, "X-Content-Type-Options").as_deref(),
            Some("nosniff")
        );
        assert_eq!(find_header(&err_res, "Allow").as_deref(), Some("GET, HEAD"));

        {
            let mut img_cache = IMAGE_BLOBS_CACHE.lock().unwrap();
            img_cache.remove(image_name);
        }
        {
            let mut audio_cache = AUDIO_BLOBS_CACHE.lock().unwrap();
            audio_cache.remove(audio_name);
        }
    }
}
