//! `stream` モジュールのユニットテスト
#![allow(clippy::unwrap_used, clippy::expect_used)]
use super::audio::{DECODED_AUDIO_CACHE, DecodedAudioCache};
use super::*;
use crate::services::lcd_sync::AUDIO_BLOBS_CACHE;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

fn generate_test_ogg_opus(ffmpeg: &Path, duration_secs: &str, bitrate: &str) -> Vec<u8> {
    let mut cmd = Command::new(ffmpeg);
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        &format!("sine=frequency=440:duration={duration_secs}"),
        "-c:a",
        "libopus",
        "-b:a",
        bitrate,
        "-f",
        "ogg",
        "pipe:1",
    ])
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let output = cmd.output().expect("generate test ogg/opus with ffmpeg");
    assert!(
        output.status.success(),
        "test ogg/opus generation failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(
        output.stdout.starts_with(b"OggS"),
        "generated data must be an Ogg container"
    );
    output.stdout
}

fn list_machirun_aud_temp_files() -> BTreeSet<String> {
    let Ok(entries) = fs::read_dir(std::env::temp_dir()) else {
        return BTreeSet::new();
    };
    entries
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| name.starts_with("machirun_aud"))
        .collect()
}

#[test]
fn update_current_frame_validates_exact_length_and_replaces_buffer() {
    assert!(update_current_frame(&[0u8; 16]).is_err());
    assert!(update_current_frame(&vec![0u8; FRAME_BYTE_LEN - 1]).is_err());
    assert!(update_current_frame(&vec![0u8; FRAME_BYTE_LEN + 1]).is_err());

    let mut frame = vec![0u8; FRAME_BYTE_LEN];
    frame[0] = 12;
    frame[1] = 34;
    frame[2] = 56;
    frame[3] = 255;
    frame[FRAME_BYTE_LEN - 1] = 255;

    assert!(update_current_frame(&frame).is_ok());

    let locked = CURRENT_FRAME.lock().expect("lock frame");
    assert_eq!(locked.len(), FRAME_BYTE_LEN);
    assert_eq!(&locked[0..4], &[12, 34, 56, 255]);
    assert_eq!(locked[FRAME_BYTE_LEN - 1], 255);
}

#[test]
fn decoded_audio_cache_evicts_lru_and_resets_on_revision_change() {
    let mut cache = DecodedAudioCache::new(8);
    cache.insert(1, "a.opus".to_string(), vec![1, 2]);
    cache.insert(1, "b.opus".to_string(), vec![3, 4]);
    assert_eq!(cache.get(1, "a.opus"), Some(vec![1, 2]));

    cache.insert(1, "c.opus".to_string(), vec![5, 6]);
    assert_eq!(cache.get(1, "b.opus"), None);
    assert_eq!(cache.get(1, "a.opus"), Some(vec![1, 2]));
    assert_eq!(cache.get(1, "c.opus"), Some(vec![5, 6]));

    cache.insert(1, "huge.opus".to_string(), vec![0; 10]);
    assert_eq!(cache.get(1, "huge.opus"), None);

    assert_eq!(cache.get(2, "a.opus"), None);

    // 新リビジョン (rev=2) のキャッシュ構築後に遅延スレッドが旧リビジョン (rev=1) を insert しても巻き戻らず無視されること
    cache.insert(2, "new.opus".to_string(), vec![7, 8]);
    cache.insert(1, "stale.opus".to_string(), vec![9, 9]);
    assert_eq!(cache.get(2, "new.opus"), Some(vec![7, 8]));
    assert_eq!(cache.get(1, "stale.opus"), None);
}

#[test]
fn validate_rtmp_destination_url_rejects_whitespace_control_chars_and_missing_host() {
    assert_eq!(
        validate_rtmp_destination_url("  rtmp://topaz.chat/live/machirun_key  ").unwrap(),
        "rtmp://topaz.chat/live/machirun_key"
    );
    assert_eq!(
        validate_rtmp_destination_url("RTMPS://ingest.example.com:1935/live/key1").unwrap(),
        "RTMPS://ingest.example.com:1935/live/key1"
    );
    assert!(validate_rtmp_destination_url("").is_err());
    assert!(validate_rtmp_destination_url("rtmp://").is_err());
    assert!(validate_rtmp_destination_url("http://topaz.chat/live/key").is_err());
    // 空白・改行・セミコロン混入によるマスク打ち切り漏洩ベクターを入口で拒否すること
    assert!(validate_rtmp_destination_url("rtmp://topaz.chat/live/ secret_key").is_err());
    assert!(validate_rtmp_destination_url("rtmp://topaz.chat/live/key\nextra").is_err());
    assert!(validate_rtmp_destination_url("rtmp://topaz.chat/live/key;leak").is_err());
}

#[test]
fn masks_rtmp_stream_keys_queries_and_credentials() {
    assert_eq!(
        mask_rtmp_url("rtmp://topaz.chat/live/machirun_secret_key"),
        "rtmp://topaz.chat/live/***"
    );
    assert_eq!(
        mask_rtmp_url("rtmps://ingest.example.com:1935/app/key123?token=abc"),
        "rtmps://ingest.example.com:1935/app/***"
    );
    assert_eq!(
        mask_rtmp_url("rtmp://user:pass@topaz.chat/live/secret"),
        "rtmp://topaz.chat/live/***"
    );
    assert_eq!(
        mask_rtmp_url(
            "[flv @ 0x1] Failed to open 'rtmp://topaz.chat/live/super_secret?k=1': I/O error"
        ),
        "[flv @ 0x1] Failed to open 'rtmp://topaz.chat/live/***': I/O error"
    );
    assert_eq!(mask_rtmp_url("plain error message"), "plain error message");
}

#[test]
fn decode_audio_bytes_decodes_ogg_opus_via_pipe_without_temp_files() {
    let ffmpeg = resolve_ffmpeg_path().expect("FFmpeg binary must be available");
    let before_temp = list_machirun_aud_temp_files();

    // パイプバッファを超える長さ (約12秒 @ 128kbps) で双方向パイプのデッドロック耐性も確認する
    let opus_bytes = generate_test_ogg_opus(&ffmpeg, "12", "128k");
    assert!(
        opus_bytes.len() > 64 * 1024,
        "test opus payload should exceed 64KiB pipe buffer, got {} bytes",
        opus_bytes.len()
    );

    let samples = decode_audio_bytes_with_ffmpeg(&ffmpeg, opus_bytes)
        .expect("Ogg/Opus should decode via pipe:0");
    let expected_samples = 12 * AUDIO_SAMPLE_RATE * AUDIO_CHANNELS;
    assert!(
        samples.len() > expected_samples - AUDIO_SAMPLE_RATE
            && samples.len() < expected_samples + AUDIO_SAMPLE_RATE,
        "unexpected decoded PCM length: {} (expected around {expected_samples})",
        samples.len()
    );
    assert!(
        samples.iter().any(|&s| s != 0),
        "decoded PCM should not be silent"
    );

    let after_temp = list_machirun_aud_temp_files();
    assert_eq!(after_temp, before_temp);
}

#[test]
fn decode_opus_to_pcm_decodes_and_caches_without_temp_files() {
    let ffmpeg = resolve_ffmpeg_path().expect("FFmpeg binary must be available");
    let before_temp = list_machirun_aud_temp_files();
    let key = format!("__test_pipe_opus_{}.opus", std::process::id());
    let opus_bytes = generate_test_ogg_opus(&ffmpeg, "0.5", "64k");

    {
        let mut blobs = AUDIO_BLOBS_CACHE.lock().expect("lock audio blobs");
        blobs.insert(key.clone(), opus_bytes);
    }

    let first = decode_opus_to_pcm(&key).expect("decode_opus_to_pcm should succeed via pipe:0");
    assert_ne!(first.len(), 0);
    assert!(first.iter().any(|&s| s != 0));

    // 元バイナリをキャッシュから除去しても PCM キャッシュヒットで返ることを確認する
    {
        let mut blobs = AUDIO_BLOBS_CACHE.lock().expect("lock audio blobs");
        blobs.remove(&key);
    }
    let second = decode_opus_to_pcm(&key).expect("decoded PCM cache hit expected");
    assert_eq!(first, second);

    if let Ok(mut cache) = DECODED_AUDIO_CACHE.lock() {
        cache.entries.remove(&key);
        cache.order.retain(|k| k != &key);
        cache.total_bytes = cache
            .total_bytes
            .saturating_sub(first.len().saturating_mul(std::mem::size_of::<i16>()));
    }

    let after_temp = list_machirun_aud_temp_files();
    assert_eq!(after_temp, before_temp);
}

#[test]
fn decode_audio_bytes_rejects_empty_and_invalid_bytes_without_deadlock() {
    let ffmpeg = resolve_ffmpeg_path().expect("FFmpeg binary must be available");
    let before_temp = list_machirun_aud_temp_files();

    assert_eq!(decode_audio_bytes_with_ffmpeg(&ffmpeg, Vec::new()), None);
    assert_eq!(
        decode_audio_bytes_with_ffmpeg(&ffmpeg, b"not an opus stream".to_vec()),
        None
    );
    // パイプバッファ超過の不正データで BrokenPipe を吸収して安全に None を返すこと
    assert_eq!(
        decode_audio_bytes_with_ffmpeg(&ffmpeg, vec![0xFFu8; 256 * 1024]),
        None
    );

    let after_temp = list_machirun_aud_temp_files();
    assert_eq!(after_temp, before_temp);
}

#[test]
fn decode_audio_bytes_rejects_output_exceeding_max_pcm_bytes() {
    let ffmpeg = resolve_ffmpeg_path().expect("FFmpeg binary must be available");
    let before_temp = list_machirun_aud_temp_files();

    // 1 秒分（約 192,000 バイト）の Ogg/Opus に対し、小さい上限および境界値で検証する
    let opus_bytes = generate_test_ogg_opus(&ffmpeg, "1", "64k");
    assert_eq!(
        decode_audio_bytes_with_ffmpeg_limited(&ffmpeg, opus_bytes.clone(), 64 * 1024),
        None
    );

    let full = decode_audio_bytes_with_ffmpeg(&ffmpeg, opus_bytes.clone())
        .expect("baseline decode should succeed");
    let exact_bytes = full.len().saturating_mul(std::mem::size_of::<i16>());
    assert!(exact_bytes > 64 * 1024);
    assert!(
        decode_audio_bytes_with_ffmpeg_limited(&ffmpeg, opus_bytes.clone(), exact_bytes).is_some()
    );
    assert_eq!(
        decode_audio_bytes_with_ffmpeg_limited(&ffmpeg, opus_bytes, exact_bytes - 1),
        None
    );

    let after_temp = list_machirun_aud_temp_files();
    assert_eq!(after_temp, before_temp);
}

#[test]
fn stream_audio_volume_normalizes_and_stores_safely() {
    assert!((normalize_stream_audio_volume(-0.5) - 0.0).abs() < 1e-6);
    assert!((normalize_stream_audio_volume(1.75) - 1.75).abs() < 1e-6);
    assert!((normalize_stream_audio_volume(9.9) - MAX_STREAM_AUDIO_VOLUME).abs() < 1e-6);
    assert!((normalize_stream_audio_volume(f32::NAN) - DEFAULT_STREAM_AUDIO_VOLUME).abs() < 1e-6);
    assert!(
        (normalize_stream_audio_volume(f32::INFINITY) - DEFAULT_STREAM_AUDIO_VOLUME).abs() < 1e-6
    );

    let applied = set_stream_volume_internal(2.25);
    assert!((applied - 2.25).abs() < 1e-6);
    assert!((stream_audio_volume() - 2.25).abs() < 1e-6);

    set_stream_volume_internal(DEFAULT_STREAM_AUDIO_VOLUME);
    assert!((stream_audio_volume() - DEFAULT_STREAM_AUDIO_VOLUME).abs() < 1e-6);
}

#[test]
fn apply_stream_audio_gain_scales_and_soft_limits_without_wrap() {
    // 無音・ゼロゲイン・等倍
    assert_eq!(apply_stream_audio_gain(12_000, 0.0), 0);
    assert_eq!(apply_stream_audio_gain(0, 2.5), 0);
    assert_eq!(apply_stream_audio_gain(12_345, 1.0), 12_345);
    assert_eq!(apply_stream_audio_gain(-12_345, 1.0), -12_345);
    assert_eq!(apply_stream_audio_gain(i16::MIN, 1.0), i16::MIN);

    // 減衰
    assert_eq!(apply_stream_audio_gain(10_000, 0.5), 5_000);
    assert_eq!(apply_stream_audio_gain(-10_000, 0.5), -5_000);

    // リミッターしきい値 (0.9) 未満のブーストは厳密線形
    assert_eq!(apply_stream_audio_gain(10_000, 2.0), 20_000);
    assert_eq!(apply_stream_audio_gain(-10_000, 2.0), -20_000);

    // 過大ブースト時もラップアラウンドせず単調増加かつ正負対称にソフトリミットされること
    let mid = apply_stream_audio_gain(20_000, 2.0);
    let high = apply_stream_audio_gain(30_000, 3.0);
    assert!(mid > 29_491 && mid < i16::MAX);
    assert!(high > mid);
    assert_eq!(apply_stream_audio_gain(-20_000, 2.0), -mid);
    assert!(apply_stream_audio_gain(i16::MIN, 3.0) <= -32_000);
}
