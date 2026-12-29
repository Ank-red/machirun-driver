//! `vr_overlay` モジュールのユニットテスト
#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;
use toolkit_vr::{BadgeTone, PanelPlacement};

#[test]
fn identity_matches_driver_spec() {
    let id = driver_identity();
    assert_eq!(id.app_id, "machirun-driver");
    assert_eq!(id.display_name, "Machirun Driver");
    assert_eq!(id.short_label, "Driver");
    assert_eq!(id.accent_hex, "#40804b");
}

#[test]
fn builds_door_toggle_prev_next_and_disables_cycle_preset_when_dirty() {
    let mut state = DriverVrPanelState {
        preset_name: "町林循環線".to_string(),
        stop_name: "市役所前".to_string(),
        stop_index: 1,
        total_stops: 5,
        action_index: 3,
        total_actions: 12,
        door_operation_enabled: true,
        can_retreat: true,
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
    assert_eq!(panel.buttons[0].id, BTN_STEP_PREV);
    assert_eq!(panel.buttons[0].label, "前の停留所");
    assert!(panel.buttons[0].enabled);
    assert_eq!(panel.buttons[1].id, BTN_DOOR_CLOSE);
    assert_eq!(panel.buttons[1].label, "扉を閉める");
    assert!(panel.buttons[1].enabled);
    assert!(panel.buttons[1].active);
    assert_eq!(panel.buttons[2].id, BTN_STEP_NEXT);
    assert_eq!(panel.buttons[2].label, "中央公園 ▶");
    assert!(panel.buttons[2].enabled);
    assert_eq!(panel.buttons[3].id, BTN_CYCLE_PRESET);
    assert!(panel.buttons[3].enabled);
    assert!(panel.buttons.iter().all(|b| b.sub_label.is_none()));

    // 閉扉状態では相互排他の単一ボタンが「扉を開ける」に切り替わる
    state.is_door_open = false;
    state.can_door_open = true;
    state.can_door_close = false;
    let closed_panel = build_driver_panel(&state);
    assert_eq!(closed_panel.buttons[1].id, BTN_DOOR_OPEN);
    assert_eq!(closed_panel.buttons[1].label, "扉を開ける");
    assert!(closed_panel.buttons[1].enabled);
    assert!(!closed_panel.buttons[1].active);

    // 未保存変更時は路線切替ボタンを必ず無効化する
    state.is_dirty = true;
    let dirty_panel = build_driver_panel(&state);
    assert!(!dirty_panel.buttons[3].enabled);

    // 単一プリセット時は路線切替を省き 3 ボタン構成にする
    state.loaded_preset_count = 1;
    let single_panel = build_driver_panel(&state);
    assert_eq!(single_panel.buttons.len(), 3);

    // ドア開閉なし＋単一プリセット時は「前の停留所」「次」の 2 ボタン構成
    state.door_operation_enabled = false;
    let simple_panel = build_driver_panel(&state);
    assert_eq!(simple_panel.buttons.len(), 2);
    assert_eq!(simple_panel.buttons[0].id, BTN_STEP_PREV);
    assert_eq!(simple_panel.buttons[1].id, BTN_STEP_NEXT);
    assert_eq!(simple_panel.buttons[1].label, "中央公園 ▶");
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
fn vr_overlay_payload_exposes_auto_evade_and_ignores_host_only_paths() {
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
        "openvrDllPath": "/tmp/evil.dll",
        "fontPath": "/tmp/evil.ttf",
        "peerDir": "/tmp/evil-peers",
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
    assert_eq!(cfg.openvr_dll_path, None);
    assert_eq!(cfg.font_path, None);
    assert_eq!(cfg.peer_dir, None);
    assert_eq!(cfg.diagnostics_log_path, None);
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
    // 24 時以降の表記は翌日として扱う（99:59 まで許容、100:00 以上は拒否）
    assert_eq!(parse_clock_minutes("25:10"), Some(70));
    assert_eq!(parse_clock_minutes("48:00"), Some(0));
    assert_eq!(parse_clock_minutes("99:59"), Some(239));
    assert_eq!(parse_clock_minutes("100:00"), None);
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

#[test]
fn decodes_map_png_base64_and_falls_back_on_invalid_data() {
    // 既存の 1x1 相当最小 PNG を生成して Base64 エンコード
    let sample_spec = build_driver_panel(&DriverVrPanelState::default());
    let sample_png =
        VrOverlayManager::render_static_preview(&sample_spec, &OverlayConfig::default())
            .expect("sample png should render");
    let valid_b64 = BASE64_STANDARD.encode(&sample_png);

    let with_map = DriverVrPanelState {
        preset_name: "町林循環線".to_string(),
        stop_name: "市役所前".to_string(),
        stop_index: 0,
        total_stops: 4,
        action_index: 0,
        total_actions: 8,
        door_operation_enabled: true,
        can_door_open: false,
        can_door_close: true,
        is_door_open: true,
        primary_next_label: "中央公園 ▶".to_string(),
        can_primary_next: true,
        loaded_preset_count: 2,
        can_cycle_preset: true,
        in_driver_view: true,
        map_png_base64: Some(valid_b64),
        map_caption: Some("80m 右折 → 中央公園".to_string()),
        ..DriverVrPanelState::default()
    };

    // 手首パネル（2 列ボタン＋地図）
    let wrist_spec = build_panel_for(&with_map, PanelPlacement::Wrist);
    let wrist_img = wrist_spec
        .image
        .as_ref()
        .expect("wrist image should decode");
    assert_eq!(wrist_img.width, 512);
    assert_eq!(wrist_img.height, 640);
    assert_eq!(wrist_img.caption.as_deref(), Some("80m 右折 → 中央公園"));
    let wrist_png = VrOverlayManager::render_static_preview(&wrist_spec, &OverlayConfig::default())
        .expect("wrist preview with image should render");
    assert!(wrist_png.starts_with(b"\x89PNG\r\n\x1a\n"));

    // 視界固定パネル（運行情報の下に地図）
    let hud_spec = build_panel_for(&with_map, PanelPlacement::HeadLocked);
    assert!(hud_spec.image.is_some());
    let hud_cfg = OverlayConfig {
        placement: PanelPlacement::HeadLocked,
        ..OverlayConfig::default()
    };
    let hud_png = VrOverlayManager::render_static_preview(&hud_spec, &hud_cfg)
        .expect("head-locked preview with image should render");
    assert!(hud_png.starts_with(b"\x89PNG\r\n\x1a\n"));

    // 不正 Base64 や非 PNG データは None にフォールバックし、描画自体はブロックしない
    let bad_b64 = DriverVrPanelState {
        map_png_base64: Some("!!!not-valid-base64!!!".to_string()),
        map_caption: Some("無視されるべきキャプション".to_string()),
        ..DriverVrPanelState::default()
    };
    assert!(
        build_panel_for(&bad_b64, PanelPlacement::Wrist)
            .image
            .is_none()
    );

    let non_png = DriverVrPanelState {
        map_png_base64: Some(BASE64_STANDARD.encode(b"plain text not png")),
        ..DriverVrPanelState::default()
    };
    assert!(
        build_panel_for(&non_png, PanelPlacement::HeadLocked)
            .image
            .is_none()
    );
}

#[test]
fn wrist_panel_falls_back_to_next_guidance_text_when_map_is_absent() {
    let base = DriverVrPanelState {
        preset_name: "町林循環線".to_string(),
        stop_name: "市役所前".to_string(),
        stop_index: 1,
        total_stops: 5,
        action_index: 2,
        total_actions: 12,
        door_operation_enabled: true,
        is_door_open: false,
        next_guidance_text: "80m 右折 → 中央公園".to_string(),
        map_png_base64: None,
        ..DriverVrPanelState::default()
    };

    // ミニマップ OFF（画像なし）かつ走行中は next_guidance_text をフッターに表示する
    let no_map = build_driver_panel(&base);
    assert!(no_map.image.is_none());
    assert_eq!(no_map.footer_note.as_deref(), Some("80m 右折 → 中央公園"));

    // 開扉中は既存どおり「開扉中」が優先される
    let door_open = DriverVrPanelState {
        is_door_open: true,
        ..base.clone()
    };
    assert_eq!(
        build_driver_panel(&door_open).footer_note.as_deref(),
        Some("開扉中")
    );

    // 有効なミニマップ画像がある場合はフッターに重複表示しない
    let sample_png = VrOverlayManager::render_static_preview(&no_map, &OverlayConfig::default())
        .expect("sample png should render");
    let with_map = DriverVrPanelState {
        map_png_base64: Some(BASE64_STANDARD.encode(&sample_png)),
        ..base
    };
    let with_map_panel = build_driver_panel(&with_map);
    assert!(with_map_panel.image.is_some());
    assert_eq!(with_map_panel.footer_note, None);
}

#[test]
fn parses_minimap_raw_payload_and_rejects_invalid_frames() {
    // 2x2 RGBA 正常フレーム (8 + 16 = 24 bytes)
    let mut valid = Vec::with_capacity(24);
    valid.extend_from_slice(&2u32.to_le_bytes());
    valid.extend_from_slice(&2u32.to_le_bytes());
    valid.extend_from_slice(&[12u8; 16]);
    assert_eq!(
        parse_minimap_raw_payload(&valid).expect("valid raw frame"),
        ParsedMiniMapRaw::Frame {
            width: 2,
            height: 2,
            rgba: vec![12u8; 16],
        }
    );

    // クリアフレーム [0, 0]
    let clear = [0u8; MINIMAP_RAW_HEADER_LEN];
    assert_eq!(
        parse_minimap_raw_payload(&clear).expect("valid clear frame"),
        ParsedMiniMapRaw::Clear
    );

    // 不正ケース: 短すぎ・クリア余剰・片側 0・上限超過・バイト長不一致
    assert!(parse_minimap_raw_payload(&[0u8; 7]).is_err());
    assert!(parse_minimap_raw_payload(&[0u8; 9]).is_err());

    let mut zero_width = Vec::new();
    zero_width.extend_from_slice(&0u32.to_le_bytes());
    zero_width.extend_from_slice(&2u32.to_le_bytes());
    assert!(parse_minimap_raw_payload(&zero_width).is_err());

    let mut too_large = Vec::new();
    too_large.extend_from_slice(&(toolkit_vr::PanelImage::MAX_DIMENSION + 1).to_le_bytes());
    too_large.extend_from_slice(&1u32.to_le_bytes());
    too_large.extend_from_slice(&vec![0u8; 4100]);
    assert!(parse_minimap_raw_payload(&too_large).is_err());

    let mut short_body = valid.clone();
    short_body.pop();
    assert!(parse_minimap_raw_payload(&short_body).is_err());

    let mut long_body = valid;
    long_body.push(0);
    assert!(parse_minimap_raw_payload(&long_body).is_err());
}

#[test]
fn service_skips_unchanged_panel_updates_and_tracks_minimap_generation() {
    let mut svc = VrOverlayService::new();
    let base_panel = DriverVrPanelState {
        preset_name: "町林循環線".to_string(),
        stop_name: "町林駅".to_string(),
        stop_index: 0,
        total_stops: 3,
        action_index: 0,
        total_actions: 6,
        primary_next_label: "次へ ▶".to_string(),
        can_primary_next: true,
        map_caption: Some("100m 先".to_string()),
        ..DriverVrPanelState::default()
    };

    // 初回パネル適用は送信対象となり、直後に同内容を送るとスキップされる
    let (sig1, spec1) = svc
        .apply_panel_state(base_panel.clone())
        .expect("initial panel should require update");
    assert!(spec1.image.is_none());
    svc.last_sent_signature = Some(sig1);
    assert!(svc.apply_panel_state(base_panel.clone()).is_none());

    // 空状態でのクリアフレームは世代番号を進めずスキップされる
    let (clear_gen0, clear_update0) = svc.apply_minimap_raw(ParsedMiniMapRaw::Clear);
    assert_eq!(clear_gen0, 0);
    assert!(clear_update0.is_none());

    // Raw ミニマップフレーム適用で世代番号が 1 になり、更新対象となる
    let (gen1, raw_update1) = svc.apply_minimap_raw(ParsedMiniMapRaw::Frame {
        width: 2,
        height: 2,
        rgba: vec![255u8; 16],
    });
    assert_eq!(gen1, 1);
    let (sig2, spec2) = raw_update1.expect("first raw frame should require update");
    let img = spec2.image.as_ref().expect("raw image should be attached");
    assert_eq!(img.width, 2);
    assert_eq!(img.height, 2);
    assert_eq!(img.caption.as_deref(), Some("100m 先"));
    svc.last_sent_signature = Some(sig2);

    // 同一パネル・同一世代番号なら再送信しない
    assert!(svc.apply_panel_state(base_panel.clone()).is_none());

    // キャプションのみ変更時は画像バイト列を保持したまま再送信する
    let caption_changed = DriverVrPanelState {
        map_caption: Some("50m 右折".to_string()),
        ..base_panel.clone()
    };
    let (sig3, spec3) = svc
        .apply_panel_state(caption_changed)
        .expect("caption change should trigger update");
    assert_eq!(
        spec3.image.as_ref().and_then(|i| i.caption.as_deref()),
        Some("50m 右折")
    );
    svc.last_sent_signature = Some(sig3);

    // 2 回目の Raw フレームで世代番号が 2 へ進み、更新対象となる
    let (gen2, raw_update2) = svc.apply_minimap_raw(ParsedMiniMapRaw::Frame {
        width: 2,
        height: 2,
        rgba: vec![0u8; 16],
    });
    assert_eq!(gen2, 2);
    let (sig4, spec4) = raw_update2.expect("new generation should trigger update");
    let png = VrOverlayManager::render_static_preview(&spec4, &OverlayConfig::default())
        .expect("raw minimap preview should render");
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
    svc.last_sent_signature = Some(sig4);

    // クリアフレームで世代番号が 3 へ進み、画像なしの更新対象となる
    let (gen3, clear_update1) = svc.apply_minimap_raw(ParsedMiniMapRaw::Clear);
    assert_eq!(gen3, 3);
    let (sig5, spec5) = clear_update1.expect("clear after frame should trigger update");
    assert!(spec5.image.is_none());
    svc.last_sent_signature = Some(sig5);

    // クリア後の重複クリアはスキップされる
    let (gen3_again, clear_update2) = svc.apply_minimap_raw(ParsedMiniMapRaw::Clear);
    assert_eq!(gen3_again, 3);
    assert!(clear_update2.is_none());
}

#[test]
fn apply_to_sanitizes_ui_bounds_and_preserves_host_only_fields() {
    let mut cfg = OverlayConfig {
        passive_connect: true,
        openvr_dll_path: Some("/opt/trusted/libopenvr_api.so".to_string()),
        ..OverlayConfig::default()
    };
    let payload = VrOverlayConfigPayload {
        ui: toolkit_vr::OverlayUiConfig {
            width_m: 99.0,
            alpha: -1.0,
            sort_order: 99_999,
            ..toolkit_vr::OverlayUiConfig::default()
        },
    };
    payload.apply_to(&mut cfg);
    assert!(cfg.passive_connect);
    assert!((cfg.width_m - 1.0).abs() < 1e-6);
    assert!((cfg.alpha - 0.1).abs() < 1e-6);
    assert_eq!(cfg.sort_order, 10_000);
    assert_eq!(
        cfg.openvr_dll_path.as_deref(),
        Some("/opt/trusted/libopenvr_api.so")
    );
    assert_eq!(cfg.diagnostics_log_path, None);
}
