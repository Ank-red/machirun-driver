//! VOICEVOX Engine 連携の Tauri コマンド窓口。

use crate::error::{AppError, AppResult};
use crate::models::voicevox::{
    VoicevoxAudioQueryRequest, VoicevoxMoraDataRequest, VoicevoxQuerySynthesizeRequest,
    VoicevoxStatusDto, VoicevoxSynthesizeRequest,
};
use crate::services::voicevox;
use serde_json::Value;

/// 指定ループバックポートの VOICEVOX Engine 稼働状態と話者一覧を取得する。
#[tauri::command]
pub(crate) async fn check_voicevox_engine(port: u16) -> AppResult<VoicevoxStatusDto> {
    tauri::async_runtime::spawn_blocking(move || voicevox::check_engine(port))
        .await
        .map_err(|err| AppError::Task(format!("VOICEVOX 状態確認の実行に失敗しました: {err}")))?
}

/// VOICEVOX Engine の `/audio_query` を生成して JSON として返す。
#[tauri::command]
pub(crate) async fn fetch_voicevox_audio_query(
    request: VoicevoxAudioQueryRequest,
) -> AppResult<Value> {
    tauri::async_runtime::spawn_blocking(move || voicevox::fetch_audio_query(&request))
        .await
        .map_err(|err| AppError::Task(format!("VOICEVOX クエリ生成の実行に失敗しました: {err}")))?
}

/// VOICEVOX Engine の `/mora_data` でアクセント句配列のピッチ・音素長を再計算する。
#[tauri::command]
pub(crate) async fn refresh_voicevox_mora_data(
    request: VoicevoxMoraDataRequest,
) -> AppResult<Value> {
    tauri::async_runtime::spawn_blocking(move || voicevox::refresh_mora_data(&request))
        .await
        .map_err(|err| {
            AppError::Task(format!(
                "VOICEVOX モーラピッチ再計算の実行に失敗しました: {err}"
            ))
        })?
}

/// 編集済み `AudioQuery` から VOICEVOX Engine で音声を合成し、48kHz WAV バイナリを返す。
#[tauri::command]
pub(crate) async fn synthesize_voicevox_query_wav(
    request: VoicevoxQuerySynthesizeRequest,
) -> AppResult<tauri::ipc::Response> {
    let wav_bytes =
        tauri::async_runtime::spawn_blocking(move || voicevox::synthesize_wav_from_query(&request))
            .await
            .map_err(|err| {
                AppError::Task(format!("VOICEVOX 音声合成の実行に失敗しました: {err}"))
            })??;
    Ok(tauri::ipc::Response::new(wav_bytes))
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
