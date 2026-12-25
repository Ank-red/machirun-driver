//! `osc_pose` サービスのパーサーおよびループバック Leader/Follower リレー単体テスト。
#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;
use crate::services::osc_codec::{
    is_relay_control_packet, parse_osc_relay_message, parse_osc_usercamera_pose,
};
use std::sync::mpsc;

fn build_pose_packet(x: f32, y: f32, z: f32, rx: f32, ry: f32, rz: f32) -> Vec<u8> {
    let mut buf = Vec::new();
    push_osc_padded_string(&mut buf, "/usercamera/Pose");
    push_osc_padded_string(&mut buf, ",ffffff");
    for v in [x, y, z, rx, ry, rz] {
        buf.extend_from_slice(&v.to_be_bytes());
    }
    buf
}

fn build_bundle(elements: &[&[u8]]) -> Vec<u8> {
    let mut bundle = Vec::new();
    bundle.extend_from_slice(b"#bundle\0");
    bundle.extend_from_slice(&0u64.to_be_bytes());
    for elem in elements {
        bundle.extend_from_slice(&(elem.len() as u32).to_be_bytes());
        bundle.extend_from_slice(elem);
    }
    bundle
}

fn reserve_free_port() -> u16 {
    let sock = UdpSocket::bind("127.0.0.1:0").expect("bind ephemeral port");
    sock.local_addr().expect("local addr").port()
}

fn fast_timings() -> RelayTimings {
    RelayTimings {
        sub_retry_interval: Duration::from_millis(60),
        sub_total_timeout: Duration::from_millis(200),
        subscriber_ttl: Duration::from_millis(600),
        heartbeat_interval: Duration::from_millis(120),
        leader_timeout: Duration::from_millis(500),
        socket_read_timeout: Duration::from_millis(40),
    }
}

#[test]
fn parses_single_usercamera_pose_message() {
    let packet = build_pose_packet(12.5, 3.0, -45.25, -4.5, 450.0, 2.25);
    let parsed = parse_osc_usercamera_pose(&packet).expect("valid pose packet");
    assert!((parsed.0 - 12.5).abs() < 1e-5);
    assert!((parsed.1 - 3.0).abs() < 1e-5);
    assert!((parsed.2 - (-45.25)).abs() < 1e-5);
    assert!((parsed.3 - (-4.5)).abs() < 1e-5);
    assert!((parsed.4 - 90.0).abs() < 1e-5);
    assert!((parsed.5 - 2.25).abs() < 1e-5);
}

#[test]
fn parses_usercamera_pose_inside_bundle() {
    let msg = build_pose_packet(-10.0, 1.5, 22.0, 1.0, -45.0, -1.5);
    let bundle = build_bundle(&[&msg]);

    let parsed = parse_osc_usercamera_pose(&bundle).expect("valid bundle pose");
    assert!((parsed.0 - (-10.0)).abs() < 1e-5);
    assert!((parsed.3 - 1.0).abs() < 1e-5);
    assert!((parsed.4 - 315.0).abs() < 1e-5);
    assert!((parsed.5 - (-1.5)).abs() < 1e-5);
}

#[test]
fn prefers_latest_valid_pose_inside_bundle_and_nested_bundle() {
    let older = build_pose_packet(1.0, 2.0, 3.0, 0.0, 10.0, 0.0);
    let newer = build_pose_packet(100.0, 5.0, 200.0, 3.0, 180.0, -2.0);
    let invalid_tail = build_pose_packet(f32::NAN, 0.0, 0.0, 0.0, 0.0, 0.0);
    let mut other = Vec::new();
    push_osc_padded_string(&mut other, "/avatar/parameters/Test");
    push_osc_padded_string(&mut other, ",f");
    other.extend_from_slice(&1.0f32.to_be_bytes());

    let bundle = build_bundle(&[&older, &newer, &invalid_tail, &other]);
    let parsed = parse_osc_usercamera_pose(&bundle).expect("latest valid bundle pose");
    assert!((parsed.0 - 100.0).abs() < 1e-5);
    assert!((parsed.2 - 200.0).abs() < 1e-5);
    assert!((parsed.3 - 3.0).abs() < 1e-5);
    assert!((parsed.4 - 180.0).abs() < 1e-5);
    assert!((parsed.5 - (-2.0)).abs() < 1e-5);

    let inner_bundle = build_bundle(&[&newer]);
    let nested = build_bundle(&[&older, &inner_bundle]);
    let nested_parsed = parse_osc_usercamera_pose(&nested).expect("nested latest pose");
    assert!((nested_parsed.0 - 100.0).abs() < 1e-5);
}

#[test]
fn rejects_excessively_nested_bundle() {
    let mut packet = build_pose_packet(1.0, 2.0, 3.0, 0.0, 0.0, 0.0);
    for _ in 0..=MAX_BUNDLE_DEPTH {
        packet = build_bundle(&[&packet]);
    }
    assert!(parse_osc_usercamera_pose(&packet).is_none());
}

#[test]
fn parses_double_mixed_and_three_or_more_args() {
    let mut doubles = Vec::new();
    push_osc_padded_string(&mut doubles, "/usercamera/Pose");
    push_osc_padded_string(&mut doubles, ",dddddd");
    for v in [10.25f64, -2.5, 30.75, 0.0, 375.0, 0.0] {
        doubles.extend_from_slice(&v.to_be_bytes());
    }
    let parsed_d = parse_osc_usercamera_pose(&doubles).expect("double pose");
    assert!((parsed_d.0 - 10.25).abs() < 1e-5);
    assert!((parsed_d.1 - (-2.5)).abs() < 1e-5);
    assert!((parsed_d.2 - 30.75).abs() < 1e-5);
    assert!((parsed_d.3 - 0.0).abs() < 1e-5);
    assert!((parsed_d.4 - 15.0).abs() < 1e-5);
    assert!((parsed_d.5 - 0.0).abs() < 1e-5);

    let mut mixed = Vec::new();
    push_osc_padded_string(&mut mixed, "/usercamera/Pose");
    push_osc_padded_string(&mut mixed, ",fdffdf");
    mixed.extend_from_slice(&1.5f32.to_be_bytes());
    mixed.extend_from_slice(&2.5f64.to_be_bytes());
    mixed.extend_from_slice(&3.5f32.to_be_bytes());
    mixed.extend_from_slice(&(-1.25f32).to_be_bytes());
    mixed.extend_from_slice(&270.0f64.to_be_bytes());
    mixed.extend_from_slice(&0.75f32.to_be_bytes());
    let parsed_m = parse_osc_usercamera_pose(&mixed).expect("mixed pose");
    assert!((parsed_m.0 - 1.5).abs() < 1e-5);
    assert!((parsed_m.1 - 2.5).abs() < 1e-5);
    assert!((parsed_m.2 - 3.5).abs() < 1e-5);
    assert!((parsed_m.3 - (-1.25)).abs() < 1e-5);
    assert!((parsed_m.4 - 270.0).abs() < 1e-5);
    assert!((parsed_m.5 - 0.75).abs() < 1e-5);

    let mut pos_only = Vec::new();
    push_osc_padded_string(&mut pos_only, "/usercamera/Pose");
    push_osc_padded_string(&mut pos_only, ",fff");
    for v in [4.0f32, 5.0, 6.0] {
        pos_only.extend_from_slice(&v.to_be_bytes());
    }
    assert_eq!(
        parse_osc_usercamera_pose(&pos_only),
        Some((4.0, 5.0, 6.0, 0.0, 0.0, 0.0))
    );
}

#[test]
fn rejects_other_addresses_short_args_and_non_finite_values() {
    let mut other = Vec::new();
    push_osc_padded_string(&mut other, "/avatar/parameters/Test");
    push_osc_padded_string(&mut other, ",f");
    other.extend_from_slice(&1.0f32.to_be_bytes());
    assert!(parse_osc_usercamera_pose(&other).is_none());

    let mut short_args = Vec::new();
    push_osc_padded_string(&mut short_args, "/usercamera/Pose");
    push_osc_padded_string(&mut short_args, ",ff");
    short_args.extend_from_slice(&1.0f32.to_be_bytes());
    short_args.extend_from_slice(&2.0f32.to_be_bytes());
    assert!(parse_osc_usercamera_pose(&short_args).is_none());

    let nan_packet = build_pose_packet(f32::NAN, 0.0, 0.0, 0.0, 0.0, 0.0);
    assert!(parse_osc_usercamera_pose(&nan_packet).is_none());

    let mut overflow_double = Vec::new();
    push_osc_padded_string(&mut overflow_double, "/usercamera/Pose");
    push_osc_padded_string(&mut overflow_double, ",ddd");
    overflow_double.extend_from_slice(&f64::MAX.to_be_bytes());
    overflow_double.extend_from_slice(&0.0f64.to_be_bytes());
    overflow_double.extend_from_slice(&0.0f64.to_be_bytes());
    assert!(parse_osc_usercamera_pose(&overflow_double).is_none());
}

#[test]
fn roundtrips_relay_control_messages_and_rejects_invalid_payloads() {
    let sub = encode_sub(12345, "machirun-navigator");
    assert!(is_relay_control_packet(&sub));
    assert_eq!(
        parse_osc_relay_message(&sub),
        Some(RelayControlMessage::Sub {
            nonce: 12345,
            app_id: "machirun-navigator".to_string()
        })
    );

    let ack = encode_ack(12345, 9001);
    assert_eq!(
        parse_osc_relay_message(&ack),
        Some(RelayControlMessage::Ack {
            nonce: 12345,
            leader_port: 9001
        })
    );

    let unsub = encode_unsub(77, "machirun-driver");
    assert_eq!(
        parse_osc_relay_message(&unsub),
        Some(RelayControlMessage::Unsub {
            nonce: Some(77),
            app_id: "machirun-driver".to_string()
        })
    );

    let yield_msg = encode_yield(9001, 55);
    assert_eq!(
        parse_osc_relay_message(&yield_msg),
        Some(RelayControlMessage::Yield {
            leader_port: 9001,
            nonce: Some(55)
        })
    );

    // ポート 0 や不正 app_id、制御空間外のアドレスを拒否
    assert!(parse_osc_relay_message(&encode_ack(1, 0)).is_none());
    assert!(parse_osc_relay_message(&encode_yield(0, 1)).is_none());
    assert!(parse_osc_relay_message(&encode_sub(1, "")).is_none());
    assert!(parse_osc_relay_message(&encode_sub(1, "bad id with space")).is_none());
    assert!(parse_osc_relay_message(&encode_sub(1, &"a".repeat(MAX_APP_ID_LEN + 1))).is_none());

    let pose = build_pose_packet(0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    assert!(!is_relay_control_packet(&pose));
    assert!(parse_osc_relay_message(&pose).is_none());
}

#[test]
fn leader_shares_packets_with_follower_and_promotes_on_yield() {
    let port = reserve_free_port();
    let timings = fast_timings();

    let (leader_pose_tx, leader_pose_rx) = mpsc::channel();
    let (leader_status_tx, leader_status_rx) = mpsc::channel();
    let leader = spawn_relay(
        port,
        "machirun-driver".to_string(),
        timings,
        Arc::new(AtomicBool::new(true)),
        Arc::new(move |p| {
            let _ = leader_pose_tx.send(p);
        }),
        Arc::new(move |s| {
            let _ = leader_status_tx.send(s);
        }),
    )
    .expect("leader should start");
    assert_eq!(leader.initial_status.mode, OscRelayMode::Leader);

    let (follower_pose_tx, follower_pose_rx) = mpsc::channel();
    let (follower_status_tx, follower_status_rx) = mpsc::channel();
    let follower = spawn_relay(
        port,
        "machirun-navigator".to_string(),
        timings,
        Arc::new(AtomicBool::new(true)),
        Arc::new(move |p| {
            let _ = follower_pose_tx.send(p);
        }),
        Arc::new(move |s| {
            let _ = follower_status_tx.send(s);
        }),
    )
    .expect("follower should subscribe");
    assert_eq!(follower.initial_status.mode, OscRelayMode::Follower);
    assert_eq!(follower.initial_status.leader_port, Some(port));

    // Leader 側で購読者数 1 を通知されること
    let leader_sub_status = leader_status_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("leader subscriber status");
    assert_eq!(leader_sub_status.subscriber_count, 1);

    // VRChat 相当の送信元から /usercamera/Pose を送ると双方に届くこと
    let sender = UdpSocket::bind("127.0.0.1:0").expect("sender socket");
    let target: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    sender
        .send_to(
            &build_pose_packet(15.0, 2.0, -30.0, -2.5, 90.0, 1.5),
            target,
        )
        .unwrap();

    let l_pose = leader_pose_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("leader receives pose");
    let f_pose = follower_pose_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("follower receives relayed pose");
    assert!((l_pose.x - 15.0).abs() < 1e-4);
    assert!((f_pose.x - 15.0).abs() < 1e-4);
    assert!((f_pose.pitch_deg - (-2.5)).abs() < 1e-4);
    assert!((f_pose.yaw_deg - 90.0).abs() < 1e-4);
    assert!((f_pose.roll_deg - 1.5).abs() < 1e-4);

    // Leader 停止で yield が送出され、Follower が自動昇格すること
    leader.stop();
    let promoted = follower_status_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("follower promoted to leader");
    assert_eq!(promoted.mode, OscRelayMode::Leader);
    assert_eq!(promoted.leader_port, Some(port));

    // 昇格後の新 Leader が直接 UDP を受信できること（10Hz 通知間隔を超えた後に送信）
    thread::sleep(MIN_EMIT_INTERVAL + Duration::from_millis(30));
    sender
        .send_to(&build_pose_packet(42.0, 1.0, 88.0, 0.0, 180.0, 0.0), target)
        .unwrap();
    let after_pose = follower_pose_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("promoted leader receives pose directly");
    assert!((after_pose.x - 42.0).abs() < 1e-4);

    follower.stop();
}

#[test]
fn leader_forwards_usercamera_only_drops_avatar_and_isolates_unsub() {
    let port = reserve_free_port();
    let leader = spawn_relay(
        port,
        "machirun-driver".to_string(),
        fast_timings(),
        Arc::new(AtomicBool::new(true)),
        Arc::new(|_| {}),
        Arc::new(|_| {}),
    )
    .expect("leader should start");

    let target: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    let sub_sock = UdpSocket::bind("127.0.0.1:0").unwrap();
    sub_sock
        .set_read_timeout(Some(Duration::from_millis(250)))
        .unwrap();
    sub_sock
        .send_to(&encode_sub(77, "explorer"), target)
        .unwrap();

    let mut buf = [0u8; 2048];
    let (len, _) = sub_sock.recv_from(&mut buf).expect("ack packet");
    assert_eq!(
        parse_osc_relay_message(&buf[..len]),
        Some(RelayControlMessage::Ack {
            nonce: 77,
            leader_port: port
        })
    );

    // 同一 app_id を名乗る別ポート・別 nonce の Unsub では購読解除されないこと
    let other_sock = UdpSocket::bind("127.0.0.1:0").unwrap();
    other_sock
        .send_to(&encode_unsub(999, "explorer"), target)
        .unwrap();
    sub_sock
        .send_to(&encode_unsub(999, "explorer"), target)
        .unwrap();

    // 制御パケットおよび /avatar/parameters/* は購読者へ転送されないこと
    let external_sender = UdpSocket::bind("127.0.0.1:0").unwrap();
    external_sender
        .send_to(&encode_yield(port, 77), target)
        .unwrap();
    let mut avatar_pkt = Vec::new();
    push_osc_padded_string(&mut avatar_pkt, "/avatar/parameters/DoorOpen");
    push_osc_padded_string(&mut avatar_pkt, ",i");
    avatar_pkt.extend_from_slice(&1i32.to_be_bytes());
    external_sender.send_to(&avatar_pkt, target).unwrap();

    // /usercamera/* パケットのみが転送されること
    let mut cam_pkt = Vec::new();
    push_osc_padded_string(&mut cam_pkt, "/usercamera/Zoom");
    push_osc_padded_string(&mut cam_pkt, ",f");
    cam_pkt.extend_from_slice(&45.0f32.to_be_bytes());
    external_sender.send_to(&cam_pkt, target).unwrap();

    let (fwd_len, peer) = sub_sock
        .recv_from(&mut buf)
        .expect("forwarded /usercamera/* packet");
    assert_eq!(peer, target);
    assert_eq!(&buf[..fwd_len], cam_pkt.as_slice());

    // 正規 nonce + 送信元ソケットの購読解除後は届かないこと
    sub_sock
        .send_to(&encode_unsub(77, "explorer"), target)
        .unwrap();
    thread::sleep(Duration::from_millis(60));
    external_sender.send_to(&cam_pkt, target).unwrap();
    assert!(sub_sock.recv_from(&mut buf).is_err());

    leader.stop();
}

#[test]
fn follower_ignores_spoofed_yield_from_non_leader_port() {
    let port = reserve_free_port();
    let (status_tx, status_rx) = mpsc::channel();
    let leader = spawn_relay(
        port,
        "machirun-driver".to_string(),
        fast_timings(),
        Arc::new(AtomicBool::new(true)),
        Arc::new(|_| {}),
        Arc::new(|_| {}),
    )
    .expect("leader should start");

    let follower = spawn_relay(
        port,
        "machirun-navigator".to_string(),
        fast_timings(),
        Arc::new(AtomicBool::new(true)),
        Arc::new(|_| {}),
        Arc::new(move |s| {
            let _ = status_tx.send(s);
        }),
    )
    .expect("follower should subscribe");
    assert_eq!(follower.initial_status.mode, OscRelayMode::Follower);

    // 送信元ポートが Leader ではない偽装 Yield は Leader 側を通らず無視され、Follower が維持されること
    let spoofer = UdpSocket::bind("127.0.0.1:0").unwrap();
    let target: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    spoofer.send_to(&encode_yield(port, 1), target).unwrap();
    assert!(status_rx.recv_timeout(Duration::from_millis(180)).is_err());

    follower.stop();
    leader.stop();
}

#[test]
fn leader_handles_closed_subscriber_without_stalling_other_subscribers() {
    let port = reserve_free_port();
    let leader = spawn_relay(
        port,
        "machirun-driver".to_string(),
        fast_timings(),
        Arc::new(AtomicBool::new(true)),
        Arc::new(|_| {}),
        Arc::new(|_| {}),
    )
    .expect("leader should start");

    let target: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    let dead_sub = UdpSocket::bind("127.0.0.1:0").unwrap();
    dead_sub
        .set_read_timeout(Some(Duration::from_millis(300)))
        .unwrap();
    dead_sub
        .send_to(&encode_sub(1, "dead-app"), target)
        .unwrap();
    let mut buf = [0u8; 2048];
    let _ = dead_sub.recv_from(&mut buf).expect("dead ack");
    drop(dead_sub);

    let alive_sub = UdpSocket::bind("127.0.0.1:0").unwrap();
    alive_sub
        .set_read_timeout(Some(Duration::from_millis(400)))
        .unwrap();
    alive_sub
        .send_to(&encode_sub(2, "alive-app"), target)
        .unwrap();
    let _ = alive_sub.recv_from(&mut buf).expect("alive ack");

    let sender = UdpSocket::bind("127.0.0.1:0").unwrap();
    let packet = build_pose_packet(1.0, 2.0, 3.0, 0.0, 45.0, 0.0);
    let started = Instant::now();
    for _ in 0..5 {
        sender.send_to(&packet, target).unwrap();
        let (len, _) = alive_sub
            .recv_from(&mut buf)
            .expect("alive subscriber keeps receiving");
        assert_eq!(&buf[..len], packet.as_slice());
    }
    assert!(
        started.elapsed() < Duration::from_millis(200),
        "closed subscriber must not trigger 50ms sleep stalls (elapsed={:?})",
        started.elapsed()
    );

    leader.stop();
}

#[test]
fn leader_prunes_expired_subscribers_and_caps_at_max() {
    let port = reserve_free_port();
    let (status_tx, status_rx) = mpsc::channel();
    let timings = RelayTimings {
        subscriber_ttl: Duration::from_millis(200),
        socket_read_timeout: Duration::from_millis(30),
        ..fast_timings()
    };

    let leader = spawn_relay(
        port,
        "machirun-driver".to_string(),
        timings,
        Arc::new(AtomicBool::new(true)),
        Arc::new(|_| {}),
        Arc::new(move |s| {
            let _ = status_tx.send(s);
        }),
    )
    .expect("leader should start");

    let target: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    let mut sockets = Vec::new();
    let mut buf = [0u8; 512];
    for idx in 0..MAX_SUBSCRIBERS {
        let sock = UdpSocket::bind("127.0.0.1:0").unwrap();
        sock.set_read_timeout(Some(Duration::from_millis(200)))
            .unwrap();
        sock.send_to(&encode_sub(idx as i32 + 1, &format!("app-{idx}")), target)
            .unwrap();
        let _ = sock.recv_from(&mut buf).expect("within cap receives ack");
        sockets.push(sock);
    }

    // 17 件目は上限超過で ack が返らないこと
    let overflow = UdpSocket::bind("127.0.0.1:0").unwrap();
    overflow
        .set_read_timeout(Some(Duration::from_millis(80)))
        .unwrap();
    overflow
        .send_to(&encode_sub(999, "overflow-app"), target)
        .unwrap();
    assert!(overflow.recv_from(&mut buf).is_err());

    // TTL 経過後に購読者数が 0 へ掃除されること
    let deadline = Instant::now() + Duration::from_secs(2);
    let mut pruned = false;
    while Instant::now() < deadline {
        if let Ok(st) = status_rx.recv_timeout(Duration::from_millis(100))
            && st.subscriber_count == 0
        {
            pruned = true;
            break;
        }
    }
    assert!(pruned, "expired subscribers should be pruned after TTL");

    leader.stop();
}

#[test]
fn reports_conflict_error_when_non_machirun_app_occupies_port() {
    let dummy_blocker = UdpSocket::bind("127.0.0.1:0").expect("dummy blocker");
    let port = dummy_blocker.local_addr().unwrap().port();
    let started = Instant::now();

    let result = spawn_relay(
        port,
        "machirun-driver".to_string(),
        RelayTimings::default(),
        Arc::new(AtomicBool::new(true)),
        Arc::new(|_| {}),
        Arc::new(|_| {}),
    );

    assert!(result.is_err());
    let err_msg = match result {
        Err(msg) => msg,
        Ok(_) => unreachable!(),
    };
    assert!(err_msg.contains(&port.to_string()));
    assert!(err_msg.contains("Machirun 以外"));
    assert!(started.elapsed() >= Duration::from_millis(220));
    assert!(started.elapsed() < Duration::from_secs(1));
}

#[test]
fn follower_reports_conflict_or_promotes_after_leader_timeout() {
    let port = reserve_free_port();
    let fake_leader = UdpSocket::bind(format!("127.0.0.1:{port}")).expect("fake leader bind");
    fake_leader
        .set_read_timeout(Some(Duration::from_millis(200)))
        .unwrap();

    let (status_tx, status_rx) = mpsc::channel();
    let fake_leader_thread = thread::spawn(move || {
        let mut buf = [0u8; 1024];
        if let Ok((len, peer)) = fake_leader.recv_from(&mut buf)
            && let Some(RelayControlMessage::Sub { nonce, .. }) =
                parse_osc_relay_message(&buf[..len])
        {
            // 初回のみ ack を返し、その後は応答せずソケットを解放する
            let _ = fake_leader.send_to(&encode_ack(nonce, port), peer);
        }
        thread::sleep(Duration::from_millis(60));
        drop(fake_leader);
    });

    let timings = RelayTimings {
        sub_retry_interval: Duration::from_millis(50),
        sub_total_timeout: Duration::from_millis(160),
        heartbeat_interval: Duration::from_millis(100),
        leader_timeout: Duration::from_millis(250),
        socket_read_timeout: Duration::from_millis(30),
        ..fast_timings()
    };

    let follower = spawn_relay(
        port,
        "machirun-driver".to_string(),
        timings,
        Arc::new(AtomicBool::new(true)),
        Arc::new(|_| {}),
        Arc::new(move |s| {
            let _ = status_tx.send(s);
        }),
    )
    .expect("follower should attach via initial ack");
    assert_eq!(follower.initial_status.mode, OscRelayMode::Follower);

    let promoted = status_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("follower should promote after leader timeout");
    assert_eq!(promoted.mode, OscRelayMode::Leader);
    assert_eq!(promoted.leader_port, Some(port));

    fake_leader_thread.join().unwrap();
    follower.stop();
}

#[test]
fn decode_incoming_datagram_sanitizes_mixed_bundle() {
    let mut avatar = Vec::new();
    push_osc_padded_string(&mut avatar, "/avatar/parameters/VelocityZ");
    push_osc_padded_string(&mut avatar, ",f");
    avatar.extend_from_slice(&9.5f32.to_be_bytes());
    let pose = build_pose_packet(3.0, 4.0, 5.0, 0.0, 120.0, 0.0);
    let mixed = build_bundle(&[&avatar, &pose]);

    match decode_incoming_datagram(&mixed) {
        Some(DecodedOscDatagram::UserCamera {
            latest_pose: Some(p),
            sanitized_payload: Some(bytes),
        }) => {
            assert!((p.0 - 3.0).abs() < 1e-5);
            assert!(bytes.starts_with(b"#bundle\0"));
            assert!(
                !bytes
                    .windows(b"/avatar/parameters/".len())
                    .any(|w| w == b"/avatar/parameters/")
            );
            let reparsed = parse_osc_usercamera_pose(&bytes).expect("pose preserved");
            assert!((reparsed.2 - 5.0).abs() < 1e-5);
        }
        other => panic!("expected sanitized UserCamera, got {other:?}"),
    }

    // 純粋な単一 /usercamera/Pose メッセージはゼロコピー（sanitized_payload = None）
    match decode_incoming_datagram(&pose) {
        Some(DecodedOscDatagram::UserCamera {
            latest_pose: Some(_),
            sanitized_payload: None,
        }) => {}
        other => panic!("expected pure zero-copy UserCamera, got {other:?}"),
    }
}
