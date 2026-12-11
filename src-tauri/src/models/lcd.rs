use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// RTMP 配信・マイク割り込み放送・VR 手首パネルで共有する LCD および音声の同期状態
///
/// フロントエンドからは snake_case のキーで送られるため、命名変換は行わない。
#[derive(Clone, Serialize, Deserialize, Default)]
pub(crate) struct LcdServerState {
    pub(crate) preset: Option<serde_json::Value>,
    pub(crate) group_no: String,
    pub(crate) slide_idx: usize,
    pub(crate) layer_indices: HashMap<String, serde_json::Value>,
    #[serde(default)]
    pub(crate) playing_audio_files: Vec<String>,
    pub(crate) audio_nonce: u64,
    #[serde(default)]
    pub(crate) asset_revision: u64,
}
