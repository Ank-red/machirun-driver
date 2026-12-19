//! `stream` モジュールのユニットテスト
use super::*;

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
