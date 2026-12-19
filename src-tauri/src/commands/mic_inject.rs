//! マイク割り込み放送の Tauri コマンド窓口
use crate::error::AppResult;
use crate::services::mic_inject::{
    self, MicInjectDeviceOption, MicInjectStartConfig, MicInjectStatus,
};

/// 現在のマイク割り込みステータスを取得する
#[tauri::command]
pub(crate) fn get_mic_inject_status() -> MicInjectStatus {
    mic_inject::get_mic_inject_status()
}

/// マイク割り込みの出力先候補を列挙する
#[tauri::command]
pub(crate) fn list_mic_inject_targets() -> Vec<MicInjectDeviceOption> {
    mic_inject::list_mic_inject_targets()
}

/// マイク割り込み放送を開始する
#[tauri::command]
pub(crate) fn start_mic_inject(config: MicInjectStartConfig) -> AppResult<MicInjectStatus> {
    Ok(mic_inject::start_mic_inject(config)?)
}

/// マイク割り込み放送を停止する
#[tauri::command]
pub(crate) fn stop_mic_inject() -> MicInjectStatus {
    mic_inject::stop_mic_inject()
}

/// 放送音量・マイク音量およびダッキング設定をリアルタイム更新する
#[tauri::command]
pub(crate) fn set_mic_inject_volumes(
    broadcast_volume: f32,
    mic_volume: f32,
    ducking_mode: Option<String>,
) {
    mic_inject::set_mic_inject_volumes(broadcast_volume, mic_volume, ducking_mode);
}

/// 動作確認用のテストチャイム音をマイク割り込みへ流し込む
#[tauri::command]
pub(crate) fn play_mic_inject_test_tone() -> AppResult<()> {
    Ok(mic_inject::play_mic_inject_test_tone()?)
}

/// マイク割り込みで再生中の放送音声キューを停止・クリアする
#[tauri::command]
pub(crate) fn clear_mic_inject_audio() {
    mic_inject::clear_mic_inject_audio();
}
