use super::{
    MicInjectDeviceOption, MicInjectStartConfig, MicInjectStatus, broadcast_volume,
    mic_ducking_gain, mic_volume,
};
use crate::services::stream::{AUDIO_CHANNELS, AUDIO_SAMPLE_RATE, resolve_ffmpeg_path};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, FromSample, I24, Sample, SampleFormat, SizedSample, StreamConfig, U24};
use lazy_static::lazy_static;
use ringbuf::HeapRb;
use ringbuf::traits::{Consumer, Observer, Producer, Split};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Duration;

/// 物理マイクを使わず放送音声のみを出力する場合の予約 ID
const NO_MIC_TARGET_ID: &str = "__NONE__";

/// Windows (VB-Cable + cpal) セッション内部状態
struct WindowsMicSession {
    running: Arc<AtomicBool>,
    connected_target_name: String,
    vb_cable_device_name: String,
    out_sample_rate: u32,
    out_channels: usize,
    last_error: Arc<Mutex<String>>,
    stop_tx: Mutex<Option<mpsc::Sender<()>>>,
    worker_handle: Option<thread::JoinHandle<()>>,
}

lazy_static! {
    /// 現在の Windows ミキサーセッション
    static ref SESSION: Mutex<Option<WindowsMicSession>> = Mutex::new(None);
    /// 出力デバイス形式へ変換済みの放送音声 PCM キュー (f32 / インターリーブ)
    static ref BROADCAST_F32_QUEUE: Arc<Mutex<VecDeque<f32>>> =
        Arc::new(Mutex::new(VecDeque::new()));
}

/// デバイス名が VB-Cable の出力側 (`CABLE Input`) かどうか判定する
pub(crate) fn is_vb_cable_output_sink(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("cable input")
}

/// デバイス名が VB-Cable の入力側 (`CABLE Output`) かどうか判定する（ハウリング防止除外用）
pub(crate) fn is_vb_cable_input_source(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("cable output")
}

/// ソフトクリッピング（マイクと放送音声が重なった際のデジタルクリップを緩和する）
pub(crate) fn soft_clip(sample: f32) -> f32 {
    if sample.abs() <= 0.9 {
        sample
    } else {
        sample.tanh()
    }
}

/// サンプル数を出力チャンネル数（1フレーム）の倍数へ切り下げる（ステレオ L/R 反転防止）
pub(crate) fn align_down_to_channels(samples: usize, channels: usize) -> usize {
    let ch = channels.max(1);
    (samples / ch) * ch
}

/// 放送音声再生中の物理マイク自動ダッキング用スムーザー（プチノイズ防止の短時間フェード付き）
pub(crate) struct DuckingSmoother {
    current_gain: f32,
    attack_step: f32,
    release_step: f32,
}

impl DuckingSmoother {
    pub(crate) fn new(sample_rate: u32, channels: usize) -> Self {
        let samples_per_sec = (sample_rate.max(1) as usize).saturating_mul(channels.max(1));
        let attack_samples = ((samples_per_sec * 15) / 1000).max(1);
        let release_samples = ((samples_per_sec * 120) / 1000).max(1);
        Self {
            current_gain: 1.0,
            attack_step: 1.0 / attack_samples as f32,
            release_step: 1.0 / release_samples as f32,
        }
    }

    /// 1 サンプル分のダッキング倍率を更新して返す
    pub(crate) fn next_gain(&mut self, broadcast_active: bool, ducked_gain: f32) -> f32 {
        let target = if broadcast_active {
            ducked_gain.clamp(0.0, 1.0)
        } else {
            1.0
        };
        if self.current_gain > target {
            self.current_gain = (self.current_gain - self.attack_step).max(target);
        } else if self.current_gain < target {
            self.current_gain = (self.current_gain + self.release_step).min(target);
        }
        self.current_gain
    }
}

/// 連続フレーム対応の軽量線形補間リサンプラー＆チャンネル変換器
pub(crate) struct LinearResampler {
    in_channels: usize,
    ratio: f64,
    phase: f64,
    prev_frame: Vec<f32>,
    interp_frame: Vec<f32>,
    out_frame: Vec<f32>,
}

impl LinearResampler {
    pub(crate) fn new(
        in_channels: usize,
        in_rate: u32,
        out_channels: usize,
        out_rate: u32,
    ) -> Self {
        let safe_in_ch = in_channels.max(1);
        let safe_out_ch = out_channels.max(1);
        let safe_in_rate = in_rate.max(1) as f64;
        let safe_out_rate = out_rate.max(1) as f64;
        Self {
            in_channels: safe_in_ch,
            ratio: safe_in_rate / safe_out_rate,
            phase: 0.0,
            prev_frame: vec![0.0; safe_in_ch],
            interp_frame: vec![0.0; safe_in_ch],
            out_frame: vec![0.0; safe_out_ch],
        }
    }

    /// インターリーブ入力サンプルをリサンプル・チャンネル変換し、1フレーム単位スライスで `emit_frame` へ渡す
    pub(crate) fn process_frames<F: FnMut(&[f32])>(&mut self, input: &[f32], mut emit_frame: F) {
        let in_frames = input.len() / self.in_channels;
        if in_frames == 0 {
            return;
        }

        // 同一サンプルレートなら補間なしで直接チャンネル変換
        if (self.ratio - 1.0).abs() < 1e-9 {
            for f in 0..in_frames {
                let frame = &input[f * self.in_channels..(f + 1) * self.in_channels];
                fill_converted_frame(frame, &mut self.out_frame);
                emit_frame(&self.out_frame);
            }
            let last_start = (in_frames - 1) * self.in_channels;
            self.prev_frame
                .copy_from_slice(&input[last_start..last_start + self.in_channels]);
            return;
        }

        let mut pos = self.phase;
        let max_pos = in_frames as f64;
        let in_channels = self.in_channels;
        let prev_frame = &self.prev_frame;
        let interp_frame = &mut self.interp_frame;
        let out_frame = &mut self.out_frame;

        while pos < max_pos {
            let idx = pos.floor() as isize;
            let frac = (pos - idx as f64) as f32;

            let frame_a: &[f32] = if idx <= 0 {
                prev_frame
            } else {
                let start = ((idx - 1) as usize) * in_channels;
                &input[start..start + in_channels]
            };
            let idx_b = (idx.max(0) as usize).min(in_frames - 1);
            let start_b = idx_b * in_channels;
            let frame_b = &input[start_b..start_b + in_channels];

            for ch in 0..in_channels {
                interp_frame[ch] = frame_a[ch] + (frame_b[ch] - frame_a[ch]) * frac;
            }
            fill_converted_frame(interp_frame, out_frame);
            emit_frame(out_frame);
            pos += self.ratio;
        }

        self.phase = pos - max_pos;
        let last_start = (in_frames - 1) * in_channels;
        self.prev_frame
            .copy_from_slice(&input[last_start..last_start + in_channels]);
    }

    /// インターリーブ入力サンプルをリサンプル・チャンネル変換し、サンプル単位で `emit` へ書き出す
    pub(crate) fn process<F: FnMut(f32)>(&mut self, input: &[f32], mut emit: F) {
        self.process_frames(input, |frame| {
            for &s in frame {
                emit(s);
            }
        });
    }
}

/// 1 フレーム分のチャンネル変換を行い、`out_frame` の全チャンネルを埋める
fn fill_converted_frame(in_frame: &[f32], out_frame: &mut [f32]) {
    let in_ch = in_frame.len();
    let out_ch = out_frame.len();
    if in_ch == out_ch {
        out_frame.copy_from_slice(in_frame);
    } else if in_ch == 1 {
        out_frame.fill(in_frame[0]);
    } else if out_ch == 1 {
        let sum: f32 = in_frame.iter().copied().sum();
        out_frame[0] = sum / in_ch as f32;
    } else {
        for (ch, slot) in out_frame.iter_mut().enumerate() {
            *slot = in_frame[ch % in_ch];
        }
    }
}

/// 48kHz ステレオ `i16` PCM を出力デバイスのサンプルレート・チャンネル数の `f32` 列へ変換する
pub(crate) fn convert_broadcast_pcm(
    pcm_i16: &[i16],
    out_channels: usize,
    out_rate: u32,
) -> Vec<f32> {
    let f32_in: Vec<f32> = pcm_i16.iter().map(|&s| (s as f32) / 32768.0).collect();
    let mut resampler = LinearResampler::new(
        AUDIO_CHANNELS,
        AUDIO_SAMPLE_RATE as u32,
        out_channels,
        out_rate,
    );
    let estimated = ((f32_in.len() as f64)
        * (out_rate as f64 / AUDIO_SAMPLE_RATE as f64)
        * (out_channels as f64 / AUDIO_CHANNELS as f64)) as usize
        + out_channels * 4;
    let mut out = Vec::with_capacity(estimated);
    resampler.process(&f32_in, |s| out.push(s));
    out
}

/// `cpal::Device` から表示名を取得する
fn device_display_name(device: &Device) -> String {
    device
        .description()
        .map(|d| d.name().to_string())
        .unwrap_or_else(|_| "Unknown Audio Device".to_string())
}

/// `cpal::Device` から永続化用の安定 ID 文字列を取得する
fn device_stable_id(device: &Device) -> String {
    device
        .id()
        .map(|id| id.to_string())
        .unwrap_or_else(|_| device_display_name(device))
}

/// ワーカースレッドでの初期化成功時に親スレッドへ返すセッション情報
struct StartedSessionMeta {
    vb_cable_device_name: String,
    connected_target_name: String,
    out_sample_rate: u32,
    out_channels: usize,
}

/// VB-Cable (`CABLE Input`) 出力デバイスを検索する（標準の `CABLE Input` を最優先）
fn find_vb_cable_output_device() -> Option<(Device, String)> {
    let host = cpal::default_host();
    let devices = host.output_devices().ok()?;
    let mut fallback: Option<(Device, String)> = None;
    for dev in devices {
        let name = device_display_name(&dev);
        if is_vb_cable_output_sink(&name) {
            if name.to_ascii_lowercase().starts_with("cable input") {
                return Some((dev, name));
            }
            if fallback.is_none() {
                fallback = Some((dev, name));
            }
        }
    }
    fallback
}

/// 保存済みターゲット ID が指定デバイス（ID または表示名）と一致するか判定する（`wasapi:` 接頭辞差異を吸収）
pub(crate) fn matches_target_device_id(
    device_id: &str,
    device_name: &str,
    target_id: &str,
) -> bool {
    let trimmed = target_id.trim();
    if trimmed.is_empty() {
        return false;
    }
    device_id == trimmed
        || device_name == trimmed
        || device_id.strip_prefix("wasapi:") == Some(trimmed)
        || trimmed.strip_prefix("wasapi:") == Some(device_id)
}

/// OS 既定の物理マイク（`CABLE Output` 除外）を検索する
fn pick_default_physical_input_device(host: &cpal::Host) -> Option<(Device, String)> {
    if let Some(dev) = host.default_input_device() {
        let name = device_display_name(&dev);
        // OS 既定マイクが CABLE Output になっている場合はハウリング防止のため無視し、別の物理マイクを探す
        if !is_vb_cable_input_source(&name) {
            return Some((dev, name));
        }
    }
    if let Ok(devices) = host.input_devices() {
        for candidate in devices {
            let cname = device_display_name(&candidate);
            if !is_vb_cable_input_source(&cname) {
                return Some((candidate, cname));
            }
        }
    }
    None
}

/// 選択されたターゲット ID に合致する物理マイクデバイスを検索する
/// 保存済み ID が環境変化等で見つからない場合は OS 既定の物理マイクへ安全にフォールバックする
fn resolve_input_device(target_id: &str) -> Result<Option<(Device, String)>, String> {
    let trimmed = target_id.trim();
    if trimmed == NO_MIC_TARGET_ID {
        return Ok(None);
    }

    let host = cpal::default_host();
    if trimmed.is_empty() {
        return Ok(pick_default_physical_input_device(&host));
    }

    let devices = host
        .input_devices()
        .map_err(|e| format!("オーディオ入力デバイスの取得に失敗しました: {}", e))?;

    for dev in devices {
        let id = device_stable_id(&dev);
        let name = device_display_name(&dev);
        if matches_target_device_id(&id, &name, trimmed) {
            if is_vb_cable_input_source(&name) {
                return Err(
                    "ハウリング防止のため CABLE Output 自体は物理マイクとして選択できません。"
                        .to_string(),
                );
            }
            return Ok(Some((dev, name)));
        }
    }

    // 保存済み ID がデバイス構成変更やドライバ更新で見つからない場合は既定マイクへ自動フォールバック
    Ok(pick_default_physical_input_device(&host))
}

/// 1フレームまるごと収まる空きがある場合のみリングバッファへ投入する（部分フレームによるL/R反転防止）
fn push_frame_aligned<P>(prod: &mut P, frame: &[f32])
where
    P: Producer<Item = f32> + Observer,
{
    if prod.vacant_len() >= frame.len() {
        let _ = prod.push_slice(frame);
    }
}

/// ストリーム自体が継続稼働する非致命的な通知（一時的な Xrun・優先度昇格拒否・自動ルート追従）かどうかを判定する
pub(crate) fn is_non_fatal_stream_error(kind: cpal::ErrorKind) -> bool {
    matches!(
        kind,
        cpal::ErrorKind::Xrun | cpal::ErrorKind::RealtimeDenied | cpal::ErrorKind::DeviceChanged
    )
}

/// ストリーム用エラーコールバックを生成する（非致命的通知は無視して継続し、致命的エラー時のみ停止する）
fn make_stream_error_handler(
    label: &'static str,
    running: Arc<AtomicBool>,
    last_error: Arc<Mutex<String>>,
    err_stop_tx: mpsc::Sender<()>,
) -> impl FnMut(cpal::Error) + Send + 'static {
    move |err: cpal::Error| {
        if is_non_fatal_stream_error(err.kind()) {
            log::debug!(
                "{} 非致命的ストリーム通知を無視して継続します: {}",
                label,
                err
            );
            return;
        }
        if let Ok(mut guard) = last_error.lock() {
            *guard = format!("{}: {}", label, err);
        }
        running.store(false, Ordering::SeqCst);
        let _ = err_stop_tx.send(());
    }
}

/// 任意のサンプル型 `T` の入力ストリームを構築するジェネリックヘルパー
#[allow(clippy::too_many_arguments)]
fn build_typed_input_stream<T, P>(
    device: &Device,
    config: StreamConfig,
    out_channels: usize,
    out_rate: u32,
    mut prod: P,
    running: Arc<AtomicBool>,
    last_error: Arc<Mutex<String>>,
    err_stop_tx: mpsc::Sender<()>,
) -> Result<cpal::Stream, String>
where
    T: SizedSample,
    f32: FromSample<T>,
    P: Producer<Item = f32> + Observer + Send + 'static,
{
    let in_channels = (config.channels as usize).max(1);
    let in_rate = config.sample_rate;
    let mut resampler = LinearResampler::new(in_channels, in_rate, out_channels, out_rate);
    let mut f32_buf = Vec::<f32>::with_capacity(4096);

    let err_fn = make_stream_error_handler("マイク入力エラー", running, last_error, err_stop_tx);

    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                f32_buf.clear();
                f32_buf.extend(data.iter().map(|&s| f32::from_sample(s)));
                resampler.process_frames(&f32_buf, |frame| {
                    push_frame_aligned(&mut prod, frame);
                });
            },
            err_fn,
            None,
        )
        .map_err(|e| format!("マイク入力ストリームの作成に失敗しました: {}", e))
}

/// 指定した `SampleFormat` と `StreamConfig` で物理マイク入力ストリームを構築する（全 PCM フォーマット対応）
#[allow(clippy::too_many_arguments)]
fn build_input_stream_with_format<P>(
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
fn collect_input_candidates(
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
fn collect_output_candidates(device: &Device) -> Result<Vec<(SampleFormat, StreamConfig)>, String> {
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
fn fill_mixed_output<T, C>(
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
fn build_cable_output_stream<C>(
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

/// 現在稼働中かどうかを返す
pub fn is_active() -> bool {
    SESSION
        .lock()
        .ok()
        .and_then(|s| s.as_ref().map(|sess| sess.running.load(Ordering::SeqCst)))
        .unwrap_or(false)
}

/// 48kHz ステレオ PCM (i16) を出力デバイス形式へ変換し放送キューへ差し替え投入する
pub fn replace_pcm_queue(samples: &[i16]) {
    let format_info = SESSION.lock().ok().and_then(|s| {
        s.as_ref().and_then(|sess| {
            if sess.running.load(Ordering::SeqCst) {
                Some((sess.out_channels, sess.out_sample_rate))
            } else {
                None
            }
        })
    });

    let Some((out_channels, out_rate)) = format_info else {
        return;
    };

    let converted = convert_broadcast_pcm(samples, out_channels, out_rate);
    let aligned_len = align_down_to_channels(converted.len(), out_channels);
    if let Ok(mut queue) = BROADCAST_F32_QUEUE.lock() {
        queue.clear();
        queue.extend(converted.into_iter().take(aligned_len));
    }
}

/// 放送 PCM キューを空にする
pub fn clear_pcm_queue() {
    if let Ok(mut queue) = BROADCAST_F32_QUEUE.lock() {
        queue.clear();
    }
}

/// Windows の物理マイク入力デバイス一覧を取得する（`CABLE Output` 自身はハウリング防止のため除外）
pub fn list_targets() -> Vec<MicInjectDeviceOption> {
    let host = cpal::default_host();
    let default_id = host
        .default_input_device()
        .map(|d| device_stable_id(&d))
        .unwrap_or_default();

    let Ok(devices) = host.input_devices() else {
        return Vec::new();
    };

    let mut list = Vec::new();
    for dev in devices {
        let name = device_display_name(&dev);
        if is_vb_cable_input_source(&name) {
            continue;
        }
        let id = device_stable_id(&dev);
        let is_default = !default_id.is_empty() && id == default_id;
        let detail = dev
            .default_input_config()
            .map(|cfg| format!("{}Hz / {}ch", cfg.sample_rate(), cfg.channels()))
            .unwrap_or_default();

        list.push(MicInjectDeviceOption {
            id,
            name,
            is_default,
            is_recommended: is_default,
            detail,
        });
    }

    list.sort_by(|a, b| {
        b.is_default
            .cmp(&a.is_default)
            .then_with(|| a.name.cmp(&b.name))
    });
    list
}

/// 現在のステータスを取得する
pub fn get_status() -> MicInjectStatus {
    let ffmpeg_available = resolve_ffmpeg_path().is_some();

    if let Ok(session) = SESSION.lock()
        && let Some(sess) = session.as_ref()
    {
        let is_active = sess.running.load(Ordering::SeqCst);
        let last_error = sess
            .last_error
            .lock()
            .map(|e| e.clone())
            .unwrap_or_default();
        return MicInjectStatus {
            platform: "windows".to_string(),
            is_active,
            is_connected: is_active,
            connected_target_name: sess.connected_target_name.clone(),
            vb_cable_detected: true,
            vb_cable_device_name: sess.vb_cable_device_name.clone(),
            pipewire_available: false,
            ffmpeg_available,
            last_error,
        };
    }

    let vb_cable = find_vb_cable_output_device();
    let vb_cable_detected = vb_cable.is_some();
    let vb_cable_device_name = vb_cable.map(|(_, name)| name).unwrap_or_default();

    MicInjectStatus {
        platform: "windows".to_string(),
        is_active: false,
        is_connected: false,
        connected_target_name: String::new(),
        vb_cable_detected,
        vb_cable_device_name,
        pipewire_available: false,
        ffmpeg_available,
        last_error: String::new(),
    }
}

/// VB-Cable (`CABLE Input`) 向けリアルタイムミキサーを開始する
pub fn start(config: MicInjectStartConfig) -> Result<MicInjectStatus, String> {
    stop();
    clear_pcm_queue();

    let target_id_for_thread = config.target_id.clone();
    let running = Arc::new(AtomicBool::new(true));
    let last_error = Arc::new(Mutex::new(String::new()));
    let (ready_tx, ready_rx) = mpsc::channel::<Result<StartedSessionMeta, String>>();
    let (stop_tx, stop_rx) = mpsc::channel::<()>();

    let thread_running = running.clone();
    let thread_error = last_error.clone();
    let err_stop_tx_base = stop_tx.clone();
    let broadcast_queue = BROADCAST_F32_QUEUE.clone();

    // cpal::Stream は !Send のため専用ワーカースレッド上で1回だけデバイス解決・生成・保持する
    let worker_handle = thread::spawn(move || {
        let Some((out_dev, cable_name)) = find_vb_cable_output_device() else {
            let _ = ready_tx.send(Err(
                "VB-Cable (CABLE Input) が検出されませんでした。VB-Cable をインストール後に再検出してください。"
                    .to_string(),
            ));
            thread_running.store(false, Ordering::SeqCst);
            return;
        };

        let out_candidates = match collect_output_candidates(&out_dev) {
            Ok(list) => list,
            Err(e) => {
                let _ = ready_tx.send(Err(e));
                thread_running.store(false, Ordering::SeqCst);
                return;
            }
        };

        let mic_opt = match resolve_input_device(&target_id_for_thread) {
            Ok(m) => m,
            Err(e) => {
                let _ = ready_tx.send(Err(e));
                thread_running.store(false, Ordering::SeqCst);
                return;
            }
        };

        let connected_label = match &mic_opt {
            Some((_, mic_name)) => format!("{} → {}", mic_name, cable_name),
            None => format!("放送音声のみ → {}", cable_name),
        };

        let mut started_streams: Option<(Option<cpal::Stream>, cpal::Stream, usize, u32)> = None;
        let mut last_build_err = String::new();

        for (out_fmt, out_cfg) in out_candidates {
            let out_ch = (out_cfg.channels as usize).max(1);
            let out_sr = out_cfg.sample_rate;
            // 500ms 分のマイク入力リングバッファをチャンネル数（1フレーム）の倍数で確保
            let rb_cap = align_down_to_channels(((out_sr as usize) * out_ch / 2).max(4096), out_ch)
                .max(out_ch * 4);

            let (in_stream, cons, has_mic) = if let Some((ref in_dev, _)) = mic_opt {
                let in_candidates = match collect_input_candidates(in_dev, out_sr) {
                    Ok(list) => list,
                    Err(e) => {
                        let _ = ready_tx.send(Err(e));
                        thread_running.store(false, Ordering::SeqCst);
                        return;
                    }
                };

                let mut opened_in = None;
                let mut in_err = String::new();
                for (in_fmt, in_cfg) in in_candidates {
                    let rb = HeapRb::<f32>::new(rb_cap);
                    let (prod, cons) = rb.split();
                    match build_input_stream_with_format(
                        in_dev,
                        in_fmt,
                        in_cfg,
                        out_ch,
                        out_sr,
                        prod,
                        thread_running.clone(),
                        thread_error.clone(),
                        err_stop_tx_base.clone(),
                    ) {
                        Ok(stream) => {
                            opened_in = Some((stream, cons));
                            break;
                        }
                        Err(e) => {
                            in_err = e;
                        }
                    }
                }

                let Some((stream, cons)) = opened_in else {
                    let _ = ready_tx.send(Err(in_err));
                    thread_running.store(false, Ordering::SeqCst);
                    return;
                };
                (Some(stream), cons, true)
            } else {
                let rb = HeapRb::<f32>::new(out_ch * 4);
                let (_prod, cons) = rb.split();
                (None, cons, false)
            };

            match build_cable_output_stream(
                &out_dev,
                out_fmt,
                out_cfg,
                cons,
                broadcast_queue.clone(),
                has_mic,
                thread_running.clone(),
                thread_error.clone(),
                err_stop_tx_base.clone(),
            ) {
                Ok(out_stream) => {
                    started_streams = Some((in_stream, out_stream, out_ch, out_sr));
                    break;
                }
                Err(e) => {
                    drop(in_stream);
                    last_build_err = e;
                }
            }
        }

        let Some((in_stream, out_stream, out_ch, out_sr)) = started_streams else {
            let _ = ready_tx.send(Err(last_build_err));
            thread_running.store(false, Ordering::SeqCst);
            return;
        };

        if let Err(e) = out_stream.play() {
            let _ = ready_tx.send(Err(format!("VB-Cable 出力の開始に失敗しました: {}", e)));
            thread_running.store(false, Ordering::SeqCst);
            return;
        }

        if let Some(ref s) = in_stream
            && let Err(e) = s.play()
        {
            let _ = ready_tx.send(Err(format!("マイク入力の開始に失敗しました: {}", e)));
            thread_running.store(false, Ordering::SeqCst);
            return;
        }

        let _ = ready_tx.send(Ok(StartedSessionMeta {
            vb_cable_device_name: cable_name,
            connected_target_name: connected_label,
            out_sample_rate: out_sr,
            out_channels: out_ch,
        }));

        // 停止通知が来るまでストリームを維持する
        let _ = stop_rx.recv();
        drop(in_stream);
        drop(out_stream);
        thread_running.store(false, Ordering::SeqCst);
    });

    let meta = match ready_rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(meta)) => meta,
        Ok(Err(e)) => {
            let _ = worker_handle.join();
            return Err(e);
        }
        Err(_) => {
            let _ = stop_tx.send(());
            return Err("オーディオミキサーの初期化がタイムアウトしました。".to_string());
        }
    };

    if let Ok(mut session) = SESSION.lock() {
        *session = Some(WindowsMicSession {
            running,
            connected_target_name: meta.connected_target_name,
            vb_cable_device_name: meta.vb_cable_device_name,
            out_sample_rate: meta.out_sample_rate,
            out_channels: meta.out_channels,
            last_error,
            stop_tx: Mutex::new(Some(stop_tx)),
            worker_handle: Some(worker_handle),
        });
    }

    Ok(get_status())
}

/// 実行中の Windows ミキサーセッションを停止する
pub fn stop() -> MicInjectStatus {
    let taken = SESSION.lock().ok().and_then(|mut session| session.take());
    if let Some(sess) = taken {
        sess.running.store(false, Ordering::SeqCst);
        if let Ok(mut tx_opt) = sess.stop_tx.lock()
            && let Some(tx) = tx_opt.take()
        {
            let _ = tx.send(());
        }
        if let Some(handle) = sess.worker_handle {
            let _ = handle.join();
        }
    }
    clear_pcm_queue();
    get_status()
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
