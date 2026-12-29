//! ループバック OSC 受信（`OSCQuery` 動的ポート・共有リレー）およびテレメトリ単一送信調停の Tauri コマンド窓口。

use crate::error::AppResult;
use crate::services::osc_pose::{
    self, OscBindMode, OscConfig, OscPoseStatus, TelemetryOwnershipStatus,
};
use tauri::AppHandle;

/// ループバック限定 OSC `/usercamera/Pose` 受信（`OSCQuery` 自動割当または共有リレー）を開始する
#[tauri::command]
pub(crate) async fn start_osc_pose_listener(
    app: AppHandle,
    port: Option<u16>,
    bind_mode: Option<OscBindMode>,
    host: Option<String>,
) -> AppResult<OscPoseStatus> {
    osc_pose::start_listener(app, port, bind_mode, host)
        .await
        .map_err(Into::into)
}

/// ループバック限定 OSC 受信・共有リレーを停止し、テレメトリオーナー権を解放する
#[tauri::command]
pub(crate) async fn stop_osc_pose_listener(app: AppHandle) -> OscPoseStatus {
    osc_pose::stop_listener_async(Some(&app)).await
}

/// 現在の OSC 受信・リレー状態を取得する
#[tauri::command]
pub(crate) fn get_osc_pose_status() -> OscPoseStatus {
    osc_pose::get_status()
}

/// Machirun アプリ間で共有する OSC 接続設定を取得する
#[tauri::command]
pub(crate) fn get_shared_osc_config() -> OscConfig {
    osc_pose::get_shared_osc_config()
}

/// Machirun アプリ間で共有する OSC 接続設定を検証・保存する
#[tauri::command]
pub(crate) async fn save_shared_osc_config(config: OscConfig) -> AppResult<OscConfig> {
    tokio::task::spawn_blocking(move || osc_pose::save_shared_osc_config(config))
        .await
        .map_err(|err| format!("共有 OSC 設定保存タスクに失敗しました: {err}"))?
        .map_err(Into::into)
}

/// プロセス間の匿名テレメトリ単一送信オーナー権を同期する
#[tauri::command]
pub(crate) fn sync_telemetry_ownership(opted_in: bool) -> TelemetryOwnershipStatus {
    osc_pose::sync_telemetry_ownership(opted_in)
}
