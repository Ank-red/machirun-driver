//! Tauri アプリ全体で共有するランタイム状態。

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// アプリ全体で共有するランタイム状態
#[derive(Clone, Default)]
pub(crate) struct AppState {
    /// ネイティブダイアログ経由で正当に開かれた・保存された `.mchrn` の正規化済み書き込み許可パス一覧
    authorized_write_paths: Arc<Mutex<HashSet<PathBuf>>>,
}

impl AppState {
    /// ネイティブダイアログで確認済みの正規化パスを直接上書き許可リストへ登録する
    pub(crate) fn authorize_write_path(&self, normalized_path: PathBuf) {
        if let Ok(mut paths) = self.authorized_write_paths.lock() {
            paths.insert(normalized_path);
        }
    }

    /// 指定した正規化パスが直接上書き許可リストに登録されているか判定する（ロック失敗時は拒否）
    pub(crate) fn is_write_path_authorized(&self, normalized_path: &Path) -> bool {
        self.authorized_write_paths
            .lock()
            .map(|paths| paths.contains(normalized_path))
            .unwrap_or(false)
    }
}
