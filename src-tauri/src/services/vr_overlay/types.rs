//! Machirun Driver VR オーバーレイ設定ペイロードおよびパネル状態 DTO。

use serde::{Deserialize, Serialize};
use std::ops::Deref;
use toolkit_vr::{OverlayConfig, OverlayUiConfig};

/// フロントエンドから受け取る VR オーバーレイ動作設定ペイロード（ローカルファイルパス注入を構造上遮断）
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VrOverlayConfigPayload {
    /// `toolkit-vr` 標準サニタイズ対象の UI・ジェスチャー・配置設定
    #[serde(flatten)]
    pub ui: OverlayUiConfig,
}

impl Deref for VrOverlayConfigPayload {
    type Target = OverlayUiConfig;

    fn deref(&self) -> &Self::Target {
        &self.ui
    }
}

impl From<&OverlayConfig> for VrOverlayConfigPayload {
    fn from(config: &OverlayConfig) -> Self {
        Self {
            ui: config.to_ui_config(),
        }
    }
}

impl VrOverlayConfigPayload {
    /// 既存の `OverlayConfig` へホスト管理パスを保護したまま UI 設定のみをサニタイズ適用する
    pub fn apply_to(&self, target: &mut OverlayConfig) {
        target.apply_ui_config(self.ui.clone());
    }

    /// `toolkit-vr` の `OverlayConfig` へ変換する（単体テスト専用）
    #[cfg(test)]
    #[allow(clippy::unnecessary_wraps)]
    pub fn to_toolkit_config(&self) -> Result<OverlayConfig, String> {
        let mut config = OverlayConfig::default();
        self.apply_to(&mut config);
        Ok(config)
    }
}

/// フロントエンドから同期される車載器パネル表示用の状態スナップショット
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverVrPanelState {
    pub preset_name: String,
    pub stop_name: String,
    pub stop_index: usize,
    pub total_stops: usize,
    pub action_index: i32,
    pub total_actions: usize,
    pub current_step_label: String,
    pub next_step_label: String,
    pub next_skip_stop_name: String,
    pub can_advance: bool,
    pub can_retreat: bool,
    pub can_skip_stop: bool,
    pub can_cycle_preset: bool,
    #[serde(default)]
    pub door_operation_enabled: bool,
    #[serde(default)]
    pub can_door_open: bool,
    #[serde(default)]
    pub can_door_close: bool,
    #[serde(default)]
    pub is_door_open: bool,
    #[serde(default)]
    pub primary_next_label: String,
    #[serde(default)]
    pub can_primary_next: bool,
    pub is_dirty: bool,
    pub is_streaming: bool,
    pub is_mic_active: bool,
    pub is_mic_connected: bool,
    pub loaded_preset_count: usize,
    pub in_driver_view: bool,
    #[serde(default)]
    pub scheduled_arrival: String,
    #[serde(default)]
    pub scheduled_departure: String,
    #[serde(default)]
    pub current_time: String,
    #[serde(default)]
    pub next_guidance_text: String,
    #[serde(default)]
    pub map_png_base64: Option<String>,
    #[serde(default)]
    pub map_caption: Option<String>,
}

impl Default for DriverVrPanelState {
    fn default() -> Self {
        Self {
            preset_name: String::new(),
            stop_name: String::new(),
            stop_index: 0,
            total_stops: 0,
            action_index: -1,
            total_actions: 0,
            current_step_label: String::new(),
            next_step_label: String::new(),
            next_skip_stop_name: String::new(),
            can_advance: false,
            can_retreat: false,
            can_skip_stop: false,
            can_cycle_preset: false,
            door_operation_enabled: false,
            can_door_open: false,
            can_door_close: false,
            is_door_open: false,
            primary_next_label: String::new(),
            can_primary_next: false,
            is_dirty: false,
            is_streaming: false,
            is_mic_active: false,
            is_mic_connected: false,
            loaded_preset_count: 0,
            in_driver_view: true,
            scheduled_arrival: String::new(),
            scheduled_departure: String::new(),
            current_time: String::new(),
            next_guidance_text: String::new(),
            map_png_base64: None,
            map_caption: None,
        }
    }
}
