//! LCD RGBA フレーム同期および放送音声供給の Tauri コマンド窓口
use crate::error::{AppError, AppResult};
use crate::models::lcd::AudioDispatchPayload;
use crate::services::lcd_sync;

/// フロントエンド Canvas が生成した 1280×720 RGBA バイト列を Raw IPC 経由で受け取り、
/// 配信フレームバッファ (`CURRENT_FRAME`) をアトミックに差し替える
#[tauri::command]
pub(crate) fn push_lcd_frame(request: tauri::ipc::Request<'_>) -> AppResult<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::from(
            "LCD フレーム同期には Raw バイナリペイロードが必要です".to_string(),
        ));
    };
    lcd_sync::push_lcd_frame(bytes).map_err(AppError::from)
}

/// 放送音声トリガーを Rust 側（RTMP 配信・マイク割り込み共通 PCM 供給）へ送出する
#[tauri::command]
pub(crate) fn dispatch_broadcast_audio(payload: AudioDispatchPayload) {
    lcd_sync::dispatch_broadcast_audio(payload);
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
