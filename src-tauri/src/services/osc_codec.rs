//! OSC `/usercamera/Pose` 解析および Machirun 共有リレー制御メッセージ（`/machirun/osc/*`）コーデック。

use serde::Serialize;
use std::net::UdpSocket;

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
    /// ピッチ角（度、X 軸回転）
    pub pitch_deg: f32,
    /// ヨー角（度、0〜360）
    pub yaw_deg: f32,
    /// ロール角（度、Z 軸回転）
    pub roll_deg: f32,
    /// 受信時刻（Unix ミリ秒）
    pub timestamp_ms: u64,
}

/// Machirun アプリ間共有リレー制御アドレスの接頭辞
const OSC_RELAY_PREFIX: &str = "/machirun/osc/";
const OSC_RELAY_SUB: &str = "/machirun/osc/sub";
const OSC_RELAY_ACK: &str = "/machirun/osc/ack";
const OSC_RELAY_UNSUB: &str = "/machirun/osc/unsub";
const OSC_RELAY_YIELD: &str = "/machirun/osc/yield";

/// 制御メッセージ内 `app_id` の最大バイト長
pub(crate) const MAX_APP_ID_LEN: usize = 64;

/// ネストされた OSC `#bundle` の最大探索深さ
pub(crate) const MAX_BUNDLE_DEPTH: usize = 8;

/// `/machirun/osc/*` 制御メッセージ種別
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RelayControlMessage {
    Sub {
        nonce: i32,
        app_id: String,
    },
    Ack {
        nonce: i32,
        leader_port: u16,
    },
    Unsub {
        nonce: Option<i32>,
        app_id: String,
    },
    Yield {
        leader_port: u16,
        nonce: Option<i32>,
    },
}

/// 単一パスデコード後の受信データグラム分類結果（`/avatar/parameters/*` 等は即破棄）
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum DecodedOscDatagram {
    Control(RelayControlMessage),
    UserCamera {
        latest_pose: Option<(f32, f32, f32, f32, f32, f32)>,
        /// 混在 `#bundle` から `/usercamera/*` 要素のみ抽出した再符号化バイト列（純粋時は `None` でゼロコピー中継）
        sanitized_payload: Option<Vec<u8>>,
    },
}

/// OSC 制御メッセージ送信用引数
enum OscArg<'a> {
    Int(i32),
    Str(&'a str),
}

/// パケット先頭アドレスが `/machirun/osc/` 制御空間に属するか判定する
pub(crate) fn is_relay_control_packet(packet: &[u8]) -> bool {
    read_osc_padded_string(packet).is_some_and(|(address, _)| address.starts_with(OSC_RELAY_PREFIX))
}

/// `/machirun/osc/sub` メッセージをエンコードする (`[Int(nonce), String(app_id)]`)
pub(crate) fn encode_sub(nonce: i32, app_id: &str) -> Vec<u8> {
    encode_osc_message(OSC_RELAY_SUB, &[OscArg::Int(nonce), OscArg::Str(app_id)])
}

/// `/machirun/osc/ack` メッセージをエンコードする (`[Int(nonce), Int(leader_port)]`)
pub(crate) fn encode_ack(nonce: i32, leader_port: u16) -> Vec<u8> {
    encode_osc_message(
        OSC_RELAY_ACK,
        &[OscArg::Int(nonce), OscArg::Int(i32::from(leader_port))],
    )
}

/// `/machirun/osc/unsub` メッセージをエンコードする (`[Int(nonce), String(app_id)]`)
pub(crate) fn encode_unsub(nonce: i32, app_id: &str) -> Vec<u8> {
    encode_osc_message(OSC_RELAY_UNSUB, &[OscArg::Int(nonce), OscArg::Str(app_id)])
}

/// `/machirun/osc/yield` メッセージをエンコードする (`[Int(leader_port), Int(nonce)]`)
pub(crate) fn encode_yield(leader_port: u16, nonce: i32) -> Vec<u8> {
    encode_osc_message(
        OSC_RELAY_YIELD,
        &[OscArg::Int(i32::from(leader_port)), OscArg::Int(nonce)],
    )
}

/// 受信 UDP データグラムを 1 回だけ分類し、制御メッセージまたは `/usercamera/*` のみに絞る
pub(crate) fn decode_incoming_datagram(packet: &[u8]) -> Option<DecodedOscDatagram> {
    if is_relay_control_packet(packet) {
        return parse_osc_relay_message(packet).map(DecodedOscDatagram::Control);
    }
    if !packet_has_usercamera_prefix(packet, 0) {
        return None;
    }
    let sanitized_payload = if packet_is_pure_usercamera(packet, 0) {
        None
    } else {
        Some(sanitize_usercamera_packet(packet, 0)?)
    };
    Some(DecodedOscDatagram::UserCamera {
        latest_pose: parse_osc_usercamera_pose(packet),
        sanitized_payload,
    })
}

fn packet_is_pure_usercamera(packet: &[u8], depth: usize) -> bool {
    if depth > MAX_BUNDLE_DEPTH {
        return false;
    }
    if packet.starts_with(b"#bundle\0") {
        if packet.len() < 16 {
            return false;
        }
        let mut cursor = 16usize;
        let mut count = 0usize;
        while cursor + 4 <= packet.len() {
            let elem_len = u32::from_be_bytes([
                packet[cursor],
                packet[cursor + 1],
                packet[cursor + 2],
                packet[cursor + 3],
            ]) as usize;
            cursor += 4;
            let Some(end) = cursor.checked_add(elem_len) else {
                return false;
            };
            if elem_len == 0 || end > packet.len() {
                return false;
            }
            if !packet_is_pure_usercamera(&packet[cursor..end], depth + 1) {
                return false;
            }
            count += 1;
            cursor = end;
        }
        return count > 0 && cursor == packet.len();
    }
    read_osc_padded_string(packet).is_some_and(|(addr, _)| addr.starts_with("/usercamera/"))
}

fn sanitize_usercamera_packet(packet: &[u8], depth: usize) -> Option<Vec<u8>> {
    if depth > MAX_BUNDLE_DEPTH {
        return None;
    }
    if packet.starts_with(b"#bundle\0") {
        if packet.len() < 16 {
            return None;
        }
        let mut kept: Vec<Vec<u8>> = Vec::new();
        let mut cursor = 16usize;
        while cursor + 4 <= packet.len() {
            let elem_len = u32::from_be_bytes([
                packet[cursor],
                packet[cursor + 1],
                packet[cursor + 2],
                packet[cursor + 3],
            ]) as usize;
            cursor += 4;
            let end = cursor.checked_add(elem_len)?;
            if elem_len == 0 || end > packet.len() {
                break;
            }
            if let Some(filtered) = sanitize_usercamera_packet(&packet[cursor..end], depth + 1) {
                kept.push(filtered);
            }
            cursor = end;
        }
        if kept.is_empty() {
            return None;
        }
        let mut out = Vec::with_capacity(packet.len());
        out.extend_from_slice(&packet[..16]);
        for elem in kept {
            out.extend_from_slice(&(elem.len() as u32).to_be_bytes());
            out.extend_from_slice(&elem);
        }
        return Some(out);
    }
    if read_osc_padded_string(packet).is_some_and(|(addr, _)| addr.starts_with("/usercamera/")) {
        Some(packet.to_vec())
    } else {
        None
    }
}

fn packet_has_usercamera_prefix(packet: &[u8], depth: usize) -> bool {
    if depth > MAX_BUNDLE_DEPTH {
        return false;
    }
    if packet.starts_with(b"#bundle\0") {
        let mut cursor = 16usize;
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
            if packet_has_usercamera_prefix(&packet[cursor..end], depth + 1) {
                return true;
            }
            cursor = end;
        }
        return false;
    }
    read_osc_padded_string(packet).is_some_and(|(addr, _)| addr.starts_with("/usercamera/"))
}

/// `/machirun/osc/*` 制御パケットを厳格検証してデコードする
pub(crate) fn parse_osc_relay_message(packet: &[u8]) -> Option<RelayControlMessage> {
    let (address, after_addr) = read_osc_padded_string(packet)?;
    let (type_tags, cursor) = read_osc_padded_string(after_addr)?;
    let tags = type_tags.strip_prefix(',')?;

    match (address, tags) {
        (OSC_RELAY_SUB, "is") => {
            let (nonce, rest) = read_osc_i32(cursor)?;
            let (app_id, _) = read_osc_padded_string(rest)?;
            if !is_valid_app_id(app_id) {
                return None;
            }
            Some(RelayControlMessage::Sub {
                nonce,
                app_id: app_id.to_string(),
            })
        }
        (OSC_RELAY_ACK, "ii") => {
            let (nonce, rest) = read_osc_i32(cursor)?;
            let (leader_port_raw, _) = read_osc_i32(rest)?;
            let leader_port = u16::try_from(leader_port_raw).ok().filter(|&p| p > 0)?;
            Some(RelayControlMessage::Ack { nonce, leader_port })
        }
        (OSC_RELAY_UNSUB, "is") => {
            let (nonce, rest) = read_osc_i32(cursor)?;
            let (app_id, _) = read_osc_padded_string(rest)?;
            if !is_valid_app_id(app_id) {
                return None;
            }
            Some(RelayControlMessage::Unsub {
                nonce: Some(nonce),
                app_id: app_id.to_string(),
            })
        }
        (OSC_RELAY_UNSUB, "s") => {
            let (app_id, _) = read_osc_padded_string(cursor)?;
            if !is_valid_app_id(app_id) {
                return None;
            }
            Some(RelayControlMessage::Unsub {
                nonce: None,
                app_id: app_id.to_string(),
            })
        }
        (OSC_RELAY_YIELD, "ii") => {
            let (leader_port_raw, rest) = read_osc_i32(cursor)?;
            let (nonce, _) = read_osc_i32(rest)?;
            let leader_port = u16::try_from(leader_port_raw).ok().filter(|&p| p > 0)?;
            Some(RelayControlMessage::Yield {
                leader_port,
                nonce: Some(nonce),
            })
        }
        (OSC_RELAY_YIELD, "i") => {
            let (leader_port_raw, _) = read_osc_i32(cursor)?;
            let leader_port = u16::try_from(leader_port_raw).ok().filter(|&p| p > 0)?;
            Some(RelayControlMessage::Yield {
                leader_port,
                nonce: None,
            })
        }
        _ => None,
    }
}

/// OSC パケット（単一メッセージまたは `#bundle`）から `/usercamera/Pose` の 6DoF 姿勢を抽出する
/// 戻り値: `(x, y, z, pitch_deg, yaw_deg, roll_deg)`
pub(crate) fn parse_osc_usercamera_pose(packet: &[u8]) -> Option<(f32, f32, f32, f32, f32, f32)> {
    parse_osc_usercamera_pose_inner(packet, 0)
}

/// 4 バイト境界パディング付き NUL 終端 UTF-8 文字列をバッファへ追記する
pub(crate) fn push_osc_padded_string(buf: &mut Vec<u8>, s: &str) {
    buf.extend_from_slice(s.as_bytes());
    buf.push(0);
    while !buf.len().is_multiple_of(4) {
        buf.push(0);
    }
}

fn encode_osc_message(address: &str, args: &[OscArg<'_>]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(64);
    push_osc_padded_string(&mut buf, address);

    let mut tags = String::with_capacity(1 + args.len());
    tags.push(',');
    for arg in args {
        match arg {
            OscArg::Int(_) => tags.push('i'),
            OscArg::Str(_) => tags.push('s'),
        }
    }
    push_osc_padded_string(&mut buf, &tags);

    for arg in args {
        match arg {
            OscArg::Int(v) => buf.extend_from_slice(&v.to_be_bytes()),
            OscArg::Str(s) => push_osc_padded_string(&mut buf, s),
        }
    }
    buf
}

fn is_valid_app_id(app_id: &str) -> bool {
    !app_id.is_empty()
        && app_id.len() <= MAX_APP_ID_LEN
        && app_id.bytes().all(|b| b.is_ascii_graphic())
}

fn read_osc_i32(input: &[u8]) -> Option<(i32, &[u8])> {
    let bytes: [u8; 4] = input.get(..4)?.try_into().ok()?;
    Some((i32::from_be_bytes(bytes), &input[4..]))
}

fn parse_osc_usercamera_pose_inner(
    packet: &[u8],
    depth: usize,
) -> Option<(f32, f32, f32, f32, f32, f32)> {
    if depth > MAX_BUNDLE_DEPTH {
        return None;
    }

    if packet.starts_with(b"#bundle\0") {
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
    Some((
        values[0], values[1], values[2], values[3], yaw_deg, values[5],
    ))
}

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

fn read_osc_padded_string(input: &[u8]) -> Option<(&str, &[u8])> {
    let nul_pos = input.iter().position(|&b| b == 0)?;
    let text = std::str::from_utf8(&input[..nul_pos]).ok()?;
    let padded_len = (nul_pos + 1).next_multiple_of(4);
    if padded_len > input.len() {
        return None;
    }
    Some((text, &input[padded_len..]))
}

/// Windows で UDP 送信先停止による ICMP Port Unreachable (`WSAECONNRESET`) で受信ループが阻害されないよう無効化する
#[cfg(windows)]
#[allow(unsafe_code)]
pub(crate) fn disable_udp_connreset(socket: &UdpSocket) {
    use std::os::windows::io::AsRawSocket;

    const SIO_UDP_CONNRESET: u32 = 0x9800_000C;

    #[link(name = "ws2_32")]
    unsafe extern "system" {
        fn WSAIoctl(
            s: usize,
            dw_io_control_code: u32,
            lpv_in_buffer: *const u32,
            cb_in_buffer: u32,
            lpv_out_buffer: *mut std::ffi::c_void,
            cb_out_buffer: u32,
            lpcb_bytes_returned: *mut u32,
            lp_overlapped: *mut std::ffi::c_void,
            lp_completion_routine: *mut std::ffi::c_void,
        ) -> i32;
    }

    let raw = socket.as_raw_socket() as usize;
    let flag: u32 = 0;
    let mut returned: u32 = 0;
    unsafe {
        let _ = WSAIoctl(
            raw,
            SIO_UDP_CONNRESET,
            &raw const flag,
            std::mem::size_of::<u32>() as u32,
            std::ptr::null_mut(),
            0,
            &raw mut returned,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        );
    }
}

#[cfg(not(windows))]
pub(crate) fn disable_udp_connreset(_socket: &UdpSocket) {}
