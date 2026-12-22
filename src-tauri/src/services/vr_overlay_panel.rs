//! VR オーバーレイのパネルレイアウト・時刻差分バッジ・ボタン定義

use super::{BTN_CYCLE_PRESET, BTN_DOOR_CLOSE, BTN_DOOR_OPEN, BTN_STEP_NEXT, DriverVrPanelState};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use toolkit_vr::{
    AppIdentity, BadgeTone, ButtonStyle, OverlayButton, PanelImage, PanelPlacement, PanelSpec,
    StatusBadge,
};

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

    let image = decode_panel_image(panel);
    let footer_note = if panel.total_actions == 0 {
        Some("データ未読込".to_string())
    } else if panel.action_index < 0 {
        Some("待機中".to_string())
    } else if panel.door_operation_enabled && panel.is_door_open {
        Some("開扉中".to_string())
    } else if image.is_none() {
        let guidance = panel.next_guidance_text.trim();
        (!guidance.is_empty()).then(|| guidance.to_string())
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
        image,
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
        footer_note: (!panel.next_guidance_text.trim().is_empty())
            .then(|| panel.next_guidance_text.trim().to_string()),
        image: decode_panel_image(panel),
    }
}

/// `map_png_base64` を Base64 デコードし、有効な PNG の場合のみ `PanelImage` へ変換する
///
/// 未設定・不正 Base64・非 PNG・寸法上限超過時はエラーにせず `None` へフォールバックする。
pub(crate) fn decode_panel_image(panel: &DriverVrPanelState) -> Option<PanelImage> {
    let raw = panel
        .map_png_base64
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    let png_bytes = BASE64_STANDARD.decode(raw).ok()?;
    let caption = panel
        .map_caption
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    PanelImage::from_png_bytes(&png_bytes, caption).ok()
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
    if !(0..=99).contains(&h) || !(0..60).contains(&m) {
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
