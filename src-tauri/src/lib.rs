mod mic_inject;
mod stream;
mod updater;
mod vr_overlay;

use device_query::{DeviceQuery, DeviceState, Keycode};
use lazy_static::lazy_static;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};

/// `read_raw_file` で許可する1ファイルあたりの最大読み込みサイズ (256 MiB)
const MAX_RAW_FILE_BYTES: u64 = 256 * 1024 * 1024;

/// RTMP 配信・マイク割り込み放送・VR 手首パネルで共有する LCD および音声の同期状態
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
}
