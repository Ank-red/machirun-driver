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

/// ネストされた OSC `#bundle` の最大探索深さ
const MAX_BUNDLE_DEPTH: usize = 8;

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
    parse_osc_usercamera_pose_inner(packet, 0)
}

fn parse_osc_usercamera_pose_inner(packet: &[u8], depth: usize) -> Option<(f32, f32, f32, f32)> {
    if depth > MAX_BUNDLE_DEPTH {
        return None;
    }

    if packet.starts_with(b"#bundle\0") {
        // #bundle\0 (8B) + timetag (8B) 以降に [size: i32 BE][element...] が並ぶ
        // 同一バンドル内に複数メッセージがある場合は末尾（最新）を優先して採用する
        let mut cursor = 16usize;
        let mut elements = Vec::new();
        while cursor + 4 <= packet.len() {
            let elem_len = u32::from_be_bytes([
                packet[cursor],
                packet[cursor + 1],
                packet[cursor + 2],
                packet[cursor + 3],
            ]) as usize;
            cursor += 4;
            let Some(end) = cursor.checked_add(elem_len) else {
                break;
            };
            if elem_len == 0 || end > packet.len() {
                break;
            }
            elements.push(&packet[cursor..end]);
            cursor = end;
        }
        return elements
            .into_iter()
            .rev()
            .find_map(|elem| parse_osc_usercamera_pose_inner(elem, depth + 1));
    }

    let (address, after_addr) = read_osc_padded_string(packet)?;
    if address != "/usercamera/Pose" {
        return None;
    }

    let (type_tags, mut cursor_slice) = read_osc_padded_string(after_addr)?;
    let tags = type_tags.strip_prefix(',')?;
    if tags.len() < 3 {
        return None;
    }

    // VRChat /usercamera/Pose は (x, y, z[, rx, ry, rz]) 順（度単位のオイラー角）
    // Float ('f') / Double ('d') 双方と 3 引数以上の座標配列を受理する
    let mut values = [0f32; 6];
    for (idx, tag) in tags.bytes().take(6).enumerate() {
        let Some((val, rest)) = read_osc_float_or_double(tag, cursor_slice) else {
            if idx < 3 {
                return None;
            }
            break;
        };
        values[idx] = val;
        cursor_slice = rest;
    }

    if !values.into_iter().all(f32::is_finite) {
        return None;
    }

    let yaw_deg = values[4].rem_euclid(360.0);
    Some((values[0], values[1], values[2], yaw_deg))
}

/// OSC 引数 1 つを `f32` として読み取る（`f`: Float 4B、`d`: Double 8B）
fn read_osc_float_or_double(tag: u8, input: &[u8]) -> Option<(f32, &[u8])> {
    match tag {
        b'f' => {
            let bytes: [u8; 4] = input.get(..4)?.try_into().ok()?;
            Some((f32::from_be_bytes(bytes), &input[4..]))
        }
        b'd' => {
            let bytes: [u8; 8] = input.get(..8)?.try_into().ok()?;
            Some((f64::from_be_bytes(bytes) as f32, &input[8..]))
        }
        _ => None,
    }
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
        let bundle = build_bundle(&[&msg]);

        let parsed = parse_osc_usercamera_pose(&bundle).expect("valid bundle pose");
        assert!((parsed.0 - (-10.0)).abs() < 1e-5);
        assert!((parsed.3 - 315.0).abs() < 1e-5);
    }

    #[test]
    fn prefers_latest_valid_pose_inside_bundle_and_nested_bundle() {
        let older = build_pose_packet(1.0, 2.0, 3.0, 0.0, 10.0, 0.0);
        let newer = build_pose_packet(100.0, 5.0, 200.0, 0.0, 180.0, 0.0);
        let invalid_tail = build_pose_packet(f32::NAN, 0.0, 0.0, 0.0, 0.0, 0.0);
        let mut other = Vec::new();
        push_osc_string(&mut other, "/avatar/parameters/Test");
        push_osc_string(&mut other, ",f");
        other.extend_from_slice(&1.0f32.to_be_bytes());

        let bundle = build_bundle(&[&older, &newer, &invalid_tail, &other]);
        let parsed = parse_osc_usercamera_pose(&bundle).expect("latest valid bundle pose");
        assert!((parsed.0 - 100.0).abs() < 1e-5);
        assert!((parsed.2 - 200.0).abs() < 1e-5);
        assert!((parsed.3 - 180.0).abs() < 1e-5);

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
        // Double 6 引数
        let mut doubles = Vec::new();
        push_osc_string(&mut doubles, "/usercamera/Pose");
        push_osc_string(&mut doubles, ",dddddd");
        for v in [10.25f64, -2.5, 30.75, 0.0, 375.0, 0.0] {
            doubles.extend_from_slice(&v.to_be_bytes());
        }
        let parsed_d = parse_osc_usercamera_pose(&doubles).expect("double pose");
        assert!((parsed_d.0 - 10.25).abs() < 1e-5);
        assert!((parsed_d.1 - (-2.5)).abs() < 1e-5);
        assert!((parsed_d.2 - 30.75).abs() < 1e-5);
        assert!((parsed_d.3 - 15.0).abs() < 1e-5);

        // Float / Double 混在
        let mut mixed = Vec::new();
        push_osc_string(&mut mixed, "/usercamera/Pose");
        push_osc_string(&mut mixed, ",fdffdf");
        mixed.extend_from_slice(&1.5f32.to_be_bytes());
        mixed.extend_from_slice(&2.5f64.to_be_bytes());
        mixed.extend_from_slice(&3.5f32.to_be_bytes());
        mixed.extend_from_slice(&0.0f32.to_be_bytes());
        mixed.extend_from_slice(&270.0f64.to_be_bytes());
        mixed.extend_from_slice(&0.0f32.to_be_bytes());
        let parsed_m = parse_osc_usercamera_pose(&mixed).expect("mixed pose");
        assert!((parsed_m.0 - 1.5).abs() < 1e-5);
        assert!((parsed_m.1 - 2.5).abs() < 1e-5);
        assert!((parsed_m.2 - 3.5).abs() < 1e-5);
        assert!((parsed_m.3 - 270.0).abs() < 1e-5);

        // 3 引数（回転角は 0 扱い）
        let mut pos_only = Vec::new();
        push_osc_string(&mut pos_only, "/usercamera/Pose");
        push_osc_string(&mut pos_only, ",fff");
        for v in [4.0f32, 5.0, 6.0] {
            pos_only.extend_from_slice(&v.to_be_bytes());
        }
        let parsed_3 = parse_osc_usercamera_pose(&pos_only).expect("3-arg pose");
        assert_eq!(parsed_3, (4.0, 5.0, 6.0, 0.0));

        // 7 引数以上（先頭 6 引数を使用して受理）
        let mut extra = Vec::new();
        push_osc_string(&mut extra, "/usercamera/Pose");
        push_osc_string(&mut extra, ",ffffffi");
        for v in [7.0f32, 8.0, 9.0, 0.0, 45.0, 0.0] {
            extra.extend_from_slice(&v.to_be_bytes());
        }
        extra.extend_from_slice(&42i32.to_be_bytes());
        let parsed_7 = parse_osc_usercamera_pose(&extra).expect("7-arg pose");
        assert_eq!(parsed_7, (7.0, 8.0, 9.0, 45.0));

        // 4 引数のみ（ry は 0 扱い）と 6 引数未満の非数値末尾
        let mut four_args = Vec::new();
        push_osc_string(&mut four_args, "/usercamera/Pose");
        push_osc_string(&mut four_args, ",fffi");
        for v in [1.0f32, 2.0, 3.0] {
            four_args.extend_from_slice(&v.to_be_bytes());
        }
        four_args.extend_from_slice(&1i32.to_be_bytes());
        let parsed_4 = parse_osc_usercamera_pose(&four_args).expect("3-float + extra int");
        assert_eq!(parsed_4, (1.0, 2.0, 3.0, 0.0));
    }

    #[test]
    fn rejects_other_addresses_short_args_and_non_finite_values() {
        let mut other = Vec::new();
        push_osc_string(&mut other, "/avatar/parameters/Test");
        push_osc_string(&mut other, ",f");
        other.extend_from_slice(&1.0f32.to_be_bytes());
        assert!(parse_osc_usercamera_pose(&other).is_none());

        let mut short_args = Vec::new();
        push_osc_string(&mut short_args, "/usercamera/Pose");
        push_osc_string(&mut short_args, ",ff");
        short_args.extend_from_slice(&1.0f32.to_be_bytes());
        short_args.extend_from_slice(&2.0f32.to_be_bytes());
        assert!(parse_osc_usercamera_pose(&short_args).is_none());

        let mut non_numeric = Vec::new();
        push_osc_string(&mut non_numeric, "/usercamera/Pose");
        push_osc_string(&mut non_numeric, ",sff");
        push_osc_string(&mut non_numeric, "x");
        non_numeric.extend_from_slice(&1.0f32.to_be_bytes());
        non_numeric.extend_from_slice(&2.0f32.to_be_bytes());
        assert!(parse_osc_usercamera_pose(&non_numeric).is_none());

        let nan_packet = build_pose_packet(f32::NAN, 0.0, 0.0, 0.0, 0.0, 0.0);
        assert!(parse_osc_usercamera_pose(&nan_packet).is_none());

        // f64::MAX は f32 変換で inf となるため拒否される
        let mut overflow_double = Vec::new();
        push_osc_string(&mut overflow_double, "/usercamera/Pose");
        push_osc_string(&mut overflow_double, ",ddd");
        overflow_double.extend_from_slice(&f64::MAX.to_be_bytes());
        overflow_double.extend_from_slice(&0.0f64.to_be_bytes());
        overflow_double.extend_from_slice(&0.0f64.to_be_bytes());
        assert!(parse_osc_usercamera_pose(&overflow_double).is_none());
    }
}
