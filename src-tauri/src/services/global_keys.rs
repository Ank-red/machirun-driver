//! 矢印キーおよび割り込みショートカットキーのグローバル入力監視。

use device_query::{DeviceQuery, DeviceState, Keycode};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// グローバルキー監視の有効／無効フラグ（他アプリへの文字入力中の誤爆防止用）
static GLOBAL_KEYS_ENABLED: AtomicBool = AtomicBool::new(true);

/// グローバルキー監視の有効／無効を切り替える
pub(crate) fn set_enabled(enabled: bool) {
    GLOBAL_KEYS_ENABLED.store(enabled, Ordering::SeqCst);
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
            let enabled = GLOBAL_KEYS_ENABLED.load(Ordering::Relaxed);
            let keys = device_state.get_keys();

            for (i, (keycode, code_str)) in watched_keys.iter().enumerate() {
                let is_pressed = keys.contains(keycode);
                // 無効中も prev_pressed を追従させ、再有効化直後の押しっぱなし誤発火を防ぐ
                if enabled && is_pressed && !prev_pressed[i] {
                    let _ = app_handle.emit("global-key", *code_str);
                }
                prev_pressed[i] = is_pressed;
            }

            thread::sleep(Duration::from_millis(20));
        }
    });
}
