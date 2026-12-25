//! アプリ共通のエラー型。
//!
//! フロントエンドへはメッセージ文字列としてシリアライズし、従来の `Result<T, String>` と同じ形で受け渡す。

use serde::{Serialize, Serializer};
use std::fmt;

/// Tauri コマンドからフロントエンドへ返すアプリ共通エラー
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum AppError {
    /// 利用者の操作でキャンセルされた
    Cancelled,
    /// バックグラウンド処理（`spawn_blocking` 等）の実行に失敗した
    Task(String),
    /// 各機能の処理が返したエラーメッセージ
    Message(String),
}

/// Tauri コマンド共通の戻り値型
pub(crate) type AppResult<T> = Result<T, AppError>;

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Cancelled => f.write_str("Cancelled"),
            Self::Task(message) | Self::Message(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for AppError {}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

impl From<String> for AppError {
    fn from(message: String) -> Self {
        Self::Message(message)
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        Self::Message(err.to_string())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn serializes_as_plain_message_string() {
        let cancelled = serde_json::to_string(&AppError::Cancelled).expect("serialize");
        assert_eq!(cancelled, "\"Cancelled\"");
        let message = serde_json::to_string(&AppError::from("読み込みに失敗しました".to_string()))
            .expect("serialize");
        assert_eq!(message, "\"読み込みに失敗しました\"");
    }
}
