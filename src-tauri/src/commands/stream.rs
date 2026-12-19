//! 直接 RTMP 配信の Tauri コマンド窓口
use crate::error::AppResult;
use crate::services::stream::{self, StreamStatus};

/// RTMP直接配信を開始する
#[tauri::command]
pub(crate) fn start_rtmp_stream(rtmp_url: String) -> AppResult<StreamStatus> {
    Ok(stream::start_stream_internal(rtmp_url)?)
}

/// RTMP直接配信を停止する
#[tauri::command]
pub(crate) fn stop_rtmp_stream() -> StreamStatus {
    stream::stop_stream_internal()
}

/// 現在のRTMP直接配信ステータスを取得する
#[tauri::command]
pub(crate) fn get_stream_status() -> StreamStatus {
    stream::get_stream_status_internal()
}
