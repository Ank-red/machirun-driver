//! VR オーバーレイのパネルレイアウト・時刻差分バッジ・Raw RGBA フレーム検証・ボタン定義

use super::{
    BTN_CYCLE_PRESET, BTN_DOOR_CLOSE, BTN_DOOR_OPEN, BTN_STEP_NEXT, BTN_STEP_PREV,
    DriverVrPanelState,
};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use toolkit_vr::{
    AppIdentity, BadgeTone, ButtonStyle, OverlayButton, PanelImage, PanelPlacement, PanelSpec,
    StatusBadge,
};

/// Raw RGBA ミニマップバイナリフレームのヘッダー長（`[width: u32 LE, height: u32 LE]` = 8 バイト）
pub const MINIMAP_RAW_HEADER_LEN: usize = 8;

/// 世代番号付き Raw RGBA ミニマップ画像
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawMiniMapFrame {
    /// 画像横幅 [px]（`1..=PanelImage::MAX_DIMENSION`）
    pub width: u32,
    /// 画像縦幅 [px]（`1..=PanelImage::MAX_DIMENSION`）
    pub height: u32,
    /// RGBA8888 ピクセル列（`width * height * 4` バイト）
    pub rgba: Vec<u8>,
    /// 単調増加する世代番号
    pub generation: u64,
}

/// Raw RGBA バイナリペイロードの検証結果
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ParsedMiniMapRaw {
    /// クリアフレーム（`width = 0, height = 0`, 8 バイト固定）
    Clear,
    /// 有効な RGBA8888 フレーム
    Frame {
        width: u32,
        height: u32,
        rgba: Vec<u8>,
    },
}

/// 画像データ本体を含まない軽量なパネル送信署名（未変更フレームの `SetOverlayRaw` 転送抑止用）
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PanelImageKey {
    /// 画像なし
    None,
    /// Raw RGBA ミニマップ世代番号
    RawGeneration(u64),
    /// Base64 互換経路の画像データハッシュ
    Base64Hash(u64),
}

/// パネル仕様・置き場所・画像識別子の組み合わせ署名
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PanelSendSignature {
    pub title: String,
    pub subtitle: String,
    pub accent_hex: String,
    pub badges: Vec<StatusBadge>,
    pub buttons: Vec<OverlayButton>,
    pub footer_note: Option<String>,
    pub placement: PanelPlacement,
    pub image_caption: Option<String>,
    pub image_key: PanelImageKey,
}

/// Raw IPC バイナリ `[width: u32 LE][height: u32 LE][rgba...]` を検証してデコードする
pub(crate) fn parse_minimap_raw_payload(bytes: &[u8]) -> Result<ParsedMiniMapRaw, String> {
    if bytes.len() < MINIMAP_RAW_HEADER_LEN {
        return Err(format!(
            "VR ミニマップ Raw ペイロードが短すぎます ({} バイト < {MINIMAP_RAW_HEADER_LEN} バイト)",
            bytes.len()
        ));
    }
    let width = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    let height = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);
    if width == 0 && height == 0 {
        if bytes.len() != MINIMAP_RAW_HEADER_LEN {
            return Err(format!(
                "VR ミニマップクリアフレームのサイズが不正です ({} バイト)",
                bytes.len()
            ));
        }
        return Ok(ParsedMiniMapRaw::Clear);
    }
    let max_dim = PanelImage::MAX_DIMENSION;
    if width == 0 || height == 0 || width > max_dim || height > max_dim {
        return Err(format!(
            "VR ミニマップ寸法が許可範囲 (1..={max_dim}) 外です: {width}x{height}"
        ));
    }
    let expected_rgba_len = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "VR ミニマップバッファ長がオーバーフローしました".to_string())?;
    let expected_total = MINIMAP_RAW_HEADER_LEN
        .checked_add(expected_rgba_len)
        .ok_or_else(|| "VR ミニマップペイロード長がオーバーフローしました".to_string())?;
    if bytes.len() != expected_total {
        return Err(format!(
            "VR ミニマップデータ長が寸法と一致しません (actual={}, expected={expected_total})",
            bytes.len()
        ));
    }
    Ok(ParsedMiniMapRaw::Frame {
        width,
        height,
        rgba: bytes[MINIMAP_RAW_HEADER_LEN..].to_vec(),
    })
}

/// パネル状態・置き場所・Raw ミニマップから送信署名と画像有無（Base64 互換判定用）を算出する
pub(crate) fn compute_panel_send_signature(
    panel: &DriverVrPanelState,
    placement: PanelPlacement,
    raw_image: Option<&RawMiniMapFrame>,
) -> PanelSendSignature {
    let base64_raw = panel
        .map_png_base64
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let caption = normalized_caption(panel);
    let image_key = if let Some(b64) = base64_raw {
        let mut hasher = DefaultHasher::new();
        b64.hash(&mut hasher);
        PanelImageKey::Base64Hash(hasher.finish())
    } else if let Some(raw) = raw_image {
        PanelImageKey::RawGeneration(raw.generation)
    } else {
        PanelImageKey::None
    };
    let has_image = !matches!(image_key, PanelImageKey::None);
    let spec_without_image = build_panel_core(panel, placement, has_image);
    PanelSendSignature {
        title: spec_without_image.title,
        subtitle: spec_without_image.subtitle,
        accent_hex: spec_without_image.accent_hex,
        badges: spec_without_image.badges,
        buttons: spec_without_image.buttons,
        footer_note: spec_without_image.footer_note,
        placement,
        image_caption: if has_image { caption } else { None },
        image_key,
    }
}

/// Machirun Driver 固有のアプリ識別情報（同一手の他アプリとの競合タブ表示にも使用）
pub fn driver_identity() -> AppIdentity {
    AppIdentity {
        app_id: "machirun-driver".to_string(),
        display_name: "Machirun Driver".to_string(),
        short_label: "Driver".to_string(),
        accent_hex: "#40804b".to_string(),
    }
}

/// 車載器の同期状態から `toolkit-vr` 用の手首パネル定義を構築する（Base64 互換経路・テスト用）
#[cfg(test)]
pub fn build_driver_panel(panel: &DriverVrPanelState) -> PanelSpec {
    build_panel_for_with_image(panel, PanelPlacement::Wrist, None)
}

/// 置き方に応じた VR パネル定義を構築する（視界固定時は情報欄向けの内容にする・テスト用）
#[cfg(test)]
pub fn build_panel_for(panel: &DriverVrPanelState, placement: PanelPlacement) -> PanelSpec {
    build_panel_for_with_image(panel, placement, None)
}

/// 置き方と任意の Raw RGBA ミニマップフレームから VR パネル定義を構築する
pub fn build_panel_for_with_image(
    panel: &DriverVrPanelState,
    placement: PanelPlacement,
    raw_image: Option<&RawMiniMapFrame>,
) -> PanelSpec {
    let image = resolve_panel_image(panel, raw_image);
    let mut spec = build_panel_core(panel, placement, image.is_some());
    spec.image = image;
    spec
}

/// 視界固定表示向けのパネル定義を構築する（Base64 互換経路・テスト用）
///
/// 情報欄には停留所名（タイトル）・プリセットと停留所進捗（サブタイトル）・
/// 予定時刻・現在時刻・予定との差・配信状態を表示し、ボタン群は手首パネルと共通にする。
#[cfg(test)]
pub fn build_head_locked_panel(panel: &DriverVrPanelState) -> PanelSpec {
    build_panel_for_with_image(panel, PanelPlacement::HeadLocked, None)
}

/// 画像データ本体を除いたパネル骨格を置き方別に構築する
fn build_panel_core(
    panel: &DriverVrPanelState,
    placement: PanelPlacement,
    has_image: bool,
) -> PanelSpec {
    match placement {
        PanelPlacement::Wrist => build_wrist_core(panel, has_image),
        PanelPlacement::HeadLocked => build_head_locked_core(panel),
    }
}

/// 手首パネル骨格を構築する
fn build_wrist_core(panel: &DriverVrPanelState, has_image: bool) -> PanelSpec {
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

    let footer_note = if panel.total_actions == 0 {
        Some("データ未読込".to_string())
    } else if panel.action_index < 0 {
        Some("待機中".to_string())
    } else if panel.door_operation_enabled && panel.is_door_open {
        Some("開扉中".to_string())
    } else if !has_image {
        let guidance = panel.next_guidance_text.trim();
        (!guidance.is_empty()).then(|| guidance.to_string())
    } else {
        None
    };

    PanelSpec {
        title: "Machirun Driver".to_string(),
        subtitle,
        accent_hex: "#40804b".to_string(),
        badges,
        buttons: driver_buttons(panel),
        footer_note,
        image: None,
    }
}

/// 視界固定パネル骨格を構築する
fn build_head_locked_core(panel: &DriverVrPanelState) -> PanelSpec {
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
        accent_hex: "#40804b".to_string(),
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
        image: None,
    }
}

/// 空白を整形したキャプション文字列を取得する
fn normalized_caption(panel: &DriverVrPanelState) -> Option<String> {
    panel
        .map_caption
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Base64 互換画像または Raw RGBA ミニマップフレームから `PanelImage` を解決する
fn resolve_panel_image(
    panel: &DriverVrPanelState,
    raw_image: Option<&RawMiniMapFrame>,
) -> Option<PanelImage> {
    if let Some(decoded) = decode_panel_image(panel) {
        return Some(decoded);
    }
    let raw = raw_image?;
    Some(PanelImage {
        width: raw.width,
        height: raw.height,
        rgba: raw.rgba.clone(),
        caption: normalized_caption(panel),
    })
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
    PanelImage::from_png_bytes(&png_bytes, normalized_caption(panel)).ok()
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

/// 車載器の操作ボタン（前の停留所・ドア開閉トグル・次停留所・複数路線時のみ路線切替）を構築する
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
    buttons.push(OverlayButton {
        id: BTN_STEP_PREV.to_string(),
        label: "前の停留所".to_string(),
        sub_label: None,
        style: ButtonStyle::Secondary,
        active: false,
        enabled: panel.can_retreat,
    });

    if panel.door_operation_enabled {
        let show_close = panel.is_door_open || (!panel.can_door_open && panel.can_door_close);
        if show_close {
            buttons.push(OverlayButton {
                id: BTN_DOOR_CLOSE.to_string(),
                label: "扉を閉める".to_string(),
                sub_label: None,
                style: ButtonStyle::Warning,
                active: panel.is_door_open,
                enabled: panel.can_door_close,
            });
        } else {
            buttons.push(OverlayButton {
                id: BTN_DOOR_OPEN.to_string(),
                label: "扉を開ける".to_string(),
                sub_label: None,
                style: ButtonStyle::Success,
                active: false,
                enabled: panel.can_door_open,
            });
        }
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
