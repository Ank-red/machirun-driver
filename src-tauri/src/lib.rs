//! Machirun Driver のネイティブ処理。
//!
//! - `commands/`: フロントエンドから呼び出す Tauri コマンド（薄い窓口）
//! - `services/`: 配信・マイク割り込み・VR オーバーレイ・ファイル入出力などの実処理
//! - `models/`: フロントエンドとやり取りするデータ構造
//! - `state.rs`: アプリ全体で共有するランタイム状態
//! - `error.rs`: アプリ共通のエラー型

mod commands;
mod error;
mod models;
mod services;
mod state;

use tauri::WindowEvent;

/// Tauriアプリケーションを初期化して実行するエントリーポイント
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(err) = tauri::Builder::default()
        .manage(state::AppState::default())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            services::global_keys::spawn_listener(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if services::unsaved::is_close_confirmed() {
                    services::stop_background_outputs();
                    return;
                }
                if services::unsaved::has_unsaved_changes() {
                    // メインスレッドを同期ダイアログでブロックしないよう一旦キャンセルし、別スレッドで確認する
                    api.prevent_close();
                    if !services::unsaved::try_begin_close_dialog() {
                        return;
                    }
                    let win = window.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let confirmed = services::unsaved::confirm_discard_blocking(
                            "保存されていない変更があります。保存せずにアプリを終了しますか？",
                        );
                        services::unsaved::end_close_dialog();
                        if confirmed {
                            services::unsaved::mark_close_confirmed();
                            services::stop_background_outputs();
                            if win.close().is_err() {
                                services::unsaved::reset_close_confirmed();
                            }
                        }
                    });
                    return;
                }
                services::stop_background_outputs();
            }
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            commands::lcd::push_lcd_frame,
            commands::lcd::dispatch_broadcast_audio,
            commands::lcd::register_audio_blobs,
            commands::lcd::clear_broadcast_audio,
            commands::file::save_mchrn_file,
            commands::file::open_mchrn_files_dialog,
            commands::file::read_mchrn_files_by_paths,
            commands::file::write_mchrn_file_direct,
            commands::app::confirm_unsaved_dialog,
            commands::app::set_unsaved_changes,
            commands::app::set_global_keys_enabled,
            commands::app::stop_all_background_outputs,
            commands::updater::check_update_with_endpoint,
            commands::updater::install_update_with_endpoint,
            commands::stream::start_rtmp_stream,
            commands::stream::stop_rtmp_stream,
            commands::stream::get_stream_status,
            commands::stream::set_stream_volume,
            commands::mic_inject::get_mic_inject_status,
            commands::mic_inject::list_mic_inject_targets,
            commands::mic_inject::start_mic_inject,
            commands::mic_inject::stop_mic_inject,
            commands::mic_inject::set_mic_inject_volumes,
            commands::mic_inject::play_mic_inject_test_tone,
            commands::mic_inject::clear_mic_inject_audio,
            commands::vr_overlay::start_vr_overlay,
            commands::vr_overlay::stop_vr_overlay,
            commands::vr_overlay::update_vr_overlay_config,
            commands::vr_overlay::sync_vr_overlay_panel,
            commands::vr_overlay::update_vr_overlay_minimap_raw,
            commands::vr_overlay::get_vr_overlay_status,
            commands::vr_overlay::render_vr_overlay_preview,
            commands::vr_overlay::switch_vr_overlay_peer,
            commands::telemetry::start_osc_pose_listener,
            commands::telemetry::stop_osc_pose_listener,
            commands::telemetry::get_osc_pose_status,
            commands::telemetry::get_shared_osc_config,
            commands::telemetry::save_shared_osc_config,
            commands::telemetry::sync_telemetry_ownership,
            commands::voicevox::check_voicevox_engine,
            commands::voicevox::fetch_voicevox_audio_query,
            commands::voicevox::refresh_voicevox_mora_data,
            commands::voicevox::synthesize_voicevox_query_wav,
            commands::voicevox::synthesize_voicevox_wav
        ])
        .run(tauri::generate_context!())
    {
        log::error!("error while running tauri application: {err}");
    }
}
