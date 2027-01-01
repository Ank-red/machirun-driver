//! フロントエンドから届く 1280×720 RGBA フレームおよび放送音声の保持・供給。

use super::{mic_inject, stream};
use crate::models::lcd::AudioDispatchPayload;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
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
static DISPATCH_WORKER_LOCK: Mutex<()> = Mutex::new(());

/// 音声バイナリキャッシュ型
pub(crate) type AudioBlobsCache = Arc<Mutex<HashMap<String, Vec<u8>>>>;

pub(crate) static AUDIO_BLOBS_CACHE: LazyLock<AudioBlobsCache> =
    LazyLock::new(|| Arc::new(Mutex::new(HashMap::new())));

/// 進行中のバックグラウンド音声デコードを無効化（キャンセル）する
pub(crate) fn invalidate_audio_dispatch() {
    AUDIO_DISPATCH_GEN.fetch_add(1, Ordering::SeqCst);
}

/// 最後に配信した音声ノンスを 0 に戻す（再読み込み後の初回音声重複誤判定を防ぐ）
pub(crate) fn reset_audio_nonce() {
    LAST_DISPATCHED_AUDIO_NONCE.store(0, Ordering::SeqCst);
}

/// フロントエンド Canvas で描画済みの 1280×720 RGBA 生フレームを受け取り、
/// バイト長を検証したうえで配信フレームバッファをアトミックに差し替える
pub(crate) fn push_lcd_frame(rgba_bytes: &[u8]) -> Result<(), String> {
    stream::update_current_frame(rgba_bytes)
}

/// 連続再生する複数音声ファイルの間に挿入する無音時間（ミリ秒）
pub(crate) const INTER_AUDIO_GAP_MS: usize = 180;

/// 48kHz ステレオ i16 PCM における曲間無音サンプル数（0.18秒 = 8,640フレーム × 2ch = 17,280サンプル）
pub(crate) const INTER_AUDIO_GAP_SAMPLES: usize =
    (stream::AUDIO_SAMPLE_RATE * INTER_AUDIO_GAP_MS / 1000) * stream::AUDIO_CHANNELS;

/// デコード済み PCM チャンクを結合バッファへ追加する（2本目以降の非空チャンクの前に曲間無音を挿入）
#[cfg(test)]
pub(crate) fn append_pcm_with_gap(combined: &mut Vec<i16>, pcm: &[i16]) {
    if pcm.is_empty() {
        return;
    }
    if !combined.is_empty() {
        combined.resize(combined.len() + INTER_AUDIO_GAP_SAMPLES, 0);
    }
    combined.extend_from_slice(pcm);
}

/// 2本目以降のトラックをキュー末尾へ追記するための無音ギャップ付きチャンクを生成する
fn build_gap_prefixed_chunk(pcm: &[i16]) -> Vec<i16> {
    let mut chunk = Vec::with_capacity(INTER_AUDIO_GAP_SAMPLES + pcm.len());
    chunk.resize(INTER_AUDIO_GAP_SAMPLES, 0);
    chunk.extend_from_slice(pcm);
    chunk
}

/// ステップ進行・割り込み音声のトリガーを検知し、有効な出力先（RTMP配信・マイク割り込み）へ
/// 1本目のデコード完了時点で先行投入しつつ、後続トラックを順次追記供給する
pub(crate) fn dispatch_broadcast_audio(payload: AudioDispatchPayload) {
    if payload.audio_nonce == 0 || payload.playing_audio_files.is_empty() {
        return;
    }

    let prev = LAST_DISPATCHED_AUDIO_NONCE.swap(payload.audio_nonce, Ordering::SeqCst);
    if prev == payload.audio_nonce {
        return;
    }

    if !stream::is_streaming_now() && !mic_inject::is_active() {
        return;
    }

    let playing_files = payload.playing_audio_files;
    let dispatch_gen = AUDIO_DISPATCH_GEN.fetch_add(1, Ordering::SeqCst) + 1;

    thread::spawn(move || {
        let _worker_guard = DISPATCH_WORKER_LOCK.lock();
        let mut has_started_playback = false;

        for fname in playing_files {
            if AUDIO_DISPATCH_GEN.load(Ordering::SeqCst) != dispatch_gen {
                return;
            }
            let Some(pcm) = stream::decode_opus_to_pcm(&fname) else {
                continue;
            };
            if pcm.is_empty() {
                continue;
            }
            if AUDIO_DISPATCH_GEN.load(Ordering::SeqCst) != dispatch_gen {
                return;
            }

            if has_started_playback {
                let chunk_with_gap = build_gap_prefixed_chunk(&pcm);
                stream::append_pcm_queue(&chunk_with_gap);
                mic_inject::append_pcm_queue(&chunk_with_gap);
            } else {
                stream::replace_pcm_queue(&pcm);
                mic_inject::replace_pcm_queue(&pcm);
                has_started_playback = true;
            }
        }
    });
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
#[allow(clippy::unwrap_used, clippy::expect_used)]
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
        push_str(&mut raw, "a.opus");
        push_str(&mut raw, "b.opus");
        raw.extend_from_slice(&1u32.to_le_bytes());
        push_str(&mut raw, "b.opus");
        raw.extend_from_slice(&3u32.to_le_bytes());
        raw.extend_from_slice(&[9, 8, 7]);

        let (keeps, upserts) = parse_blob_sync_payload(&raw).expect("valid payload");
        assert!(keeps.contains("a.opus"));
        assert!(keeps.contains("b.opus"));
        assert_eq!(upserts, vec![("b.opus".to_string(), vec![9, 8, 7])]);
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
    fn append_pcm_with_gap_inserts_configured_silence_between_tracks() {
        let mut combined = Vec::new();
        // 空チャンクは無視される
        append_pcm_with_gap(&mut combined, &[]);
        assert_eq!(combined.len(), 0);

        // 1本目には無音が付かない
        append_pcm_with_gap(&mut combined, &[100, -100]);
        assert_eq!(combined, vec![100, -100]);

        // 途中の空チャンクでは余分な無音が入らない
        append_pcm_with_gap(&mut combined, &[]);
        assert_eq!(combined.len(), 2);

        // 2本目の前に正確に 0.18 秒（17,280 サンプル）の無音が挿入される
        append_pcm_with_gap(&mut combined, &[200, -200]);
        assert_eq!(INTER_AUDIO_GAP_SAMPLES, 17_280);
        assert_eq!(combined.len(), 2 + INTER_AUDIO_GAP_SAMPLES + 2);
        assert_eq!(&combined[0..2], &[100, -100]);
        assert!(
            combined[2..2 + INTER_AUDIO_GAP_SAMPLES]
                .iter()
                .all(|&s| s == 0)
        );
        assert_eq!(&combined[2 + INTER_AUDIO_GAP_SAMPLES..], &[200, -200]);

        let chunk = build_gap_prefixed_chunk(&[300, -300]);
        assert_eq!(chunk.len(), INTER_AUDIO_GAP_SAMPLES + 2);
        assert!(chunk[..INTER_AUDIO_GAP_SAMPLES].iter().all(|&s| s == 0));
        assert_eq!(&chunk[INTER_AUDIO_GAP_SAMPLES..], &[300, -300]);
    }

    #[test]
    fn reset_audio_nonce_clears_last_dispatched_value() {
        LAST_DISPATCHED_AUDIO_NONCE.store(1, Ordering::SeqCst);
        reset_audio_nonce();
        assert_eq!(LAST_DISPATCHED_AUDIO_NONCE.load(Ordering::SeqCst), 0);
    }
}
