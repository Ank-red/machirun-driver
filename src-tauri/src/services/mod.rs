//! 機能ごとの実処理。Tauri コマンド（`commands/`）からはここを呼び出す。

pub(crate) mod global_keys;
pub(crate) mod lcd_sync;
pub(crate) mod mchrn_file;
pub(crate) mod mic_inject;
pub(crate) mod osc_codec;
pub(crate) mod osc_pose;
pub(crate) mod process_path;
pub(crate) mod stream;
pub(crate) mod unsaved;
pub(crate) mod updater;
pub(crate) mod voicevox;
pub(crate) mod vr_overlay;

/// 配信・マイク割り込み・VR オーバーレイをすべて停止し、デバイスやプロセスのロックを解放する
pub(crate) fn stop_background_outputs() {
    lcd_sync::clear_broadcast_audio();
    stream::stop_stream_internal();
    mic_inject::stop_internal();
    vr_overlay::stop_internal();
    osc_pose::stop_internal();
}
