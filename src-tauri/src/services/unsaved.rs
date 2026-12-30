//! 未保存の変更の管理と、確認ダイアログの表示。

use super::global_keys::NativeDialogKeySuppressGuard;
use std::sync::atomic::{AtomicBool, Ordering};

/// 未保存の変更が存在するかどうかのフラグ（ウィンドウ終了時の警告判定用）
static HAS_UNSAVED_CHANGES: AtomicBool = AtomicBool::new(false);

/// 終了確認ダイアログで「終了する」が承認済みかどうか
static CLOSE_CONFIRMED: AtomicBool = AtomicBool::new(false);

/// 終了確認ダイアログが現在表示中かどうか（多重表示防止用）
static CLOSE_DIALOG_OPEN: AtomicBool = AtomicBool::new(false);

/// 未保存の変更の有無を記録する
pub(crate) fn set_unsaved_changes(dirty: bool) {
    HAS_UNSAVED_CHANGES.store(dirty, Ordering::SeqCst);
}

/// 未保存の変更があるかどうか
pub(crate) fn has_unsaved_changes() -> bool {
    HAS_UNSAVED_CHANGES.load(Ordering::SeqCst)
}

/// 終了確認が既に承認済みかどうかを返す
pub(crate) fn is_close_confirmed() -> bool {
    CLOSE_CONFIRMED.load(Ordering::SeqCst)
}

/// 終了確認が承認されたことを記録する
pub(crate) fn mark_close_confirmed() {
    CLOSE_CONFIRMED.store(true, Ordering::SeqCst);
}

/// 終了処理がキャンセルまたは失敗した際に承認フラグをリセットする
pub(crate) fn reset_close_confirmed() {
    CLOSE_CONFIRMED.store(false, Ordering::SeqCst);
}

/// 終了確認ダイアログの表示権を排他的に取得する（すでに表示中なら false）
pub(crate) fn try_begin_close_dialog() -> bool {
    CLOSE_DIALOG_OPEN
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
}

/// 終了確認ダイアログの表示中フラグを解除する
pub(crate) fn end_close_dialog() {
    CLOSE_DIALOG_OPEN.store(false, Ordering::SeqCst);
}

/// 「未保存の変更」の Yes/No 確認ダイアログを表示し、Yes が選ばれたかを返す（呼び出しスレッドをブロックする）
pub(crate) fn confirm_discard_blocking(message: &str) -> bool {
    let _suppress_keys = NativeDialogKeySuppressGuard::enter();
    rfd::MessageDialog::new()
        .set_title("未保存の変更")
        .set_description(message)
        .set_buttons(rfd::MessageButtons::YesNo)
        .show()
        == rfd::MessageDialogResult::Yes
}
