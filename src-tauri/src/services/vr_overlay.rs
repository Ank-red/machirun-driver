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
    AppIdentity, BadgeTone, ButtonStyle, OverlayButton, OverlayConfig, OverlayEvent,
    OverlayRuntimeStatus, PanelPlacement, PanelSpec, StatusBadge, VrOverlayHandle,
    VrOverlayManager,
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
        }
    }
}

/// Machirun Driver 固有のアプリ識別情報（同一手の他アプリとの競合タブ表示にも使用）
pub fn driver_identity() -> AppIdentity {
    AppIdentity {
        app_id: "machirun-driver".to_string(),
        display_name: "Machirun Driver".to_string(),
        short_label: "Driver".to_string(),
        accent_hex: "#106f10".to_string(),
    }
}

/// 車載器の同期状態から `toolkit-vr` 用の手首パネル定義を構築する
pub fn build_driver_panel(panel: &DriverVrPanelState) -> PanelSpec {
    let subtitle = if panel.preset_name.trim().is_empty() {
        "プリセット未読込".to_string()
    } else {
        panel.preset_name.clone()
    };

    let (progress_value, progress_tone) = if panel.total_stops > 0 {
        let current_no = (panel.stop_index + 1).min(panel.total_stops);
        (
            format!("{current_no} / {}", panel.total_stops),
            BadgeTone::Info,
        )
    } else {
        ("--".to_string(), BadgeTone::Neutral)
    };

    let (stop_value, stop_tone) = if !panel.stop_name.trim().is_empty() {
        (panel.stop_name.clone(), BadgeTone::Success)
    } else {
        ("運行便なし".to_string(), BadgeTone::Neutral)
    };

    let (preset_value, preset_tone) = if panel.preset_name.trim().is_empty() {
        ("未読込".to_string(), BadgeTone::Neutral)
    } else if panel.is_dirty {
        (format!("{}*", panel.preset_name), BadgeTone::Warning)
    } else {
        (panel.preset_name.clone(), BadgeTone::Neutral)
    };

    let (broadcast_value, broadcast_tone) = broadcast_badge(panel);

    let badges = vec![
        StatusBadge {
            label: "停留所".to_string(),
            value: progress_value,
            tone: progress_tone,
        },
        StatusBadge {
            label: "現在".to_string(),
            value: stop_value,
            tone: stop_tone,
        },
        StatusBadge {
            label: "路線".to_string(),
            value: preset_value,
            tone: preset_tone,
        },
        StatusBadge {
            label: "出力".to_string(),
            value: broadcast_value.to_string(),
            tone: broadcast_tone,
        },
    ];

    let buttons = driver_buttons(panel);

    let footer_note = if panel.total_actions == 0 {
        Some("データ未読込".to_string())
    } else if panel.action_index < 0 {
        Some("待機中".to_string())
    } else if panel.door_operation_enabled && panel.is_door_open {
        Some("開扉中".to_string())
    } else {
        None
    };

    PanelSpec {
        title: "Machirun Driver".to_string(),
        subtitle,
        accent_hex: "#106f10".to_string(),
        badges,
        buttons,
        footer_note,
    }
}

/// 置き方に応じた VR パネル定義を構築する（視界固定時は情報欄向けの内容にする）
pub fn build_panel_for(panel: &DriverVrPanelState, placement: PanelPlacement) -> PanelSpec {
    match placement {
        PanelPlacement::Wrist => build_driver_panel(panel),
        PanelPlacement::HeadLocked => build_head_locked_panel(panel),
    }
}

/// 視界固定表示向けのパネル定義を構築する
///
/// 情報欄には停留所名（タイトル）・プリセットと停留所進捗（サブタイトル）・
/// 予定時刻・現在時刻・予定との差・配信状態を表示し、ボタン群は手首パネルと共通にする。
pub fn build_head_locked_panel(panel: &DriverVrPanelState) -> PanelSpec {
    let title = if panel.stop_name.trim().is_empty() {
        "運行便なし".to_string()
    } else {
        panel.stop_name.clone()
    };

    let preset_label = if panel.preset_name.trim().is_empty() {
        "プリセット未読込".to_string()
    } else if panel.is_dirty {
        format!("{}*", panel.preset_name)
    } else {
        panel.preset_name.clone()
    };
    let subtitle = if panel.total_stops > 0 {
        let current_no = (panel.stop_index + 1).min(panel.total_stops);
        format!("{preset_label}  {current_no}/{}", panel.total_stops)
    } else {
        preset_label
    };

    // 発車時刻がある停留所は発車、無い停留所（終点等）は到着を予定時刻とする
    let scheduled = parse_clock_minutes(&panel.scheduled_departure)
        .map(|m| ("発", m))
        .or_else(|| parse_clock_minutes(&panel.scheduled_arrival).map(|m| ("着", m)));
    let now = parse_clock_minutes(&panel.current_time);

    let (scheduled_label, scheduled_value, scheduled_tone) = match scheduled {
        Some((label, m)) => (label, format_clock_minutes(m), BadgeTone::Info),
        None => ("予定", "--".to_string(), BadgeTone::Neutral),
    };
    let (now_value, now_tone) = match now {
        Some(m) => (format_clock_minutes(m), BadgeTone::Neutral),
        None => ("--".to_string(), BadgeTone::Neutral),
    };
    let (diff_value, diff_tone) = match (scheduled, now) {
        (Some((_, sched)), Some(now)) => schedule_diff_badge(now, sched),
        _ => ("--".to_string(), BadgeTone::Neutral),
    };

    let (broadcast_value, broadcast_tone) = broadcast_badge(panel);

    PanelSpec {
        title,
        subtitle,
        accent_hex: "#106f10".to_string(),
        badges: vec![
            StatusBadge {
                label: scheduled_label.to_string(),
                value: scheduled_value,
                tone: scheduled_tone,
            },
            StatusBadge {
                label: "現在".to_string(),
                value: now_value,
                tone: now_tone,
            },
            StatusBadge {
                label: "差".to_string(),
                value: diff_value,
                tone: diff_tone,
            },
            StatusBadge {
                label: "出力".to_string(),
                value: broadcast_value.to_string(),
                tone: broadcast_tone,
            },
        ],
        buttons: driver_buttons(panel),
        footer_note: None,
    }
}

/// 配信・マイク割り込み放送の状態表示（値と色調）を返す
fn broadcast_badge(panel: &DriverVrPanelState) -> (&'static str, BadgeTone) {
    match (
        panel.is_streaming,
        panel.is_mic_active,
        panel.is_mic_connected,
    ) {
        (true, true, _) => ("配信+マイク", BadgeTone::Success),
        (true, false, _) => ("配信中", BadgeTone::Success),
        (false, true, true) => ("マイク", BadgeTone::Success),
        (false, true, false) => ("待機", BadgeTone::Warning),
        (false, false, _) => ("OFF", BadgeTone::Neutral),
    }
}

/// 1 日の分数
const MINUTES_PER_DAY: i32 = 24 * 60;

/// ダイヤの時刻文字列（`H:MM` / `HH:MM` / `HH:MM:SS` / `HMM` / `HHMM` / `HHMMSS`）を
/// 0 時からの分数へ変換する。24 時以降の表記は翌日として 0〜1439 へ丸める。
pub fn parse_clock_minutes(raw: &str) -> Option<i32> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (h, m) = if trimmed.contains(':') {
        let mut parts = trimmed.split(':');
        let h = parts.next()?.trim().parse::<i32>().ok()?;
        let m = parts.next()?.trim().parse::<i32>().ok()?;
        (h, m)
    } else {
        if !trimmed.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let digits = match trimmed.len() {
            3 | 4 => trimmed,
            5 | 6 => &trimmed[..trimmed.len() - 2],
            _ => return None,
        };
        let split = digits.len() - 2;
        (digits[..split].parse().ok()?, digits[split..].parse().ok()?)
    };
    if !(0..48).contains(&h) || !(0..60).contains(&m) {
        return None;
    }
    Some((h * 60 + m).rem_euclid(MINUTES_PER_DAY))
}

/// 0 時からの分数を `HH:MM` 形式へ整形する
pub fn format_clock_minutes(minutes: i32) -> String {
    let m = minutes.rem_euclid(MINUTES_PER_DAY);
    format!("{:02}:{:02}", m / 60, m % 60)
}

/// 現在時刻と予定時刻の差を表示値と色調へ変換する（日付またぎは近い方の差として扱う）
fn schedule_diff_badge(now: i32, scheduled: i32) -> (String, BadgeTone) {
    let mut diff = (now - scheduled).rem_euclid(MINUTES_PER_DAY);
    if diff >= MINUTES_PER_DAY / 2 {
        diff -= MINUTES_PER_DAY;
    }
    match diff {
        0 => ("定刻".to_string(), BadgeTone::Success),
        d if d < 0 => (format!("あと {} 分", -d), BadgeTone::Info),
        d if d < 5 => (format!("{d} 分遅れ"), BadgeTone::Warning),
        d => (format!("{d} 分遅れ"), BadgeTone::Danger),
    }
}

/// 車載器の操作ボタン（ドア開閉あり: 開け・閉め・次 / ドア開閉なし: 次のみ、複数路線時のみ路線切替追加）を構築する
fn driver_buttons(panel: &DriverVrPanelState) -> Vec<OverlayButton> {
    let has_new_primary =
        !panel.primary_next_label.trim().is_empty() || panel.door_operation_enabled;
    let next_enabled = if has_new_primary {
        panel.can_primary_next
    } else {
        panel.can_advance
    };
    let next_label = if !panel.primary_next_label.trim().is_empty() {
        panel.primary_next_label.trim().to_string()
    } else if next_enabled {
        "次 ▶".to_string()
    } else {
        "終点".to_string()
    };

    let mut buttons = Vec::with_capacity(4);
    if panel.door_operation_enabled {
        buttons.push(OverlayButton {
            id: BTN_DOOR_OPEN.to_string(),
            label: "開け".to_string(),
            sub_label: None,
            style: ButtonStyle::Success,
            active: panel.is_door_open,
            enabled: panel.can_door_open,
        });
        buttons.push(OverlayButton {
            id: BTN_DOOR_CLOSE.to_string(),
            label: "閉め".to_string(),
            sub_label: None,
            style: ButtonStyle::Warning,
            active: false,
            enabled: panel.can_door_close,
        });
    }

    buttons.push(OverlayButton {
        id: BTN_STEP_NEXT.to_string(),
        label: next_label,
        sub_label: None,
        style: ButtonStyle::Primary,
        active: false,
        enabled: next_enabled,
    });

    if panel.loaded_preset_count >= 2 {
        let cycle_enabled = panel.can_cycle_preset && !panel.is_dirty && panel.in_driver_view;
        buttons.push(OverlayButton {
            id: BTN_CYCLE_PRESET.to_string(),
            label: "路線切替".to_string(),
            sub_label: None,
            style: ButtonStyle::Secondary,
            active: false,
            enabled: cycle_enabled,
        });
    }

    buttons
}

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
        self.handle.take()
    }

    fn take_session(&mut self) -> (Option<VrOverlayWatcher>, Option<VrOverlayHandle>) {
        self.desired_running = false;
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

    fn update_panel_if_running(&self, spec: PanelSpec) {
        if let Some(handle) = &self.handle {
            let _ = handle.update_panel(spec);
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
        let spec = build_panel_for(&self.panel_state, cfg.placement);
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
    let (cfg, spec) = {
        let guard = lock_service()?;
        if !guard.desired_running || guard.handle.is_some() {
            return Ok(None);
        }
        (
            guard.config.clone(),
            build_panel_for(&guard.panel_state, guard.config.placement),
        )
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
    if let Some(handle) = &guard.handle {
        // 置き方が変わった場合は、パネルの内容（手首向け / 視界固定向け）も差し替える
        if placement_changed {
            let spec = build_panel_for(&guard.panel_state, toolkit_config.placement);
            handle.update_panel(spec).map_err(|e| e.to_string())?;
        }
        handle
            .update_config(toolkit_config)
            .map_err(|e| e.to_string())?;
    }
    Ok(guard.status())
}

/// 車載器の最新状態を VR パネルへ同期する
pub fn sync_vr_overlay_panel(panel: DriverVrPanelState) -> Result<(), String> {
    let mut guard = lock_service()?;
    let spec = build_panel_for(&panel, guard.config.placement);
    guard.panel_state = panel;
    guard.update_panel_if_running(spec);
    Ok(())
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
mod tests {
    use super::*;

    #[test]
    fn identity_matches_driver_spec() {
        let id = driver_identity();
        assert_eq!(id.app_id, "machirun-driver");
        assert_eq!(id.display_name, "Machirun Driver");
        assert_eq!(id.short_label, "Driver");
        assert_eq!(id.accent_hex, "#106f10");
    }

    #[test]
    fn builds_door_and_next_buttons_and_disables_cycle_preset_when_dirty() {
        let mut state = DriverVrPanelState {
            preset_name: "町林循環線".to_string(),
            stop_name: "市役所前".to_string(),
            stop_index: 1,
            total_stops: 5,
            action_index: 3,
            total_actions: 12,
            door_operation_enabled: true,
            can_door_open: false,
            can_door_close: true,
            is_door_open: true,
            primary_next_label: "中央公園 ▶".to_string(),
            can_primary_next: true,
            can_cycle_preset: true,
            is_dirty: false,
            is_streaming: true,
            loaded_preset_count: 3,
            in_driver_view: true,
            scheduled_arrival: "10:30".to_string(),
            scheduled_departure: "10:31".to_string(),
            current_time: "10:33".to_string(),
            ..DriverVrPanelState::default()
        };

        let panel = build_driver_panel(&state);
        assert_eq!(panel.buttons.len(), 4);
        assert_eq!(panel.buttons[0].id, BTN_DOOR_OPEN);
        assert_eq!(panel.buttons[0].label, "開け");
        assert!(!panel.buttons[0].enabled);
        assert_eq!(panel.buttons[1].id, BTN_DOOR_CLOSE);
        assert_eq!(panel.buttons[1].label, "閉め");
        assert!(panel.buttons[1].enabled);
        assert_eq!(panel.buttons[2].id, BTN_STEP_NEXT);
        assert_eq!(panel.buttons[2].label, "中央公園 ▶");
        assert!(panel.buttons[2].enabled);
        assert_eq!(panel.buttons[3].id, BTN_CYCLE_PRESET);
        assert!(panel.buttons[3].enabled);
        assert!(panel.buttons.iter().all(|b| b.sub_label.is_none()));

        // 未保存変更時は路線切替ボタンを必ず無効化する
        state.is_dirty = true;
        let dirty_panel = build_driver_panel(&state);
        assert!(!dirty_panel.buttons[3].enabled);

        // 単一プリセット時は路線切替を省き 3 ボタン構成にする
        state.loaded_preset_count = 1;
        let single_panel = build_driver_panel(&state);
        assert_eq!(single_panel.buttons.len(), 3);

        // ドア開閉なし＋単一プリセット時は次ボタン 1 つのみ
        state.door_operation_enabled = false;
        let simple_panel = build_driver_panel(&state);
        assert_eq!(simple_panel.buttons.len(), 1);
        assert_eq!(simple_panel.buttons[0].id, BTN_STEP_NEXT);
        assert_eq!(simple_panel.buttons[0].label, "中央公園 ▶");
    }

    #[test]
    fn renders_static_preview_png_offline() {
        let spec = build_driver_panel(&DriverVrPanelState::default());
        let png = VrOverlayManager::render_static_preview(&spec, &OverlayConfig::default())
            .expect("static preview should render");
        // PNG マジックヘッダを検証
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
    }

    #[test]
    fn vr_touch_config_accepts_legacy_depth_fields_and_new_pointer_fields() {
        // 旧版の押し込み距離系フィールドを含む JSON でも読み込め、旧名の指先オフセットを引き継ぐこと
        let legacy_json = r#"{
            "widthM": 0.145,
            "alpha": 0.94,
            "sortOrder": 50,
            "mountPreset": "leftInnerWrist",
            "coexistenceMode": "exclusiveTab",
            "customOffset": {
                "xM": 0.0,
                "yM": 0.0,
                "zM": 0.0,
                "pitchDeg": 0.0,
                "yawDeg": 0.0,
                "rollDeg": 0.0
            },
            "watchGesture": {
                "enabled": true,
                "showNormalAngleDeg": 55.0,
                "hideNormalAngleDeg": 65.0,
                "showGazeAngleDeg": 45.0,
                "hideGazeAngleDeg": 55.0,
                "minDistanceM": 0.15,
                "maxDistanceM": 0.85
            },
            "touch": {
                "hoverDepthM": 0.045,
                "pressDepthM": 0.012,
                "releaseDepthM": 0.025,
                "debounceMs": 350,
                "hapticPulseUs": 1800,
                "fingertipOffsetM": [0.0, 0.0, -0.055]
            },
            "openvrDllPath": null,
            "peerDir": null,
            "extraExternalKeys": []
        }"#;

        let payload: VrOverlayConfigPayload =
            serde_json::from_str(legacy_json).expect("legacy payload should deserialize");
        assert!((payload.touch.ray_max_distance_m - 0.60).abs() < 1e-6);
        assert_eq!(payload.touch.pointer_offset_m, [0.0, 0.0, -0.055]);
        let legacy_cfg = payload
            .to_toolkit_config()
            .expect("legacy payload should convert to OverlayConfig");
        assert!((legacy_cfg.touch.ray_max_distance_m - 0.60).abs() < 1e-6);
        assert_eq!(legacy_cfg.touch.pointer_offset_m, [0.0, 0.0, -0.055]);

        // 新しいフィールドが明示指定された場合も保持して変換できること
        let custom_json = r#"{
            "widthM": 0.15,
            "alpha": 0.9,
            "sortOrder": 50,
            "mountPreset": "leftInnerWrist",
            "coexistenceMode": "exclusiveTab",
            "customOffset": {
                "xM": 0.0,
                "yM": 0.0,
                "zM": 0.0,
                "pitchDeg": 0.0,
                "yawDeg": 0.0,
                "rollDeg": 0.0
            },
            "watchGesture": {
                "enabled": true,
                "showNormalAngleDeg": 55.0,
                "hideNormalAngleDeg": 65.0,
                "showGazeAngleDeg": 45.0,
                "hideGazeAngleDeg": 55.0,
                "minDistanceM": 0.15,
                "maxDistanceM": 0.85
            },
            "touch": {
                "rayMaxDistanceM": 0.9,
                "debounceMs": 400,
                "hapticPulseUs": 1500,
                "pointerOffsetM": [0.0, 0.01, -0.06]
            },
            "openvrDllPath": null,
            "peerDir": null,
            "extraExternalKeys": []
        }"#;
        let custom_payload: VrOverlayConfigPayload =
            serde_json::from_str(custom_json).expect("custom payload should deserialize");
        assert!((custom_payload.touch.ray_max_distance_m - 0.9).abs() < 1e-6);
        let custom_cfg = custom_payload
            .to_toolkit_config()
            .expect("custom payload should convert to OverlayConfig");
        assert!((custom_cfg.touch.ray_max_distance_m - 0.9).abs() < 1e-6);
        assert_eq!(custom_cfg.touch.debounce_ms, 400);
        assert_eq!(custom_cfg.touch.haptic_pulse_us, 1500);
        assert_eq!(custom_cfg.touch.pointer_offset_m, [0.0, 0.01, -0.06]);
        assert!(custom_cfg.auto_evade_external);
        assert_eq!(custom_cfg.evade_sort_order_boost, 200);
        assert!(!custom_cfg.diagnostics_enabled);
        assert_eq!(custom_cfg.diagnostics_log_path, None);
    }

    #[test]
    fn vr_overlay_payload_exposes_auto_evade_and_diagnostics_fields() {
        let json = r#"{
            "widthM": 0.145,
            "alpha": 0.94,
            "sortOrder": 50,
            "mountPreset": "leftInnerWrist",
            "coexistenceMode": "exclusiveTab",
            "customOffset": {
                "xM": 0.0,
                "yM": 0.0,
                "zM": 0.0,
                "pitchDeg": 0.0,
                "yawDeg": 0.0,
                "rollDeg": 0.0
            },
            "watchGesture": {
                "enabled": true,
                "showNormalAngleDeg": 55.0,
                "hideNormalAngleDeg": 65.0,
                "showGazeAngleDeg": 45.0,
                "hideGazeAngleDeg": 55.0,
                "minDistanceM": 0.15,
                "maxDistanceM": 0.85
            },
            "touch": {
                "rayMaxDistanceM": 0.6,
                "debounceMs": 350,
                "hapticPulseUs": 1800,
                "pointerOffsetM": [0.0, 0.0, -0.055]
            },
            "openvrDllPath": null,
            "peerDir": null,
            "extraExternalKeys": [],
            "autoEvadeExternal": false,
            "evadeSortOrderBoost": 320,
            "diagnosticsEnabled": true,
            "diagnosticsLogPath": "/tmp/vr-diag.log"
        }"#;

        let payload: VrOverlayConfigPayload =
            serde_json::from_str(json).expect("v1.0.0-pre.5 payload should deserialize");
        let cfg = payload
            .to_toolkit_config()
            .expect("v1.0.0-pre.5 payload should convert to OverlayConfig");
        assert!(!cfg.auto_evade_external);
        assert_eq!(cfg.evade_sort_order_boost, 320);
        assert!(cfg.diagnostics_enabled);
        assert_eq!(
            cfg.diagnostics_log_path.as_deref(),
            Some("/tmp/vr-diag.log")
        );
        assert!((cfg.touch.ray_max_distance_m - 0.6).abs() < 1e-6);
    }

    #[test]
    fn parses_timetable_clock_strings() {
        assert_eq!(parse_clock_minutes("10:32"), Some(632));
        assert_eq!(parse_clock_minutes(" 9:05 "), Some(545));
        assert_eq!(parse_clock_minutes("10:32:45"), Some(632));
        assert_eq!(parse_clock_minutes("1032"), Some(632));
        assert_eq!(parse_clock_minutes("905"), Some(545));
        assert_eq!(parse_clock_minutes("103200"), Some(632));
        // 24 時以降の表記は翌日として扱う
        assert_eq!(parse_clock_minutes("25:10"), Some(70));
        assert_eq!(parse_clock_minutes(""), None);
        assert_eq!(parse_clock_minutes("--"), None);
        assert_eq!(parse_clock_minutes("10:75"), None);
        assert_eq!(parse_clock_minutes("１０:３２"), None);
        assert_eq!(format_clock_minutes(545), "09:05");
        assert_eq!(format_clock_minutes(-10), "23:50");
    }

    #[test]
    fn head_locked_panel_shows_stop_schedule_and_clock() {
        let state = DriverVrPanelState {
            preset_name: "町林循環線".to_string(),
            stop_name: "市役所前".to_string(),
            stop_index: 1,
            total_stops: 5,
            total_actions: 12,
            action_index: 3,
            can_advance: true,
            scheduled_arrival: "1030".to_string(),
            scheduled_departure: "10:31".to_string(),
            current_time: "10:34".to_string(),
            ..DriverVrPanelState::default()
        };
        let panel = build_panel_for(&state, PanelPlacement::HeadLocked);
        assert_eq!(panel.title, "市役所前");
        assert_eq!(panel.subtitle, "町林循環線  2/5");
        assert_eq!(panel.badges.len(), 4);
        assert_eq!(panel.badges[0].label, "発");
        assert_eq!(panel.badges[0].value, "10:31");
        assert_eq!(panel.badges[1].value, "10:34");
        assert_eq!(panel.badges[2].value, "3 分遅れ");
        assert_eq!(panel.badges[2].tone, BadgeTone::Warning);
        // ボタン群は手首パネルと共通
        let wrist = build_panel_for(&state, PanelPlacement::Wrist);
        assert_eq!(panel.buttons, wrist.buttons);
        assert_eq!(wrist.title, "Machirun Driver");
    }

    #[test]
    fn head_locked_schedule_diff_covers_early_on_time_late_and_midnight() {
        let diff = |now: &str, dep: &str| {
            let state = DriverVrPanelState {
                scheduled_departure: dep.to_string(),
                current_time: now.to_string(),
                ..DriverVrPanelState::default()
            };
            let badge = build_head_locked_panel(&state).badges[2].clone();
            (badge.value, badge.tone)
        };
        assert_eq!(
            diff("10:28", "10:31"),
            ("あと 3 分".to_string(), BadgeTone::Info)
        );
        assert_eq!(
            diff("10:31", "10:31"),
            ("定刻".to_string(), BadgeTone::Success)
        );
        assert_eq!(
            diff("10:40", "10:31"),
            ("9 分遅れ".to_string(), BadgeTone::Danger)
        );
        assert_eq!(
            diff("00:02", "23:58"),
            ("4 分遅れ".to_string(), BadgeTone::Warning)
        );
        assert_eq!(diff("10:31", ""), ("--".to_string(), BadgeTone::Neutral));

        // 発車時刻が無い停留所（終点など）は到着時刻を使う
        let terminal = DriverVrPanelState {
            stop_name: "町林駅".to_string(),
            scheduled_arrival: "11:00".to_string(),
            current_time: "10:55".to_string(),
            ..DriverVrPanelState::default()
        };
        let panel = build_head_locked_panel(&terminal);
        assert_eq!(panel.badges[0].label, "着");
        assert_eq!(panel.badges[2].value, "あと 5 分");

        // 運行便が無い場合
        let empty = build_head_locked_panel(&DriverVrPanelState::default());
        assert_eq!(empty.title, "運行便なし");
        assert_eq!(empty.subtitle, "プリセット未読込");
        assert_eq!(empty.badges[0].value, "--");
    }

    #[test]
    fn head_locked_settings_pass_through_to_toolkit_config() {
        let json = r#"{
            "widthM": 0.145, "alpha": 0.94, "sortOrder": 50,
            "mountPreset": "leftInnerWrist", "coexistenceMode": "exclusiveTab",
            "customOffset": {"xM":0,"yM":0,"zM":0,"pitchDeg":0,"yawDeg":0,"rollDeg":0},
            "watchGesture": {"enabled": true, "showNormalAngleDeg": 55, "hideNormalAngleDeg": 65,
                "showGazeAngleDeg": 45, "hideGazeAngleDeg": 55, "minDistanceM": 0.15, "maxDistanceM": 0.85},
            "touch": {"rayMaxDistanceM": 0.6, "debounceMs": 350, "hapticPulseUs": 1800, "pointerOffsetM": [0,0,-0.055]},
            "openvrDllPath": null, "peerDir": null, "extraExternalKeys": [],
            "placement": "headLocked",
            "headLocked": {"side": "left", "infoPosition": "oppositeSide", "horizontalAngleDeg": 30,
                "verticalAngleDeg": -5, "distanceM": 1.1, "buttonsWidthM": 0.25, "infoWidthM": 0.22,
                "idleAlpha": 0.5, "infoAlpha": 0.9, "pointerHand": "right", "rayMaxDistanceM": 2.0}
        }"#;
        let payload: VrOverlayConfigPayload = serde_json::from_str(json).expect("payload");
        let cfg = payload.to_toolkit_config().expect("config");
        assert_eq!(cfg.placement, PanelPlacement::HeadLocked);
        assert_eq!(cfg.head_locked.side, toolkit_vr::ScreenSide::Left);
        assert_eq!(
            cfg.head_locked.info_position,
            toolkit_vr::HudInfoPosition::OppositeSide
        );
        assert_eq!(cfg.head_locked.pointer_hand, toolkit_vr::PointerHand::Right);
        assert!((cfg.head_locked.distance_m - 1.1).abs() < 1e-6);

        // 旧版の設定（置き場所の指定なし）は手首として読み込む
        let mut legacy_value: serde_json::Value = serde_json::from_str(json).expect("json");
        if let Some(map) = legacy_value.as_object_mut() {
            map.remove("placement");
            map.remove("headLocked");
        }
        let legacy: VrOverlayConfigPayload =
            serde_json::from_value(legacy_value).expect("legacy payload");
        let legacy_cfg = legacy.to_toolkit_config().expect("legacy config");
        assert_eq!(legacy_cfg.placement, PanelPlacement::Wrist);

        // 視界固定のプレビューも描画できる
        let spec = build_panel_for(&DriverVrPanelState::default(), cfg.placement);
        let png = VrOverlayManager::render_static_preview(&spec, &cfg).expect("preview");
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
    }
}
