//! LCD 同期・放送音声トリガー用 DTO モデル
use serde::{Deserialize, Serialize};

/// フロントエンドから Rust 側（RTMP 配信・マイク割り込み共通 PCM 供給）へ送る放送音声トリガー
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AudioDispatchPayload {
    /// 連続再生する Opus 音声ファイル名配列
    #[serde(default)]
    pub(crate) playing_audio_files: Vec<String>,
    /// 重複トリガー抑止用の単調増加カウンタ
    #[serde(default)]
    pub(crate) audio_nonce: u64,
}
