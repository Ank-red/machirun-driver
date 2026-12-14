use crate::error::{AppError, AppResult};
use crate::models::lcd::LcdServerState;
use crate::services::lcd_sync;

/// フロントエンドのLCD状態をRust側のメモリへ同期する
#[tauri::command]
pub(crate) fn sync_lcd_to_rust(state: LcdServerState) {
    lcd_sync::sync_state(state);
}

/// 画像バイナリキャッシュを Raw IPC バイナリ経由で差分登録する
#[tauri::command]
pub(crate) fn register_image_blobs(request: tauri::ipc::Request<'_>) -> AppResult<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::from(
            "画像バイナリ同期には Raw バイナリペイロードが必要です".to_string(),
        ));
    };
    let (keep_names, upserts) = lcd_sync::parse_blob_sync_payload(bytes).map_err(AppError::from)?;
    lcd_sync::sync_image_blobs(keep_names, upserts);
    Ok(())
}

/// 音声バイナリキャッシュを Raw IPC バイナリ経由で差分登録する
#[tauri::command]
pub(crate) fn register_audio_blobs(request: tauri::ipc::Request<'_>) -> AppResult<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::from(
            "音声バイナリ同期には Raw バイナリペイロードが必要です".to_string(),
        ));
    };
    let (keep_names, upserts) = lcd_sync::parse_blob_sync_payload(bytes).map_err(AppError::from)?;
    lcd_sync::sync_audio_blobs(keep_names, upserts);
    Ok(())
}

/// RTMP配信およびマイク割り込み双方の放送音声キューと進行中デコードを一括クリアする
#[tauri::command]
pub(crate) fn clear_broadcast_audio() {
    lcd_sync::clear_broadcast_audio();
}
