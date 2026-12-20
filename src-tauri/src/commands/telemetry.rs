//! オプトイン移動ログ収集向けループバック OSC 受信の Tauri コマンド窓口。

use crate::error::AppResult;
use crate::services::osc_pose;
use tauri::AppHandle;

/// ループバック限定 OSC `/usercamera/Pose` 受信を開始する
#[tauri::command]
pub(crate) fn start_osc_pose_listener(app: AppHandle, port: Option<u16>) -> AppResult<()> {
    osc_pose::start_listener(app, port).map_err(Into::into)
}

/// ループバック限定 OSC 受信を停止する
#[tauri::command]
pub(crate) fn stop_osc_pose_listener() {
    osc_pose::stop_internal();
}
