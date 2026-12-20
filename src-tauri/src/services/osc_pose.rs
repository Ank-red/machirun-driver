//! ループバック限定 OSC `/usercamera/Pose` 受信サービス（オプトイン時のみ起動）。
//!
//! - 外部ネットワークへは絶対にバインドせず、`127.0.0.1` 固定で待ち受ける。
//! - 既定は完全停止。利用者によるオプトイン有効化時のみ受信スレッドを起動し、
//!   停止要求またはアプリ終了時に確実にスレッドとソケットを解放する。

use serde::Serialize;
use std::net::UdpSocket;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// フロントエンドへ座標更新を通知する Tauri イベント名
pub const EVENT_OSC_POSE: &str = "machirun://osc-pose";

/// VRChat OSC の既定ループバック受信ポート
pub const DEFAULT_OSC_POSE_PORT: u16 = 9001;

/// 座標通知の最小送信間隔（10Hz 上限）
const MIN_EMIT_INTERVAL: Duration = Duration::from_millis(100);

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

/// 稼働中の OSC 受信セッション
struct OscPoseSession {
    running: Arc<AtomicBool>,
    join_handle: Option<thread::JoinHandle<()>>,
}

static SESSION: Mutex<Option<OscPoseSession>> = Mutex::new(None);

/// OSC パケット（単一メッセージまたは `#bundle`）から `/usercamera/Pose` の座標を抽出する
pub(crate) fn parse_osc_usercamera_pose(packet: &[u8]) -> Option<(f32, f32, f32, f32)> {
    if packet.starts_with(b"#bundle\0") {
        // #bundle\0 (8B) + timetag (8B) 以降に [size: i32 BE][element...] が並ぶ
        let mut cursor = 16usize;
        while cursor + 4 <= packet.len() {
            let elem_len = u32::from_be_bytes([
                packet[cursor],
                packet[cursor + 1],
                packet[cursor + 2],
                packet[cursor + 3],
            ]) as usize;
            cursor += 4;
            if elem_len == 0 || cursor + elem_len > packet.len() {
                break;
            }
            if let Some(pose) = parse_osc_usercamera_pose(&packet[cursor..cursor + elem_len]) {
                return Some(pose);
            }
            cursor += elem_len;
        }
        return None;
    }

    let (address, after_addr) = read_osc_padded_string(packet)?;
    if address != "/usercamera/Pose" {
        return None;
    }

    let (type_tags, mut cursor_slice) = read_osc_padded_string(after_addr)?;
    let tags = type_tags.strip_prefix(',')?;
    if !tags.starts_with("ffffff") {
        return None;
    }

    let mut values = [0f32; 6];
    for slot in &mut values {
        if cursor_slice.len() < 4 {
            return None;
        }
        let val = f32::from_be_bytes([
            cursor_slice[0],
            cursor_slice[1],
            cursor_slice[2],
            cursor_slice[3],
        ]);
        if !val.is_finite() {
            return None;
        }
        *slot = val;
        cursor_slice = &cursor_slice[4..];
    }

    // VRChat /usercamera/Pose は (x, y, z, rx, ry, rz) 順（度単位のオイラー角）
    let yaw_deg = values[4].rem_euclid(360.0);
    Some((values[0], values[1], values[2], yaw_deg))
}

/// OSC 4 バイト境界パディング付き NUL 終端 UTF-8 文字列を読み取る
fn read_osc_padded_string(input: &[u8]) -> Option<(&str, &[u8])> {
    let nul_pos = input.iter().position(|&b| b == 0)?;
    let text = std::str::from_utf8(&input[..nul_pos]).ok()?;
    let padded_len = (nul_pos + 1).next_multiple_of(4);
    if padded_len > input.len() {
        return None;
    }
    Some((text, &input[padded_len..]))
}

/// ループバック（`127.0.0.1:<port>`）限定の OSC 受信リスナーを開始する
pub fn start_listener(app: AppHandle, port: Option<u16>) -> Result<(), String> {
    let target_port = port.unwrap_or(DEFAULT_OSC_POSE_PORT);
    if target_port == 0 {
        return Err("無効な OSC ポート番号です".to_string());
    }

    stop_internal();

    // 外部インターフェースへの公開を禁止し、ループバックアドレスに固定する
    let bind_addr = format!("127.0.0.1:{target_port}");
    let socket = UdpSocket::bind(&bind_addr)
        .map_err(|e| format!("OSC ループバック受信の待受開始に失敗しました ({bind_addr}): {e}"))?;
    socket
        .set_read_timeout(Some(Duration::from_millis(200)))
        .map_err(|e| format!("OSC ソケットタイムアウト設定に失敗しました: {e}"))?;

    let running = Arc::new(AtomicBool::new(true));
    let thread_running = Arc::clone(&running);

    let join_handle = thread::spawn(move || {
        let mut buf = [0u8; 2048];
        let mut last_emit = Instant::now() - MIN_EMIT_INTERVAL;

        while thread_running.load(Ordering::SeqCst) {
            match socket.recv_from(&mut buf) {
                Ok((len, peer)) => {
                    if !peer.ip().is_loopback() {
                        continue;
                    }
                    let Some((x, y, z, yaw_deg)) = parse_osc_usercamera_pose(&buf[..len]) else {
                        continue;
                    };
                    let now = Instant::now();
                    if now.duration_since(last_emit) < MIN_EMIT_INTERVAL {
                        continue;
                    }
                    last_emit = now;

                    let timestamp_ms = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0);

                    let _ = app.emit(
                        EVENT_OSC_POSE,
                        OscPosePayload {
                            x,
                            y,
                            z,
                            yaw_deg,
                            timestamp_ms,
                        },
                    );
                }
                Err(err)
                    if matches!(
                        err.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) => {}
                Err(_) => {
                    thread::sleep(Duration::from_millis(50));
                }
            }
        }
    });

    if let Ok(mut guard) = SESSION.lock() {
        *guard = Some(OscPoseSession {
            running,
            join_handle: Some(join_handle),
        });
    }

    Ok(())
}

/// 稼働中の OSC 受信リスナーを安全に停止し、スレッドとソケットを解放する
pub fn stop_internal() {
    let taken = SESSION.lock().ok().and_then(|mut guard| guard.take());
    if let Some(mut sess) = taken {
        sess.running.store(false, Ordering::SeqCst);
        if let Some(handle) = sess.join_handle.take() {
            let _ = handle.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push_osc_string(buf: &mut Vec<u8>, s: &str) {
        buf.extend_from_slice(s.as_bytes());
        buf.push(0);
        while !buf.len().is_multiple_of(4) {
            buf.push(0);
        }
    }

    fn build_pose_packet(x: f32, y: f32, z: f32, rx: f32, ry: f32, rz: f32) -> Vec<u8> {
        let mut buf = Vec::new();
        push_osc_string(&mut buf, "/usercamera/Pose");
        push_osc_string(&mut buf, ",ffffff");
        for v in [x, y, z, rx, ry, rz] {
            buf.extend_from_slice(&v.to_be_bytes());
        }
        buf
    }

    #[test]
    fn parses_single_usercamera_pose_message() {
        let packet = build_pose_packet(12.5, 3.0, -45.25, 0.0, 450.0, 0.0);
        let parsed = parse_osc_usercamera_pose(&packet).expect("valid pose packet");
        assert!((parsed.0 - 12.5).abs() < 1e-5);
        assert!((parsed.1 - 3.0).abs() < 1e-5);
        assert!((parsed.2 - (-45.25)).abs() < 1e-5);
        assert!((parsed.3 - 90.0).abs() < 1e-5);
    }

    #[test]
    fn parses_usercamera_pose_inside_bundle() {
        let msg = build_pose_packet(-10.0, 1.5, 22.0, 0.0, -45.0, 0.0);
        let mut bundle = Vec::new();
        bundle.extend_from_slice(b"#bundle\0");
        bundle.extend_from_slice(&0u64.to_be_bytes());
        bundle.extend_from_slice(&(msg.len() as u32).to_be_bytes());
        bundle.extend_from_slice(&msg);

        let parsed = parse_osc_usercamera_pose(&bundle).expect("valid bundle pose");
        assert!((parsed.0 - (-10.0)).abs() < 1e-5);
        assert!((parsed.3 - 315.0).abs() < 1e-5);
    }

    #[test]
    fn rejects_other_addresses_and_non_finite_values() {
        let mut other = Vec::new();
        push_osc_string(&mut other, "/avatar/parameters/Test");
        push_osc_string(&mut other, ",f");
        other.extend_from_slice(&1.0f32.to_be_bytes());
        assert!(parse_osc_usercamera_pose(&other).is_none());

        let nan_packet = build_pose_packet(f32::NAN, 0.0, 0.0, 0.0, 0.0, 0.0);
        assert!(parse_osc_usercamera_pose(&nan_packet).is_none());
    }
}
