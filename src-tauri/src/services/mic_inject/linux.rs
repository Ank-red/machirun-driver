//! Linux（PipeWire）向けマイク割り込み放送サービス
use super::pipewire_parse::{
    PwInputNode, PwPortInfo, compute_link_pairs, find_broadcast_output_ports, parse_input_nodes,
    select_target_node,
};
use super::{MicInjectDeviceOption, MicInjectStartConfig, MicInjectStatus, broadcast_volume};
use crate::services::process_path::resolve_executable_in_path;
use crate::services::stream::{AUDIO_CHUNK_MS, AUDIO_CHUNK_SAMPLES, resolve_ffmpeg_path};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// `PipeWire` 上で放送音声専用として生成する独立出力ノード名
const BROADCAST_NODE_NAME: &str = "machirun-driver-broadcast";

/// `pw-cat` の stderr 保持上限（バイト）
const STDERR_TAIL_LIMIT_BYTES: usize = 4096;

/// Linux (`PipeWire`) のマイク割り込みセッション内部状態
struct LinuxMicSession {
    running: Arc<AtomicBool>,
    connected: Arc<AtomicBool>,
    connected_target_name: Arc<Mutex<String>>,
    last_error: Arc<Mutex<String>>,
    active_links: Arc<Mutex<Vec<(u64, u64)>>>,
    child: Arc<Mutex<Option<Child>>>,
}

/// 現在の Linux `PipeWire` セッション
static SESSION: Mutex<Option<LinuxMicSession>> = Mutex::new(None);
/// 再生待ち PCM サンプルキュー (48kHz / ステレオ / i16)
static BROADCAST_PCM_QUEUE: LazyLock<Arc<Mutex<VecDeque<i16>>>> =
    LazyLock::new(|| Arc::new(Mutex::new(VecDeque::new())));

/// 指定した `PipeWire` CLI コマンドをカレントディレクトリ除外の絶対パスへ解決する
fn resolve_pw_command(bin: &str) -> Option<PathBuf> {
    resolve_executable_in_path(bin)
}

/// 指定した `PipeWire` CLI コマンドが PATH 上で安全に利用可能か確認する
fn command_exists(bin: &str) -> bool {
    let Some(path) = resolve_pw_command(bin) else {
        return false;
    };
    Command::new(path)
        .arg("--version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// `PipeWire` CLI ツール一式 (`pw-cat`, `pw-dump`, `pw-link`) が利用可能かを判定する
fn is_pipewire_cli_available() -> bool {
    command_exists("pw-cat") && command_exists("pw-dump") && command_exists("pw-link")
}

/// `pw-dump` を実行して現在の `PipeWire` グラフ JSON を取得する
fn run_pw_dump() -> Result<String, String> {
    let pw_dump = resolve_pw_command("pw-dump")
        .ok_or_else(|| "pw-dump が安全な絶対パスで見つかりませんでした".to_string())?;
    let output = Command::new(pw_dump)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("pw-dump の実行に失敗しました: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("pw-dump がエラー終了しました: {}", stderr.trim()));
    }

    String::from_utf8(output.stdout)
        .map_err(|e| format!("pw-dump の出力デコードに失敗しました: {e}"))
}

/// `pw-link` で 2 つのポート ID を接続する
fn pw_link_connect(out_port_id: u64, in_port_id: u64) -> Result<(), String> {
    let pw_link = resolve_pw_command("pw-link")
        .ok_or_else(|| "pw-link が安全な絶対パスで見つかりませんでした".to_string())?;
    let output = Command::new(pw_link)
        .args([out_port_id.to_string(), in_port_id.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("pw-link の実行に失敗しました: {e}"))?;

    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        // すでに同一リンクが存在する場合は成功とみなす
        if stderr.to_ascii_lowercase().contains("file exists") {
            return Ok(());
        }
        Err(format!("pw-link 接続失敗: {}", stderr.trim()))
    }
}

/// `pw-link -d` で 2 つのポート ID 間のリンクを解除する
fn pw_link_disconnect(out_port_id: u64, in_port_id: u64) {
    let Some(pw_link) = resolve_pw_command("pw-link") else {
        return;
    };
    let _ = Command::new(pw_link)
        .args(["-d", &out_port_id.to_string(), &in_port_id.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// 保持しているリンク一覧をすべて解除してクリアする
fn disconnect_all_links(active_links: &Arc<Mutex<Vec<(u64, u64)>>>) {
    let pairs = if let Ok(mut locked) = active_links.lock() {
        std::mem::take(&mut *locked)
    } else {
        Vec::new()
    };
    for (out_id, in_id) in pairs {
        pw_link_disconnect(out_id, in_id);
    }
}

/// `pw-cat` 出力ポートを出現するまで待機して取得する
fn wait_for_broadcast_ports(
    expected_pid: u32,
    running: &Arc<AtomicBool>,
) -> Result<Vec<PwPortInfo>, String> {
    let deadline = Instant::now() + Duration::from_secs(3);
    while running.load(Ordering::SeqCst) && Instant::now() < deadline {
        if let Ok(json) = run_pw_dump()
            && let Ok(ports) =
                find_broadcast_output_ports(&json, BROADCAST_NODE_NAME, Some(expected_pid))
            && !ports.is_empty()
        {
            return Ok(ports);
        }
        thread::sleep(Duration::from_millis(100));
    }
    Err("PipeWire の放送出力ノードが時間内に生成されませんでした。".to_string())
}

/// 出力ポート群とターゲット入力ノードをリンクし、接続したペアを記録する
fn link_to_target(
    out_ports: &[PwPortInfo],
    target: &PwInputNode,
    active_links: &Arc<Mutex<Vec<(u64, u64)>>>,
    mono_attenuation: &Arc<AtomicBool>,
) -> Result<(), String> {
    let (pairs, needs_atten) = compute_link_pairs(out_ports, &target.ports);
    if pairs.is_empty() {
        return Err("接続可能な入力ポートが見つかりませんでした。".to_string());
    }

    let mut created = Vec::new();
    for (out_id, in_id) in pairs {
        if let Err(err) = pw_link_connect(out_id, in_id) {
            for (c_out, c_in) in created {
                pw_link_disconnect(c_out, c_in);
            }
            return Err(err);
        }
        created.push((out_id, in_id));
    }

    mono_attenuation.store(needs_atten, Ordering::SeqCst);
    if let Ok(mut locked) = active_links.lock() {
        *locked = created;
    }
    Ok(())
}

/// 現在稼働中かどうかを返す
pub fn is_active() -> bool {
    SESSION
        .lock()
        .ok()
        .and_then(|s| s.as_ref().map(|sess| sess.running.load(Ordering::SeqCst)))
        .unwrap_or(false)
}

/// 48kHz ステレオ PCM (i16) を放送キューへ差し替え投入する
pub fn replace_pcm_queue(samples: &[i16]) {
    if !is_active() {
        return;
    }
    if let Ok(mut queue) = BROADCAST_PCM_QUEUE.lock() {
        queue.clear();
        queue.extend(samples.iter().copied());
    }
}

/// 48kHz ステレオ PCM (i16) を放送キュー末尾へ追記投入する
pub fn append_pcm_queue(samples: &[i16]) {
    if samples.is_empty() || !is_active() {
        return;
    }
    if let Ok(mut queue) = BROADCAST_PCM_QUEUE.lock() {
        queue.extend(samples.iter().copied());
    }
}

/// 放送 PCM キューを空にする
pub fn clear_pcm_queue() {
    if let Ok(mut queue) = BROADCAST_PCM_QUEUE.lock() {
        queue.clear();
    }
}

/// `PipeWire` 上のマイク入力ストリームノード一覧を取得する
pub fn list_targets() -> Vec<MicInjectDeviceOption> {
    if !is_pipewire_cli_available() {
        return Vec::new();
    }
    let Ok(json) = run_pw_dump() else {
        return Vec::new();
    };
    let Ok(nodes) = parse_input_nodes(&json) else {
        return Vec::new();
    };

    nodes
        .into_iter()
        .filter(|n| !n.ports.is_empty())
        .map(|n| {
            let id = n.stable_target_id();
            let is_recommended = n.is_recommended();
            let detail = format!("{}ch / {}", n.ports.len(), n.node_name);
            MicInjectDeviceOption {
                id,
                is_recommended,
                name: n.display_name,
                is_default: false,
                detail,
            }
        })
        .collect()
}

/// 現在のステータスを取得する
pub fn get_status() -> MicInjectStatus {
    let pipewire_available = is_pipewire_cli_available();
    let ffmpeg_available = resolve_ffmpeg_path().is_some();

    if let Ok(session) = SESSION.lock()
        && let Some(sess) = session.as_ref()
    {
        let is_active = sess.running.load(Ordering::SeqCst);
        let is_connected = is_active && sess.connected.load(Ordering::SeqCst);
        let connected_target_name = sess
            .connected_target_name
            .lock()
            .map_or_default(|v| v.clone());
        let last_error = sess.last_error.lock().map_or_default(|v| v.clone());

        return MicInjectStatus {
            platform: "linux".to_string(),
            is_active,
            is_connected,
            connected_target_name,
            vb_cable_detected: false,
            vb_cable_device_name: String::new(),
            pipewire_available,
            ffmpeg_available,
            last_error,
        };
    }

    MicInjectStatus {
        platform: "linux".to_string(),
        is_active: false,
        is_connected: false,
        connected_target_name: String::new(),
        vb_cable_detected: false,
        vb_cable_device_name: String::new(),
        pipewire_available,
        ffmpeg_available,
        last_error: String::new(),
    }
}

/// `PipeWire` 直接リンクによるマイク割り込み放送を開始する
pub fn start(config: MicInjectStartConfig) -> Result<MicInjectStatus, String> {
    if !is_pipewire_cli_available() {
        return Err(
            "PipeWire CLI (pw-cat / pw-dump / pw-link) が見つかりません。pipewire-utils 等が導入されているか確認してください。"
                .to_string(),
        );
    }

    stop();
    clear_pcm_queue();

    // 独立した放送音声出力ノードとして pw-cat を起動（デフォルトスピーカーへは自動接続しない）
    let pw_cat = resolve_pw_command("pw-cat")
        .ok_or_else(|| "pw-cat が安全な絶対パスで見つかりませんでした".to_string())?;
    let mut cmd = Command::new(pw_cat);
    cmd.env("PIPEWIRE_AUTOCONNECT", "false")
        .args([
            "--playback",
            "--raw",
            "--rate=48000",
            "--channels=2",
            "--format=s16",
            "-P",
            "node.name=machirun-driver-broadcast media.name=Machirun-Broadcast node.autoconnect=false",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("pw-cat の起動に失敗しました: {e}"))?;
    let child_pid = child.id();
    let Some(mut pipe_in) = child.stdin.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Err("pw-cat の標準入力を取得できませんでした。".to_string());
    };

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
                            guard.push_str(&line);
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

    let running = Arc::new(AtomicBool::new(true));
    let connected = Arc::new(AtomicBool::new(false));
    let mono_attenuation = Arc::new(AtomicBool::new(false));
    let connected_target_name = Arc::new(Mutex::new(String::new()));
    let last_error = Arc::new(Mutex::new(String::new()));
    let active_links: Arc<Mutex<Vec<(u64, u64)>>> = Arc::new(Mutex::new(Vec::new()));
    let child_arc = Arc::new(Mutex::new(Some(child)));

    // 1. PCM 送出スレッド (48kHz Stereo s16le @ 20ms チャンク、待機中は無音でノードを維持)
    let feed_running = running.clone();
    let feed_mono_atten = mono_attenuation.clone();
    thread::spawn(move || {
        let chunk_interval = Duration::from_millis(AUDIO_CHUNK_MS);
        let mut next_tick = Instant::now();
        let mut byte_buf = vec![0u8; AUDIO_CHUNK_SAMPLES * 2];

        while feed_running.load(Ordering::SeqCst) {
            byte_buf.fill(0);
            let gain = broadcast_volume()
                * if feed_mono_atten.load(Ordering::Relaxed) {
                    0.5
                } else {
                    1.0
                };

            if let Ok(mut queue) = BROADCAST_PCM_QUEUE.lock() {
                for i in 0..AUDIO_CHUNK_SAMPLES {
                    if let Some(sample) = queue.pop_front() {
                        let scaled = (sample as f32 * gain).clamp(-32768.0, 32767.0) as i16;
                        let le = scaled.to_le_bytes();
                        byte_buf[i * 2] = le[0];
                        byte_buf[i * 2 + 1] = le[1];
                    } else {
                        break;
                    }
                }
            }

            if pipe_in.write_all(&byte_buf).is_err() {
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

    // 2. 自ノードの出力ポートがグラフに出現するまで待機
    let out_ports = match wait_for_broadcast_ports(child_pid, &running) {
        Ok(ports) => ports,
        Err(err) => {
            running.store(false, Ordering::SeqCst);
            if let Ok(mut guard) = child_arc.lock()
                && let Some(mut c) = guard.take()
            {
                let _ = c.kill();
                let _ = c.wait();
            }
            return Err(err);
        }
    };

    // 3. 初回リンク試行（VRChat 未起動でもエラーにせず待機モードで開始）
    let mut initial_target_node_id: Option<u64> = None;
    if let Ok(json) = run_pw_dump()
        && let Ok(nodes) = parse_input_nodes(&json)
        && let Some(target) = select_target_node(&nodes, &config.target_id)
        && link_to_target(&out_ports, target, &active_links, &mono_attenuation).is_ok()
    {
        connected.store(true, Ordering::SeqCst);
        initial_target_node_id = Some(target.id);
        if let Ok(mut name) = connected_target_name.lock() {
            name.clone_from(&target.display_name);
        }
    }

    // 4. PipeWire ノード監視＆自動再リンクスレッド
    let watch_running = running.clone();
    let watch_connected = connected.clone();
    let watch_mono_atten = mono_attenuation.clone();
    let watch_target_name = connected_target_name.clone();
    let watch_error = last_error.clone();
    let watch_links = active_links.clone();
    let watch_child = child_arc.clone();
    let watch_stderr = stderr_tail.clone();
    let desired_target_id = config.target_id.clone();

    thread::spawn(move || {
        let mut linked_node_id = initial_target_node_id;

        while watch_running.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_secs(2));
            if !watch_running.load(Ordering::SeqCst) {
                break;
            }

            // 子プロセス生存確認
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
                                    err_msg = format!(
                                        "pw-cat が終了しました (code: {:?})",
                                        status.code()
                                    );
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
                watch_connected.store(false, Ordering::SeqCst);
                disconnect_all_links(&watch_links);
                if was_running
                    && !err_msg.trim().is_empty()
                    && let Ok(mut err) = watch_error.lock()
                {
                    *err = err_msg.trim().to_string();
                }
                break;
            }

            // 接続先ノードの生存・出現チェック
            let Ok(json) = run_pw_dump() else {
                continue;
            };
            let Ok(nodes) = parse_input_nodes(&json) else {
                continue;
            };

            let still_alive = linked_node_id
                .is_some_and(|id| nodes.iter().any(|n| n.id == id && !n.ports.is_empty()));

            if !still_alive {
                if linked_node_id.is_some() {
                    disconnect_all_links(&watch_links);
                    linked_node_id = None;
                    watch_connected.store(false, Ordering::SeqCst);
                    if let Ok(mut name) = watch_target_name.lock() {
                        name.clear();
                    }
                }

                if let Some(target) = select_target_node(&nodes, &desired_target_id)
                    && let Ok(current_out_ports) =
                        find_broadcast_output_ports(&json, BROADCAST_NODE_NAME, Some(child_pid))
                    && !current_out_ports.is_empty()
                    && link_to_target(&current_out_ports, target, &watch_links, &watch_mono_atten)
                        .is_ok()
                {
                    linked_node_id = Some(target.id);
                    watch_connected.store(true, Ordering::SeqCst);
                    if let Ok(mut name) = watch_target_name.lock() {
                        name.clone_from(&target.display_name);
                    }
                }
            }
        }
    });

    if let Ok(mut session) = SESSION.lock() {
        *session = Some(LinuxMicSession {
            running,
            connected,
            connected_target_name,
            last_error,
            active_links,
            child: child_arc,
        });
    }

    Ok(get_status())
}

/// `PipeWire` 直接リンクを確実に解除し、`pw-cat` 子プロセスを終了する
pub fn stop() -> MicInjectStatus {
    if let Ok(mut session) = SESSION.lock()
        && let Some(sess) = session.take()
    {
        sess.running.store(false, Ordering::SeqCst);
        sess.connected.store(false, Ordering::SeqCst);
        disconnect_all_links(&sess.active_links);
        if let Ok(mut child_opt) = sess.child.lock()
            && let Some(mut child) = child_opt.take()
        {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    clear_pcm_queue();
    get_status()
}
