//! 未保存の変更の管理と、確認ダイアログの表示。

use std::sync::atomic::{AtomicBool, Ordering};

/// 未保存の変更が存在するかどうかのフラグ（ウィンドウ終了時の警告判定用）
static HAS_UNSAVED_CHANGES: AtomicBool = AtomicBool::new(false);

/// 未保存の変更の有無を記録する
pub(crate) fn set_unsaved_changes(dirty: bool) {
    HAS_UNSAVED_CHANGES.store(dirty, Ordering::SeqCst);
}

/// 未保存の変更があるかどうか
pub(crate) fn has_unsaved_changes() -> bool {
    HAS_UNSAVED_CHANGES.load(Ordering::SeqCst)
}

/// 「未保存の変更」の Yes/No 確認ダイアログを表示し、Yes が選ばれたかを返す（呼び出しスレッドをブロックする）
pub(crate) fn confirm_discard_blocking(message: &str) -> bool {
    rfd::MessageDialog::new()
        .set_title("未保存の変更")
        .set_description(message)
        .set_buttons(rfd::MessageButtons::YesNo)
        .show()
        == rfd::MessageDialogResult::Yes
}
