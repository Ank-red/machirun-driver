//! Windows 向け CPAL 入出力ストリーム構築・フォーマット候補収集・ミキシング補助

use super::super::{broadcast_volume, mic_ducking_gain, mic_volume};
use super::{
    DuckingSmoother, LinearResampler, align_down_to_channels, build_typed_input_stream,
    make_stream_error_handler, push_frame_aligned, soft_clip,
};
use crate::services::stream::{AUDIO_CHANNELS, AUDIO_SAMPLE_RATE};
use cpal::traits::DeviceTrait;
use cpal::{Device, FromSample, I24, Sample, SampleFormat, SizedSample, StreamConfig, U24};
use ringbuf::traits::{Consumer, Observer, Producer};
use std::collections::VecDeque;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, mpsc};

/// 指定した `SampleFormat` と `StreamConfig` で物理マイク入力ストリームを構築する（全 PCM フォーマット対応）
#[allow(clippy::too_many_arguments)]
pub(super) fn build_input_stream_with_format<P>(
    device: &Device,
    sample_format: SampleFormat,
    config: StreamConfig,
    out_channels: usize,
    out_rate: u32,
    prod: P,
    running: Arc<AtomicBool>,
    last_error: Arc<Mutex<String>>,
    err_stop_tx: mpsc::Sender<()>,
) -> Result<cpal::Stream, String>
where
    P: Producer<Item = f32> + Observer + Send + 'static,
{
    match sample_format {
        SampleFormat::F32 => {
            let in_channels = (config.channels as usize).max(1);
            let in_rate = config.sample_rate;
            let mut resampler = LinearResampler::new(in_channels, in_rate, out_channels, out_rate);
            let mut prod = prod;
            let err_fn =
                make_stream_error_handler("マイク入力エラー", running, last_error, err_stop_tx);
            device
                .build_input_stream(
                    config,
                    move |data: &[f32], _| {
                        resampler.process_frames(data, |frame| {
                            push_frame_aligned(&mut prod, frame);
                        });
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| format!("マイク入力ストリームの作成に失敗しました: {}", e))
        }
        SampleFormat::F64 => build_typed_input_stream::<f64, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I8 => build_typed_input_stream::<i8, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U8 => build_typed_input_stream::<u8, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I16 => build_typed_input_stream::<i16, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U16 => build_typed_input_stream::<u16, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I24 => build_typed_input_stream::<I24, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U24 => build_typed_input_stream::<U24, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I32 => build_typed_input_stream::<i32, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U32 => build_typed_input_stream::<u32, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I64 => build_typed_input_stream::<i64, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U64 => build_typed_input_stream::<u64, _>(
            device,
            config,
            out_channels,
            out_rate,
            prod,
            running,
            last_error,
            err_stop_tx,
        ),
        other => Err(format!("未対応のマイク入力フォーマットです: {:?}", other)),
    }
}

/// 候補リストへ重複しない `(SampleFormat, StreamConfig)` を追加する
fn push_unique_stream_candidate(
    list: &mut Vec<(SampleFormat, StreamConfig)>,
    fmt: SampleFormat,
    cfg: StreamConfig,
) {
    let exists = list
        .iter()
        .any(|(f, c)| *f == fmt && c.channels == cfg.channels && c.sample_rate == cfg.sample_rate);
    if !exists {
        list.push((fmt, cfg));
    }
}

/// 物理マイク入力の候補設定リストを組み立てる（既定設定を最優先し、利用可能な設定へフォールバック）
pub(super) fn collect_input_candidates(
    device: &Device,
    preferred_rate: u32,
) -> Result<Vec<(SampleFormat, StreamConfig)>, String> {
    let mut candidates = Vec::new();
    let mut last_err = String::new();

    match device.default_input_config() {
        Ok(def) => {
            let fmt = def.sample_format();
            let cfg: StreamConfig = def.into();
            push_unique_stream_candidate(&mut candidates, fmt, cfg);
        }
        Err(e) => {
            last_err = format!("マイク入力設定の取得に失敗しました: {}", e);
        }
    }

    if let Ok(ranges) = device.supported_input_configs() {
        let mut range_vec: Vec<_> = ranges.collect();
        range_vec.sort_by(|a, b| b.cmp_default_heuristics(a));
        for range in range_vec {
            let chosen = range
                .try_with_sample_rate(preferred_rate)
                .unwrap_or_else(|| range.with_max_sample_rate());
            let fmt = chosen.sample_format();
            let cfg: StreamConfig = chosen.into();
            push_unique_stream_candidate(&mut candidates, fmt, cfg);
        }
    }

    if candidates.is_empty() {
        return Err(if last_err.is_empty() {
            "マイク入力の利用可能なオーディオ形式が見つかりませんでした。".to_string()
        } else {
            last_err
        });
    }

    Ok(candidates)
}

/// VB-Cable 出力の候補設定リストを組み立てる（既定設定 → 同一レート F32 → 48kHz/2ch F32 → 対応形式一覧）
pub(super) fn collect_output_candidates(
    device: &Device,
) -> Result<Vec<(SampleFormat, StreamConfig)>, String> {
    let mut candidates = Vec::new();
    let mut last_err = String::new();

    match device.default_output_config() {
        Ok(def) => {
            let fmt = def.sample_format();
            let cfg: StreamConfig = def.into();
            push_unique_stream_candidate(&mut candidates, fmt, cfg);
            // WASAPI 共有モードの AUTOCONVERTPCM を活かした F32 フォールバック候補を追加
            if fmt != SampleFormat::F32 {
                push_unique_stream_candidate(&mut candidates, SampleFormat::F32, cfg);
            }
        }
        Err(e) => {
            last_err = format!("VB-Cable の出力設定を取得できませんでした: {}", e);
        }
    }

    push_unique_stream_candidate(
        &mut candidates,
        SampleFormat::F32,
        StreamConfig {
            channels: AUDIO_CHANNELS as u16,
            sample_rate: AUDIO_SAMPLE_RATE as u32,
            buffer_size: cpal::BufferSize::Default,
        },
    );

    if let Ok(ranges) = device.supported_output_configs() {
        let mut range_vec: Vec<_> = ranges.collect();
        range_vec.sort_by(|a, b| b.cmp_default_heuristics(a));
        for range in range_vec {
            let chosen = range
                .try_with_sample_rate(AUDIO_SAMPLE_RATE as u32)
                .unwrap_or_else(|| range.with_max_sample_rate());
            let fmt = chosen.sample_format();
            let cfg: StreamConfig = chosen.into();
            push_unique_stream_candidate(&mut candidates, fmt, cfg);
        }
    }

    if candidates.is_empty() {
        return Err(if last_err.is_empty() {
            "VB-Cable の利用可能な出力形式が見つかりませんでした。".to_string()
        } else {
            last_err
        });
    }

    Ok(candidates)
}

/// 出力バッファへ 1 コールバック分のミキシング結果をフレーム単位で書き込む
#[allow(clippy::too_many_arguments)]
pub(super) fn fill_mixed_output<T, C>(
    out: &mut [T],
    out_channels: usize,
    mic_cons: &mut C,
    broadcast_queue: &Arc<Mutex<VecDeque<f32>>>,
    ducking: &mut DuckingSmoother,
    max_mic_buffered: usize,
    target_mic_buffered: usize,
    has_mic: bool,
) where
    T: cpal::FromSample<f32> + Sample,
    C: Consumer<Item = f32> + Observer,
{
    let ch = out_channels.max(1);

    // クロックドリフトによる遅延蓄積をフレーム（チャンネル数倍数）単位で破棄する
    if has_mic {
        let occupied = mic_cons.occupied_len();
        if occupied > max_mic_buffered {
            let skip_samples =
                align_down_to_channels(occupied.saturating_sub(target_mic_buffered), ch);
            if skip_samples > 0 {
                mic_cons.skip(skip_samples);
            }
        }
    }

    let b_gain = broadcast_volume();
    let m_gain = mic_volume();
    let ducked_target = mic_ducking_gain();
    let mut b_guard = broadcast_queue.try_lock().ok();

    let mut chunks = out.chunks_exact_mut(ch);
    for out_frame in &mut chunks {
        let has_broadcast_frame = b_guard.as_ref().is_some_and(|q| q.len() >= ch);
        let has_mic_frame = has_mic && mic_cons.occupied_len() >= ch;

        for slot in out_frame.iter_mut() {
            let duck_gain = ducking.next_gain(has_broadcast_frame, ducked_target);
            let mic_s = if has_mic_frame {
                mic_cons.try_pop().unwrap_or(0.0) * m_gain * duck_gain
            } else {
                0.0
            };
            let broadcast_s = if has_broadcast_frame {
                b_guard.as_mut().and_then(|q| q.pop_front()).unwrap_or(0.0) * b_gain
            } else {
                0.0
            };

            let mixed = soft_clip(mic_s + broadcast_s);
            *slot = T::from_sample(mixed);
        }
    }

    for slot in chunks.into_remainder() {
        *slot = T::from_sample(0.0);
    }
}

/// 任意のサンプル型 `T` の出力ミキサーストリームを構築するジェネリックヘルパー
#[allow(clippy::too_many_arguments)]
fn build_typed_output_stream<T, C>(
    device: &Device,
    config: StreamConfig,
    mut mic_cons: C,
    broadcast_queue: Arc<Mutex<VecDeque<f32>>>,
    has_mic: bool,
    running: Arc<AtomicBool>,
    last_error: Arc<Mutex<String>>,
    err_stop_tx: mpsc::Sender<()>,
) -> Result<cpal::Stream, String>
where
    T: SizedSample + FromSample<f32>,
    C: Consumer<Item = f32> + Observer + Send + 'static,
{
    let out_ch = (config.channels as usize).max(1);
    let samples_per_sec = (config.sample_rate as usize) * out_ch;
    let max_mic_buffered =
        align_down_to_channels((samples_per_sec * 120) / 1000, out_ch).max(out_ch);
    let target_mic_buffered = align_down_to_channels((samples_per_sec * 40) / 1000, out_ch);
    let mut ducking = DuckingSmoother::new(config.sample_rate, out_ch);

    let err_fn = make_stream_error_handler("VB-Cable 出力エラー", running, last_error, err_stop_tx);

    device
        .build_output_stream(
            config,
            move |data: &mut [T], _| {
                fill_mixed_output(
                    data,
                    out_ch,
                    &mut mic_cons,
                    &broadcast_queue,
                    &mut ducking,
                    max_mic_buffered,
                    target_mic_buffered,
                    has_mic,
                );
            },
            err_fn,
            None,
        )
        .map_err(|e| format!("VB-Cable 出力ストリームの作成に失敗しました: {}", e))
}

/// VB-Cable (`CABLE Input`) 向け出力ミキサーストリームを構築する（全 PCM フォーマット対応）
#[allow(clippy::too_many_arguments)]
pub(super) fn build_cable_output_stream<C>(
    device: &Device,
    sample_format: SampleFormat,
    config: StreamConfig,
    mic_cons: C,
    broadcast_queue: Arc<Mutex<VecDeque<f32>>>,
    has_mic: bool,
    running: Arc<AtomicBool>,
    last_error: Arc<Mutex<String>>,
    err_stop_tx: mpsc::Sender<()>,
) -> Result<cpal::Stream, String>
where
    C: Consumer<Item = f32> + Observer + Send + 'static,
{
    match sample_format {
        SampleFormat::F32 => build_typed_output_stream::<f32, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::F64 => build_typed_output_stream::<f64, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I8 => build_typed_output_stream::<i8, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U8 => build_typed_output_stream::<u8, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I16 => build_typed_output_stream::<i16, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U16 => build_typed_output_stream::<u16, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I24 => build_typed_output_stream::<I24, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U24 => build_typed_output_stream::<U24, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I32 => build_typed_output_stream::<i32, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U32 => build_typed_output_stream::<u32, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::I64 => build_typed_output_stream::<i64, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        SampleFormat::U64 => build_typed_output_stream::<u64, _>(
            device,
            config,
            mic_cons,
            broadcast_queue,
            has_mic,
            running,
            last_error,
            err_stop_tx,
        ),
        other => Err(format!("未対応の出力フォーマットです: {:?}", other)),
    }
}
