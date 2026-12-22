//! ループバック限定 OSC `/usercamera/Pose` 受信および Machirun アプリ間共有リレーサービス。
//!
//! - 外部ネットワークへは絶対にバインドせず、`127.0.0.1` 固定で待ち受ける。
//! - `SO_REUSEADDR` を使用しない排他バインドで Leader を決定し、ポート競合時は
//!   `/machirun/osc/*` 制御メッセージで既存 Leader への Follower 購読を試みる。
//! - Leader は別エフェメラルソケット（`127.0.0.1:0`）から送信することで、
//!   Windows の `WSAECONNRESET` (10054) による受信停滞・スリープを回避する。
//! - 停止要求またはアプリ終了時に `yield` / `unsub` を送出し、スレッドとソケットを確実に解放する。

#[cfg(test)]
use super::osc_codec::{MAX_APP_ID_LEN, MAX_BUNDLE_DEPTH, push_osc_padded_string};
use super::osc_codec::{
    RelayControlMessage, encode_ack, encode_sub, encode_unsub, encode_yield,
    is_relay_control_packet, parse_osc_relay_message, parse_osc_usercamera_pose,
};
use serde::Serialize;
use std::io::ErrorKind;
use std::net::{SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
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

/// 座標通知の最小送信間隔（10Hz 上限）
const MIN_EMIT_INTERVAL: Duration = Duration::from_millis(100);

/// UDP 受信バッファサイズ（転送対象パケットの切り詰めを防ぐ余裕サイズ）
const MAX_UDP_PACKET_BYTES: usize = 8192;

/// ハンドシェイク待機中の個別ソケット読み取りタイムアウト上限
const HANDSHAKE_SLICE_TIMEOUT: Duration = Duration::from_millis(25);

/// `yield` 受信直後の再バインド待機時間（旧 Leader のソケット解放猶予）
const YIELD_REBIND_DELAY: Duration = Duration::from_millis(20);

/// 非一時エラー連続時の極短ウェイト（50ms スリープを発生させない）
const TRANSIENT_ERROR_BACKOFF: Duration = Duration::from_millis(2);

/// ハンドシェイク用 nonce カウンタ
static NEXT_NONCE: AtomicI32 = AtomicI32::new(1);

/// OSC 受信リレーの動作モード
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OscRelayMode {
    /// 停止中
    Stopped,
    /// ポートを排他保持して直接受信・他アプリへ中継中
    Leader,
    /// 既存 Leader からのループバック共有受信中
    Follower,
    /// 外部非 Machirun アプリ占有等で受信不可
    Conflict,
}

/// フロントエンドへ返す OSC 受信・リレー状態
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OscPoseStatus {
    /// 現在のリレー動作モード
    pub mode: OscRelayMode,
    /// 対象ループバックポート番号（1〜65535）
    pub port: u16,
    /// 共有元または自身が保持中の Leader ポート番号（停止・競合時は `None`）
    pub leader_port: Option<u16>,
    /// Leader 稼働時の現在購読者数（0〜16）
    pub subscriber_count: usize,
    /// エラーメッセージ（正常時は `None`）
    pub error: Option<String>,
}

impl OscPoseStatus {
    /// 停止状態の初期値を生成する
    pub const fn stopped(port: u16) -> Self {
        Self {
            mode: OscRelayMode::Stopped,
            port,
            leader_port: None,
            subscriber_count: 0,
            error: None,
        }
    }
}

/// フロントエンドへ送出する座標ペイロード
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OscPosePayload {
    /// ワールド X 座標（メートル）
    pub x: f32,
    /// ワールド Y 座標（メートル）
    pub y: f32,
    /// ワールド Z 座標（メートル）
    pub z: f32,
    /// ヨー角（度、0〜360）
    pub yaw_deg: f32,
    /// 受信時刻（Unix ミリ秒）
    pub timestamp_ms: u64,
}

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
    last_seen: Instant,
}

/// 役割交渉で確立したソケット組
enum NegotiatedRole {
    Leader {
        rx_socket: UdpSocket,
        tx_socket: UdpSocket,
    },
    Follower {
        rx_socket: UdpSocket,
        leader_port: u16,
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
            NegotiatedRole::Leader {
                rx_socket,
                tx_socket,
            } => {
                run_leader_loop(
                    target_port,
                    rx_socket,
                    tx_socket,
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
            } => {
                run_follower_loop(
                    target_port,
                    app_id,
                    rx_socket,
                    leader_port,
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
            rx_socket
                .set_read_timeout(Some(timings.socket_read_timeout))
                .map_err(|e| format!("OSC ソケットタイムアウト設定に失敗しました: {e}"))?;
            let tx_socket = UdpSocket::bind("127.0.0.1:0")
                .map_err(|e| format!("OSC 転送用ソケットの作成に失敗しました: {e}"))?;
            Ok(NegotiatedRole::Leader {
                rx_socket,
                tx_socket,
            })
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
            Ok((len, peer)) if peer.ip().is_loopback() => {
                if let Some(RelayControlMessage::Ack {
                    nonce: ack_nonce,
                    leader_port,
                }) = parse_osc_relay_message(&buf[..len])
                    && ack_nonce == nonce
                {
                    let _ = rx_socket.set_read_timeout(Some(timings.socket_read_timeout));
                    return Ok(NegotiatedRole::Follower {
                        rx_socket,
                        leader_port,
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

/// Leader ループ: `/machirun/osc/*` 制御を処理しつつ、その他全 UDP パケットを購読者へ即転送する
#[allow(clippy::too_many_arguments)]
fn run_leader_loop(
    target_port: u16,
    rx_socket: UdpSocket,
    tx_socket: UdpSocket,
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
                if is_relay_control_packet(packet) {
                    handle_leader_control_packet(
                        packet,
                        peer,
                        target_port,
                        &tx_socket,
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
                    continue;
                }

                // 制御パケット以外は全生存購読者へ即転送する（送信エラーで待機・停止しない）
                for sub in &subscribers {
                    let _ = tx_socket.send_to(packet, sub.addr);
                }

                emit_pose_if_ready(packet, on_pose, last_emit);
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

    // 停止時に生存購読者へ yield を通知して自動昇格・再購読を即座に促す
    let yield_packet = encode_yield(target_port);
    prune_expired_subscribers(&mut subscribers, timings.subscriber_ttl);
    for sub in &subscribers {
        let _ = tx_socket.send_to(&yield_packet, sub.addr);
    }
}

/// Follower ループ: ハートビート維持、`yield` / タイムアウト時の自動昇格または再購読を担う
#[allow(clippy::too_many_arguments)]
fn run_follower_loop(
    target_port: u16,
    app_id: String,
    rx_socket: UdpSocket,
    leader_port: u16,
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
            let nonce = next_nonce();
            let sub_packet = encode_sub(nonce, &app_id);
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
                if !peer.ip().is_loopback() {
                    continue;
                }
                let packet = &buf[..len];
                if is_relay_control_packet(packet) {
                    match parse_osc_relay_message(packet) {
                        Some(RelayControlMessage::Ack { leader_port, .. }) => {
                            current_leader_port = leader_port;
                            last_leader_activity = Instant::now();
                        }
                        Some(RelayControlMessage::Yield { leader_port })
                            if leader_port == current_leader_port || leader_port == target_port =>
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
                        _ => {}
                    }
                    continue;
                }

                last_leader_activity = Instant::now();
                emit_pose_if_ready(packet, on_pose, last_emit);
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

    let unsub_packet = encode_unsub(&app_id);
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

    // 旧 Leader のソケット解放と競合しないよう極短待機してから再交渉する
    thread::sleep(YIELD_REBIND_DELAY);
    if !running.load(Ordering::SeqCst) {
        return false;
    }

    match negotiate_role(target_port, &app_id, timings) {
        Ok(NegotiatedRole::Leader {
            rx_socket,
            tx_socket,
        }) => {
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
                tx_socket,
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
    packet: &[u8],
    peer: SocketAddr,
    target_port: u16,
    tx_socket: &UdpSocket,
    subscribers: &mut Vec<SubscriberEntry>,
    subscriber_ttl: Duration,
) {
    match parse_osc_relay_message(packet) {
        Some(RelayControlMessage::Sub { nonce, app_id }) => {
            prune_expired_subscribers(subscribers, subscriber_ttl);
            let now = Instant::now();
            if let Some(existing) = subscribers.iter_mut().find(|s| s.addr == peer) {
                existing.last_seen = now;
                existing.app_id = app_id;
            } else if subscribers.len() < MAX_SUBSCRIBERS {
                subscribers.push(SubscriberEntry {
                    addr: peer,
                    app_id,
                    last_seen: now,
                });
            } else if let Some(same_app) = subscribers.iter_mut().find(|s| s.app_id == app_id) {
                same_app.addr = peer;
                same_app.last_seen = now;
            } else {
                return;
            }
            let ack = encode_ack(nonce, target_port);
            let _ = tx_socket.send_to(&ack, peer);
        }
        Some(RelayControlMessage::Unsub { app_id }) => {
            if let Some(pos) = subscribers.iter().position(|s| s.addr == peer) {
                subscribers.swap_remove(pos);
            } else {
                subscribers.retain(|s| s.app_id != app_id);
            }
        }
        _ => {}
    }
}

fn prune_expired_subscribers(subscribers: &mut Vec<SubscriberEntry>, ttl: Duration) {
    subscribers.retain(|s| s.last_seen.elapsed() < ttl);
}

fn emit_pose_if_ready(packet: &[u8], on_pose: &PoseCallback, last_emit: &mut Instant) {
    let Some((x, y, z, yaw_deg)) = parse_osc_usercamera_pose(packet) else {
        return;
    };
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
        yaw_deg,
        timestamp_ms,
    });
}

fn next_nonce() -> i32 {
    let seq = NEXT_NONCE.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| (d.subsec_nanos() & 0x3FFF_FFFF) as i32)
        .unwrap_or(0);
    (seq.wrapping_mul(16_645).wrapping_add(nanos)) & 0x7FFF_FFFF
}

#[cfg(test)]
#[path = "osc_pose_tests.rs"]
mod tests;
