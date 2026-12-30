//! アプリ共通・グローバルキー監視の Tauri コマンド窓口
use crate::services::{self, global_keys, unsaved};

/// フロントエンドの未保存変更状態（isDirty）をRust側へ同期する
#[tauri::command]
pub(crate) fn set_unsaved_changes(dirty: bool) {
    unsaved::set_unsaved_changes(dirty);
}

/// ネイティブのYes/No確認ダイアログを表示する（別スレッド実行でUIロックと二重表示を防止）
#[tauri::command]
pub(crate) async fn confirm_unsaved_dialog(message: String) -> bool {
    if !unsaved::try_begin_close_dialog() {
        return false;
    }
    let result =
        tauri::async_runtime::spawn_blocking(move || unsaved::confirm_discard_blocking(&message))
            .await
            .unwrap_or(false);
    unsaved::end_close_dialog();
    result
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
