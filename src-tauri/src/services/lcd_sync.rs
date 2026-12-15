//! フロントエンドから届く LCD 状態・画像・音声の保持と、放送音声の配信先への供給。

use super::{mic_inject, stream};
use crate::models::lcd::LcdServerState;
use lazy_static::lazy_static;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

/// Blob 差分同期ペイロードのパース結果（残すキー集合と追加・更新エントリ一覧）
pub(crate) type ParsedBlobSyncPayload = (HashSet<String>, Vec<(String, Vec<u8>)>);

/// Raw IPC バイナリから `[keepCount][keepNames...][upsertCount][name, data...]` を安全にデコードする
pub(crate) fn parse_blob_sync_payload(bytes: &[u8]) -> Result<ParsedBlobSyncPayload, String> {
    let mut offset = 0usize;

    let read_u32 = |pos: &mut usize| -> Result<usize, String> {
        let end = pos
            .checked_add(4)
            .ok_or_else(|| "Blob 同期ペイロードのオフセット計算が溢れました".to_string())?;
        if end > bytes.len() {
            return Err("Blob 同期ペイロードが途中で切れています".to_string());
        }
        let val = u32::from_le_bytes([
            bytes[*pos],
            bytes[*pos + 1],
            bytes[*pos + 2],
            bytes[*pos + 3],
        ]);
        *pos = end;
        Ok(val as usize)
    };

    let read_slice = |pos: &mut usize, len: usize| -> Result<&[u8], String> {
        let end = pos
            .checked_add(len)
            .ok_or_else(|| "Blob 同期ペイロードの長さが不正です".to_string())?;
        if end > bytes.len() {
            return Err("Blob 同期ペイロードのデータ長が本体サイズを超えています".to_string());
        }
        let slice = &bytes[*pos..end];
        *pos = end;
        Ok(slice)
    };

    let keep_count = read_u32(&mut offset)?;
    let mut keep_names = HashSet::with_capacity(keep_count.min(4096));
    for _ in 0..keep_count {
        let name_len = read_u32(&mut offset)?;
        let name_bytes = read_slice(&mut offset, name_len)?;
        let name = std::str::from_utf8(name_bytes)
            .map_err(|_| "Blob 名の UTF-8 デコードに失敗しました".to_string())?
            .to_string();
        keep_names.insert(name);
    }

    let upsert_count = read_u32(&mut offset)?;
    let mut upserts = Vec::with_capacity(upsert_count.min(4096));
    for _ in 0..upsert_count {
        let name_len = read_u32(&mut offset)?;
        let name_bytes = read_slice(&mut offset, name_len)?;
        let name = std::str::from_utf8(name_bytes)
            .map_err(|_| "Blob 名の UTF-8 デコードに失敗しました".to_string())?
            .to_string();
        let data_len = read_u32(&mut offset)?;
        let data = read_slice(&mut offset, data_len)?.to_vec();
        upserts.push((name, data));
    }

    if offset != bytes.len() {
        return Err("Blob 同期ペイロード末尾に未処理データが残っています".to_string());
    }

    Ok((keep_names, upserts))
}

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

/// 最後に配信した音声ノンスを 0 に戻す（再読み込み後の初回音声重複誤判定を防ぐ）
pub(crate) fn reset_audio_nonce() {
    LAST_DISPATCHED_AUDIO_NONCE.store(0, Ordering::SeqCst);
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

/// 画像バイナリキャッシュを差分更新する（維持キー外を削除し、新規・変更分のみ差し替える）
pub(crate) fn sync_image_blobs(keep_names: HashSet<String>, upserts: Vec<(String, Vec<u8>)>) {
    let mut changed = !upserts.is_empty();
    if let Ok(mut locked) = IMAGE_BLOBS_CACHE.lock() {
        let before = locked.len();
        locked.retain(|k, _| keep_names.contains(k));
        if locked.len() != before {
            changed = true;
        }
        for (k, v) in upserts {
            locked.insert(k, v);
        }
    }
    if changed {
        ASSET_REVISION.fetch_add(1, Ordering::SeqCst);
        stream::on_assets_updated();
    }
}

/// 音声バイナリキャッシュを差分更新する（維持キー外を削除し、新規・変更分のみ差し替える）
pub(crate) fn sync_audio_blobs(keep_names: HashSet<String>, upserts: Vec<(String, Vec<u8>)>) {
    let mut changed = !upserts.is_empty();
    if let Ok(mut locked) = AUDIO_BLOBS_CACHE.lock() {
        let before = locked.len();
        locked.retain(|k, _| keep_names.contains(k));
        if locked.len() != before {
            changed = true;
        }
        for (k, v) in upserts {
            locked.insert(k, v);
        }
    }
    if changed {
        ASSET_REVISION.fetch_add(1, Ordering::SeqCst);
    }
}

/// RTMP 配信およびマイク割り込み双方の放送音声キューと進行中デコードを一括クリアする
pub(crate) fn clear_broadcast_audio() {
    invalidate_audio_dispatch();
    reset_audio_nonce();
    stream::clear_pcm_queue();
    mic_inject::clear_pcm_queue();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push_str(buf: &mut Vec<u8>, s: &str) {
        buf.extend_from_slice(&(s.len() as u32).to_le_bytes());
        buf.extend_from_slice(s.as_bytes());
    }

    #[test]
    fn parse_blob_sync_payload_decodes_keeps_and_upserts() {
        let mut raw = Vec::new();
        raw.extend_from_slice(&2u32.to_le_bytes());
        push_str(&mut raw, "a.avif");
        push_str(&mut raw, "b.avif");
        raw.extend_from_slice(&1u32.to_le_bytes());
        push_str(&mut raw, "b.avif");
        raw.extend_from_slice(&3u32.to_le_bytes());
        raw.extend_from_slice(&[9, 8, 7]);

        let (keeps, upserts) = parse_blob_sync_payload(&raw).expect("valid payload");
        assert!(keeps.contains("a.avif"));
        assert!(keeps.contains("b.avif"));
        assert_eq!(upserts, vec![("b.avif".to_string(), vec![9, 8, 7])]);
    }

    #[test]
    fn parse_blob_sync_payload_rejects_truncated_data() {
        assert!(parse_blob_sync_payload(&[1, 0, 0]).is_err());
        let mut bad = Vec::new();
        bad.extend_from_slice(&1u32.to_le_bytes());
        bad.extend_from_slice(&100u32.to_le_bytes());
        bad.extend_from_slice(b"short");
        assert!(parse_blob_sync_payload(&bad).is_err());
    }

    #[test]
    fn reset_audio_nonce_clears_last_dispatched_value() {
        LAST_DISPATCHED_AUDIO_NONCE.store(1, Ordering::SeqCst);
        reset_audio_nonce();
        assert_eq!(LAST_DISPATCHED_AUDIO_NONCE.load(Ordering::SeqCst), 0);
    }
}
