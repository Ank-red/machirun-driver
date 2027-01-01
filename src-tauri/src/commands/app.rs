//! アプリ共通・グローバルキー監視の Tauri コマンド窓口
use crate::services::{self, global_keys, unsaved};

/// フロントエンドの未保存変更状態（isDirty）をRust側へ同期する
#[tauri::command]
pub(crate) fn set_unsaved_changes(dirty: bool) {
    unsaved::set_unsaved_changes(dirty);
}

/// グローバルキー監視（`device_query`）の有効／無効を切り替える
#[tauri::command]
pub(crate) fn set_global_keys_enabled(enabled: bool) {
    global_keys::set_enabled(enabled);
}

/// 画面リロード前などに配信・マイク割り込み・VR オーバーレイを一括停止する
#[tauri::command]
pub(crate) async fn stop_all_background_outputs() {
    let _ = tauri::async_runtime::spawn_blocking(services::stop_background_outputs).await;
}
