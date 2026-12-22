//! ループバック OSC 受信・Machirun アプリ間共有リレーの Tauri コマンド窓口。

use crate::error::AppResult;
use crate::services::osc_pose::{self, OscPoseStatus};
use tauri::AppHandle;

/// ループバック限定 OSC `/usercamera/Pose` 受信または共有リレーを開始する
#[tauri::command]
pub(crate) fn start_osc_pose_listener(
    app: AppHandle,
    port: Option<u16>,
) -> AppResult<OscPoseStatus> {
    osc_pose::start_listener(app, port).map_err(Into::into)
}

/// ループバック限定 OSC 受信・共有リレーを停止する
#[tauri::command]
pub(crate) fn stop_osc_pose_listener(app: AppHandle) -> OscPoseStatus {
    osc_pose::stop_listener(Some(&app))
}

/// 現在の OSC 受信・リレー状態を取得する
#[tauri::command]
pub(crate) fn get_osc_pose_status() -> OscPoseStatus {
    osc_pose::get_status()
}
