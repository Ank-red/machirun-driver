//! .mchrn ファイル入出力用 DTO モデル
use serde::Serialize;

/// 読み込んだファイルのパス・ファイル名・バイナリデータ
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawFileResult {
    pub(crate) path: String,
    pub(crate) file_name: String,
    pub(crate) data: Vec<u8>,
}

/// 起動時のパス一括読み込み結果（成功したファイル群と、移動・削除されたパス群）
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StartupLoadResult {
    pub(crate) loaded: Vec<RawFileResult>,
    pub(crate) missing: Vec<String>,
}
