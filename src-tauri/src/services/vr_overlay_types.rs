//! Machirun Driver VR オーバーレイ DTO・変換ヘルパー・SteamVR 起動検出。

use serde::{Deserialize, Serialize};
use toolkit_vr::OverlayConfig;

/// SteamVR のコアプロセス (`vrserver.exe` / `vrserver`) が稼働中かを受動検出する
#[cfg(target_os = "windows")]
pub(crate) fn is_steamvr_server_running() -> bool {
    const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
    const INVALID_HANDLE_VALUE: *mut core::ffi::c_void = (-1isize) as *mut core::ffi::c_void;
    const MAX_PATH: usize = 260;

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; MAX_PATH],
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut core::ffi::c_void;
        fn Process32FirstW(h_snapshot: *mut core::ffi::c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(h_snapshot: *mut core::ffi::c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn CloseHandle(h_object: *mut core::ffi::c_void) -> i32;
    }

    // SAFETY: Win32 Toolhelp32 API へ正しい構造体サイズを設定したバッファを渡し、取得したハンドルを必ず閉じる。
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot.is_null() || snapshot == INVALID_HANDLE_VALUE {
            return false;
        }

        let mut entry = ProcessEntry32W {
            dw_size: std::mem::size_of::<ProcessEntry32W>() as u32,
            cnt_usage: 0,
            th32_process_id: 0,
            th32_default_heap_id: 0,
            th32_module_id: 0,
            cnt_threads: 0,
            th32_parent_process_id: 0,
            pc_pri_class_base: 0,
            dw_flags: 0,
            sz_exe_file: [0u16; MAX_PATH],
        };

        let mut found = false;
        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                let nul_pos = entry
                    .sz_exe_file
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(MAX_PATH);
                let name = String::from_utf16_lossy(&entry.sz_exe_file[..nul_pos]);
                if name.eq_ignore_ascii_case("vrserver.exe") {
                    found = true;
                    break;
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }

        let _ = CloseHandle(snapshot);
        found
    }
}

/// SteamVR のコアプロセス (`vrserver`) が稼働中か `/proc` から受動検出する
#[cfg(target_os = "linux")]
pub(crate) fn is_steamvr_server_running() -> bool {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return false;
    };
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let Some(pid_str) = file_name.to_str() else {
            continue;
        };
        if !pid_str.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        if let Ok(comm) = std::fs::read_to_string(entry.path().join("comm"))
            && comm.trim() == "vrserver"
        {
            return true;
        }
    }
    false
}

/// 非対応プラットフォームでは常に SteamVR 未起動として扱う
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
pub(crate) fn is_steamvr_server_running() -> bool {
    false
}

fn default_auto_evade_external() -> bool {
    true
}

fn default_evade_sort_order_boost() -> u32 {
    200
}

/// 反対側コントローラで指してトリガーで押す操作の判定パラメータ
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VrTouchConfig {
    pub ray_max_distance_m: f32,
    pub debounce_ms: u64,
    pub haptic_pulse_us: u16,
    #[serde(alias = "fingertipOffsetM")]
    pub pointer_offset_m: [f32; 3],
}

impl Default for VrTouchConfig {
    fn default() -> Self {
        Self {
            ray_max_distance_m: 0.60,
            debounce_ms: 350,
            haptic_pulse_us: 1800,
            pointer_offset_m: [0.0, 0.0, -0.055],
        }
    }
}

/// フロントエンドから受け取る VR オーバーレイ動作設定ペイロード
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VrOverlayConfigPayload {
    pub touch: VrTouchConfig,
    #[serde(default = "default_auto_evade_external")]
    pub auto_evade_external: bool,
    #[serde(default = "default_evade_sort_order_boost")]
    pub evade_sort_order_boost: u32,
    #[serde(default)]
    pub diagnostics_enabled: bool,
    #[serde(default)]
    pub diagnostics_log_path: Option<String>,
    #[serde(flatten)]
    pub rest: serde_json::Map<String, serde_json::Value>,
}

impl VrOverlayConfigPayload {
    /// `toolkit-vr` の `OverlayConfig` へ変換する
    pub fn to_toolkit_config(&self) -> Result<OverlayConfig, String> {
        let value = serde_json::to_value(self)
            .map_err(|e| format!("VR オーバーレイ設定の変換に失敗しました: {e}"))?;
        serde_json::from_value(value).map_err(|e| format!("VR オーバーレイ設定が不正です: {e}"))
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
