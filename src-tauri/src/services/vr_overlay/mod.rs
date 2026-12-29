//! Machirun Driver 向け `SteamVR` / `OpenVR` オーバーレイ統合サービス。
//!
//! `toolkit-vr` の `VrOverlayManager::start_passive` による単一ワーカー受動接続と
//! `OverlayUiConfig` サニタイズ適用を用い、ロック外でのスレッド停止および PNG プレビュー描画によって
//! デッドロック・UI フリーズを防止する。

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};
use toolkit_vr::{
    OverlayConfig, OverlayEvent, OverlayRuntimeStatus, PanelSpec, VrOverlayHandle, VrOverlayManager,
};

mod panel;
mod types;
pub use panel::*;
pub use types::*;

/// VR オーバーレイのボタン押下アクションをフロントエンドへ通知するイベント名
pub const EVENT_VR_OVERLAY_ACTION: &str = "machirun://vr-overlay-action";

/// VR オーバーレイのランタイム状態変化時に送出するイベント名
pub const EVENT_VR_OVERLAY_STATUS: &str = "machirun://vr-overlay-status";

/// VR 側タッチ操作（装着位置・共存モード切替等）で設定が変わった際に送出するイベント名
pub const EVENT_VR_OVERLAY_CONFIG_CHANGED: &str = "machirun://vr-overlay-config-changed";

/// VR オーバーレイ操作中にエラーが発生した際に送出するイベント名
pub const EVENT_VR_OVERLAY_ERROR: &str = "machirun://vr-overlay-error";

/// VR パネルボタン ID：ドア開け
pub const BTN_DOOR_OPEN: &str = "door_open";

/// VR パネルボタン ID：ドア閉め
pub const BTN_DOOR_CLOSE: &str = "door_close";

/// VR パネルボタン ID：次へ進む
pub const BTN_STEP_NEXT: &str = "step_next";

/// VR パネルボタン ID：前の停留所へ戻る
pub const BTN_STEP_PREV: &str = "step_prev";

/// VR パネルボタン ID：プリセット切替
pub const BTN_CYCLE_PRESET: &str = "cycle_preset";

/// ワーカースレッドからの `StatusChanged` コールバックで `service()` ロックを取らないための状態フラグ
static DESIRED_RUNNING: AtomicBool = AtomicBool::new(false);

/// グローバルに保持する VR オーバーレイ管理状態
struct VrOverlayService {
    config: OverlayConfig,
    panel_state: DriverVrPanelState,
    /// Raw RGBA IPC 経由で受信した最新ミニマップ画像
    raw_minimap: Option<RawMiniMapFrame>,
    /// ミニマップ画像の単調増加世代番号
    minimap_generation: u64,
    /// 直近で `handle.update_panel` へ送信済みのパネル署名
    last_sent_signature: Option<PanelSendSignature>,
    /// `start_passive` で起動した単一ワーカーハンドル
    handle: Option<Arc<VrOverlayHandle>>,
}

impl VrOverlayService {
    fn new() -> Self {
        Self {
            config: OverlayConfig::default(),
            panel_state: DriverVrPanelState::default(),
            raw_minimap: None,
            minimap_generation: 0,
            last_sent_signature: None,
            handle: None,
        }
    }

    fn status(&self) -> OverlayRuntimeStatus {
        if let Some(handle) = &self.handle {
            return handle.status();
        }
        if DESIRED_RUNNING.load(Ordering::Acquire) {
            OverlayRuntimeStatus::waiting(&self.config)
        } else {
            OverlayRuntimeStatus::stopped(&self.config)
        }
    }

    fn take_handle(&mut self) -> Option<Arc<VrOverlayHandle>> {
        self.last_sent_signature = None;
        self.handle.take()
    }

    fn next_minimap_generation(&mut self) -> u64 {
        let next = self.minimap_generation.wrapping_add(1);
        self.minimap_generation = if next == 0 { 1 } else { next };
        self.minimap_generation
    }

    /// 現在のパネル状態・ミニマップ世代番号の署名が直近送信分から変わった場合のみ送信対象を返す
    fn build_panel_update_if_changed(&self) -> Option<(PanelSendSignature, PanelSpec)> {
        let sig = compute_panel_send_signature(
            &self.panel_state,
            self.config.placement,
            self.raw_minimap.as_ref(),
        );
        if self.last_sent_signature.as_ref() == Some(&sig) {
            return None;
        }
        let spec = build_panel_for_with_image(
            &self.panel_state,
            self.config.placement,
            self.raw_minimap.as_ref(),
        );
        Some((sig, spec))
    }

    /// パネル状態を更新し、署名に変化がある場合のみ新しい `(署名, PanelSpec)` を返す
    fn apply_panel_state(
        &mut self,
        panel: DriverVrPanelState,
    ) -> Option<(PanelSendSignature, PanelSpec)> {
        self.panel_state = panel;
        self.build_panel_update_if_changed()
    }

    /// Raw RGBA ミニマップフレームを反映して世代番号を更新し、署名変化がある場合のみ送信対象を返す
    fn apply_minimap_raw(
        &mut self,
        parsed: ParsedMiniMapRaw,
    ) -> (u64, Option<(PanelSendSignature, PanelSpec)>) {
        match parsed {
            ParsedMiniMapRaw::Clear => {
                if self.raw_minimap.is_none() {
                    return (self.minimap_generation, None);
                }
                self.raw_minimap = None;
                let generation = self.next_minimap_generation();
                (generation, self.build_panel_update_if_changed())
            }
            ParsedMiniMapRaw::Frame {
                width,
                height,
                rgba,
            } => {
                let generation = self.next_minimap_generation();
                self.raw_minimap = Some(RawMiniMapFrame {
                    width,
                    height,
                    rgba,
                    generation,
                });
                (generation, self.build_panel_update_if_changed())
            }
        }
    }

    fn flush_panel_if_running(&mut self, update: Option<(PanelSendSignature, PanelSpec)>) {
        let Some((sig, spec)) = update else {
            return;
        };
        if let Some(handle) = &self.handle
            && handle.update_panel(spec).is_ok()
        {
            self.last_sent_signature = Some(sig);
        }
    }
}

static VR_OVERLAY_SERVICE: OnceLock<Mutex<VrOverlayService>> = OnceLock::new();

fn service() -> &'static Mutex<VrOverlayService> {
    VR_OVERLAY_SERVICE.get_or_init(|| Mutex::new(VrOverlayService::new()))
}

fn lock_service() -> Result<std::sync::MutexGuard<'static, VrOverlayService>, String> {
    service()
        .lock()
        .map_err(|_| "VR オーバーレイ状態のロック取得に失敗しました".to_string())
}

/// PNG バイト列をフロントエンド `<img>` で直接表示できる Data URL へ変換する
fn encode_png_data_url(png_bytes: &[u8]) -> String {
    format!(
        "data:image/png;base64,{}",
        BASE64_STANDARD.encode(png_bytes)
    )
}

/// 停止要求時に `service()` ロック外でハンドルを解放する
fn stop_handle_outside_lock(handle: Option<Arc<VrOverlayHandle>>) {
    if let Some(h) = handle {
        h.stop();
    }
}

/// アプリ終了時・アップデート適用前に VR オーバーレイを確実に停止する
pub fn stop_internal() {
    DESIRED_RUNNING.store(false, Ordering::Release);
    let handle = service()
        .lock()
        .ok()
        .and_then(|mut guard| guard.take_handle());
    stop_handle_outside_lock(handle);
}

/// `toolkit-vr` ワーカースレッドからのイベントをフロントエンドへ安全に中継する
fn handle_overlay_event(app: &AppHandle, event: OverlayEvent) {
    match event {
        OverlayEvent::StatusChanged(status) => {
            // ロック順序逆転によるデッドロックを防ぐため AtomicBool のみを参照する
            if DESIRED_RUNNING.load(Ordering::Acquire) {
                let _ = app.emit(EVENT_VR_OVERLAY_STATUS, status);
            }
        }
        OverlayEvent::MountPresetChanged { preset } => {
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(mut guard) = service().lock() {
                    guard.config.mount_preset = preset;
                    let ui_cfg = guard.config.to_ui_config();
                    drop(guard);
                    let _ = app_clone.emit(EVENT_VR_OVERLAY_CONFIG_CHANGED, ui_cfg);
                }
            });
        }
        OverlayEvent::CoexistenceModeChanged { mode } => {
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(mut guard) = service().lock() {
                    guard.config.coexistence_mode = mode;
                    let ui_cfg = guard.config.to_ui_config();
                    drop(guard);
                    let _ = app_clone.emit(EVENT_VR_OVERLAY_CONFIG_CHANGED, ui_cfg);
                }
            });
        }
        OverlayEvent::ActivePeerChanged { .. } => {}
        OverlayEvent::ButtonPressed { button_id } => {
            if let Err(err) = app.emit(EVENT_VR_OVERLAY_ACTION, button_id) {
                let _ = app.emit(EVENT_VR_OVERLAY_ERROR, err.to_string());
            }
        }
    }
}

/// `SteamVR` オーバーレイを受動接続モードで開始する（`SteamVR` 未起動時は `toolkit-vr` 側で自動待機）
pub fn start_vr_overlay(
    app: AppHandle,
    config: VrOverlayConfigPayload,
) -> Result<OverlayRuntimeStatus, String> {
    DESIRED_RUNNING.store(true, Ordering::Release);

    let (prev_handle, start_cfg, spec, initial_sig) = {
        let mut guard = lock_service()?;
        let prev = guard.take_handle();
        config.apply_to(&mut guard.config);
        guard.config.passive_connect = true;
        let start_cfg = guard.config.clone();
        let sig = compute_panel_send_signature(
            &guard.panel_state,
            start_cfg.placement,
            guard.raw_minimap.as_ref(),
        );
        let spec = build_panel_for_with_image(
            &guard.panel_state,
            start_cfg.placement,
            guard.raw_minimap.as_ref(),
        );
        (prev, start_cfg, spec, sig)
    };

    // ロック解放後に旧ハンドル停止・新ハンドル起動を行う
    stop_handle_outside_lock(prev_handle);

    let identity = driver_identity();
    let app_for_cb = app.clone();
    let started = match VrOverlayManager::start_passive(identity, spec, start_cfg, move |event| {
        handle_overlay_event(&app_for_cb, event);
    }) {
        Ok(h) => Arc::new(h),
        Err(err) => {
            DESIRED_RUNNING.store(false, Ordering::Release);
            return Err(err.to_string());
        }
    };

    let (status, superseded) = {
        let mut guard = lock_service()?;
        if DESIRED_RUNNING.load(Ordering::Acquire) {
            let prev = guard.handle.replace(Arc::clone(&started));
            guard.last_sent_signature = Some(initial_sig);
            // 起動中に最新設定変更が届いていた場合は即座に再反映する
            let latest_cfg = guard.config.clone();
            let _ = started.update_config(latest_cfg);
            (started.status(), prev)
        } else {
            (guard.status(), Some(started))
        }
    };
    stop_handle_outside_lock(superseded);

    let _ = app.emit(EVENT_VR_OVERLAY_STATUS, status.clone());
    Ok(status)
}

/// 稼働中または待機中の VR オーバーレイを停止する
pub fn stop_vr_overlay(app: AppHandle) -> Result<OverlayRuntimeStatus, String> {
    DESIRED_RUNNING.store(false, Ordering::Release);
    let prev_handle = {
        let mut guard = lock_service()?;
        guard.take_handle()
    };
    stop_handle_outside_lock(prev_handle);

    let status = lock_service()?.status();
    let _ = app.emit(EVENT_VR_OVERLAY_STATUS, status.clone());
    Ok(status)
}

/// VR オーバーレイの動作設定を更新する（稼働中は即時反映）
pub fn update_vr_overlay_config(
    config: VrOverlayConfigPayload,
) -> Result<OverlayRuntimeStatus, String> {
    let (handle, toolkit_config, fallback_status) = {
        let mut guard = lock_service()?;
        config.apply_to(&mut guard.config);
        let panel_update = guard.build_panel_update_if_changed();
        guard.flush_panel_if_running(panel_update);
        (guard.handle.clone(), guard.config.clone(), guard.status())
    };
    if let Some(h) = handle {
        h.update_config(toolkit_config).map_err(|e| e.to_string())?;
        return Ok(h.status());
    }
    Ok(fallback_status)
}

/// 車載器の最新状態を VR パネルへ同期する（署名未変更時は `update_panel` 転送をスキップ）
pub fn sync_vr_overlay_panel(panel: DriverVrPanelState) -> Result<(), String> {
    let mut guard = lock_service()?;
    let update = guard.apply_panel_state(panel);
    guard.flush_panel_if_running(update);
    Ok(())
}

/// Raw RGBA バイナリフレームを受信・検証し、VR パネルのミニマップ画像を更新する
pub fn update_vr_overlay_minimap_raw(bytes: &[u8]) -> Result<u64, String> {
    let parsed = parse_minimap_raw_payload(bytes)?;
    let mut guard = lock_service()?;
    let (generation, update) = guard.apply_minimap_raw(parsed);
    guard.flush_panel_if_running(update);
    Ok(generation)
}

/// 現在の VR オーバーレイ稼働状態を取得する
pub fn get_vr_overlay_status() -> Result<OverlayRuntimeStatus, String> {
    let (handle, fallback_status) = {
        let guard = lock_service()?;
        (
            guard.handle.clone(),
            (guard.handle.is_none()).then(|| guard.status()),
        )
    };
    if let Some(h) = handle {
        return Ok(h.status());
    }
    Ok(fallback_status.unwrap_or_else(|| OverlayRuntimeStatus::stopped(&OverlayConfig::default())))
}

/// VR パネルの現在表示をロック外で PNG Data URL としてレンダリングして返す
pub fn render_vr_overlay_preview(config: Option<VrOverlayConfigPayload>) -> Result<String, String> {
    let (running_handle, static_input) = {
        let guard = lock_service()?;
        if config.is_none()
            && let Some(handle) = guard.handle.clone()
        {
            (Some(handle), None)
        } else {
            let mut cfg = guard.config.clone();
            if let Some(override_payload) = config {
                override_payload.apply_to(&mut cfg);
            }
            let spec = build_panel_for_with_image(
                &guard.panel_state,
                cfg.placement,
                guard.raw_minimap.as_ref(),
            );
            (None, Some((spec, cfg)))
        }
    };

    // ロック解放後にプレビュー PNG を生成し、2 秒待ち合いによるデッドロックを防止する
    let png_bytes = if let Some(handle) = running_handle {
        handle.render_preview_png().map_err(|e| e.to_string())?
    } else if let Some((spec, cfg)) = static_input {
        VrOverlayManager::render_static_preview(&spec, &cfg).map_err(|e| e.to_string())?
    } else {
        return Err("プレビュー描画対象を取得できませんでした".to_string());
    };
    Ok(encode_png_data_url(&png_bytes))
}

/// 同一手に競合する他アプリとのアクティブタブを切り替える
pub fn switch_vr_overlay_peer(target_app_id: String) -> Result<(), String> {
    let handle = {
        let guard = lock_service()?;
        guard.handle.clone()
    };
    let Some(h) = handle else {
        return Err("VR オーバーレイが起動していません".to_string());
    };
    h.switch_active_peer(target_app_id)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests;
