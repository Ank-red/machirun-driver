//! マイク割り込み放送（Windows / Linux）の共通エントリおよび状態型
#[cfg(any(target_os = "linux", test))]
mod pipewire_parse;

#[cfg(target_os = "linux")]
mod linux;

#[cfg(target_os = "windows")]
mod windows;

use crate::services::stream::AUDIO_SAMPLE_RATE;
use serde::{Deserialize, Serialize};
use std::f32::consts::PI;
use std::sync::atomic::{AtomicU32, Ordering};

/// 放送音声の音量倍率 (0.0〜2.0, 既定 0.8) を f32 ビット表現で保持
static BROADCAST_VOLUME_BITS: AtomicU32 = AtomicU32::new(0.8_f32.to_bits());
/// Windows ミキサー時の物理マイク音量倍率 (0.0〜2.0, 既定 1.0) を f32 ビット表現で保持
static MIC_VOLUME_BITS: AtomicU32 = AtomicU32::new(1.0_f32.to_bits());
/// Windows ミキサー時の放送中ダッキング倍率 (0.0〜1.0, 既定 1.0 = OFF) を f32 ビット表現で保持
static MIC_DUCKING_GAIN_BITS: AtomicU32 = AtomicU32::new(1.0_f32.to_bits());

/// フロントエンドへ返すマイク割り込み放送の稼働ステータス
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MicInjectStatus {
    /// 実行 OS 識別子 (`"windows"` | `"linux"` | `"unsupported"`)
    pub platform: String,
    /// マイク割り込みモードが有効かどうか
    pub is_active: bool,
    /// 接続先へ正常に接続済みかどうか（Linux で `VRChat` 起動待機中の場合は false）
    pub is_connected: bool,
    /// 現在接続しているターゲットの表示名（ノード名 / マイク→VB-Cable 名）
    pub connected_target_name: String,
    /// Windows のみ: VB-Cable (`CABLE Input`) を検出できたか
    pub vb_cable_detected: bool,
    /// Windows のみ: 検出した VB-Cable デバイス名
    pub vb_cable_device_name: String,
    /// Linux のみ: `PipeWire` CLI (`pw-cat` / `pw-dump` / `pw-link`) が利用可能か
    pub pipewire_available: bool,
    /// Opus 音声デコード用 `FFmpeg` が利用可能か
    pub ffmpeg_available: bool,
    /// 直近のエラーメッセージ
    pub last_error: String,
}

/// UI の選択肢として返すデバイス／`PipeWire` ノード情報
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MicInjectDeviceOption {
    /// デバイス安定 ID（Windows）または `PipeWire` ノード ID（Linux）
    pub id: String,
    /// ユーザー向け表示名
    pub name: String,
    /// OS 既定デバイスかどうか
    pub is_default: bool,
    /// 自動推奨対象かどうか（Linux の `VRChat` / Wine ノード等）
    pub is_recommended: bool,
    /// 補足情報（サンプルレート・チャンネル数・ノード名等）
    pub detail: String,
}

/// マイク割り込み放送の開始リクエスト設定
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MicInjectStartConfig {
    /// Windows: 物理マイク ID（`""` = 既定マイク, `"__NONE__"` = 放送のみ）
    /// Linux: 接続先ノード ID / 名前（`""` = `VRChat` 自動検出）
    #[serde(default)]
    pub target_id: String,
    /// 放送音声の音量倍率 (0.0〜2.0)
    #[serde(default = "default_broadcast_volume")]
    pub broadcast_volume: f32,
    /// 物理マイクの音量倍率 (0.0〜2.0, Windows のみ使用)
    #[serde(default = "default_mic_volume")]
    pub mic_volume: f32,
    /// 放送音声再生中の物理マイク自動ダッキングモード (`"off"` | `"attenuate"` | `"mute"`, Windows のみ使用)
    #[serde(default = "default_ducking_mode")]
    pub ducking_mode: String,
}

fn default_broadcast_volume() -> f32 {
    0.8
}

fn default_mic_volume() -> f32 {
    1.0
}

fn default_ducking_mode() -> String {
    "off".to_string()
}

/// ダッキングモード文字列を物理マイクゲイン倍率 (0.0〜1.0) へ変換する
pub(crate) fn parse_ducking_gain(mode: &str) -> f32 {
    match mode.trim().to_ascii_lowercase().as_str() {
        "attenuate" => 0.25,
        "mute" => 0.0,
        _ => 1.0,
    }
}

/// 現在の放送音声音量倍率を取得する
pub(crate) fn broadcast_volume() -> f32 {
    f32::from_bits(BROADCAST_VOLUME_BITS.load(Ordering::Relaxed))
}

/// 現在の物理マイク音量倍率を取得する
#[cfg(target_os = "windows")]
pub(crate) fn mic_volume() -> f32 {
    f32::from_bits(MIC_VOLUME_BITS.load(Ordering::Relaxed))
}

/// 現在の放送中ダッキング倍率 (0.0〜1.0) を取得する
#[cfg(any(target_os = "windows", test))]
pub(crate) fn mic_ducking_gain() -> f32 {
    f32::from_bits(MIC_DUCKING_GAIN_BITS.load(Ordering::Relaxed))
}

/// 放送中ダッキングモードを保存する
fn store_ducking_mode(mode: &str) {
    let gain = parse_ducking_gain(mode);
    MIC_DUCKING_GAIN_BITS.store(gain.to_bits(), Ordering::Relaxed);
}

/// 音量倍率を安全な範囲 (0.0〜2.0) に正規化して保存する
fn store_volumes(broadcast: f32, mic: f32) {
    let clamped_b = if broadcast.is_finite() {
        broadcast.clamp(0.0, 2.0)
    } else {
        default_broadcast_volume()
    };
    let clamped_m = if mic.is_finite() {
        mic.clamp(0.0, 2.0)
    } else {
        default_mic_volume()
    };
    BROADCAST_VOLUME_BITS.store(clamped_b.to_bits(), Ordering::Relaxed);
    MIC_VOLUME_BITS.store(clamped_m.to_bits(), Ordering::Relaxed);
}

/// 動作確認用の 2 音チャイム（ピンポン: 659.25Hz -> 523.25Hz、48kHz ステレオ i16）を生成する
pub(crate) fn generate_test_chime_pcm() -> Vec<i16> {
    let notes: &[(f32, f32)] = &[(659.25, 0.20), (523.25, 0.34)];
    let sr = AUDIO_SAMPLE_RATE as f32;
    let total_frames: usize = notes.iter().map(|(_, dur)| (dur * sr) as usize).sum();
    let mut pcm = Vec::with_capacity(total_frames * 2);

    for &(freq, dur) in notes {
        let frames = (dur * sr) as usize;
        let attack_frames = (0.008 * sr) as usize;
        for i in 0..frames {
            let t = i as f32 / sr;
            let attack = if i < attack_frames {
                i as f32 / attack_frames as f32
            } else {
                1.0
            };
            let decay = (-6.5 * t).exp();
            let env = attack * decay * 0.45;
            let wave = (2.0 * PI * freq * t).sin() + 0.15 * (4.0 * PI * freq * t).sin();
            let sample = (wave * env * 32767.0).clamp(-32768.0, 32767.0) as i16;
            pcm.push(sample);
            pcm.push(sample);
        }
    }

    pcm
}

/// マイク割り込み放送が現在有効かどうかを返す
pub fn is_active() -> bool {
    #[cfg(target_os = "linux")]
    {
        linux::is_active()
    }
    #[cfg(target_os = "windows")]
    {
        windows::is_active()
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        false
    }
}

/// デコード済み 48kHz ステレオ PCM (i16) をマイク割り込みキューへ差し替え投入する
pub fn replace_pcm_queue(samples: &[i16]) {
    #[cfg(target_os = "linux")]
    {
        linux::replace_pcm_queue(samples);
    }
    #[cfg(target_os = "windows")]
    {
        windows::replace_pcm_queue(samples);
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        let _ = samples;
    }
}

/// デコード済み 48kHz ステレオ PCM (i16) をマイク割り込みキュー末尾へ追記投入する
pub fn append_pcm_queue(samples: &[i16]) {
    #[cfg(target_os = "linux")]
    {
        linux::append_pcm_queue(samples);
    }
    #[cfg(target_os = "windows")]
    {
        windows::append_pcm_queue(samples);
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        let _ = samples;
    }
}

/// マイク割り込み放送の再生中キューをクリアする
pub fn clear_pcm_queue() {
    #[cfg(target_os = "linux")]
    {
        linux::clear_pcm_queue();
    }
    #[cfg(target_os = "windows")]
    {
        windows::clear_pcm_queue();
    }
}

/// マイク割り込み放送の開始・停止遷移を直列化し、二重セッション起動を防ぐロック
static MIC_LIFECYCLE: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// マイク割り込み放送を内部停止する（アプリ終了時のクリーンアップ兼用）
pub fn stop_internal() -> MicInjectStatus {
    let _lifecycle = MIC_LIFECYCLE.lock();
    #[cfg(target_os = "linux")]
    {
        linux::stop()
    }
    #[cfg(target_os = "windows")]
    {
        windows::stop()
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        unsupported_status()
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn unsupported_status() -> MicInjectStatus {
    MicInjectStatus {
        platform: "unsupported".to_string(),
        ffmpeg_available: crate::services::stream::resolve_ffmpeg_path().is_some(),
        ..Default::default()
    }
}

/// 現在のマイク割り込みステータスを取得する
pub fn get_mic_inject_status() -> MicInjectStatus {
    #[cfg(target_os = "linux")]
    {
        linux::get_status()
    }
    #[cfg(target_os = "windows")]
    {
        windows::get_status()
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        unsupported_status()
    }
}

/// OS に応じた選択肢（Windows: 物理マイク / Linux: `PipeWire` 入力ノード）一覧を取得する
pub fn list_mic_inject_targets() -> Vec<MicInjectDeviceOption> {
    #[cfg(target_os = "linux")]
    {
        linux::list_targets()
    }
    #[cfg(target_os = "windows")]
    {
        windows::list_targets()
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Vec::new()
    }
}

/// マイク割り込み放送を開始する
pub fn start_mic_inject(config: MicInjectStartConfig) -> Result<MicInjectStatus, String> {
    let _lifecycle = MIC_LIFECYCLE
        .lock()
        .map_err(|_| "マイク割り込み制御ロックの取得に失敗しました".to_string())?;
    store_volumes(config.broadcast_volume, config.mic_volume);
    store_ducking_mode(&config.ducking_mode);

    #[cfg(target_os = "linux")]
    {
        linux::start(config)
    }
    #[cfg(target_os = "windows")]
    {
        windows::start(config)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        let _ = config;
        Err("この OS ではマイク割り込み放送機能に対応していません。".to_string())
    }
}

/// マイク割り込み放送を停止する
pub fn stop_mic_inject() -> MicInjectStatus {
    stop_internal()
}

/// 放送音量・マイク音量およびダッキング設定をリアルタイム更新する
pub fn set_mic_inject_volumes(
    broadcast_volume: f32,
    mic_volume: f32,
    ducking_mode: Option<String>,
) {
    store_volumes(broadcast_volume, mic_volume);
    if let Some(mode) = ducking_mode {
        store_ducking_mode(&mode);
    }
}

/// 動作確認用のテストチャイム音をマイク割り込みへ流し込む
pub fn play_mic_inject_test_tone() -> Result<(), String> {
    if !is_active() {
        return Err("マイク割り込み放送が有効になっていません。".to_string());
    }
    let pcm = generate_test_chime_pcm();
    replace_pcm_queue(&pcm);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_non_empty_stereo_test_chime_pcm() {
        let pcm = generate_test_chime_pcm();
        // ステレオ偶数長かつ十分なサンプル長があること
        assert_eq!(pcm.len() % 2, 0);
        assert!(pcm.len() > AUDIO_SAMPLE_RATE / 2);
        // 無音ではないこと
        assert!(pcm.iter().any(|&s| s.abs() > 1000));
    }

    #[test]
    fn clamps_volume_values_safely() {
        store_volumes(5.0, -1.0);
        assert!((broadcast_volume() - 2.0).abs() < 1e-6);
        store_volumes(f32::NAN, f32::INFINITY);
        assert!((broadcast_volume() - 0.8).abs() < 1e-6);
    }

    #[test]
    fn parses_and_stores_ducking_modes() {
        assert!((parse_ducking_gain("off") - 1.0).abs() < 1e-6);
        assert!((parse_ducking_gain("attenuate") - 0.25).abs() < 1e-6);
        assert!((parse_ducking_gain("mute") - 0.0).abs() < 1e-6);
        assert!((parse_ducking_gain("unknown") - 1.0).abs() < 1e-6);

        store_ducking_mode("attenuate");
        assert!((mic_ducking_gain() - 0.25).abs() < 1e-6);
        store_ducking_mode("off");
        assert!((mic_ducking_gain() - 1.0).abs() < 1e-6);
    }
}
