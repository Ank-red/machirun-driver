use crate::models::lcd::LcdServerState;
use crate::services::lcd_sync;
use std::collections::HashMap;

/// フロントエンドのLCD状態をRust側のメモリへ同期する
#[tauri::command]
pub(crate) fn sync_lcd_to_rust(state: LcdServerState) {
    lcd_sync::sync_state(state);
}

/// 画像バイナリ一式をRust側のメモリキャッシュへ登録する
#[tauri::command]
pub(crate) fn register_image_blobs(blobs: HashMap<String, Vec<u8>>) {
    lcd_sync::register_image_blobs(blobs);
}

/// 音声バイナリ一式をRust側のメモリキャッシュへ登録する
#[tauri::command]
pub(crate) fn register_audio_blobs(blobs: HashMap<String, Vec<u8>>) {
    lcd_sync::register_audio_blobs(blobs);
}

/// RTMP配信およびマイク割り込み双方の放送音声キューと進行中デコードを一括クリアする
#[tauri::command]
pub(crate) fn clear_broadcast_audio() {
    lcd_sync::clear_broadcast_audio();
}
