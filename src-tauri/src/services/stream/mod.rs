//! `FFmpeg` による直接 RTMP 配信および音声デコードキャッシュサービス
use serde::Serialize;
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

mod audio;
pub use audio::*;

/// 配信映像の横幅 (720p)
pub(crate) const VIDEO_WIDTH: usize = 1280;
/// 配信映像の縦幅 (720p)
pub(crate) const VIDEO_HEIGHT: usize = 720;
/// 配信映像のフレームレート
const VIDEO_FPS: u64 = 15;
/// 1フレームあたりのRGBAバイト数 (1280 * 720 * 4 = 3,686,400)
pub(crate) const FRAME_BYTE_LEN: usize = VIDEO_WIDTH * VIDEO_HEIGHT * 4;

/// 配信音声のサンプルレート (48kHz)
pub(crate) const AUDIO_SAMPLE_RATE: usize = 48_000;
/// 配信音声のチャンネル数 (ステレオ)
pub(crate) const AUDIO_CHANNELS: usize = 2;
/// 音声送出チャンク間隔 (20ms)
pub(crate) const AUDIO_CHUNK_MS: u64 = 20;
/// 20msあたりのPCMサンプル数 (i16単位)
pub(crate) const AUDIO_CHUNK_SAMPLES: usize =
    (AUDIO_SAMPLE_RATE * AUDIO_CHANNELS * AUDIO_CHUNK_MS as usize) / 1000;

/// `FFmpeg` の stderr 保持上限（バイト）
pub(super) const STDERR_TAIL_LIMIT_BYTES: usize = 4096;

/// 配信音声の既定音量倍率 (100%)
pub(crate) const DEFAULT_STREAM_AUDIO_VOLUME: f32 = 1.0;
/// 配信音声の最大音量倍率 (300%)
pub(crate) const MAX_STREAM_AUDIO_VOLUME: f32 = 3.0;
/// 100% 超ブースト時にソフトリミッターを開始する正規化振幅しきい値
const SOFT_LIMIT_THRESHOLD: f32 = 0.9;

/// 配信音声の音量倍率 (0.0〜3.0、既定 1.0) を f32 ビット表現で保持
static STREAM_AUDIO_VOLUME_BITS: AtomicU32 = AtomicU32::new(DEFAULT_STREAM_AUDIO_VOLUME.to_bits());

/// フロントエンドへ返す配信ステータス情報
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StreamStatus {
    pub is_streaming: bool,
    pub rtmp_url: String,
    pub last_error: String,
    pub ffmpeg_available: bool,
}

/// 配信セッション内部状態
struct StreamSession {
    running: Arc<AtomicBool>,
    child: Arc<Mutex<Option<Child>>>,
    rtmp_url: String,
    last_error: Arc<Mutex<String>>,
    video_handle: Option<thread::JoinHandle<()>>,
    audio_handle: Option<thread::JoinHandle<()>>,
}

/// 配信起動・停止の並行呼び出しによる FFmpeg 子プロセス二重起動を防ぐライフサイクルロック
static STREAM_LIFECYCLE: Mutex<()> = Mutex::new(());
/// 現在の配信セッション
static SESSION: Mutex<Option<StreamSession>> = Mutex::new(None);
/// フロントエンド Canvas から受信した最新の RGBA フレーム (1280x720・共有参照で毎フレームコピーを回避)
static CURRENT_FRAME: LazyLock<Arc<Mutex<Arc<[u8]>>>> =
    LazyLock::new(|| Arc::new(Mutex::new(create_black_frame())));
/// 再生待ちPCMサンプルキュー (48kHz / ステレオ / i16)
static AUDIO_PCM_QUEUE: LazyLock<Arc<Mutex<VecDeque<i16>>>> =
    LazyLock::new(|| Arc::new(Mutex::new(VecDeque::new())));

/// 不透明な黒画面フレーム (RGBA) を生成する
fn create_black_frame() -> Arc<[u8]> {
    let mut buf = vec![0u8; FRAME_BYTE_LEN];
    for chunk in buf.as_chunks_mut::<4>().0 {
        chunk[3] = 255;
    }
    Arc::from(buf)
}

/// フロントエンドから送られた 1280×720 RGBA バイト列を検証して `CURRENT_FRAME` をアトミックに差し替える
pub(crate) fn update_current_frame(rgba_bytes: &[u8]) -> Result<(), String> {
    if rgba_bytes.len() != FRAME_BYTE_LEN {
        return Err(format!(
            "LCD フレームのバイト長が不正です（期待: {FRAME_BYTE_LEN}, 実際: {}）",
            rgba_bytes.len()
        ));
    }
    // コピー自体はロック外で完了させ、ロック区間は共有参照の差し替えのみにとどめる
    let next_frame: Arc<[u8]> = Arc::from(rgba_bytes);
    let mut frame = CURRENT_FRAME
        .lock()
        .map_err(|_| "配信フレームバッファのロック取得に失敗しました".to_string())?;
    *frame = next_frame;
    Ok(())
}

/// Windows環境で子プロセスのコンソールウィンドウ非表示フラグを付与する
pub(crate) fn apply_no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

/// 配信音声の音量倍率を安全な範囲 (0.0〜3.0) へ正規化する
pub(crate) fn normalize_stream_audio_volume(volume: f32) -> f32 {
    if volume.is_finite() {
        volume.clamp(0.0, MAX_STREAM_AUDIO_VOLUME)
    } else {
        DEFAULT_STREAM_AUDIO_VOLUME
    }
}

/// 現在の配信音声の音量倍率を取得する
pub(crate) fn stream_audio_volume() -> f32 {
    f32::from_bits(STREAM_AUDIO_VOLUME_BITS.load(Ordering::Relaxed))
}

/// 配信音声の音量倍率をリアルタイム更新する
pub fn set_stream_volume_internal(volume: f32) -> f32 {
    let normalized = normalize_stream_audio_volume(volume);
    STREAM_AUDIO_VOLUME_BITS.store(normalized.to_bits(), Ordering::Relaxed);
    normalized
}

/// 100% 超の増幅時にピークのみを滑らかに抑える C1 連続ソフトリミッター
fn soft_limit_sample(x: f32) -> f32 {
    let abs = x.abs();
    if abs <= SOFT_LIMIT_THRESHOLD {
        return x;
    }
    let headroom = 1.0 - SOFT_LIMIT_THRESHOLD;
    let limited =
        SOFT_LIMIT_THRESHOLD + headroom * ((abs - SOFT_LIMIT_THRESHOLD) / headroom).tanh();
    limited.copysign(x)
}

/// 1 サンプル分の配信音声 PCM へ音量倍率を適用する（100% 超時はソフトリミッターで音割れを緩和）
pub(crate) fn apply_stream_audio_gain(sample: i16, gain: f32) -> i16 {
    let safe_gain = normalize_stream_audio_volume(gain);
    if safe_gain <= 0.0 || sample == 0 {
        return 0;
    }
    if (safe_gain - 1.0).abs() < 1e-6 {
        return sample;
    }
    if safe_gain < 1.0 {
        return (f32::from(sample) * safe_gain)
            .round()
            .clamp(f32::from(i16::MIN), f32::from(i16::MAX)) as i16;
    }
    let normalized = (f32::from(sample) / 32768.0) * safe_gain;
    let limited = soft_limit_sample(normalized);
    (limited * 32768.0)
        .round()
        .clamp(f32::from(i16::MIN), f32::from(i16::MAX)) as i16
}

/// 配信中かどうかを返す内部ヘルパー
pub(crate) fn is_streaming_now() -> bool {
    SESSION
        .lock()
        .ok()
        .and_then(|s| s.as_ref().map(|sess| sess.running.load(Ordering::SeqCst)))
        .unwrap_or(false)
}

/// 配信用音声PCMキューを新しいサンプル列で置き換える
pub(crate) fn replace_pcm_queue(samples: &[i16]) {
    if !is_streaming_now() {
        return;
    }
    if let Ok(mut queue) = AUDIO_PCM_QUEUE.lock() {
        queue.clear();
        queue.extend(samples.iter().copied());
    }
}

/// 配信用音声PCMキューの末尾へ後続トラックのサンプル列を追記する
pub(crate) fn append_pcm_queue(samples: &[i16]) {
    if samples.is_empty() || !is_streaming_now() {
        return;
    }
    if let Ok(mut queue) = AUDIO_PCM_QUEUE.lock() {
        queue.extend(samples.iter().copied());
    }
}

/// 配信用音声PCMキューを空にする
pub(crate) fn clear_pcm_queue() {
    if let Ok(mut queue) = AUDIO_PCM_QUEUE.lock() {
        queue.clear();
    }
}

/// ノンブロッキングでTCP接続を待機し、停止フラグが立ったら即座に抜ける
fn accept_with_cancel(
    listener: TcpListener,
    running: &Arc<AtomicBool>,
) -> Option<std::net::TcpStream> {
    let _ = listener.set_nonblocking(true);
    let deadline = Instant::now() + Duration::from_secs(10);

    while running.load(Ordering::SeqCst) && Instant::now() < deadline {
        match listener.accept() {
            Ok((stream, _)) => {
                let _ = stream.set_nonblocking(false);
                return Some(stream);
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(10));
            }
            Err(_) => return None,
        }
    }
    None
}

/// 配信先 RTMP / RTMPS URL を厳格検証する（空白・制御文字・ホスト欠落を拒否しマスク打ち切り漏洩を防止）
pub(crate) fn validate_rtmp_destination_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("配信先URLが入力されていません。".to_string());
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '\'' | '"' | ';' | '<' | '>'))
    {
        return Err(
            "配信先URLまたはストリームキーに空白・改行・使用できない記号が含まれています。"
                .to_string(),
        );
    }
    let parsed = tauri::Url::parse(trimmed).map_err(|_| {
        "配信先URLの形式が正しくありません（rtmp:// または rtmps:// を確認してください）。"
            .to_string()
    })?;
    if !matches!(parsed.scheme(), "rtmp" | "rtmps") {
        return Err("配信先URLは rtmp:// または rtmps:// で始まる必要があります。".to_string());
    }
    let Some(host) = parsed.host_str() else {
        return Err("配信先URLにサーバーのホスト名が指定されていません。".to_string());
    };
    if host.trim().is_empty() {
        return Err("配信先URLにサーバーのホスト名が指定されていません。".to_string());
    }
    Ok(trimmed.to_string())
}

fn shutdown_stream_session(sess: StreamSession) {
    sess.running.store(false, Ordering::SeqCst);
    if let Ok(mut child_opt) = sess.child.lock()
        && let Some(mut child) = child_opt.take()
    {
        let _ = child.kill();
        let _ = child.wait();
    }
    if let Some(handle) = sess.video_handle {
        let _ = handle.join();
    }
    if let Some(handle) = sess.audio_handle {
        let _ = handle.join();
    }
}

/// RTMP直接配信を開始する
pub fn start_stream_internal(
    rtmp_url: String,
    audio_volume: Option<f32>,
) -> Result<StreamStatus, String> {
    let _lifecycle = STREAM_LIFECYCLE
        .lock()
        .map_err(|_| "配信制御ロックの取得に失敗しました".to_string())?;
    let trimmed = validate_rtmp_destination_url(&rtmp_url)?;

    let Some(ffmpeg_path) = resolve_ffmpeg_path() else {
        return Err(
            "FFmpegが見つかりません。同梱バイナリまたはシステムのPATHを確認してください。"
                .to_string(),
        );
    };

    if let Some(volume) = audio_volume {
        set_stream_volume_internal(volume);
    }

    stop_stream_unlocked();

    if let Ok(mut q) = AUDIO_PCM_QUEUE.lock() {
        q.clear();
    }

    // 音声入力用のローカルTCPリスナーを確保（映像は標準入力 pipe:0 を使用）
    let audio_listener =
        TcpListener::bind("127.0.0.1:0").map_err(|e| format!("音声ソケット確保失敗: {e}"))?;
    let audio_port = audio_listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();

    let running = Arc::new(AtomicBool::new(true));
    let last_error = Arc::new(Mutex::new(String::new()));

    // FFmpeg RTMPエンコーダ子プロセス起動
    let mut cmd = Command::new(ffmpeg_path);
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        "1280x720",
        "-r",
        "15",
        "-i",
        "pipe:0",
        "-f",
        "s16le",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-i",
        &format!("tcp://127.0.0.1:{audio_port}"),
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-profile:v",
        "main",
        "-tune",
        "zerolatency",
        "-pix_fmt",
        "yuv420p",
        "-g",
        "30",
        "-b:v",
        "1500k",
        "-maxrate",
        "2000k",
        "-bufsize",
        "3000k",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-ar",
        "48000",
        "-x264-params",
        "sliced-threads=0",
        "-f",
        "flv",
        &trimmed,
    ])
    .stdin(Stdio::piped())
    .stdout(Stdio::null())
    .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| mask_rtmp_url(&format!("FFmpegの起動に失敗しました: {e}")))?;

    let video_stdin = child.stdin.take();

    // stderr パイプ詰まり防止のため専用スレッドで継続ドレインしつつ末尾ログを保持する
    let stderr_tail = Arc::new(Mutex::new(String::new()));
    if let Some(stderr_pipe) = child.stderr.take() {
        let tail_buf = stderr_tail.clone();
        thread::spawn(move || {
            let mut reader = BufReader::new(stderr_pipe);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        if let Ok(mut guard) = tail_buf.lock() {
                            guard.push_str(&mask_rtmp_url(&line));
                            if guard.len() > STDERR_TAIL_LIMIT_BYTES {
                                let mut cut = guard.len() - STDERR_TAIL_LIMIT_BYTES;
                                while !guard.is_char_boundary(cut) {
                                    cut += 1;
                                }
                                guard.drain(..cut);
                            }
                        }
                    }
                }
            }
        });
    }

    // 映像送出スレッド (1280x720 RGBA @ 15fps -> pipe:0)
    let v_running = running.clone();
    let video_handle = thread::spawn(move || {
        let Some(mut pipe_in) = video_stdin else {
            return;
        };
        let frame_interval = Duration::from_nanos(1_000_000_000 / VIDEO_FPS);
        let mut next_tick = Instant::now();

        while v_running.load(Ordering::SeqCst) {
            let frame_bytes = CURRENT_FRAME
                .lock()
                .map_or_else(|_| create_black_frame(), |f| Arc::clone(&f));

            if pipe_in.write_all(&frame_bytes).is_err() {
                break;
            }

            next_tick += frame_interval;
            let now = Instant::now();
            if next_tick > now {
                thread::sleep(next_tick - now);
            } else {
                next_tick = now;
            }
        }
    });

    // 音声送出スレッド (48kHz Stereo s16le @ 20msチャンク)
    let a_running = running.clone();
    let audio_handle = thread::spawn(move || {
        let Some(mut stream) = accept_with_cancel(audio_listener, &a_running) else {
            return;
        };
        let chunk_interval = Duration::from_millis(AUDIO_CHUNK_MS);
        let mut next_tick = Instant::now();
        let mut byte_buf = vec![0u8; AUDIO_CHUNK_SAMPLES * 2];

        while a_running.load(Ordering::SeqCst) {
            byte_buf.fill(0);
            let gain = stream_audio_volume();
            if let Ok(mut queue) = AUDIO_PCM_QUEUE.lock() {
                for i in 0..AUDIO_CHUNK_SAMPLES {
                    if let Some(sample) = queue.pop_front() {
                        let scaled = apply_stream_audio_gain(sample, gain);
                        let le = scaled.to_le_bytes();
                        byte_buf[i * 2] = le[0];
                        byte_buf[i * 2 + 1] = le[1];
                    } else {
                        break;
                    }
                }
            }

            if stream.write_all(&byte_buf).is_err() {
                break;
            }

            next_tick += chunk_interval;
            let now = Instant::now();
            if next_tick > now {
                thread::sleep(next_tick - now);
            } else {
                next_tick = now;
            }
        }
    });

    let child_arc = Arc::new(Mutex::new(Some(child)));

    // 子プロセスの異常終了監視スレッド
    let watch_running = running.clone();
    let watch_child = child_arc.clone();
    let watch_error = last_error.clone();
    let watch_stderr = stderr_tail.clone();
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_millis(300));
            let exited = {
                let Ok(mut locked) = watch_child.lock() else {
                    break;
                };
                match locked.as_mut() {
                    Some(c) => match c.try_wait() {
                        Ok(Some(status)) => {
                            let mut err_msg = String::new();
                            if !status.success() {
                                if let Ok(buf) = watch_stderr.lock() {
                                    err_msg = buf.trim().to_string();
                                }
                                if err_msg.is_empty() {
                                    err_msg =
                                        format!("FFmpegが終了しました (code: {:?})", status.code());
                                }
                            }
                            *locked = None;
                            Some(err_msg)
                        }
                        Ok(None) => None,
                        Err(e) => {
                            *locked = None;
                            Some(e.to_string())
                        }
                    },
                    None => Some(String::new()),
                }
            };

            if let Some(err_msg) = exited {
                let was_running = watch_running.swap(false, Ordering::SeqCst);
                if was_running
                    && !err_msg.trim().is_empty()
                    && let Ok(mut err) = watch_error.lock()
                {
                    *err = mask_rtmp_url(err_msg.trim());
                }
                break;
            }
        }
    });

    let masked_url = mask_rtmp_url(&trimmed);
    let displaced = SESSION.lock().ok().and_then(|mut session| {
        session.replace(StreamSession {
            running,
            child: child_arc,
            rtmp_url: masked_url,
            last_error,
            video_handle: Some(video_handle),
            audio_handle: Some(audio_handle),
        })
    });
    if let Some(old_sess) = displaced {
        shutdown_stream_session(old_sess);
    }

    Ok(get_stream_status_internal())
}

fn stop_stream_unlocked() {
    let taken = SESSION.lock().ok().and_then(|mut session| session.take());
    if let Some(sess) = taken {
        shutdown_stream_session(sess);
    }
    clear_pcm_queue();
}

/// 実行中のRTMP配信を停止する
pub fn stop_stream_internal() -> StreamStatus {
    let _lifecycle = STREAM_LIFECYCLE.lock();
    stop_stream_unlocked();
    get_stream_status_internal()
}

/// 現在のRTMP配信ステータスを取得する
pub fn get_stream_status_internal() -> StreamStatus {
    let ffmpeg_available = resolve_ffmpeg_path().is_some();
    if let Ok(session) = SESSION.lock()
        && let Some(sess) = session.as_ref()
    {
        let is_streaming = sess.running.load(Ordering::SeqCst);
        let last_error = sess.last_error.lock().map_or_default(|e| mask_rtmp_url(&e));
        return StreamStatus {
            is_streaming,
            rtmp_url: mask_rtmp_url(&sess.rtmp_url),
            last_error,
            ffmpeg_available,
        };
    }
    StreamStatus {
        is_streaming: false,
        rtmp_url: String::new(),
        last_error: String::new(),
        ffmpeg_available,
    }
}

#[cfg(test)]
mod tests;
