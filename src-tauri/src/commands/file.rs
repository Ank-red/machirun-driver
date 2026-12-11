use crate::error::{AppError, AppResult};
use crate::models::file::{RawFileResult, StartupLoadResult};
use crate::services::mchrn_file;
use tauri::{AppHandle, Manager};

/// ネイティブのファイル保存ダイアログを開き、`.mchrn` バイナリを書き出す
#[tauri::command]
pub(crate) async fn save_mchrn_file(
    app: AppHandle,
    default_name: String,
    default_dir: Option<String>,
    data: Vec<u8>,
) -> AppResult<String> {
    let document_dir = app.path().document_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        mchrn_file::save_with_dialog(&default_name, default_dir, document_dir, data)
    })
    .await
    .map_err(|e| AppError::Task(format!("ファイル保存処理の実行に失敗しました: {e}")))?
}

/// ネイティブダイアログで `.mchrn` ファイルを複数選択して読み込む
#[tauri::command]
pub(crate) async fn open_mchrn_files_dialog(
    app: AppHandle,
    default_dir: Option<String>,
) -> AppResult<Vec<RawFileResult>> {
    let document_dir = app.path().document_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        mchrn_file::pick_and_read_files(default_dir, document_dir)
    })
    .await
    .map_err(|e| AppError::Task(format!("ファイル選択処理の実行に失敗しました: {e}")))
}

/// 指定されたファイルパス配列から `.mchrn` ファイルを読み込む（移動・削除されたパスも検出）
#[tauri::command]
pub(crate) async fn read_mchrn_files_by_paths(paths: Vec<String>) -> StartupLoadResult {
    tauri::async_runtime::spawn_blocking(move || mchrn_file::read_files_by_paths(paths))
        .await
        .unwrap_or(StartupLoadResult {
            loaded: Vec::new(),
            missing: Vec::new(),
        })
}

/// 指定されたファイルパスへ `.mchrn` バイナリを直接上書き保存する
#[tauri::command]
pub(crate) async fn write_mchrn_file_direct(path: String, data: Vec<u8>) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || mchrn_file::write_direct(path, data))
        .await
        .map_err(|e| AppError::Task(format!("上書き保存処理の実行に失敗しました: {e}")))?
}
