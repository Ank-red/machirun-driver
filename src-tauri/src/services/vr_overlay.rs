//! Machirun Driver 向け SteamVR / OpenVR 腕時計型オーバーレイ統合モジュール。
//!
//! 独立クレート `toolkit-vr` を用いて、車載器のステップ進行・戻る・停留所スキップ・
//! プリセット切替を VR 手首パネルから操作できるようにし、
//! フロントエンド向けのライブ PNG プレビュー描画および安全なライフサイクル停止を担う。

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, OnceLock, mpsc};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use toolkit_vr::{
    OverlayConfig, OverlayEvent, OverlayRuntimeStatus, PanelSpec, VrOverlayHandle, VrOverlayManager,
};

/// SteamVR プロセス (`vrserver`) の存在をポーリング監視する間隔
const STEAMVR_WATCH_INTERVAL: Duration = Duration::from_millis(1500);

/// SteamVR のコアプロセス (`vrserver.exe` / `vrserver`) が稼働中かを受動検出する
///
/// OpenVR の `VR_InitInternal(VRApplication_Overlay)` は SteamVR 未起動時に強制起動してしまうため、
/// 事前に OS プロセス一覧のみを確認し、デスクトップ利用中に SteamVR を起動させない。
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

/// 外部オーバーレイ自動退避の既定有効フラグ
fn default_auto_evade_external() -> bool {
    true
}

/// 外部オーバーレイ自動退避時の描画優先度ブースト既定値
fn default_evade_sort_order_boost() -> u32 {
    200
}

/// 反対側コントローラで指してトリガーで押す操作の判定パラメータ（TS 側 `VrTouchConfig` と 1:1 対応）
///
/// 旧版の押し込み距離系フィールド（`hoverDepthM` 等）は読み込み時に無視し、
/// 旧名 `fingertipOffsetM` は `pointerOffsetM` として引き継ぐ。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VrTouchConfig {
    /// コントローラ先端からパネルまでの光線が届く最大距離 [m]
    pub ray_max_distance_m: f32,
    /// 連続押下を防ぐデバウンス時間 [ms]
    pub debounce_ms: u64,
    /// 押下時のコントローラ振動パルス時間 [us]
    pub haptic_pulse_us: u16,
    /// 反対側コントローラ基準の光線起点オフセット [m] (X, Y, Z)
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
///
/// `toolkit-vr` のタグ更新前後双方との後方互換を保つため、`touch` を `VrTouchConfig` で
/// 明示検証・既定値補完した上で残余フィールドを透過変換する。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VrOverlayConfigPayload {
    /// 指してトリガーで押す操作の判定設定
    pub touch: VrTouchConfig,
    /// 外部オーバーレイ競合検知時に左前腕へ自動退避するか（既定 `true`）
    #[serde(default = "default_auto_evade_external")]
    pub auto_evade_external: bool,
    /// 外部競合・自動退避時に `sortOrder` へ加算する描画優先度ブースト値（既定 `200`）
    #[serde(default = "default_evade_sort_order_boost")]
    pub evade_sort_order_boost: u32,
    /// 実機デバッグ診断モードを有効化するか（既定 `false`）
    #[serde(default)]
    pub diagnostics_enabled: bool,
    /// 実機デバッグ診断ログの出力先ファイルパス
    #[serde(default)]
    pub diagnostics_log_path: Option<String>,
    /// その他 `OverlayConfig` フィールド群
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
    /// 現在アクティブなプリセット名
    pub preset_name: String,
    /// 現在選択中の停留所名
    pub stop_name: String,
    /// 現在の停留所インデックス（0始まり）
    pub stop_index: usize,
    /// 対象便の総停留所数
    pub total_stops: usize,
    /// 現在のアクションステップインデックス（-1 は運行準備中）
    pub action_index: i32,
    /// 総アクションステップ数
    pub total_actions: usize,
    /// 現在のステップラベル
    pub current_step_label: String,
    /// 次のステップラベル
    pub next_step_label: String,
    /// 停留所スキップ先の停留所名
    pub next_skip_stop_name: String,
    /// 次へ進むボタンが操作可能か
    pub can_advance: bool,
    /// 前へ戻るボタンが操作可能か
    pub can_retreat: bool,
    /// 停留所スキップボタンが操作可能か
    pub can_skip_stop: bool,
    /// プリセット切替ボタンが操作可能か
    pub can_cycle_preset: bool,
    /// ドア開閉モードが有効か（true: 開け/閉め/次、false: 次のみ）
    #[serde(default)]
    pub door_operation_enabled: bool,
    /// ドア開けボタンが操作可能か
    #[serde(default)]
    pub can_door_open: bool,
    /// ドア閉めボタンが操作可能か
    #[serde(default)]
    pub can_door_close: bool,
    /// 現在ドアが開扉中か
    #[serde(default)]
    pub is_door_open: bool,
    /// 次へボタンの表示ラベル（例: "市民病院前 ▶" / "開始 ▶" / "終点"）
    #[serde(default)]
    pub primary_next_label: String,
    /// 次へボタンが操作可能か
    #[serde(default)]
    pub can_primary_next: bool,
    /// 未保存の変更が存在するか
    pub is_dirty: bool,
    /// RTMP 直接配信が稼働中か
    pub is_streaming: bool,
    /// マイク割り込み放送が有効か
    pub is_mic_active: bool,
    /// マイク割り込み放送がターゲットへ接続済みか
    pub is_mic_connected: bool,
    /// 読み込み済みプリセット数
    pub loaded_preset_count: usize,
    /// 現在車載器ビューを表示中か
    pub in_driver_view: bool,
    /// 現在の停留所の到着予定時刻（ダイヤ記載どおりの文字列、無い場合は空文字）
    #[serde(default)]
    pub scheduled_arrival: String,
    /// 現在の停留所の発車予定時刻（ダイヤ記載どおりの文字列、無い場合は空文字）
    #[serde(default)]
    pub scheduled_departure: String,
    /// 現在時刻（`HH:MM`、無い場合は空文字）
    #[serde(default)]
    pub current_time: String,
    /// 次案内・経路進捗の 1 行テキスト（未設定時は空文字）
    #[serde(default)]
    pub next_guidance_text: String,
    /// パネル内に埋め込むミニマップ PNG（DataURL 接頭辞なしの純粋 Base64、未設定時は None）
    #[serde(default)]
    pub map_png_base64: Option<String>,
    /// ミニマップ上部に重ねる案内キャプション（未設定時は None）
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

#[path = "vr_overlay_panel.rs"]
mod panel;
pub use panel::*;

/// SteamVR 起動・終了を受動監視するバックグラウンドウォッチャー
struct VrOverlayWatcher {
    stop_tx: mpsc::Sender<()>,
    join_handle: Option<thread::JoinHandle<()>>,
}

impl VrOverlayWatcher {
    /// 監視スレッドへ停止を通知して安全に終了を待機する（ロック外で呼ぶこと）
    fn stop(mut self) {
        let _ = self.stop_tx.send(());
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

/// グローバルに保持する VR オーバーレイ管理状態
struct VrOverlayService {
    config: OverlayConfig,
    touch_config: VrTouchConfig,
    panel_state: DriverVrPanelState,
    /// Raw RGBA IPC 経由で受信した最新ミニマップ画像
    raw_minimap: Option<RawMiniMapFrame>,
    /// ミニマップ画像の単調増加世代番号
    minimap_generation: u64,
    /// 直近で `handle.update_panel` へ送信済みのパネル署名
    last_sent_signature: Option<PanelSendSignature>,
    /// ユーザーが VR オーバーレイを ON にしているか（SteamVR 起動待ち含む）
    desired_running: bool,
    /// SteamVR 稼働中のみ保持する OpenVR オーバーレイハンドル
    handle: Option<VrOverlayHandle>,
    /// SteamVR 稼働状態を受動監視するウォッチャー
    watcher: Option<VrOverlayWatcher>,
}

impl VrOverlayService {
    fn new() -> Self {
        Self {
            config: OverlayConfig::default(),
            touch_config: VrTouchConfig::default(),
            panel_state: DriverVrPanelState::default(),
            raw_minimap: None,
            minimap_generation: 0,
            last_sent_signature: None,
            desired_running: false,
            handle: None,
            watcher: None,
        }
    }

    fn status(&self) -> OverlayRuntimeStatus {
        if let Some(handle) = &self.handle {
            return handle.status();
        }
        if self.desired_running {
            return OverlayRuntimeStatus {
                running: true,
                steamvr_connected: false,
                backend_name: "OpenVR (SteamVR 起動待ち)".to_string(),
                visible: false,
                is_active_peer: false,
                active_peer_id: None,
                peers: Vec::new(),
                external_conflicts: Vec::new(),
                hovered_button_id: None,
                mount_preset: self.config.mount_preset,
                effective_mount_preset: self.config.mount_preset,
                auto_evaded: false,
                coexistence_mode: self.config.coexistence_mode,
                diagnostics_summary: None,
                last_error: Some(
                    "SteamVR が起動すると自動で接続します（強制起動は行いません）".to_string(),
                ),
            };
        }
        OverlayRuntimeStatus {
            running: false,
            steamvr_connected: false,
            backend_name: "OpenVR (停止中)".to_string(),
            visible: false,
            is_active_peer: false,
            active_peer_id: None,
            peers: Vec::new(),
            external_conflicts: Vec::new(),
            hovered_button_id: None,
            mount_preset: self.config.mount_preset,
            effective_mount_preset: self.config.mount_preset,
            auto_evaded: false,
            coexistence_mode: self.config.coexistence_mode,
            diagnostics_summary: None,
            last_error: None,
        }
    }

    fn take_handle(&mut self) -> Option<VrOverlayHandle> {
        self.last_sent_signature = None;
        self.handle.take()
    }

    fn take_session(&mut self) -> (Option<VrOverlayWatcher>, Option<VrOverlayHandle>) {
        self.desired_running = false;
        self.last_sent_signature = None;
        (self.watcher.take(), self.handle.take())
    }

    fn config_event_payload(&self) -> serde_json::Value {
        let mut val = serde_json::to_value(&self.config).unwrap_or(serde_json::Value::Null);
        if let serde_json::Value::Object(ref mut map) = val
            && let Ok(touch_val) = serde_json::to_value(self.touch_config)
        {
            map.insert("touch".to_string(), touch_val);
        }
        val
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

    fn render_preview_png(
        &self,
        config_override: Option<OverlayConfig>,
    ) -> Result<Vec<u8>, String> {
        if config_override.is_none()
            && let Some(handle) = &self.handle
        {
            return handle.render_preview_png().map_err(|e| e.to_string());
        }
        let cfg = config_override.unwrap_or_else(|| self.config.clone());
        let spec =
            build_panel_for_with_image(&self.panel_state, cfg.placement, self.raw_minimap.as_ref());
        VrOverlayManager::render_static_preview(&spec, &cfg).map_err(|e| e.to_string())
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
    let b64 = BASE64_STANDARD.encode(png_bytes);
    format!("data:image/png;base64,{b64}")
}

/// アプリ終了時・アップデート適用前に VR オーバーレイと SteamVR 監視スレッドを確実に停止する
pub fn stop_internal() {
    let session = service().lock().ok().map(|mut guard| guard.take_session());
    if let Some((watcher, handle)) = session {
        if let Some(w) = watcher {
            w.stop();
        }
        drop(handle);
    }
}

/// `toolkit-vr` ワーカースレッドからのイベントをフロントエンドへ安全に中継する
fn handle_overlay_event(app: &AppHandle, event: OverlayEvent) {
    match event {
        OverlayEvent::StatusChanged(status) => {
            let should_emit = service()
                .lock()
                .ok()
                .is_some_and(|guard| guard.desired_running && guard.handle.is_some());
            if should_emit {
                let _ = app.emit(EVENT_VR_OVERLAY_STATUS, status);
            }
        }
        OverlayEvent::MountPresetChanged { preset } => {
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(mut guard) = service().lock() {
                    guard.config.mount_preset = preset;
                    let cfg = guard.config_event_payload();
                    drop(guard);
                    let _ = app_clone.emit(EVENT_VR_OVERLAY_CONFIG_CHANGED, cfg);
                }
            });
        }
        OverlayEvent::CoexistenceModeChanged { mode } => {
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(mut guard) = service().lock() {
                    guard.config.coexistence_mode = mode;
                    let cfg = guard.config_event_payload();
                    drop(guard);
                    let _ = app_clone.emit(EVENT_VR_OVERLAY_CONFIG_CHANGED, cfg);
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

/// SteamVR が稼働している場合のみ `VrOverlayManager::start` を実行してハンドルを接続する
fn try_attach_openvr_handle(app: &AppHandle) -> Result<Option<OverlayRuntimeStatus>, String> {
    let (cfg, sig, spec) = {
        let guard = lock_service()?;
        if !guard.desired_running || guard.handle.is_some() {
            return Ok(None);
        }
        let sig = compute_panel_send_signature(
            &guard.panel_state,
            guard.config.placement,
            guard.raw_minimap.as_ref(),
        );
        let spec = build_panel_for_with_image(
            &guard.panel_state,
            guard.config.placement,
            guard.raw_minimap.as_ref(),
        );
        (guard.config.clone(), sig, spec)
    };

    let identity = driver_identity();
    let app_for_cb = app.clone();
    let handle = VrOverlayManager::start(identity, spec, cfg, move |event| {
        handle_overlay_event(&app_for_cb, event);
    })
    .map_err(|e| e.to_string())?;

    let mut guard = lock_service()?;
    if !guard.desired_running || guard.handle.is_some() {
        drop(guard);
        drop(handle);
        return Ok(None);
    }
    guard.handle = Some(handle);
    guard.last_sent_signature = Some(sig);
    Ok(Some(guard.status()))
}

/// SteamVR 終了時に `VrOverlayHandle` を解放し、OpenVR による強制再起動を防ぐ
fn detach_openvr_handle_if_needed() -> Option<OverlayRuntimeStatus> {
    let prev = {
        let mut guard = service().lock().ok()?;
        guard.take_handle()?
    };
    drop(prev);
    service().lock().ok().map(|guard| guard.status())
}

/// SteamVR (`vrserver`) の起動・終了を受動監視するウォッチャースレッドを開始する
fn spawn_steamvr_watcher(app: AppHandle) -> VrOverlayWatcher {
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let join_handle = thread::spawn(move || {
        loop {
            match stop_rx.recv_timeout(STEAMVR_WATCH_INTERVAL) {
                Ok(()) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }

            let (desired, attached) = match service().lock() {
                Ok(guard) => (guard.desired_running, guard.handle.is_some()),
                Err(_) => break,
            };
            if !desired {
                break;
            }

            let steamvr_up = is_steamvr_server_running();
            if steamvr_up && !attached {
                match try_attach_openvr_handle(&app) {
                    Ok(Some(status)) => {
                        let _ = app.emit(EVENT_VR_OVERLAY_STATUS, status);
                    }
                    Ok(None) => {}
                    Err(err) => {
                        let _ = app.emit(EVENT_VR_OVERLAY_ERROR, err);
                    }
                }
            } else if !steamvr_up
                && attached
                && let Some(status) = detach_openvr_handle_if_needed()
            {
                let _ = app.emit(EVENT_VR_OVERLAY_STATUS, status);
            }
        }
    });

    VrOverlayWatcher {
        stop_tx,
        join_handle: Some(join_handle),
    }
}

/// SteamVR / OpenVR 腕時計型オーバーレイを開始する
///
/// SteamVR (`vrserver`) が未起動の場合は OpenVR 初期化を行わず受動待機へ入り、
/// SteamVR の起動を検知したタイミングで自動接続する。
pub fn start_vr_overlay(
    app: AppHandle,
    config: VrOverlayConfigPayload,
) -> Result<OverlayRuntimeStatus, String> {
    let touch_config = config.touch;
    let toolkit_config = config.to_toolkit_config()?;

    // 既に稼働中ならロック外で旧ウォッチャーと OpenVR スレッドを安全に終了させる
    let prev_session = {
        let mut guard = lock_service()?;
        guard.take_session()
    };
    if let Some(w) = prev_session.0 {
        w.stop();
    }
    drop(prev_session.1);

    {
        let mut guard = lock_service()?;
        guard.config = toolkit_config;
        guard.touch_config = touch_config;
        guard.desired_running = true;
    }

    if is_steamvr_server_running() {
        try_attach_openvr_handle(&app)?;
    }

    let watcher = spawn_steamvr_watcher(app.clone());
    let status = {
        let mut guard = lock_service()?;
        guard.watcher = Some(watcher);
        guard.status()
    };

    let _ = app.emit(EVENT_VR_OVERLAY_STATUS, status.clone());
    Ok(status)
}

/// 稼働中または待機中の VR オーバーレイを停止する
pub fn stop_vr_overlay(app: AppHandle) -> Result<OverlayRuntimeStatus, String> {
    let prev_session = {
        let mut guard = lock_service()?;
        guard.take_session()
    };
    if let Some(w) = prev_session.0 {
        w.stop();
    }
    drop(prev_session.1);

    let status = lock_service()?.status();
    let _ = app.emit(EVENT_VR_OVERLAY_STATUS, status.clone());
    Ok(status)
}

/// VR オーバーレイの動作設定を更新する（稼働中は即時反映）
pub fn update_vr_overlay_config(
    config: VrOverlayConfigPayload,
) -> Result<OverlayRuntimeStatus, String> {
    let touch_config = config.touch;
    let toolkit_config = config.to_toolkit_config()?;
    let mut guard = lock_service()?;
    let placement_changed = guard.config.placement != toolkit_config.placement;
    guard.touch_config = touch_config;
    guard.config = toolkit_config.clone();
    let mut updated_sig = None;
    if let Some(handle) = &guard.handle {
        // 置き方が変わった場合は、パネルの内容（手首向け / 視界固定向け）も差し替える
        if placement_changed {
            let sig = compute_panel_send_signature(
                &guard.panel_state,
                toolkit_config.placement,
                guard.raw_minimap.as_ref(),
            );
            let spec = build_panel_for_with_image(
                &guard.panel_state,
                toolkit_config.placement,
                guard.raw_minimap.as_ref(),
            );
            handle.update_panel(spec).map_err(|e| e.to_string())?;
            updated_sig = Some(sig);
        }
        handle
            .update_config(toolkit_config)
            .map_err(|e| e.to_string())?;
    }
    if let Some(sig) = updated_sig {
        guard.last_sent_signature = Some(sig);
    }
    Ok(guard.status())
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
    Ok(lock_service()?.status())
}

/// 手首パネルの現在表示を PNG Data URL としてレンダリングして返す
pub fn render_vr_overlay_preview(config: Option<VrOverlayConfigPayload>) -> Result<String, String> {
    let toolkit_override = config.map(|c| c.to_toolkit_config()).transpose()?;
    let png_bytes = lock_service()?.render_preview_png(toolkit_override)?;
    Ok(encode_png_data_url(&png_bytes))
}

/// 同一手に競合する他アプリとのアクティブタブを切り替える
pub fn switch_vr_overlay_peer(target_app_id: String) -> Result<(), String> {
    let guard = lock_service()?;
    let Some(handle) = &guard.handle else {
        return Err("VR オーバーレイが起動していません".to_string());
    };
    handle
        .switch_active_peer(target_app_id)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
#[path = "vr_overlay_tests.rs"]
mod tests;
