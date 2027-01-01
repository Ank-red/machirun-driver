//! .mchrn ファイル入出力および未保存確認の Tauri コマンド窓口
use crate::error::{AppError, AppResult};
use crate::models::file::{RawFileResult, StartupLoadResult};
use crate::services::mchrn_file;
use crate::state::AppState;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use tauri::{AppHandle, Manager};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveDialogMeta {
    default_name: String,
    default_dir: Option<String>,
}

#[derive(Deserialize)]
struct WriteDirectMeta {
    path: String,
}

/// `[metaLen: u32 LE][metaJsonUtf8][binary]` 形式の Raw バイト列からメタ情報と本体を分離する
fn parse_framed_bytes<T: DeserializeOwned>(bytes: &[u8]) -> AppResult<(T, Vec<u8>)> {
    if bytes.len() < 4 {
        return Err(AppError::from(
            "保存ペイロードのヘッダ長が不足しています".to_string(),
        ));
    }
    let meta_len = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    let payload_start = 4usize
        .checked_add(meta_len)
        .ok_or_else(|| AppError::from("保存ペイロードのメタデータ長が不正です".to_string()))?;
    if payload_start > bytes.len() {
        return Err(AppError::from(
            "保存ペイロードのメタデータ長が本体サイズを超えています".to_string(),
        ));
    }

    let meta: T = serde_json::from_slice(&bytes[4..payload_start])
        .map_err(|e| AppError::from(format!("保存メタデータの解析に失敗しました: {e}")))?;
    let data = bytes[payload_start..].to_vec();
    Ok((meta, data))
}

/// Raw IPC リクエストからフレーム化バイナリを抽出する
fn extract_framed_request<T: DeserializeOwned>(
    request: &tauri::ipc::Request<'_>,
) -> AppResult<(T, Vec<u8>)> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::from(
            "ファイル保存には Raw バイナリペイロードが必要です".to_string(),
        ));
    };
    parse_framed_bytes(bytes)
}

/// ネイティブのファイル保存ダイアログを開き、Raw IPC 経由の `.mchrn` バイナリを書き出す
#[tauri::command]
pub(crate) async fn save_mchrn_file(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> AppResult<String> {
    let (meta, data): (SaveDialogMeta, Vec<u8>) = extract_framed_request(&request)?;
    let document_dir = app.path().document_dir().ok();
    let app_state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mchrn_file::save_with_dialog(
            &meta.default_name,
            meta.default_dir,
            document_dir,
            data,
            &app_state,
        )
    })
    .await
    .map_err(|e| AppError::Task(format!("ファイル保存処理の実行に失敗しました: {e}")))?
}

/// ネイティブダイアログで `.mchrn` ファイルを複数選択して読み込む
#[tauri::command]
pub(crate) async fn open_mchrn_files_dialog(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    default_dir: Option<String>,
) -> AppResult<Vec<RawFileResult>> {
    let document_dir = app.path().document_dir().ok();
    let app_state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mchrn_file::pick_and_read_files(default_dir, document_dir, &app_state)
    })
    .await
    .map_err(|e| AppError::Task(format!("ファイル選択処理の実行に失敗しました: {e}")))
}

/// 指定されたファイルパス配列から `.mchrn` / `.zip` ファイルを読み込む（移動・削除されたパスも検出）
#[tauri::command]
pub(crate) async fn read_mchrn_files_by_paths(
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
) -> AppResult<StartupLoadResult> {
    let app_state = state.inner().clone();
    Ok(tauri::async_runtime::spawn_blocking(move || {
        mchrn_file::read_files_by_paths(paths, &app_state)
    })
    .await
    .unwrap_or(StartupLoadResult {
        loaded: Vec::new(),
        missing: Vec::new(),
    }))
}

/// 許可リスト登録済みのファイルパスへ Raw IPC 経由の `.mchrn` バイナリを直接上書き保存する
#[tauri::command]
pub(crate) async fn write_mchrn_file_direct(
    state: tauri::State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> AppResult<String> {
    let (meta, data): (WriteDirectMeta, Vec<u8>) = extract_framed_request(&request)?;
    let app_state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mchrn_file::write_direct(meta.path, data, &app_state)
    })
    .await
    .map_err(|e| AppError::Task(format!("上書き保存処理の実行に失敗しました: {e}")))?
}

/// 許可リスト登録済みの `.mchrn` ファイルを OS のゴミ箱へ移動する
#[tauri::command]
pub(crate) async fn trash_mchrn_file(
    state: tauri::State<'_, AppState>,
    path: String,
) -> AppResult<()> {
    let app_state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || mchrn_file::trash_file(path, &app_state))
        .await
        .map_err(|e| AppError::Task(format!("ゴミ箱移動処理の実行に失敗しました: {e}")))?
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn parse_framed_bytes_preserves_utf8_japanese_path_and_binary() {
        let meta = r#"{"path":"C:\\Users\\テスト\\町林循環.mchrn"}"#.as_bytes();
        let body = vec![0x50, 0x4b, 0x03, 0x04, 0xff];
        let mut framed = Vec::new();
        framed.extend_from_slice(&(meta.len() as u32).to_le_bytes());
        framed.extend_from_slice(meta);
        framed.extend_from_slice(&body);

        let (parsed_meta, parsed_body): (WriteDirectMeta, Vec<u8>) =
            parse_framed_bytes(&framed).expect("valid framed bytes");
        assert_eq!(parsed_meta.path, r"C:\Users\テスト\町林循環.mchrn");
        assert_eq!(parsed_body, body);
    }
}
