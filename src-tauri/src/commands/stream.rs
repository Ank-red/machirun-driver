//! 直接 RTMP 配信の Tauri コマンド窓口
use crate::error::{AppError, AppResult};
use crate::services::stream::{self, StreamStatus};

/// RTMP直接配信を開始する
#[tauri::command]
pub(crate) async fn start_rtmp_stream(rtmp_url: String) -> AppResult<StreamStatus> {
    let status =
        tauri::async_runtime::spawn_blocking(move || stream::start_stream_internal(rtmp_url))
            .await
            .map_err(|e| AppError::Task(format!("配信開始処理の実行に失敗しました: {e}")))??;
    Ok(status)
}

/// RTMP直接配信を停止する
#[tauri::command]
pub(crate) async fn stop_rtmp_stream() -> StreamStatus {
    tauri::async_runtime::spawn_blocking(stream::stop_stream_internal)
        .await
        .unwrap_or_default()
}

/// 現在のRTMP直接配信ステータスを取得する
#[tauri::command]
pub(crate) async fn get_stream_status() -> StreamStatus {
    tauri::async_runtime::spawn_blocking(stream::get_stream_status_internal)
        .await
        .unwrap_or_default()
}
