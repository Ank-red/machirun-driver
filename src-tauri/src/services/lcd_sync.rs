//! フロントエンドから届く LCD 状態・画像・音声の保持と、放送音声の配信先への供給。

use super::{mic_inject, stream};
use crate::models::lcd::LcdServerState;
use lazy_static::lazy_static;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

pub(crate) static ASSET_REVISION: AtomicU64 = AtomicU64::new(1);
static LAST_DISPATCHED_AUDIO_NONCE: AtomicU64 = AtomicU64::new(0);
static AUDIO_DISPATCH_GEN: AtomicU64 = AtomicU64::new(0);

lazy_static! {
    pub(crate) static ref LCD_STATE: Arc<Mutex<LcdServerState>> =
        Arc::new(Mutex::new(LcdServerState::default()));
    pub(crate) static ref IMAGE_BLOBS_CACHE: Arc<Mutex<HashMap<String, Vec<u8>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    pub(crate) static ref AUDIO_BLOBS_CACHE: Arc<Mutex<HashMap<String, Vec<u8>>>> =
        Arc::new(Mutex::new(HashMap::new()));
}

/// 進行中のバックグラウンド音声デコードを無効化（キャンセル）する
pub(crate) fn invalidate_audio_dispatch() {
    AUDIO_DISPATCH_GEN.fetch_add(1, Ordering::SeqCst);
}

/// ステップ進行・割り込み音声のトリガーを検知し、有効な出力先（RTMP配信・マイク割り込み）へ
/// 1回のデコードで共通供給する
fn dispatch_audio_if_needed(state: &LcdServerState) {
    if state.audio_nonce == 0 || state.playing_audio_files.is_empty() {
        return;
    }

    let prev = LAST_DISPATCHED_AUDIO_NONCE.swap(state.audio_nonce, Ordering::SeqCst);
    if prev == state.audio_nonce {
        return;
    }

    if !stream::is_streaming_now() && !mic_inject::is_active() {
        return;
    }

    let playing_files = state.playing_audio_files.clone();
    let dispatch_gen = AUDIO_DISPATCH_GEN.fetch_add(1, Ordering::SeqCst) + 1;

    thread::spawn(move || {
        let mut combined = Vec::new();
        for fname in playing_files {
            if AUDIO_DISPATCH_GEN.load(Ordering::SeqCst) != dispatch_gen {
                return;
            }
            if let Some(pcm) = stream::decode_opus_to_pcm(&fname) {
                combined.extend_from_slice(&pcm);
            }
        }
        if AUDIO_DISPATCH_GEN.load(Ordering::SeqCst) != dispatch_gen {
            return;
        }
        if !combined.is_empty() {
            stream::replace_pcm_queue(&combined);
            mic_inject::replace_pcm_queue(&combined);
        }
    });
}

/// フロントエンドの LCD 状態を保持し、配信映像と放送音声へ反映する
pub(crate) fn sync_state(mut state: LcdServerState) {
    state.asset_revision = ASSET_REVISION.load(Ordering::SeqCst);
    stream::on_state_synced(&state);
    dispatch_audio_if_needed(&state);
    if let Ok(mut locked) = LCD_STATE.lock() {
        *locked = state;
    }
}

/// 画像バイナリ一式を差し替える
pub(crate) fn register_image_blobs(blobs: HashMap<String, Vec<u8>>) {
    ASSET_REVISION.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut locked) = IMAGE_BLOBS_CACHE.lock() {
        *locked = blobs;
    }
    stream::on_assets_updated();
}

/// 音声バイナリ一式を差し替える
pub(crate) fn register_audio_blobs(blobs: HashMap<String, Vec<u8>>) {
    ASSET_REVISION.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut locked) = AUDIO_BLOBS_CACHE.lock() {
        *locked = blobs;
    }
}

/// RTMP 配信およびマイク割り込み双方の放送音声キューと進行中デコードを一括クリアする
pub(crate) fn clear_broadcast_audio() {
    invalidate_audio_dispatch();
    stream::clear_pcm_queue();
    mic_inject::clear_pcm_queue();
}
