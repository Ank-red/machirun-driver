//! ループバック限定 OSC `/usercamera/Pose` 受信および Machirun アプリ間共有リレーサービス。
//!
//! - 外部ネットワークへは絶対にバインドせず、`127.0.0.1` 固定で待ち受ける。
//! - `SO_REUSEADDR` を使用しない排他バインドで Leader を決定し、ポート競合時は
//!   `/machirun/osc/*` 制御メッセージで既存 Leader への Follower 購読を試みる。
//! - Leader はバインドソケットから直接送信し（Windows では `SIO_UDP_CONNRESET` 無効化で
//!   `WSAECONNRESET` による受信停滞を回避）、Follower 側で `peer == leader_addr` と `nonce` を厳格検証する。
//! - 停止要求またはアプリ終了時に `yield` / `unsub` を送出し、スレッドとソケットを確実に解放する。

use super::osc_codec::{
    DecodedOscDatagram, RelayControlMessage, decode_incoming_datagram, disable_udp_connreset,
    encode_ack, encode_sub, encode_unsub, encode_yield,
};
#[cfg(test)]
use super::osc_codec::{MAX_APP_ID_LEN, MAX_BUNDLE_DEPTH, push_osc_padded_string};
pub use super::osc_codec::{OscPosePayload, OscPoseStatus, OscRelayMode};
use std::collections::hash_map::RandomState;
use std::hash::BuildHasher;
use std::io::ErrorKind;
use std::net::{SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// フロントエンドへ座標更新を通知する Tauri イベント名
pub const EVENT_OSC_POSE: &str = "machirun://osc-pose";

/// フロントエンドへリレー稼働状態の変化を通知する Tauri イベント名
pub const EVENT_OSC_POSE_STATUS: &str = "machirun://osc-pose-status";

/// VRChat OSC の既定ループバック受信ポート
pub const DEFAULT_OSC_POSE_PORT: u16 = 9001;

/// Machirun 制御プロトコル上の自アプリ識別子
const DEFAULT_APP_ID: &str = "machirun-driver";

/// 同時に中継するループバック購読者の上限数
const MAX_SUBSCRIBERS: usize = 16;

/// 座標通知の最小送信間隔（約 30Hz — 6DoF 運動学検知のナイキスト周波数を保全）
const MIN_EMIT_INTERVAL: Duration = Duration::from_millis(33);

/// UDP 受信バッファサイズ（転送対象パケットの切り詰めを防ぐ余裕サイズ）
const MAX_UDP_PACKET_BYTES: usize = 8192;

/// ハンドシェイク待機中の個別ソケット読み取りタイムアウト上限
const HANDSHAKE_SLICE_TIMEOUT: Duration = Duration::from_millis(25);

/// `yield` 受信直後の再バインド待機時間（旧 Leader のソケット解放猶予）
const YIELD_REBIND_DELAY: Duration = Duration::from_millis(20);

/// 非一時エラー連続時の極短ウェイト（50ms スリープを発生させない）
const TRANSIENT_ERROR_BACKOFF: Duration = Duration::from_millis(2);

/// リレープロトコルの各種タイミング設定（テスト時は短縮可能）
#[derive(Debug, Clone, Copy)]
pub(crate) struct RelayTimings {
    pub sub_retry_interval: Duration,
    pub sub_total_timeout: Duration,
    pub subscriber_ttl: Duration,
    pub heartbeat_interval: Duration,
    pub leader_timeout: Duration,
    pub socket_read_timeout: Duration,
}

impl Default for RelayTimings {
    fn default() -> Self {
        Self {
            sub_retry_interval: Duration::from_millis(100),
            sub_total_timeout: Duration::from_millis(250),
            subscriber_ttl: Duration::from_secs(6),
            heartbeat_interval: Duration::from_secs(2),
            leader_timeout: Duration::from_secs(5),
            socket_read_timeout: Duration::from_millis(100),
        }
    }
}

/// Leader が保持する購読者エントリ
struct SubscriberEntry {
    addr: SocketAddr,
    app_id: String,
    nonce: i32,
    last_seen: Instant,
}

/// 役割交渉で確立したソケット組（Leader はバインドソケットから直接送信し送信元ポート検証を成立させる）
enum NegotiatedRole {
    Leader {
        rx_socket: UdpSocket,
    },
    Follower {
        rx_socket: UdpSocket,
        leader_port: u16,
        session_nonce: i32,
    },
}

/// 稼働中のリレーインスタンス（単体テストで複数インスタンス並列起動可能）
pub(crate) struct RelayHandle {
    running: Arc<AtomicBool>,
    join_handle: Option<thread::JoinHandle<()>>,
    pub(crate) initial_status: OscPoseStatus,
}

impl RelayHandle {
    /// スレッドを安全に停止し、ソケットと `yield` / `unsub` 送信を完了させる
    pub(crate) fn stop(mut self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

/// Tauri 側セッション状態
struct OscPoseSession {
    handle: RelayHandle,
    port: u16,
}

type PoseCallback = Arc<dyn Fn(OscPosePayload) + Send + Sync>;
type StatusCallback = Arc<dyn Fn(OscPoseStatus) + Send + Sync>;

static SESSION: Mutex<Option<OscPoseSession>> = Mutex::new(None);
static LATEST_STATUS: Mutex<OscPoseStatus> =
    Mutex::new(OscPoseStatus::stopped(DEFAULT_OSC_POSE_PORT));

/// 現在の OSC 受信・リレー状態を取得する
pub fn get_status() -> OscPoseStatus {
    LATEST_STATUS
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| OscPoseStatus::stopped(DEFAULT_OSC_POSE_PORT))
}

/// ループバック（`127.0.0.1:<port>`）限定の OSC 受信または Machirun アプリ間共有を開始する
pub fn start_listener(app: AppHandle, port: Option<u16>) -> Result<OscPoseStatus, String> {
    let target_port = port.unwrap_or(DEFAULT_OSC_POSE_PORT);
    if target_port == 0 {
        let msg = "OSC 受信ポート番号は 1〜65535 の範囲で指定してください".to_string();
        let conflict = OscPoseStatus {
            mode: OscRelayMode::Conflict,
            port: target_port,
            leader_port: None,
            subscriber_count: 0,
            error: Some(msg.clone()),
        };
        set_latest_status_and_emit(&app, conflict);
        return Err(msg);
    }

    stop_internal_with_app(Some(&app));

    let running_gate = Arc::new(AtomicBool::new(true));
    let pose_app = app.clone();
    let on_pose: PoseCallback = Arc::new(move |payload| {
        let _ = pose_app.emit(EVENT_OSC_POSE, payload);
    });

    let status_app = app.clone();
    let status_gate = Arc::clone(&running_gate);
    let on_status: StatusCallback = Arc::new(move |status| {
        if status_gate.load(Ordering::SeqCst) {
            set_latest_status_and_emit(&status_app, status);
        }
    });

    match spawn_relay(
        target_port,
        DEFAULT_APP_ID.to_string(),
        RelayTimings::default(),
        running_gate,
        on_pose,
        on_status,
    ) {
        Ok(handle) => {
            let status = handle.initial_status.clone();
            set_latest_status_and_emit(&app, status.clone());
            if let Ok(mut guard) = SESSION.lock() {
                *guard = Some(OscPoseSession {
                    handle,
                    port: target_port,
                });
            }
            Ok(status)
        }
        Err(msg) => {
            let conflict = OscPoseStatus {
                mode: OscRelayMode::Conflict,
                port: target_port,
                leader_port: None,
                subscriber_count: 0,
                error: Some(msg.clone()),
            };
            set_latest_status_and_emit(&app, conflict);
            Err(msg)
        }
    }
}

/// 稼働中の OSC 受信リスナーを安全に停止し、スレッドとソケットを解放する
pub fn stop_internal() {
    stop_internal_with_app(None);
}

/// Tauri 側で停止し、必要に応じて `Stopped` 状態イベントを通知する
pub fn stop_listener(app: Option<&AppHandle>) -> OscPoseStatus {
    stop_internal_with_app(app);
    get_status()
}

fn stop_internal_with_app(app: Option<&AppHandle>) {
    let taken = SESSION.lock().ok().and_then(|mut guard| guard.take());
    let stopped_port = taken
        .as_ref()
        .map(|s| s.port)
        .unwrap_or_else(|| get_status().port);

    if let Some(sess) = taken {
        sess.handle.stop();
    }

    let stopped = OscPoseStatus::stopped(stopped_port);
    if let Some(handle) = app {
        set_latest_status_and_emit(handle, stopped);
    } else if let Ok(mut guard) = LATEST_STATUS.lock() {
        *guard = stopped;
    }
}

fn set_latest_status_and_emit(app: &AppHandle, status: OscPoseStatus) {
    if let Ok(mut guard) = LATEST_STATUS.lock() {
        *guard = status.clone();
    }
    let _ = app.emit(EVENT_OSC_POSE_STATUS, status);
}

/// 指定ポートで Leader 排他バインドまたは Follower 購読を開始し、ワーカースレッドを起動する
pub(crate) fn spawn_relay(
    target_port: u16,
    app_id: String,
    timings: RelayTimings,
    running: Arc<AtomicBool>,
    on_pose: PoseCallback,
    on_status: StatusCallback,
) -> Result<RelayHandle, String> {
    if target_port == 0 {
        return Err("OSC 受信ポート番号は 1〜65535 の範囲で指定してください".to_string());
    }

    let negotiated = negotiate_role(target_port, &app_id, timings)?;
    let initial_status = match &negotiated {
        NegotiatedRole::Leader { .. } => OscPoseStatus {
            mode: OscRelayMode::Leader,
            port: target_port,
            leader_port: Some(target_port),
            subscriber_count: 0,
            error: None,
        },
        NegotiatedRole::Follower { leader_port, .. } => OscPoseStatus {
            mode: OscRelayMode::Follower,
            port: target_port,
            leader_port: Some(*leader_port),
            subscriber_count: 0,
            error: None,
        },
    };

    let thread_running = Arc::clone(&running);
    let join_handle = thread::spawn(move || {
        let mut last_emit = Instant::now() - MIN_EMIT_INTERVAL;
        match negotiated {
            NegotiatedRole::Leader { rx_socket } => {
                run_leader_loop(
                    target_port,
                    rx_socket,
                    timings,
                    &thread_running,
                    &on_pose,
                    &on_status,
                    &mut last_emit,
                );
            }
            NegotiatedRole::Follower {
                rx_socket,
                leader_port,
                session_nonce,
            } => {
                run_follower_loop(
                    target_port,
                    app_id,
                    rx_socket,
                    leader_port,
                    session_nonce,
                    timings,
                    &thread_running,
                    &on_pose,
                    &on_status,
                    &mut last_emit,
                );
            }
        }
    });

    Ok(RelayHandle {
        running,
        join_handle: Some(join_handle),
        initial_status,
    })
}

/// ポート排他バインドを試し、`AddrInUse` 時のみ既存 Leader への購読ハンドシェイクを行う
fn negotiate_role(
    target_port: u16,
    app_id: &str,
    timings: RelayTimings,
) -> Result<NegotiatedRole, String> {
    let bind_addr = format!("127.0.0.1:{target_port}");
    match UdpSocket::bind(&bind_addr) {
        Ok(rx_socket) => {
            disable_udp_connreset(&rx_socket);
            rx_socket
                .set_read_timeout(Some(timings.socket_read_timeout))
                .map_err(|e| format!("OSC ソケットタイムアウト設定に失敗しました: {e}"))?;
            Ok(NegotiatedRole::Leader { rx_socket })
        }
        Err(err) if err.kind() == ErrorKind::AddrInUse => {
            handshake_follower(target_port, app_id, timings)
        }
        Err(err) => Err(format!(
            "OSC ループバック受信の待受開始に失敗しました ({bind_addr}): {err}"
        )),
    }
}

/// 既存 Leader へ `/machirun/osc/sub` を最大 2 回（0ms / 100ms、合計 250ms）送り `ack` を待つ
fn handshake_follower(
    target_port: u16,
    app_id: &str,
    timings: RelayTimings,
) -> Result<NegotiatedRole, String> {
    let rx_socket = UdpSocket::bind("127.0.0.1:0")
        .map_err(|e| format!("OSC 共有受信ソケットの作成に失敗しました: {e}"))?;
    disable_udp_connreset(&rx_socket);
    let leader_addr: SocketAddr = format!("127.0.0.1:{target_port}")
        .parse()
        .map_err(|e| format!("OSC 宛先アドレスの解析に失敗しました: {e}"))?;

    let nonce = next_nonce();
    let sub_packet = encode_sub(nonce, app_id);
    let _ = rx_socket.send_to(&sub_packet, leader_addr);

    let start = Instant::now();
    let mut sent_retry = false;
    let mut buf = [0u8; MAX_UDP_PACKET_BYTES];

    while start.elapsed() < timings.sub_total_timeout {
        if !sent_retry && start.elapsed() >= timings.sub_retry_interval {
            sent_retry = true;
            let _ = rx_socket.send_to(&sub_packet, leader_addr);
        }

        let remaining = timings.sub_total_timeout.saturating_sub(start.elapsed());
        if remaining.is_zero() {
            break;
        }
        let slice = remaining.min(HANDSHAKE_SLICE_TIMEOUT);
        let _ = rx_socket.set_read_timeout(Some(slice));

        match rx_socket.recv_from(&mut buf) {
            Ok((len, peer)) if peer == leader_addr => {
                if let Some(DecodedOscDatagram::Control(RelayControlMessage::Ack {
                    nonce: ack_nonce,
                    leader_port,
                })) = decode_incoming_datagram(&buf[..len])
                    && ack_nonce == nonce
                    && leader_port == target_port
                {
                    let _ = rx_socket.set_read_timeout(Some(timings.socket_read_timeout));
                    return Ok(NegotiatedRole::Follower {
                        rx_socket,
                        leader_port,
                        session_nonce: nonce,
                    });
                }
            }
            Ok(_) => {}
            Err(err)
                if matches!(
                    err.kind(),
                    ErrorKind::WouldBlock
                        | ErrorKind::TimedOut
                        | ErrorKind::ConnectionReset
                        | ErrorKind::Interrupted
                ) => {}
            Err(_) => {}
        }
    }

    Err(format!(
        "OSC 受信ポート {target_port} (127.0.0.1) は Machirun 以外のアプリケーションに使用されています。競合しているアプリを終了するか、設定画面から OSC 受信ポートを変更してください。"
    ))
}

/// Leader ループ: `/machirun/osc/*` 制御を処理しつつ、`/usercamera/*` のみを購読者へ直接転送する
#[allow(clippy::too_many_arguments)]
fn run_leader_loop(
    target_port: u16,
    rx_socket: UdpSocket,
    timings: RelayTimings,
    running: &AtomicBool,
    on_pose: &PoseCallback,
    on_status: &StatusCallback,
    last_emit: &mut Instant,
) {
    let mut buf = [0u8; MAX_UDP_PACKET_BYTES];
    let mut subscribers: Vec<SubscriberEntry> = Vec::new();
    let mut last_reported_count = 0usize;

    while running.load(Ordering::SeqCst) {
        prune_expired_subscribers(&mut subscribers, timings.subscriber_ttl);
        if subscribers.len() != last_reported_count {
            last_reported_count = subscribers.len();
            on_status(OscPoseStatus {
                mode: OscRelayMode::Leader,
                port: target_port,
                leader_port: Some(target_port),
                subscriber_count: last_reported_count,
                error: None,
            });
        }

        match rx_socket.recv_from(&mut buf) {
            Ok((len, peer)) => {
                if !peer.ip().is_loopback() {
                    continue;
                }
                let packet = &buf[..len];
                let Some(decoded) = decode_incoming_datagram(packet) else {
                    continue;
                };
                match decoded {
                    DecodedOscDatagram::Control(ctrl) => {
                        handle_leader_control_packet(
                            ctrl,
                            peer,
                            target_port,
                            &rx_socket,
                            &mut subscribers,
                            timings.subscriber_ttl,
                        );
                        if subscribers.len() != last_reported_count {
                            last_reported_count = subscribers.len();
                            on_status(OscPoseStatus {
                                mode: OscRelayMode::Leader,
                                port: target_port,
                                leader_port: Some(target_port),
                                subscriber_count: last_reported_count,
                                error: None,
                            });
                        }
                    }
                    DecodedOscDatagram::UserCamera {
                        latest_pose,
                        sanitized_payload,
                    } => {
                        let forward = sanitized_payload.as_deref().unwrap_or(packet);
                        for sub in &subscribers {
                            let _ = rx_socket.send_to(forward, sub.addr);
                        }
                        if let Some(pose) = latest_pose {
                            emit_pose_if_ready(pose, on_pose, last_emit);
                        }
                    }
                }
            }
            Err(err)
                if matches!(
                    err.kind(),
                    ErrorKind::WouldBlock
                        | ErrorKind::TimedOut
                        | ErrorKind::ConnectionReset
                        | ErrorKind::Interrupted
                ) => {}
            Err(_) => {
                thread::sleep(TRANSIENT_ERROR_BACKOFF);
            }
        }
    }

    // 停止時に生存購読者へ各自の nonce 付き yield を直接送信する
    prune_expired_subscribers(&mut subscribers, timings.subscriber_ttl);
    for sub in &subscribers {
        let yield_packet = encode_yield(target_port, sub.nonce);
        let _ = rx_socket.send_to(&yield_packet, sub.addr);
    }
}

/// Follower ループ: ハートビート維持、`yield` / タイムアウト時の自動昇格または再購読を担う
#[allow(clippy::too_many_arguments)]
fn run_follower_loop(
    target_port: u16,
    app_id: String,
    rx_socket: UdpSocket,
    leader_port: u16,
    session_nonce: i32,
    timings: RelayTimings,
    running: &AtomicBool,
    on_pose: &PoseCallback,
    on_status: &StatusCallback,
    last_emit: &mut Instant,
) {
    let mut buf = [0u8; MAX_UDP_PACKET_BYTES];
    let leader_addr: SocketAddr = match format!("127.0.0.1:{target_port}").parse() {
        Ok(addr) => addr,
        Err(_) => return,
    };
    let mut current_leader_port = leader_port;
    let mut last_leader_activity = Instant::now();
    let mut last_heartbeat = Instant::now();

    while running.load(Ordering::SeqCst) {
        if last_heartbeat.elapsed() >= timings.heartbeat_interval {
            let sub_packet = encode_sub(session_nonce, &app_id);
            let _ = rx_socket.send_to(&sub_packet, leader_addr);
            last_heartbeat = Instant::now();
        }

        if last_leader_activity.elapsed() >= timings.leader_timeout {
            drop(rx_socket);
            let _ = promote_or_resubscribe(
                target_port,
                app_id,
                timings,
                running,
                on_pose,
                on_status,
                last_emit,
            );
            return;
        }

        match rx_socket.recv_from(&mut buf) {
            Ok((len, peer)) => {
                // Leader バインドソケット以外からの偽装制御・偽座標を厳格に拒否する
                if peer != leader_addr {
                    continue;
                }
                let Some(decoded) = decode_incoming_datagram(&buf[..len]) else {
                    continue;
                };
                match decoded {
                    DecodedOscDatagram::Control(RelayControlMessage::Ack {
                        nonce,
                        leader_port: ack_port,
                    }) if nonce == session_nonce && ack_port == target_port => {
                        current_leader_port = ack_port;
                        last_leader_activity = Instant::now();
                    }
                    DecodedOscDatagram::Control(RelayControlMessage::Yield {
                        leader_port: y_port,
                        nonce,
                    }) if (y_port == current_leader_port || y_port == target_port)
                        && nonce.is_none_or(|n| n == session_nonce) =>
                    {
                        drop(rx_socket);
                        let _ = promote_or_resubscribe(
                            target_port,
                            app_id,
                            timings,
                            running,
                            on_pose,
                            on_status,
                            last_emit,
                        );
                        return;
                    }
                    DecodedOscDatagram::Control(_) => {}
                    DecodedOscDatagram::UserCamera { latest_pose, .. } => {
                        last_leader_activity = Instant::now();
                        if let Some(pose) = latest_pose {
                            emit_pose_if_ready(pose, on_pose, last_emit);
                        }
                    }
                }
            }
            Err(err)
                if matches!(
                    err.kind(),
                    ErrorKind::WouldBlock
                        | ErrorKind::TimedOut
                        | ErrorKind::ConnectionReset
                        | ErrorKind::Interrupted
                ) => {}
            Err(_) => {
                thread::sleep(TRANSIENT_ERROR_BACKOFF);
            }
        }
    }

    let unsub_packet = encode_unsub(session_nonce, &app_id);
    let _ = rx_socket.send_to(&unsub_packet, leader_addr);
}

/// `yield` 受信または Leader タイムアウト後に Leader 昇格または新 Leader への再購読を試みる
fn promote_or_resubscribe(
    target_port: u16,
    app_id: String,
    timings: RelayTimings,
    running: &AtomicBool,
    on_pose: &PoseCallback,
    on_status: &StatusCallback,
    last_emit: &mut Instant,
) -> bool {
    if !running.load(Ordering::SeqCst) {
        return false;
    }

    thread::sleep(YIELD_REBIND_DELAY);
    if !running.load(Ordering::SeqCst) {
        return false;
    }

    match negotiate_role(target_port, &app_id, timings) {
        Ok(NegotiatedRole::Leader { rx_socket }) => {
            on_status(OscPoseStatus {
                mode: OscRelayMode::Leader,
                port: target_port,
                leader_port: Some(target_port),
                subscriber_count: 0,
                error: None,
            });
            run_leader_loop(
                target_port,
                rx_socket,
                timings,
                running,
                on_pose,
                on_status,
                last_emit,
            );
            true
        }
        Ok(NegotiatedRole::Follower {
            rx_socket,
            leader_port,
            session_nonce,
        }) => {
            on_status(OscPoseStatus {
                mode: OscRelayMode::Follower,
                port: target_port,
                leader_port: Some(leader_port),
                subscriber_count: 0,
                error: None,
            });
            run_follower_loop(
                target_port,
                app_id,
                rx_socket,
                leader_port,
                session_nonce,
                timings,
                running,
                on_pose,
                on_status,
                last_emit,
            );
            true
        }
        Err(msg) => {
            on_status(OscPoseStatus {
                mode: OscRelayMode::Conflict,
                port: target_port,
                leader_port: None,
                subscriber_count: 0,
                error: Some(msg),
            });
            false
        }
    }
}

fn handle_leader_control_packet(
    ctrl: RelayControlMessage,
    peer: SocketAddr,
    target_port: u16,
    leader_socket: &UdpSocket,
    subscribers: &mut Vec<SubscriberEntry>,
    subscriber_ttl: Duration,
) {
    match ctrl {
        RelayControlMessage::Sub { nonce, app_id } => {
            prune_expired_subscribers(subscribers, subscriber_ttl);
            let now = Instant::now();
            if let Some(existing) = subscribers.iter_mut().find(|s| s.addr == peer) {
                existing.last_seen = now;
                existing.app_id = app_id;
                existing.nonce = nonce;
            } else if subscribers.len() < MAX_SUBSCRIBERS {
                subscribers.push(SubscriberEntry {
                    addr: peer,
                    app_id,
                    nonce,
                    last_seen: now,
                });
            } else {
                return;
            }
            let ack = encode_ack(nonce, target_port);
            let _ = leader_socket.send_to(&ack, peer);
        }
        RelayControlMessage::Unsub { nonce, app_id } => {
            subscribers.retain(|s| match nonce {
                Some(n) => !(s.addr == peer && s.nonce == n && s.app_id == app_id),
                None => !(s.addr == peer && s.app_id == app_id),
            });
        }
        _ => {}
    }
}

fn prune_expired_subscribers(subscribers: &mut Vec<SubscriberEntry>, ttl: Duration) {
    subscribers.retain(|s| s.last_seen.elapsed() < ttl);
}

fn emit_pose_if_ready(
    pose: (f32, f32, f32, f32, f32, f32),
    on_pose: &PoseCallback,
    last_emit: &mut Instant,
) {
    let (x, y, z, pitch_deg, yaw_deg, roll_deg) = pose;
    let now = Instant::now();
    if now.duration_since(*last_emit) < MIN_EMIT_INTERVAL {
        return;
    }
    *last_emit = now;

    let timestamp_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    on_pose(OscPosePayload {
        x,
        y,
        z,
        pitch_deg,
        yaw_deg,
        roll_deg,
        timestamp_ms,
    });
}

fn next_nonce() -> i32 {
    let raw = RandomState::new().hash_one(Instant::now());
    let masked = (raw as u32) & 0x7FFF_FFFF;
    if masked == 0 { 1 } else { masked as i32 }
}

#[cfg(test)]
#[path = "osc_pose_tests.rs"]
mod tests;
