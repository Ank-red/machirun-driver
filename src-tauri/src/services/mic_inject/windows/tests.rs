//! Windows マイク割り込み放送のユニットテスト

use super::audio::fill_mixed_output;
use super::*;
use cpal::{I24, U24};

#[test]
fn detects_vb_cable_sink_and_excludes_loopback_source() {
    assert!(is_vb_cable_output_sink(
        "CABLE Input (VB-Audio Virtual Cable)"
    ));
    assert!(is_vb_cable_output_sink("cable input"));
    assert!(!is_vb_cable_output_sink(
        "CABLE Output (VB-Audio Virtual Cable)"
    ));

    assert!(is_vb_cable_input_source(
        "CABLE Output (VB-Audio Virtual Cable)"
    ));
    assert!(!is_vb_cable_input_source("Microphone (USB Audio Device)"));
}

#[test]
fn resamples_and_converts_mono_to_stereo() {
    let mut resampler = LinearResampler::new(1, 24_000, 2, 48_000);
    let input = vec![0.0f32, 0.5, 1.0, 0.5];
    let mut out = Vec::new();
    resampler.process(&input, |s| out.push(s));

    // 24kHz -> 48kHz (2倍), 1ch -> 2ch (2倍) なのでおおよそ 4 * 2 * 2 = 16 サンプル
    assert_eq!(out.len(), 16);
    // ステレオ複製されていること (L == R)
    for pair in out.as_chunks::<2>().0 {
        assert!((pair[0] - pair[1]).abs() < 1e-6);
    }
}

#[test]
fn soft_clip_keeps_normal_range_and_bounds_peaks() {
    assert!((soft_clip(0.5) - 0.5).abs() < 1e-6);
    assert!((soft_clip(-0.85) - (-0.85)).abs() < 1e-6);
    assert!(soft_clip(3.0) <= 1.0 && soft_clip(3.0) > 0.9);
    assert!(soft_clip(-3.0) >= -1.0 && soft_clip(-3.0) < -0.9);
}

#[test]
fn ducking_smoother_fades_down_and_recovers() {
    let mut smoother = DuckingSmoother::new(48_000, 2);
    // OFF (1.0) では減衰しない
    assert!((smoother.next_gain(true, 1.0) - 1.0).abs() < 1e-6);

    // 放送中は 0.25 へ向かって滑らかに減衰する
    let mut gain = 1.0;
    for _ in 0..2000 {
        gain = smoother.next_gain(true, 0.25);
    }
    assert!((gain - 0.25).abs() < 1e-5);

    // 放送終了後は 1.0 へ滑らかに復帰する
    for _ in 0..20_000 {
        gain = smoother.next_gain(false, 0.25);
    }
    assert!((gain - 1.0).abs() < 1e-5);
}

#[test]
fn align_down_to_channels_rounds_to_frame_boundary() {
    assert_eq!(align_down_to_channels(0, 2), 0);
    assert_eq!(align_down_to_channels(5, 2), 4);
    assert_eq!(align_down_to_channels(6, 2), 6);
    assert_eq!(align_down_to_channels(7, 4), 4);
}

#[test]
fn frame_aligned_push_and_skip_preserve_stereo_lr_polarity() {
    // 奇数容量相当の空き状況でも部分フレームが混入しないこと
    let rb = HeapRb::<f32>::new(5);
    let (mut prod, cons) = rb.split();
    for _ in 0..4 {
        push_frame_aligned(&mut prod, &[0.5, -0.5]);
    }
    // 容量5なので2フレーム(4サンプル)だけ入り、残り1スロットにLだけ入らないこと
    assert_eq!(cons.occupied_len(), 4);

    // さらに遅延スキップが発火するケースでも L=+0.5, R=-0.5 が反転しないこと
    let rb2 = HeapRb::<f32>::new(20);
    let (mut prod2, mut cons2) = rb2.split();
    for _ in 0..8 {
        push_frame_aligned(&mut prod2, &[0.5, -0.5]);
    }
    // occupied = 16 > max_mic_buffered(10), target = 5 (奇数) -> スキップは偶数(10)に切り下げられる
    let broadcast_q = Arc::new(Mutex::new(VecDeque::<f32>::new()));
    let mut ducking = DuckingSmoother::new(48_000, 2);
    let mut out = vec![0.0f32; 4];
    fill_mixed_output(
        &mut out,
        2,
        &mut cons2,
        &broadcast_q,
        &mut ducking,
        10,
        5,
        true,
    );

    // L=+0.5 (>0), R=-0.5 (<0) の極性が全フレームで維持されること
    assert!(out[0] > 0.4 && out[1] < -0.4);
    assert!(out[2] > 0.4 && out[3] < -0.4);
}

#[test]
fn matches_device_id_with_or_without_wasapi_prefix() {
    let guid = "{0.0.1.00000000}.{12345678-1234-1234-1234-1234567890ab}";
    let with_prefix = format!("wasapi:{}", guid);
    let name = "コンデンサマイク (Realtek Audio USB)";

    assert!(matches_target_device_id(&with_prefix, name, &with_prefix));
    assert!(matches_target_device_id(&with_prefix, name, guid));
    assert!(matches_target_device_id(guid, name, &with_prefix));
    assert!(matches_target_device_id(&with_prefix, name, name));
    assert!(!matches_target_device_id(&with_prefix, name, ""));
    assert!(!matches_target_device_id(
        &with_prefix,
        name,
        "other-device"
    ));
}

#[test]
fn converts_24bit_and_integer_pcm_samples_accurately() {
    // I24 / U24 / i32 / u8 の f32 往復変換が破綻しないこと
    let samples = [-0.75_f32, 0.0_f32, 0.5_f32];
    for &src in &samples {
        let s_i24 = I24::from_sample(src);
        assert!((f32::from_sample(s_i24) - src).abs() < 1e-4);

        let s_u24 = U24::from_sample(src);
        assert!((f32::from_sample(s_u24) - src).abs() < 1e-4);

        let s_i32 = i32::from_sample(src);
        assert!((f32::from_sample(s_i32) - src).abs() < 1e-5);

        let s_u8 = u8::from_sample(src);
        assert!((f32::from_sample(s_u8) - src).abs() < 0.02);
    }

    // fill_mixed_output が I24 出力バッファに対しても正しく書き込めること
    let rb = HeapRb::<f32>::new(16);
    let (mut prod, mut cons) = rb.split();
    push_frame_aligned(&mut prod, &[0.5, -0.25]);
    let broadcast_q = Arc::new(Mutex::new(VecDeque::<f32>::new()));
    let mut ducking = DuckingSmoother::new(48_000, 2);
    let mut out_i24 = vec![I24::EQUILIBRIUM; 2];
    fill_mixed_output(
        &mut out_i24,
        2,
        &mut cons,
        &broadcast_q,
        &mut ducking,
        10,
        4,
        true,
    );
    assert!((f32::from_sample(out_i24[0]) - 0.5).abs() < 0.01);
    assert!((f32::from_sample(out_i24[1]) - (-0.25)).abs() < 0.01);
}

#[test]
fn classifies_non_fatal_cpal_stream_errors() {
    assert!(is_non_fatal_stream_error(cpal::ErrorKind::Xrun));
    assert!(is_non_fatal_stream_error(cpal::ErrorKind::RealtimeDenied));
    assert!(is_non_fatal_stream_error(cpal::ErrorKind::DeviceChanged));

    assert!(!is_non_fatal_stream_error(
        cpal::ErrorKind::DeviceNotAvailable
    ));
    assert!(!is_non_fatal_stream_error(
        cpal::ErrorKind::StreamInvalidated
    ));
    assert!(!is_non_fatal_stream_error(cpal::ErrorKind::BackendError));
}
