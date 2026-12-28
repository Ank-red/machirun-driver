//! `osc_pose` サービス（`toolkit-machirun` 接続層・テレメトリ単一送信調停）の単体テスト。

#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::{
    DEFAULT_APP_DISPLAY_NAME, DEFAULT_APP_ID, MIN_EMIT_INTERVAL, OscBindMode, OscConfig,
    OscPoseState, OscRelayMode, TelemetryOwnerRole, to_pose_payload,
};
use std::net::UdpSocket as StdUdpSocket;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::time::sleep;
use toolkit_machirun::{
    DEFAULT_OSC_RECV_PORT, OscPosePacket, Pose, SharedPoseState, TelemetryCoordinator,
    TelemetryPeerIdentity,
};

fn reserve_free_port() -> u16 {
    let sock = StdUdpSocket::bind("127.0.0.1:0").expect("bind ephemeral port");
    sock.local_addr().expect("local_addr").port()
}

fn push_osc_padded_string(buf: &mut Vec<u8>, s: &str) {
    buf.extend_from_slice(s.as_bytes());
    buf.push(0);
    while !buf.len().is_multiple_of(4) {
        buf.push(0);
    }
}

fn build_usercamera_pose_packet(vals: [f32; 6]) -> Vec<u8> {
    let mut buf = Vec::new();
    push_osc_padded_string(&mut buf, "/usercamera/Pose");
    push_osc_padded_string(&mut buf, ",ffffff");
    for v in vals {
        buf.extend_from_slice(&v.to_be_bytes());
    }
    buf
}

#[test]
fn converts_pose_packet_and_normalizes_negative_yaw() {
    let packet = OscPosePacket {
        pose: Pose {
            x: 12.5,
            y: 1.75,
            z: -34.0,
            rx: 3.5,
            ry: -45.0,
            rz: -1.25,
        },
        received_at_ms: 1_700_000_123_456,
    };
    let payload = to_pose_payload(packet);
    assert!((payload.x - 12.5).abs() < 1e-5);
    assert!((payload.y - 1.75).abs() < 1e-5);
    assert!((payload.z - (-34.0)).abs() < 1e-5);
    assert!((payload.pitch_deg - 3.5).abs() < 1e-5);
    assert!((payload.yaw_deg - 315.0).abs() < 1e-5);
    assert!((payload.roll_deg - (-1.25)).abs() < 1e-5);
    assert_eq!(payload.timestamp_ms, 1_700_000_123_456);
}

#[test]
fn rejects_non_loopback_host_and_zero_port() {
    let state = OscPoseState::with_config(OscConfig::default());
    assert!(
        state
            .save_shared_config(OscConfig {
                mode: OscBindMode::Manual,
                host: "0.0.0.0".to_string(),
                recv_port: DEFAULT_OSC_RECV_PORT,
            })
            .is_err()
    );
    assert!(
        state
            .save_shared_config(OscConfig {
                mode: OscBindMode::Manual,
                host: "127.0.0.1".to_string(),
                recv_port: 0,
            })
            .is_err()
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn manual_relay_shares_pose_and_promotes_follower_on_leader_stop() {
    let port = reserve_free_port();
    let cfg = OscConfig {
        mode: OscBindMode::Manual,
        host: "127.0.0.1".to_string(),
        recv_port: port,
    };

    let leader_state = OscPoseState::with_config(cfg.clone());
    let follower_state = Arc::new(OscPoseState::with_config(cfg.clone()));

    let leader_poses = Arc::new(Mutex::new(Vec::new()));
    let follower_poses = Arc::new(Mutex::new(Vec::new()));

    let lp = Arc::clone(&leader_poses);
    let leader_spawned = toolkit_machirun::spawn_osc_listener_with_interval(
        &cfg,
        DEFAULT_APP_ID,
        leader_state.shared_pose_state(),
        MIN_EMIT_INTERVAL,
        move |pkt| {
            lp.lock().unwrap().push(to_pose_payload(pkt));
        },
        |_| {},
    )
    .await
    .expect("spawn leader");
    let leader_status = leader_state.set_running(
        cfg.clone(),
        leader_spawned.handle,
        leader_spawned.initial_role,
        leader_spawned.runtime,
        1,
    );
    assert!(leader_status.listening);
    assert_eq!(leader_status.mode, OscRelayMode::Leader);
    assert_eq!(leader_status.bound_port, Some(port));
    assert_eq!(leader_status.leader_port, Some(port));

    let fp = Arc::clone(&follower_poses);
    let fs_for_role = Arc::clone(&follower_state);
    let follower_spawned = toolkit_machirun::spawn_osc_listener_with_interval(
        &cfg,
        "machirun-navigator",
        follower_state.shared_pose_state(),
        MIN_EMIT_INTERVAL,
        move |pkt| {
            fp.lock().unwrap().push(to_pose_payload(pkt));
        },
        move |role| {
            let _ = fs_for_role.update_role_for_session(2, role);
        },
    )
    .await
    .expect("spawn follower");
    let follower_status = follower_state.set_running(
        cfg.clone(),
        follower_spawned.handle,
        follower_spawned.initial_role,
        follower_spawned.runtime,
        2,
    );
    assert_eq!(follower_status.mode, OscRelayMode::Follower);
    assert_eq!(follower_status.leader_port, Some(port));

    // VRChat 相当の送信元から `/usercamera/Pose` を 1 パケット送出
    let sender = StdUdpSocket::bind("127.0.0.1:0").expect("bind sender");
    let packet = build_usercamera_pose_packet([10.0, 2.0, -25.0, 1.0, -90.0, 0.5]);
    sender
        .send_to(&packet, format!("127.0.0.1:{port}"))
        .expect("send osc pose");

    for _ in 0..30 {
        if !leader_poses.lock().unwrap().is_empty() && !follower_poses.lock().unwrap().is_empty() {
            break;
        }
        sleep(Duration::from_millis(15)).await;
    }
    assert_eq!(leader_poses.lock().unwrap().len(), 1);
    assert_eq!(follower_poses.lock().unwrap().len(), 1);
    assert!((follower_poses.lock().unwrap()[0].yaw_deg - 270.0).abs() < 1e-4);

    // Leader 停止時に Follower が自動で Leader へ昇格すること
    if let Some(handle) = leader_state.take_running() {
        handle.stop().await;
    }
    for _ in 0..40 {
        if follower_state.status().mode == OscRelayMode::Leader {
            break;
        }
        sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(follower_state.status().mode, OscRelayMode::Leader);

    if let Some(handle) = follower_state.take_running() {
        handle.stop().await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn detects_external_port_conflict_in_manual_mode() {
    let blocker = StdUdpSocket::bind("127.0.0.1:0").expect("bind blocker");
    let port = blocker.local_addr().expect("local_addr").port();
    let cfg = OscConfig {
        mode: OscBindMode::Manual,
        host: "127.0.0.1".to_string(),
        recv_port: port,
    };

    let Err(err) = toolkit_machirun::spawn_osc_listener_with_interval(
        &cfg,
        DEFAULT_APP_ID,
        SharedPoseState::default(),
        MIN_EMIT_INTERVAL,
        |_| {},
        |_| {},
    )
    .await
    else {
        panic!("expected external conflict error");
    };
    assert!(err.is_port_conflict());

    let state = OscPoseState::with_config(cfg.clone());
    let status = state.set_conflict(cfg, err.to_string());
    assert!(!status.listening);
    assert_eq!(status.mode, OscRelayMode::Conflict);
    assert!(status.error.is_some());
}

#[test]
fn telemetry_coordinator_enforces_single_owner_between_driver_and_navigator() {
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("time")
        .as_nanos();
    let temp_dir = std::env::temp_dir().join(format!("machirun-driver-telem-test-{unique}"));
    let temp_dir_str = temp_dir.to_string_lossy().into_owned();

    let mut driver_coord = TelemetryCoordinator::with_pid(
        TelemetryPeerIdentity {
            app_id: DEFAULT_APP_ID.to_string(),
            display_name: DEFAULT_APP_DISPLAY_NAME.to_string(),
        },
        1001,
        Some(&temp_dir_str),
    )
    .expect("driver coordinator");

    let mut nav_coord = TelemetryCoordinator::with_pid(
        TelemetryPeerIdentity {
            app_id: "machirun-navigator".to_string(),
            display_name: "Machirun Navigator".to_string(),
        },
        1002,
        Some(&temp_dir_str),
    )
    .expect("navigator coordinator");

    // 同一 PID 内の単体テストでも 2 インスタンスを独立識別できるよう、先に Navigator が参加→離脱の順も検証
    let first = driver_coord.sync(true);
    assert_eq!(first.role, TelemetryOwnerRole::Owner);
    assert_eq!(
        first.owner_display_name.as_deref(),
        Some(DEFAULT_APP_DISPLAY_NAME)
    );

    let second = nav_coord.sync(true);
    assert_eq!(second.role, TelemetryOwnerRole::Standby);
    assert_eq!(
        second.owner_display_name.as_deref(),
        Some(DEFAULT_APP_DISPLAY_NAME)
    );

    // Driver が離脱すると Navigator が即座に Owner へ昇格する
    driver_coord.leave();
    let promoted = nav_coord.sync(true);
    assert_eq!(promoted.role, TelemetryOwnerRole::Owner);
    assert_eq!(
        promoted.owner_display_name.as_deref(),
        Some("Machirun Navigator")
    );

    nav_coord.leave();
    let _ = std::fs::remove_dir_all(&temp_dir);
}
