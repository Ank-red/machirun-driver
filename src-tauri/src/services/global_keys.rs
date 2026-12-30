//! 矢印キーおよび割り込みショートカットキーのグローバル入力監視。

use device_query::{DeviceQuery, DeviceState, Keycode};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// グローバルキー監視の有効／無効フラグ（他アプリへの文字入力中の誤爆防止用）
static GLOBAL_KEYS_ENABLED: AtomicBool = AtomicBool::new(true);

/// 表示中のネイティブモーダルダイアログ（ファイル選択・保存・未保存確認）の個数
static NATIVE_DIALOG_OPEN_COUNT: AtomicUsize = AtomicUsize::new(0);

/// ネイティブモーダルダイアログの表示中にグローバルキー発火を自動停止する RAII ガード
pub(crate) struct NativeDialogKeySuppressGuard;

impl NativeDialogKeySuppressGuard {
    /// ネイティブダイアログ表示開始時にグローバルキー抑止カウンタを加算する
    pub(crate) fn enter() -> Self {
        NATIVE_DIALOG_OPEN_COUNT.fetch_add(1, Ordering::SeqCst);
        Self
    }
}

impl Drop for NativeDialogKeySuppressGuard {
    fn drop(&mut self) {
        NATIVE_DIALOG_OPEN_COUNT.fetch_sub(1, Ordering::SeqCst);
    }
}

/// グローバルキー監視の有効／無効を切り替える
pub(crate) fn set_enabled(enabled: bool) {
    GLOBAL_KEYS_ENABLED.store(enabled, Ordering::SeqCst);
}

/// Ctrl / Alt / Meta（Win/Cmd）のいずれかが押下中かを判定する
fn has_blocking_modifier(keys: &[Keycode]) -> bool {
    keys.iter().any(|k| {
        matches!(
            k,
            Keycode::LControl
                | Keycode::RControl
                | Keycode::LAlt
                | Keycode::RAlt
                | Keycode::LMeta
                | Keycode::RMeta
        )
    })
}

/// 押下されたキーと修飾キー状態からフロントエンドへ通知するキーコード文字列を決定する
fn resolve_emitted_key(
    keycode: Keycode,
    default_code: &'static str,
    shift_pressed: bool,
    blocking_modifier_pressed: bool,
) -> Option<&'static str> {
    if blocking_modifier_pressed {
        return None;
    }
    if shift_pressed {
        if keycode == Keycode::Right {
            return Some("Shift+ArrowRight");
        }
        return None;
    }
    Some(default_code)
}

/// グローバル入力を監視し、押下されたキーをフロントエンドへ `global-key` イベントとして通知するスレッドを起動する
pub(crate) fn spawn_listener(app_handle: AppHandle) {
    thread::spawn(move || {
        // Wayland やヘッドレス X11 環境では DeviceState::new() がパニックし得るため安全に保護する
        let Ok(device_state) = std::panic::catch_unwind(DeviceState::new) else {
            eprintln!(
                "[GlobalKey] グローバルキー監視の初期化に失敗しました（X11/入力権限を確認してください）"
            );
            return;
        };
        let watched_keys: &[(Keycode, &str)] = &[
            (Keycode::Right, "ArrowRight"),
            (Keycode::Left, "ArrowLeft"),
            (Keycode::Up, "ArrowUp"),
            (Keycode::Down, "ArrowDown"),
            (Keycode::Space, "Space"),
            (Keycode::Enter, "Enter"),
            (Keycode::Key1, "Digit1"),
            (Keycode::Key2, "Digit2"),
            (Keycode::Key3, "Digit3"),
            (Keycode::Key4, "Digit4"),
            (Keycode::Key5, "Digit5"),
            (Keycode::Key6, "Digit6"),
            (Keycode::Key7, "Digit7"),
            (Keycode::Key8, "Digit8"),
            (Keycode::Key9, "Digit9"),
        ];
        let mut prev_pressed = vec![false; watched_keys.len()];

        loop {
            let enabled = GLOBAL_KEYS_ENABLED.load(Ordering::Relaxed)
                && NATIVE_DIALOG_OPEN_COUNT.load(Ordering::Relaxed) == 0;
            let keys = device_state.get_keys();
            let shift_pressed = keys.contains(&Keycode::LShift) || keys.contains(&Keycode::RShift);
            let blocking_modifier_pressed = has_blocking_modifier(&keys);

            for (i, (keycode, code_str)) in watched_keys.iter().enumerate() {
                let is_pressed = keys.contains(keycode);
                // 無効中・修飾キー押下中も prev_pressed を追従させ、修飾キーを先に離した際の誤発火を防ぐ
                if enabled
                    && is_pressed
                    && !prev_pressed[i]
                    && let Some(emitted) = resolve_emitted_key(
                        *keycode,
                        code_str,
                        shift_pressed,
                        blocking_modifier_pressed,
                    )
                {
                    let _ = app_handle.emit("global-key", emitted);
                }
                prev_pressed[i] = is_pressed;
            }

            thread::sleep(Duration::from_millis(20));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shift_arrow_right_resolves_to_skip_shortcut() {
        assert_eq!(
            resolve_emitted_key(Keycode::Right, "ArrowRight", true, false),
            Some("Shift+ArrowRight")
        );
        assert_eq!(
            resolve_emitted_key(Keycode::Right, "ArrowRight", false, false),
            Some("ArrowRight")
        );
        assert_eq!(
            resolve_emitted_key(Keycode::Left, "ArrowLeft", true, false),
            None
        );
        assert_eq!(
            resolve_emitted_key(Keycode::Space, "Space", true, false),
            None
        );
        assert_eq!(
            resolve_emitted_key(Keycode::Enter, "Enter", true, false),
            None
        );
        assert_eq!(
            resolve_emitted_key(Keycode::Key1, "Digit1", true, false),
            None
        );
    }

    #[test]
    fn blocking_modifiers_suppress_all_global_keys() {
        assert_eq!(
            resolve_emitted_key(Keycode::Right, "ArrowRight", false, true),
            None
        );
        assert_eq!(
            resolve_emitted_key(Keycode::Right, "ArrowRight", true, true),
            None
        );
        assert_eq!(
            resolve_emitted_key(Keycode::Enter, "Enter", false, true),
            None
        );
        assert_eq!(
            resolve_emitted_key(Keycode::Space, "Space", false, true),
            None
        );

        assert!(has_blocking_modifier(&[Keycode::LControl, Keycode::Right]));
        assert!(has_blocking_modifier(&[Keycode::RControl]));
        assert!(has_blocking_modifier(&[Keycode::LAlt, Keycode::Enter]));
        assert!(has_blocking_modifier(&[Keycode::RAlt]));
        assert!(has_blocking_modifier(&[Keycode::LMeta, Keycode::Left]));
        assert!(has_blocking_modifier(&[Keycode::RMeta]));
        assert!(!has_blocking_modifier(&[Keycode::LShift, Keycode::Right]));
        assert!(!has_blocking_modifier(&[Keycode::RShift]));
        assert!(!has_blocking_modifier(&[Keycode::Right]));
    }
}
