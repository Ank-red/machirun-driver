//! VR オーバーレイ制御・プレビュー描画の Tauri コマンド窓口
use crate::error::{AppError, AppResult};
use crate::services::vr_overlay::{self, DriverVrPanelState, VrOverlayConfigPayload};
use tauri::AppHandle;
use toolkit_vr::OverlayRuntimeStatus;

/// VR 手首オーバーレイを開始する
#[tauri::command]
pub(crate) fn start_vr_overlay(
    app: AppHandle,
    config: VrOverlayConfigPayload,
) -> AppResult<OverlayRuntimeStatus> {
    Ok(vr_overlay::start_vr_overlay(app, config)?)
}

/// VR 手首オーバーレイを停止する
#[tauri::command]
pub(crate) fn stop_vr_overlay(app: AppHandle) -> AppResult<OverlayRuntimeStatus> {
    Ok(vr_overlay::stop_vr_overlay(app)?)
}

/// VR 手首オーバーレイの設定を更新する
#[tauri::command]
pub(crate) fn update_vr_overlay_config(
    config: VrOverlayConfigPayload,
) -> AppResult<OverlayRuntimeStatus> {
    Ok(vr_overlay::update_vr_overlay_config(config)?)
}

/// 運転画面の表示内容を VR 手首パネルへ同期する
#[tauri::command]
pub(crate) fn sync_vr_overlay_panel(panel: DriverVrPanelState) -> AppResult<()> {
    Ok(vr_overlay::sync_vr_overlay_panel(panel)?)
}

/// Raw RGBA ミニマップフレームをバイナリ IPC 経由で受信して VR パネルへ反映する
#[tauri::command]
pub(crate) fn update_vr_overlay_minimap_raw(request: tauri::ipc::Request<'_>) -> AppResult<u64> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::from(
            "VR ミニマップ同期には Raw バイナリペイロードが必要です".to_string(),
        ));
    };
    Ok(vr_overlay::update_vr_overlay_minimap_raw(bytes)?)
}

/// VR 手首オーバーレイの現在の状態を取得する
#[tauri::command]
pub(crate) fn get_vr_overlay_status() -> AppResult<OverlayRuntimeStatus> {
    Ok(vr_overlay::get_vr_overlay_status()?)
}

/// VR 手首パネルのプレビュー画像を生成する
#[tauri::command]
pub(crate) fn render_vr_overlay_preview(
    config: Option<VrOverlayConfigPayload>,
) -> AppResult<String> {
    Ok(vr_overlay::render_vr_overlay_preview(config)?)
}

/// 共存している別アプリの手首パネルへ切り替える
#[tauri::command]
pub(crate) fn switch_vr_overlay_peer(target_app_id: String) -> AppResult<()> {
    Ok(vr_overlay::switch_vr_overlay_peer(target_app_id)?)
}
