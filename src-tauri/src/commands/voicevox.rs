//! VOICEVOX Engine 連携の Tauri コマンド窓口。

use crate::error::{AppError, AppResult};
use crate::models::voicevox::{VoicevoxStatusDto, VoicevoxSynthesizeRequest};
use crate::services::voicevox;

/// 指定ループバックポートの VOICEVOX Engine 稼働状態と話者一覧を取得する。
#[tauri::command]
pub(crate) async fn check_voicevox_engine(port: u16) -> AppResult<VoicevoxStatusDto> {
    tauri::async_runtime::spawn_blocking(move || voicevox::check_engine(port))
        .await
        .map_err(|err| AppError::Task(format!("VOICEVOX 状態確認の実行に失敗しました: {err}")))?
}

/// VOICEVOX Engine で音声を合成し、48kHz WAV バイナリを Raw IPC 応答で返す。
#[tauri::command]
pub(crate) async fn synthesize_voicevox_wav(
    request: VoicevoxSynthesizeRequest,
) -> AppResult<tauri::ipc::Response> {
    let wav_bytes =
        tauri::async_runtime::spawn_blocking(move || voicevox::synthesize_wav(&request))
            .await
            .map_err(|err| {
                AppError::Task(format!("VOICEVOX 音声合成の実行に失敗しました: {err}"))
            })??;
    Ok(tauri::ipc::Response::new(wav_bytes))
}
