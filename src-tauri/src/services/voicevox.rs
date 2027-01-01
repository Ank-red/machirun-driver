//! ローカルループバック限定（`127.0.0.1`）の VOICEVOX Engine HTTP/1.1 クライアント。
//!
//! デスクトップ版 VOICEVOX の既定 CORS 制限および `WebView` CSP 制約を回避しつつ、
//! 外部ホストへの SSRF を防ぐため接続先を `127.0.0.1` の許可ポート範囲に固定する。

use crate::error::{AppError, AppResult};
use crate::models::voicevox::{
    VoicevoxAudioQueryRequest, VoicevoxMoraDataRequest, VoicevoxQuerySynthesizeRequest,
    VoicevoxSpeakerDto, VoicevoxStatusDto, VoicevoxStyleDto, VoicevoxSynthesizeRequest,
};
use serde::Deserialize;
use serde_json::Value;
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

/// 許可する最小ポート番号（ウェルノウンポートへの誤接続を防ぐ）。
const MIN_ALLOWED_PORT: u16 = 1024;

/// エンジン接続チェック時の接続タイムアウト。
const CHECK_CONNECT_TIMEOUT: Duration = Duration::from_millis(1200);

/// エンジン接続チェック時の読取タイムアウト。
const CHECK_READ_TIMEOUT: Duration = Duration::from_secs(6);

/// `/audio_query` 呼び出し時の接続タイムアウト。
const SYNTH_CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

/// `/audio_query` 呼び出し時の読取タイムアウト。
const AUDIO_QUERY_READ_TIMEOUT: Duration = Duration::from_secs(45);

/// `/synthesis` 呼び出し時の読取タイムアウト。
const SYNTHESIS_READ_TIMEOUT: Duration = Duration::from_secs(60);

/// JSON 応答の最大許容バイト数（4 MiB）。
const MAX_JSON_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

/// WAV 応答の最大許容バイト数（32 MiB）。
const MAX_WAV_RESPONSE_BYTES: usize = 32 * 1024 * 1024;

/// HTTP 応答ヘッダの最大許容バイト数（64 KiB）。
const MAX_HEADER_BYTES: usize = 64 * 1024;

/// WAV ヘッダの最小サイズ（RIFF + WAVE + 基本チャンク長）。
const MIN_WAV_HEADER_BYTES: usize = 44;

/// 1 回の `read()` で取得するバッファサイズ。
const READ_CHUNK_BYTES: usize = 8192;

/// HTTP 応答表現。
struct RawHttpResponse {
    /// HTTP ステータスコード。
    status_code: u16,
    /// デコード済みの応答ボディ。
    body: Vec<u8>,
}

/// 接続時のエラー分類。
#[derive(Debug)]
enum LoopbackHttpError {
    /// サーバー未起動や接続タイムアウト。
    Unreachable,
    /// 通信・プロトコル・上限超過エラー。
    Failed(String),
}

/// HTTP リクエストパラメータ。
struct LoopbackRequest<'a> {
    /// 接続先ポート番号。
    port: u16,
    /// HTTP メソッド（`GET` / `POST`）。
    method: &'a str,
    /// クエリ文字列を含むパス。
    path_and_query: &'a str,
    /// JSON リクエストボディ（任意）。
    json_body: Option<&'a [u8]>,
    /// 接続タイムアウト。
    connect_timeout: Duration,
    /// 読取タイムアウト。
    read_timeout: Duration,
    /// 応答ボディ上限バイト数。
    max_body_bytes: usize,
}

/// VOICEVOX `/speakers` API 応答内のスタイル生要素。
#[derive(Deserialize)]
struct RawSpeakerStyle {
    /// スタイル ID。
    id: u32,
    /// スタイル名。
    name: String,
    /// スタイル種別（未指定または `"talk"` のみ採用する）。
    #[serde(rename = "type")]
    style_type: Option<String>,
}

/// VOICEVOX `/speakers` API 応答内の話者生要素。
#[derive(Deserialize)]
struct RawSpeaker {
    /// キャラクター名。
    name: String,
    /// 話者 UUID。
    #[serde(default)]
    speaker_uuid: String,
    /// スタイル一覧。
    #[serde(default)]
    styles: Vec<RawSpeakerStyle>,
}

/// ポート番号が許可範囲（1024..=65535）かを検証する。
fn validate_port(port: u16) -> AppResult<u16> {
    if port < MIN_ALLOWED_PORT {
        return Err(AppError::from(format!(
            "VOICEVOX ポート番号は {MIN_ALLOWED_PORT}〜65535 の範囲で指定してください（指定値: {port}）"
        )));
    }
    Ok(port)
}

/// RFC 3986 非予約文字以外を UTF-8 パーセントエンコードする。
fn encode_query_component(text: &str) -> String {
    let mut encoded = String::with_capacity(text.len());
    for byte in text.bytes() {
        let is_unreserved =
            byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~');
        if is_unreserved {
            encoded.push(char::from(byte));
        } else {
            use std::fmt::Write as _;
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    encoded
}

/// 浮動小数点値を安全にクランプする（非有限値は既定値へ戻す）。
fn clamp_finite(value: f64, min: f64, max: f64, fallback: f64) -> f64 {
    if value.is_finite() {
        value.clamp(min, max)
    } else {
        fallback
    }
}

/// HTTP ステータス行からステータスコードを取り出す。
fn parse_status_code(header_text: &str) -> Result<u16, LoopbackHttpError> {
    let status_line = header_text
        .lines()
        .next()
        .ok_or_else(|| LoopbackHttpError::Failed("HTTP 応答ヘッダが空です".to_string()))?;
    let mut parts = status_line.split_whitespace();
    let _version = parts.next();
    let code_str = parts
        .next()
        .ok_or_else(|| LoopbackHttpError::Failed("HTTP ステータス行が不正です".to_string()))?;
    code_str.parse::<u16>().map_err(|_| {
        LoopbackHttpError::Failed(format!("HTTP ステータスコードが不正です: {code_str}"))
    })
}

/// 応答ヘッダから `Content-Length` と `Transfer-Encoding: chunked` を解析する。
fn parse_transfer_metadata(header_text: &str) -> Result<(Option<usize>, bool), LoopbackHttpError> {
    let mut content_length = None;
    let mut is_chunked = false;
    for line in header_text.lines().skip(1) {
        let Some((raw_name, raw_value)) = line.split_once(':') else {
            continue;
        };
        let name = raw_name.trim().to_ascii_lowercase();
        let value = raw_value.trim();
        if name == "content-length" {
            let parsed = value.parse::<usize>().map_err(|_| {
                LoopbackHttpError::Failed(format!("Content-Length が不正です: {value}"))
            })?;
            content_length = Some(parsed);
        } else if name == "transfer-encoding" && value.to_ascii_lowercase().contains("chunked") {
            is_chunked = true;
        }
    }
    Ok((content_length, is_chunked))
}

/// バイト列先頭から `\r\n\r\n` の位置を検索する。
fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|window| window == b"\r\n\r\n")
}

/// 応答ストリームからヘッダ部と先行読取済みボディ部を分離して取得する。
fn read_header_and_prefix(stream: &mut TcpStream) -> Result<(String, Vec<u8>), LoopbackHttpError> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 2048];
    loop {
        if let Some(end_idx) = find_header_end(&buf) {
            let header_text = String::from_utf8_lossy(&buf[..end_idx]).into_owned();
            let prefix = buf[end_idx + 4..].to_vec();
            return Ok((header_text, prefix));
        }
        if buf.len() >= MAX_HEADER_BYTES {
            return Err(LoopbackHttpError::Failed(
                "HTTP 応答ヘッダが上限サイズを超えています".to_string(),
            ));
        }
        let read_len = stream.read(&mut chunk).map_err(|err| {
            LoopbackHttpError::Failed(format!("応答ヘッダの読取に失敗しました: {err}"))
        })?;
        if read_len == 0 {
            return Err(LoopbackHttpError::Failed(
                "HTTP 応答ヘッダが完了する前に接続が閉じられました".to_string(),
            ));
        }
        buf.extend_from_slice(&chunk[..read_len]);
    }
}

/// 上限バイト数を強制しながら `Content-Length` 分のボディを読み込む。
fn read_fixed_body(
    stream: &mut TcpStream,
    mut body: Vec<u8>,
    expected_len: usize,
    max_body_bytes: usize,
) -> Result<Vec<u8>, LoopbackHttpError> {
    if expected_len > max_body_bytes {
        return Err(LoopbackHttpError::Failed(
            "VOICEVOX 応答サイズが上限を超えています".to_string(),
        ));
    }
    if body.len() > expected_len {
        body.truncate(expected_len);
        return Ok(body);
    }
    let mut chunk = [0u8; READ_CHUNK_BYTES];
    while body.len() < expected_len {
        let remaining = expected_len - body.len();
        let to_read = remaining.min(chunk.len());
        let read_len = stream.read(&mut chunk[..to_read]).map_err(|err| {
            LoopbackHttpError::Failed(format!("応答ボディの読取に失敗しました: {err}"))
        })?;
        if read_len == 0 {
            return Err(LoopbackHttpError::Failed(
                "HTTP 応答ボディが途中で切断されました".to_string(),
            ));
        }
        body.extend_from_slice(&chunk[..read_len]);
    }
    Ok(body)
}

/// 上限バイト数を強制しながら EOF までボディを読み込む。
fn read_body_to_eof(
    stream: &mut TcpStream,
    mut body: Vec<u8>,
    max_body_bytes: usize,
) -> Result<Vec<u8>, LoopbackHttpError> {
    if body.len() > max_body_bytes {
        return Err(LoopbackHttpError::Failed(
            "VOICEVOX 応答サイズが上限を超えています".to_string(),
        ));
    }
    let mut chunk = [0u8; READ_CHUNK_BYTES];
    loop {
        let read_len = stream.read(&mut chunk).map_err(|err| {
            LoopbackHttpError::Failed(format!("応答ボディの読取に失敗しました: {err}"))
        })?;
        if read_len == 0 {
            return Ok(body);
        }
        let next_len = body.len().checked_add(read_len).ok_or_else(|| {
            LoopbackHttpError::Failed("応答サイズが上限を超えています".to_string())
        })?;
        if next_len > max_body_bytes {
            return Err(LoopbackHttpError::Failed(
                "VOICEVOX 応答サイズが上限を超えています".to_string(),
            ));
        }
        body.extend_from_slice(&chunk[..read_len]);
    }
}

/// `Transfer-Encoding: chunked` のバイト列を上限検査付きでデコードする。
fn decode_chunked_body(raw: &[u8], max_body_bytes: usize) -> Result<Vec<u8>, LoopbackHttpError> {
    let mut decoded = Vec::new();
    let mut pos = 0usize;
    loop {
        let Some(rel_crlf) = raw[pos..].windows(2).position(|w| w == b"\r\n") else {
            return Err(LoopbackHttpError::Failed(
                "chunked 応答のサイズ行が不正です".to_string(),
            ));
        };
        let line_bytes = &raw[pos..pos + rel_crlf];
        let line = std::str::from_utf8(line_bytes).map_err(|_| {
            LoopbackHttpError::Failed("chunked サイズ行が UTF-8 ではありません".to_string())
        })?;
        let hex_part = line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex_part, 16).map_err(|_| {
            LoopbackHttpError::Failed(format!("chunked サイズ値が不正です: {hex_part}"))
        })?;
        pos += rel_crlf + 2;
        if chunk_len == 0 {
            return Ok(decoded);
        }
        let end_pos = pos.checked_add(chunk_len).ok_or_else(|| {
            LoopbackHttpError::Failed("chunked サイズがオーバーフローしました".to_string())
        })?;
        if end_pos + 2 > raw.len() || &raw[end_pos..end_pos + 2] != b"\r\n" {
            return Err(LoopbackHttpError::Failed(
                "chunked 応答のデータ終端が不正です".to_string(),
            ));
        }
        let next_len = decoded.len().checked_add(chunk_len).ok_or_else(|| {
            LoopbackHttpError::Failed("応答サイズが上限を超えています".to_string())
        })?;
        if next_len > max_body_bytes {
            return Err(LoopbackHttpError::Failed(
                "VOICEVOX 応答サイズが上限を超えています".to_string(),
            ));
        }
        decoded.extend_from_slice(&raw[pos..end_pos]);
        pos = end_pos + 2;
    }
}

/// `127.0.0.1` へ HTTP/1.1 リクエストを送り、上限検査・chunked 復号済みの応答を返す。
fn send_loopback_http(req: &LoopbackRequest<'_>) -> Result<RawHttpResponse, LoopbackHttpError> {
    let addr = SocketAddr::from(([127, 0, 0, 1], req.port));
    let mut stream = TcpStream::connect_timeout(&addr, req.connect_timeout).map_err(|err| {
        if matches!(
            err.kind(),
            ErrorKind::ConnectionRefused | ErrorKind::TimedOut | ErrorKind::WouldBlock
        ) {
            LoopbackHttpError::Unreachable
        } else {
            LoopbackHttpError::Failed(format!("VOICEVOX 接続に失敗しました: {err}"))
        }
    })?;
    stream
        .set_read_timeout(Some(req.read_timeout))
        .map_err(|err| {
            LoopbackHttpError::Failed(format!("読取タイムアウト設定に失敗しました: {err}"))
        })?;
    stream
        .set_write_timeout(Some(req.read_timeout))
        .map_err(|err| {
            LoopbackHttpError::Failed(format!("書込タイムアウト設定に失敗しました: {err}"))
        })?;

    let body_bytes = req.json_body.unwrap_or(&[]);
    let content_type_header = if req.json_body.is_some() {
        "Content-Type: application/json\r\n"
    } else {
        ""
    };
    let head = format!(
        "{} {} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n{}Content-Length: {}\r\n\r\n",
        req.method,
        req.path_and_query,
        req.port,
        content_type_header,
        body_bytes.len()
    );
    stream
        .write_all(head.as_bytes())
        .map_err(|err| LoopbackHttpError::Failed(format!("リクエスト送信に失敗しました: {err}")))?;
    if !body_bytes.is_empty() {
        stream.write_all(body_bytes).map_err(|err| {
            LoopbackHttpError::Failed(format!("リクエストボディ送信に失敗しました: {err}"))
        })?;
    }
    let _ = stream.flush();

    let (header_text, prefix) = read_header_and_prefix(&mut stream)?;
    let status_code = parse_status_code(&header_text)?;
    let (content_length, is_chunked) = parse_transfer_metadata(&header_text)?;

    let body = if is_chunked {
        let raw_cap = req.max_body_bytes.saturating_add(1024 * 1024);
        let raw_chunked = read_body_to_eof(&mut stream, prefix, raw_cap)?;
        decode_chunked_body(&raw_chunked, req.max_body_bytes)?
    } else if let Some(expected_len) = content_length {
        read_fixed_body(&mut stream, prefix, expected_len, req.max_body_bytes)?
    } else {
        read_body_to_eof(&mut stream, prefix, req.max_body_bytes)?
    };

    Ok(RawHttpResponse { status_code, body })
}

/// `/speakers` 生配列からトーク対応スタイルのみを持つ話者 DTO 一覧へ変換する。
fn parse_talk_speakers(body: &[u8]) -> Result<Vec<VoicevoxSpeakerDto>, String> {
    let raw_speakers: Vec<RawSpeaker> = serde_json::from_slice(body)
        .map_err(|err| format!("話者一覧 JSON の解析に失敗しました: {err}"))?;
    let mut speakers = Vec::new();
    for raw in raw_speakers {
        let styles: Vec<VoicevoxStyleDto> = raw
            .styles
            .into_iter()
            .filter(|style| {
                matches!(
                    style.style_type.as_deref(),
                    None | Some("talk" | "streaming_talk")
                )
            })
            .map(|style| VoicevoxStyleDto {
                id: style.id,
                name: style.name,
            })
            .collect();
        if !styles.is_empty() {
            speakers.push(VoicevoxSpeakerDto {
                name: raw.name,
                speaker_uuid: raw.speaker_uuid,
                styles,
            });
        }
    }
    Ok(speakers)
}

/// 指定ポートの VOICEVOX Engine の稼働状態・バージョン・トーク用話者一覧を取得する。
pub(crate) fn check_engine(port: u16) -> AppResult<VoicevoxStatusDto> {
    let valid_port = validate_port(port)?;
    let version_resp = match send_loopback_http(&LoopbackRequest {
        port: valid_port,
        method: "GET",
        path_and_query: "/version",
        json_body: None,
        connect_timeout: CHECK_CONNECT_TIMEOUT,
        read_timeout: CHECK_READ_TIMEOUT,
        max_body_bytes: MAX_JSON_RESPONSE_BYTES,
    }) {
        Ok(resp) => resp,
        Err(LoopbackHttpError::Unreachable) => {
            return Ok(VoicevoxStatusDto {
                available: false,
                port: valid_port,
                version: None,
                speakers: Vec::new(),
                error: None,
            });
        }
        Err(LoopbackHttpError::Failed(msg)) => {
            return Ok(VoicevoxStatusDto {
                available: false,
                port: valid_port,
                version: None,
                speakers: Vec::new(),
                error: Some(msg),
            });
        }
    };

    if !(200..300).contains(&version_resp.status_code) {
        return Ok(VoicevoxStatusDto {
            available: false,
            port: valid_port,
            version: None,
            speakers: Vec::new(),
            error: Some(format!(
                "VOICEVOX /version が HTTP {} を返しました",
                version_resp.status_code
            )),
        });
    }

    let version = serde_json::from_slice::<String>(&version_resp.body)
        .ok()
        .or_else(|| {
            let trimmed = String::from_utf8_lossy(&version_resp.body)
                .trim()
                .to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        });

    let speakers_resp = match send_loopback_http(&LoopbackRequest {
        port: valid_port,
        method: "GET",
        path_and_query: "/speakers",
        json_body: None,
        connect_timeout: CHECK_CONNECT_TIMEOUT,
        read_timeout: CHECK_READ_TIMEOUT,
        max_body_bytes: MAX_JSON_RESPONSE_BYTES,
    }) {
        Ok(resp) => resp,
        Err(LoopbackHttpError::Unreachable) => {
            return Ok(VoicevoxStatusDto {
                available: false,
                port: valid_port,
                version,
                speakers: Vec::new(),
                error: None,
            });
        }
        Err(LoopbackHttpError::Failed(msg)) => {
            return Ok(VoicevoxStatusDto {
                available: false,
                port: valid_port,
                version,
                speakers: Vec::new(),
                error: Some(msg),
            });
        }
    };

    if !(200..300).contains(&speakers_resp.status_code) {
        return Ok(VoicevoxStatusDto {
            available: false,
            port: valid_port,
            version,
            speakers: Vec::new(),
            error: Some(format!(
                "VOICEVOX /speakers が HTTP {} を返しました",
                speakers_resp.status_code
            )),
        });
    }

    match parse_talk_speakers(&speakers_resp.body) {
        Ok(speakers) => Ok(VoicevoxStatusDto {
            available: true,
            port: valid_port,
            version,
            speakers,
            error: None,
        }),
        Err(msg) => Ok(VoicevoxStatusDto {
            available: false,
            port: valid_port,
            version,
            speakers: Vec::new(),
            error: Some(msg),
        }),
    }
}

/// 応答バイト列が妥当な WAV (`RIFF` + `WAVE`) バイナリかを検証する。
fn validate_wav_bytes(bytes: &[u8]) -> AppResult<()> {
    if bytes.len() < MIN_WAV_HEADER_BYTES || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(AppError::from(
            "VOICEVOX から返された音声データが有効な WAV 形式ではありません".to_string(),
        ));
    }
    Ok(())
}

/// VOICEVOX Engine の `/audio_query` を呼び出して `AudioQuery` JSON オブジェクトを取得する。
pub(crate) fn fetch_audio_query(req: &VoicevoxAudioQueryRequest) -> AppResult<Value> {
    let valid_port = validate_port(req.port)?;
    let trimmed_text = req.text.trim();
    if trimmed_text.is_empty() {
        return Err(AppError::from(
            "読み上げるテキストを入力してください".to_string(),
        ));
    }

    let query_path = format!(
        "/audio_query?speaker={}&text={}",
        req.style_id,
        encode_query_component(trimmed_text)
    );
    let query_resp = send_loopback_http(&LoopbackRequest {
        port: valid_port,
        method: "POST",
        path_and_query: &query_path,
        json_body: None,
        connect_timeout: SYNTH_CONNECT_TIMEOUT,
        read_timeout: AUDIO_QUERY_READ_TIMEOUT,
        max_body_bytes: MAX_JSON_RESPONSE_BYTES,
    })
    .map_err(|err| match err {
        LoopbackHttpError::Unreachable => AppError::from(
            "VOICEVOX Engine に接続できません。起動状態を確認してください".to_string(),
        ),
        LoopbackHttpError::Failed(msg) => AppError::from(msg),
    })?;

    if !(200..300).contains(&query_resp.status_code) {
        return Err(AppError::from(format!(
            "VOICEVOX /audio_query が失敗しました (HTTP {})",
            query_resp.status_code
        )));
    }

    let audio_query: Value = serde_json::from_slice(&query_resp.body)
        .map_err(|err| AppError::from(format!("AudioQuery JSON の解析に失敗しました: {err}")))?;
    if !audio_query.is_object() {
        return Err(AppError::from(
            "AudioQuery JSON がオブジェクト形式ではありません".to_string(),
        ));
    }
    Ok(audio_query)
}

/// VOICEVOX Engine の `/mora_data` を呼び出し、アクセント句配列のピッチと音素長を再計算する。
pub(crate) fn refresh_mora_data(req: &VoicevoxMoraDataRequest) -> AppResult<Value> {
    let valid_port = validate_port(req.port)?;
    if !req.accent_phrases.is_array() {
        return Err(AppError::from(
            "accentPhrases は JSON 配列形式で指定してください".to_string(),
        ));
    }
    let payload_bytes = serde_json::to_vec(&req.accent_phrases).map_err(|err| {
        AppError::from(format!("accentPhrases のシリアライズに失敗しました: {err}"))
    })?;
    let mora_path = format!("/mora_data?speaker={}", req.style_id);
    let mora_resp = send_loopback_http(&LoopbackRequest {
        port: valid_port,
        method: "POST",
        path_and_query: &mora_path,
        json_body: Some(&payload_bytes),
        connect_timeout: SYNTH_CONNECT_TIMEOUT,
        read_timeout: AUDIO_QUERY_READ_TIMEOUT,
        max_body_bytes: MAX_JSON_RESPONSE_BYTES,
    })
    .map_err(|err| match err {
        LoopbackHttpError::Unreachable => AppError::from(
            "VOICEVOX Engine に接続できません。起動状態を確認してください".to_string(),
        ),
        LoopbackHttpError::Failed(msg) => AppError::from(msg),
    })?;

    if !(200..300).contains(&mora_resp.status_code) {
        return Err(AppError::from(format!(
            "VOICEVOX /mora_data が失敗しました (HTTP {})",
            mora_resp.status_code
        )));
    }

    let updated_phrases: Value = serde_json::from_slice(&mora_resp.body)
        .map_err(|err| AppError::from(format!("mora_data JSON の解析に失敗しました: {err}")))?;
    if !updated_phrases.is_array() {
        return Err(AppError::from(
            "mora_data 応答が JSON 配列形式ではありません".to_string(),
        ));
    }
    Ok(updated_phrases)
}

/// 編集済み `AudioQuery` に話速・音高・抑揚・音量・48kHz 設定を適用して `/synthesis` で WAV バイト列を生成する。
pub(crate) fn synthesize_wav_from_query(
    req: &VoicevoxQuerySynthesizeRequest,
) -> AppResult<Vec<u8>> {
    let valid_port = validate_port(req.port)?;
    let mut audio_query = req.audio_query.clone();
    let Some(query_obj) = audio_query.as_object_mut() else {
        return Err(AppError::from(
            "AudioQuery JSON がオブジェクト形式ではありません".to_string(),
        ));
    };

    query_obj.insert(
        "speedScale".to_string(),
        Value::from(clamp_finite(req.speed_scale, 0.5, 2.0, 1.0)),
    );
    query_obj.insert(
        "pitchScale".to_string(),
        Value::from(clamp_finite(req.pitch_scale, -0.15, 0.15, 0.0)),
    );
    query_obj.insert(
        "intonationScale".to_string(),
        Value::from(clamp_finite(req.intonation_scale, 0.0, 2.0, 1.0)),
    );
    query_obj.insert(
        "volumeScale".to_string(),
        Value::from(clamp_finite(req.volume_scale, 0.0, 2.0, 1.0)),
    );
    query_obj.insert("prePhonemeLength".to_string(), Value::from(0.025_f64));
    query_obj.insert("postPhonemeLength".to_string(), Value::from(0.025_f64));
    query_obj.insert("outputSamplingRate".to_string(), Value::from(48_000_u32));

    let payload_bytes = serde_json::to_vec(&audio_query)
        .map_err(|err| AppError::from(format!("AudioQuery のシリアライズに失敗しました: {err}")))?;
    let synth_path = format!("/synthesis?speaker={}", req.style_id);
    let synth_resp = send_loopback_http(&LoopbackRequest {
        port: valid_port,
        method: "POST",
        path_and_query: &synth_path,
        json_body: Some(&payload_bytes),
        connect_timeout: SYNTH_CONNECT_TIMEOUT,
        read_timeout: SYNTHESIS_READ_TIMEOUT,
        max_body_bytes: MAX_WAV_RESPONSE_BYTES,
    })
    .map_err(|err| match err {
        LoopbackHttpError::Unreachable => {
            AppError::from("VOICEVOX Engine への音声合成接続が切断されました".to_string())
        }
        LoopbackHttpError::Failed(msg) => AppError::from(msg),
    })?;

    if !(200..300).contains(&synth_resp.status_code) {
        return Err(AppError::from(format!(
            "VOICEVOX /synthesis が失敗しました (HTTP {})",
            synth_resp.status_code
        )));
    }

    validate_wav_bytes(&synth_resp.body)?;
    Ok(synth_resp.body)
}

/// VOICEVOX Engine の `/audio_query` および `/synthesis` を呼び出して 48kHz WAV バイト列を返す。
pub(crate) fn synthesize_wav(req: &VoicevoxSynthesizeRequest) -> AppResult<Vec<u8>> {
    let audio_query = fetch_audio_query(&VoicevoxAudioQueryRequest {
        port: req.port,
        style_id: req.style_id,
        text: req.text.clone(),
    })?;
    synthesize_wav_from_query(&VoicevoxQuerySynthesizeRequest {
        port: req.port,
        style_id: req.style_id,
        audio_query,
        speed_scale: req.speed_scale,
        pitch_scale: req.pitch_scale,
        intonation_scale: req.intonation_scale,
        volume_scale: req.volume_scale,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};
    use std::thread;

    fn make_minimal_wav() -> Vec<u8> {
        let mut wav = vec![0u8; 44];
        wav[0..4].copy_from_slice(b"RIFF");
        wav[4..8].copy_from_slice(&(36u32).to_le_bytes());
        wav[8..12].copy_from_slice(b"WAVE");
        wav[12..16].copy_from_slice(b"fmt ");
        wav[16..20].copy_from_slice(&(16u32).to_le_bytes());
        wav[20..22].copy_from_slice(&(1u16).to_le_bytes());
        wav[22..24].copy_from_slice(&(1u16).to_le_bytes());
        wav[24..28].copy_from_slice(&(48_000u32).to_le_bytes());
        wav[36..40].copy_from_slice(b"data");
        wav
    }

    fn read_http_request(stream: &mut TcpStream) -> (String, Vec<u8>) {
        let (header, mut body) = read_header_and_prefix(stream).expect("header");
        let (content_length, _) = parse_transfer_metadata(&header).expect("meta");
        if let Some(len) = content_length {
            body = read_fixed_body(stream, body, len, MAX_JSON_RESPONSE_BYTES).expect("body");
        }
        (header, body)
    }

    fn write_chunked_response(stream: &mut TcpStream, content_type: &str, body: &[u8]) {
        let half = body.len() / 2;
        let first = &body[..half];
        let second = &body[half..];
        let header = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(header.as_bytes()).expect("write header");
        if !first.is_empty() {
            stream
                .write_all(format!("{:X}\r\n", first.len()).as_bytes())
                .expect("len1");
            stream.write_all(first).expect("chunk1");
            stream.write_all(b"\r\n").expect("crlf1");
        }
        if !second.is_empty() {
            stream
                .write_all(format!("{:X}\r\n", second.len()).as_bytes())
                .expect("len2");
            stream.write_all(second).expect("chunk2");
            stream.write_all(b"\r\n").expect("crlf2");
        }
        stream.write_all(b"0\r\n\r\n").expect("end");
    }

    fn spawn_mock_server(
        count: usize,
        handler: impl Fn(usize, &str, &[u8], &mut TcpStream) + Send + 'static,
    ) -> (u16, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let handle = thread::spawn(move || {
            for idx in 0..count {
                let (mut stream, _) = listener.accept().expect("accept");
                let (header, body) = read_http_request(&mut stream);
                let first_line = header.lines().next().unwrap_or("");
                handler(idx, first_line, &body, &mut stream);
            }
        });
        (port, handle)
    }

    #[test]
    fn rejects_privileged_ports() {
        assert!(check_engine(80).is_err());
        assert!(
            synthesize_wav(&VoicevoxSynthesizeRequest {
                port: 1023,
                style_id: 1,
                text: "テスト".to_string(),
                speed_scale: 1.0,
                pitch_scale: 0.0,
                intonation_scale: 1.0,
                volume_scale: 1.0,
            })
            .is_err()
        );
    }

    #[test]
    fn returns_unavailable_without_error_when_port_is_closed() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let unused_port = listener.local_addr().expect("addr").port();
        drop(listener);

        let status = check_engine(unused_port).expect("result");
        assert!(!status.available);
        assert_eq!(status.port, unused_port);
        assert!(status.error.is_none());
        assert_eq!(status.speakers, []);
    }

    #[test]
    fn check_engine_filters_non_talk_styles() {
        let (port, handle) = spawn_mock_server(2, |idx, line, _body, stream| {
            if idx == 0 {
                assert!(line.starts_with("GET /version "));
                let resp_body = br#""0.22.0""#;
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    resp_body.len()
                );
                stream.write_all(head.as_bytes()).expect("head");
                stream.write_all(resp_body).expect("body");
            } else {
                assert!(line.starts_with("GET /speakers "));
                let speakers_json = r#"[
                  {"name":"テスト話者","speaker_uuid":"u1","styles":[{"id":1,"name":"ノーマル"},{"id":2,"name":"あまあま","type":"talk"},{"id":5,"name":"ささやき","type":"streaming_talk"},{"id":3,"name":"ハミング","type":"sing"}]},
                  {"name":"歌専用","speaker_uuid":"u2","styles":[{"id":4,"name":"歌唱","type":"frame_decode"}]}
                ]"#;
                write_chunked_response(stream, "application/json", speakers_json.as_bytes());
            }
        });

        let status = check_engine(port).expect("status");
        handle.join().expect("join");

        assert!(status.available);
        assert_eq!(status.version.as_deref(), Some("0.22.0"));
        assert_eq!(status.speakers.len(), 1);
        assert_eq!(status.speakers[0].name, "テスト話者");
        assert_eq!(status.speakers[0].styles.len(), 3);
        assert_eq!(status.speakers[0].styles[0].id, 1);
        assert_eq!(status.speakers[0].styles[1].id, 2);
        assert_eq!(status.speakers[0].styles[2].id, 5);
    }

    #[test]
    fn synthesize_wav_patches_audio_query_and_decodes_chunked_wav() {
        let captured = Arc::new(Mutex::new(None::<Value>));
        let captured_clone = Arc::clone(&captured);
        let expected_wav = make_minimal_wav();
        let wav_for_server = expected_wav.clone();

        let (port, handle) = spawn_mock_server(2, move |idx, line, body, stream| {
            if idx == 0 {
                assert!(line.starts_with("POST /audio_query?speaker=3&text="));
                let query = br#"{"accent_phrases":[],"speedScale":1.0,"pitchScale":0.0,"intonationScale":1.0,"volumeScale":1.0,"outputSamplingRate":24000}"#;
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    query.len()
                );
                stream.write_all(head.as_bytes()).expect("head");
                stream.write_all(query).expect("body");
            } else {
                assert!(line.starts_with("POST /synthesis?speaker=3 "));
                let parsed: Value = serde_json::from_slice(body).expect("json");
                *captured_clone.lock().expect("lock") = Some(parsed);
                write_chunked_response(stream, "audio/wav", &wav_for_server);
            }
        });

        let wav = synthesize_wav(&VoicevoxSynthesizeRequest {
            port,
            style_id: 3,
            text: "次は町林駅です".to_string(),
            speed_scale: 3.0,
            pitch_scale: -0.5,
            intonation_scale: 1.4,
            volume_scale: 0.8,
        })
        .expect("wav");
        handle.join().expect("join");

        assert_eq!(wav, expected_wav);
        let patched = captured.lock().expect("lock").clone().expect("captured");
        assert_eq!(patched["speedScale"].as_f64(), Some(2.0));
        assert_eq!(patched["pitchScale"].as_f64(), Some(-0.15));
        assert_eq!(patched["intonationScale"].as_f64(), Some(1.4));
        assert_eq!(patched["volumeScale"].as_f64(), Some(0.8));
        assert_eq!(patched["outputSamplingRate"].as_u64(), Some(48_000));
    }

    #[test]
    fn rejects_invalid_wav_and_oversized_response() {
        let (port, handle) = spawn_mock_server(2, |idx, _line, _body, stream| {
            if idx == 0 {
                let query = br#"{"speedScale":1.0}"#;
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    query.len()
                );
                stream.write_all(head.as_bytes()).expect("head");
                stream.write_all(query).expect("body");
            } else {
                let bad = b"NOT_A_WAV";
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    bad.len()
                );
                stream.write_all(head.as_bytes()).expect("head");
                stream.write_all(bad).expect("body");
            }
        });

        let result = synthesize_wav(&VoicevoxSynthesizeRequest {
            port,
            style_id: 1,
            text: "テスト".to_string(),
            speed_scale: 1.0,
            pitch_scale: 0.0,
            intonation_scale: 1.0,
            volume_scale: 1.0,
        });
        handle.join().expect("join");
        assert!(result.is_err());

        let too_large = b"1\r\na\r\n0\r\n\r\n";
        assert!(decode_chunked_body(too_large, 0).is_err());
    }

    #[test]
    fn refresh_mora_data_and_synthesize_from_query_roundtrip() {
        let expected_wav = make_minimal_wav();
        let wav_for_server = expected_wav.clone();

        let (port, handle) = spawn_mock_server(3, move |idx, line, body, stream| match idx {
            0 => {
                assert!(line.starts_with("POST /audio_query?speaker=1&text="));
                let query = r#"{"accent_phrases":[{"moras":[{"text":"ツ","vowel":"u","vowel_length":0.06,"pitch":5.5},{"text":"ギ","vowel":"i","vowel_length":0.06,"pitch":5.8}],"accent":1,"pause_mora":null,"is_interrogative":false}],"speedScale":1.0,"pitchScale":0.0,"intonationScale":1.0,"volumeScale":1.0,"outputSamplingRate":24000}"#.as_bytes();
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    query.len()
                );
                stream.write_all(head.as_bytes()).expect("head");
                stream.write_all(query).expect("body");
            }
            1 => {
                assert!(line.starts_with("POST /mora_data?speaker=1 "));
                let sent: Value = serde_json::from_slice(body).expect("phrases");
                assert_eq!(sent[0]["accent"].as_u64(), Some(2));
                let updated = r#"[{"moras":[{"text":"ツ","vowel":"u","vowel_length":0.06,"pitch":5.2},{"text":"ギ","vowel":"i","vowel_length":0.07,"pitch":6.0}],"accent":2,"pause_mora":null,"is_interrogative":false}]"#.as_bytes();
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    updated.len()
                );
                stream.write_all(head.as_bytes()).expect("head");
                stream.write_all(updated).expect("body");
            }
            _ => {
                assert!(line.starts_with("POST /synthesis?speaker=1 "));
                let sent_query: Value = serde_json::from_slice(body).expect("query");
                assert_eq!(sent_query["accent_phrases"][0]["accent"].as_u64(), Some(2));
                assert_eq!(sent_query["prePhonemeLength"].as_f64(), Some(0.025));
                assert_eq!(sent_query["postPhonemeLength"].as_f64(), Some(0.025));
                assert_eq!(sent_query["outputSamplingRate"].as_u64(), Some(48_000));
                write_chunked_response(stream, "audio/wav", &wav_for_server);
            }
        });

        let mut query = fetch_audio_query(&VoicevoxAudioQueryRequest {
            port,
            style_id: 1,
            text: "次は".to_string(),
        })
        .expect("audio_query");
        query["accent_phrases"][0]["accent"] = Value::from(2_u32);
        let refreshed = refresh_mora_data(&VoicevoxMoraDataRequest {
            port,
            style_id: 1,
            accent_phrases: query["accent_phrases"].clone(),
        })
        .expect("mora_data");
        query["accent_phrases"] = refreshed;
        let wav = synthesize_wav_from_query(&VoicevoxQuerySynthesizeRequest {
            port,
            style_id: 1,
            audio_query: query,
            speed_scale: 1.0,
            pitch_scale: 0.0,
            intonation_scale: 1.0,
            volume_scale: 1.0,
        })
        .expect("wav");
        handle.join().expect("join");
        assert_eq!(wav, expected_wav);
    }

    #[test]
    #[ignore = "requires local VOICEVOX Engine running on 127.0.0.1:50021"]
    fn live_voicevox_engine_check_and_synthesize() {
        let status = check_engine(50021).expect("check_engine should succeed");
        assert!(
            status.available,
            "VOICEVOX Engine is not available: {:?}",
            status.error
        );
        assert!(status.version.is_some(), "version should be present");
        assert!(!status.speakers.is_empty(), "speakers should not be empty");

        let speaker = status
            .speakers
            .iter()
            .find(|s| s.name == "ずんだもん")
            .unwrap_or(&status.speakers[0]);
        let style = &speaker.styles[0];
        println!(
            "VOICEVOX version={:?}, speakers={}, using={} ({}, id={})",
            status.version,
            status.speakers.len(),
            speaker.name,
            style.name,
            style.id
        );

        let samples = [
            "次は、まちばやしえき、まちばやしえきです。".to_string(),
            format!(
                "車内放送の音声は、ボイスボックス、{} を使用しています。",
                speaker.name
            ),
        ];

        for text in samples {
            let wav = synthesize_wav(&VoicevoxSynthesizeRequest {
                port: 50021,
                style_id: style.id,
                text: text.clone(),
                speed_scale: 1.0,
                pitch_scale: 0.0,
                intonation_scale: 1.0,
                volume_scale: 1.0,
            })
            .expect("synthesize_wav should succeed");

            assert!(wav.len() > 10_000, "wav too small: {} bytes", wav.len());
            assert_eq!(&wav[0..4], b"RIFF");
            assert_eq!(&wav[8..12], b"WAVE");
            let sample_rate = u32::from_le_bytes([wav[24], wav[25], wav[26], wav[27]]);
            assert_eq!(sample_rate, 48_000);
            println!(
                "synthesized ok: text={text:?}, bytes={}, sample_rate={sample_rate}",
                wav.len()
            );
        }

        let mut query = fetch_audio_query(&VoicevoxAudioQueryRequest {
            port: 50021,
            style_id: style.id,
            text: "次は、まちばやしえきです。".to_string(),
        })
        .expect("fetch_audio_query should succeed");
        if let Some(phrases) = query
            .get_mut("accent_phrases")
            .and_then(|v| v.as_array_mut())
            && let Some(first) = phrases.first_mut()
        {
            let mora_len = first
                .get("moras")
                .and_then(|m| m.as_array())
                .map_or(1, Vec::len);
            first["accent"] = Value::from(mora_len.min(2));
        }
        let refreshed = refresh_mora_data(&VoicevoxMoraDataRequest {
            port: 50021,
            style_id: style.id,
            accent_phrases: query["accent_phrases"].clone(),
        })
        .expect("refresh_mora_data should succeed");
        assert!(refreshed.is_array(), "mora_data should return array");
        query["accent_phrases"] = refreshed;

        let refined_wav = synthesize_wav_from_query(&VoicevoxQuerySynthesizeRequest {
            port: 50021,
            style_id: style.id,
            audio_query: query,
            speed_scale: 1.0,
            pitch_scale: 0.0,
            intonation_scale: 1.0,
            volume_scale: 1.0,
        })
        .expect("synthesize_wav_from_query should succeed");
        assert!(refined_wav.len() > 10_000);
        assert_eq!(&refined_wav[0..4], b"RIFF");
    }
}
