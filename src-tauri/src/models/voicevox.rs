//! VOICEVOX Engine 連携用 DTO モデル。

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// VOICEVOX 話者が持つトーク用スタイル情報。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VoicevoxStyleDto {
    /// スタイル ID（`/audio_query` および `/synthesis` の `speaker` 引数に渡す値）。
    pub id: u32,
    /// スタイル表示名（例: `"ノーマル"`）。
    pub name: String,
}

/// VOICEVOX 話者（キャラクター）情報。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VoicevoxSpeakerDto {
    /// キャラクター表示名（例: `"ずんだもん"`）。
    pub name: String,
    /// 話者 UUID。
    pub speaker_uuid: String,
    /// 利用可能なトーク用スタイル一覧。
    pub styles: Vec<VoicevoxStyleDto>,
}

/// VOICEVOX Engine 接続検出結果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VoicevoxStatusDto {
    /// エンジンへ接続でき、話者一覧取得まで成功したかどうか。
    pub available: bool,
    /// 接続先ループバックポート番号。
    pub port: u16,
    /// 取得できたエンジンバージョン文字列。
    pub version: Option<String>,
    /// トーク対応スタイルのみ抽出した話者一覧。
    pub speakers: Vec<VoicevoxSpeakerDto>,
    /// HTTP エラーや応答解析失敗時の詳細メッセージ（未起動時は `None`）。
    pub error: Option<String>,
}

/// VOICEVOX `/audio_query` 生成リクエスト。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VoicevoxAudioQueryRequest {
    /// 接続先ループバックポート番号（1024〜65535）。
    pub port: u16,
    /// クエリ生成に使用するスタイル ID。
    pub style_id: u32,
    /// 読み上げテキスト。
    pub text: String,
}

/// VOICEVOX `/mora_data` ピッチ・音素長再計算リクエスト。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VoicevoxMoraDataRequest {
    /// 接続先ループバックポート番号（1024〜65535）。
    pub port: u16,
    /// 再計算に使用するスタイル ID。
    pub style_id: u32,
    /// アクセント核などを補正済みの `AccentPhrase[]` JSON 配列。
    pub accent_phrases: Value,
}

/// 編集済み `AudioQuery` からの VOICEVOX `/synthesis` 音声合成リクエスト。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VoicevoxQuerySynthesizeRequest {
    /// 接続先ループバックポート番号（1024〜65535）。
    pub port: u16,
    /// 合成に使用するスタイル ID。
    pub style_id: u32,
    /// 合成対象の `AudioQuery` JSON オブジェクト。
    pub audio_query: Value,
    /// 話速倍率（0.5〜2.0）。
    pub speed_scale: f64,
    /// 音高補正（-0.15〜0.15）。
    pub pitch_scale: f64,
    /// 抑揚倍率（0.0〜2.0）。
    pub intonation_scale: f64,
    /// 音量倍率（0.0〜2.0）。
    pub volume_scale: f64,
}

/// VOICEVOX 音声合成リクエスト。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VoicevoxSynthesizeRequest {
    /// 接続先ループバックポート番号（1024〜65535）。
    pub port: u16,
    /// 合成に使用するスタイル ID。
    pub style_id: u32,
    /// 読み上げテキスト。
    pub text: String,
    /// 話速倍率（0.5〜2.0）。
    pub speed_scale: f64,
    /// 音高補正（-0.15〜0.15）。
    pub pitch_scale: f64,
    /// 抑揚倍率（0.0〜2.0）。
    pub intonation_scale: f64,
    /// 音量倍率（0.0〜2.0）。
    pub volume_scale: f64,
}
