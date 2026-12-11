use crate::services::unsaved;

/// フロントエンドの未保存変更状態（isDirty）をRust側へ同期する
#[tauri::command]
pub(crate) fn set_unsaved_changes(dirty: bool) {
    unsaved::set_unsaved_changes(dirty);
}

/// ネイティブのYes/No確認ダイアログを表示する（別スレッド実行でUIロックを防止）
#[tauri::command]
pub(crate) async fn confirm_unsaved_dialog(message: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || unsaved::confirm_discard_blocking(&message))
        .await
        .unwrap_or(false)
}
