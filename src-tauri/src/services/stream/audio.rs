//! `FFmpeg` 探索・RTMP URL マスク・音声デコード・LRU PCM キャッシュ補助。

use super::super::lcd_sync::{ASSET_REVISION, AUDIO_BLOBS_CACHE};
use super::super::process_path::{resolve_executable_in_path, verify_sidecar_executable};
use super::{STDERR_TAIL_LIMIT_BYTES, apply_no_window};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::{LazyLock, Mutex};
use std::thread;

const MAX_DECODED_AUDIO_CACHE_BYTES: usize = 32 * 1024 * 1024;
const MAX_DECODED_PCM_BYTES: usize = 64 * 1024 * 1024;

pub(super) struct DecodedAudioCache {
    revision: u64,
    max_bytes: usize,
    pub(super) total_bytes: usize,
    pub(super) order: VecDeque<String>,
    pub(super) entries: HashMap<String, Vec<i16>>,
}

impl DecodedAudioCache {
    pub(super) fn new(max_bytes: usize) -> Self {
        Self {
            revision: 0,
            max_bytes,
            total_bytes: 0,
            order: VecDeque::new(),
            entries: HashMap::new(),
        }
    }

    fn reset_if_revision_advanced(&mut self, rev: u64) {
        if rev > self.revision {
            self.revision = rev;
            self.total_bytes = 0;
            self.order.clear();
            self.entries.clear();
        }
    }

    pub(super) fn get(&mut self, rev: u64, key: &str) -> Option<Vec<i16>> {
        self.reset_if_revision_advanced(rev);
        if rev < self.revision {
            return None;
        }
        let samples = self.entries.get(key)?.clone();
        if let Some(pos) = self.order.iter().position(|k| k == key) {
            self.order.remove(pos);
        }
        self.order.push_back(key.to_string());
        Some(samples)
    }

    pub(super) fn insert(&mut self, rev: u64, key: String, samples: Vec<i16>) {
        self.reset_if_revision_advanced(rev);
        if rev < self.revision {
            return;
        }
        let entry_bytes = samples.len().saturating_mul(std::mem::size_of::<i16>());
        if entry_bytes == 0 || entry_bytes > self.max_bytes {
            return;
        }
        if let Some(prev) = self.entries.remove(&key) {
            self.total_bytes = self
                .total_bytes
                .saturating_sub(prev.len().saturating_mul(std::mem::size_of::<i16>()));
            if let Some(pos) = self.order.iter().position(|k| k == &key) {
                self.order.remove(pos);
            }
        }
        while self.total_bytes.saturating_add(entry_bytes) > self.max_bytes {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            if let Some(removed) = self.entries.remove(&oldest) {
                self.total_bytes = self
                    .total_bytes
                    .saturating_sub(removed.len().saturating_mul(std::mem::size_of::<i16>()));
            }
        }
        self.total_bytes = self.total_bytes.saturating_add(entry_bytes);
        self.order.push_back(key.clone());
        self.entries.insert(key, samples);
    }
}

pub(super) static DECODED_AUDIO_CACHE: LazyLock<Mutex<DecodedAudioCache>> =
    LazyLock::new(|| Mutex::new(DecodedAudioCache::new(MAX_DECODED_AUDIO_CACHE_BYTES)));
static CACHED_FFMPEG_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);

/// 同梱バイナリ優先で `FFmpeg` 実行パスを解決する
pub fn resolve_ffmpeg_path() -> Option<PathBuf> {
    if let Ok(cache) = CACHED_FFMPEG_PATH.lock()
        && let Some(cached) = cache.as_ref()
        && cached.is_absolute()
        && cached.is_file()
    {
        return Some(cached.clone());
    }
    let resolved = resolve_ffmpeg_path_uncached();
    if let Some(ref path) = resolved
        && let Ok(mut cache) = CACHED_FFMPEG_PATH.lock()
    {
        *cache = Some(path.clone());
    }
    resolved
}

fn resolve_ffmpeg_path_uncached() -> Option<PathBuf> {
    let exe_name = if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    if let Ok(exe_path) = std::env::current_exe()
        && let Some(dir) = exe_path.parent()
    {
        if let Some(verified) = verify_sidecar_executable(&dir.join(exe_name)) {
            return Some(verified);
        }
        if let Some(verified) = verify_sidecar_executable(&dir.join("binaries").join(exe_name)) {
            return Some(verified);
        }
    }
    let dev_bin_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
    if let Ok(entries) = fs::read_dir(dev_bin_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if let Some(name) = path.file_name().and_then(|n| n.to_str())
                && name.starts_with("ffmpeg")
                && (cfg!(target_os = "windows")
                    == Path::new(name)
                        .extension()
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe")))
                && let Some(verified) = verify_sidecar_executable(&path)
            {
                return Some(verified);
            }
        }
    }
    if let Some(candidate) = resolve_executable_in_path(exe_name) {
        let mut probe = Command::new(&candidate);
        probe
            .arg("-version")
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        apply_no_window(&mut probe);
        if probe.status().is_ok_and(|s| s.success()) {
            return Some(candidate);
        }
    }
    None
}

/// テキスト内に含まれる RTMP / RTMPS URL のストリームキー・クエリ・認証情報をマスクする
pub(crate) fn mask_rtmp_url(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0;
    while cursor < text.len() {
        let rest = &text[cursor..];
        let Some(rel_start) = find_rtmp_scheme_offset(rest) else {
            out.push_str(rest);
            break;
        };
        out.push_str(&rest[..rel_start]);
        let url_start = cursor + rel_start;
        let url_slice = &text[url_start..];
        let url_len = url_slice
            .find(|c: char| {
                c.is_whitespace()
                    || matches!(c, '\'' | '"' | ')' | ']' | '}' | ',' | ';' | '<' | '>')
            })
            .unwrap_or(url_slice.len());
        out.push_str(&mask_single_rtmp_url(&url_slice[..url_len]));
        cursor = url_start + url_len;
    }
    out
}

fn find_rtmp_scheme_offset(s: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    for i in 0..bytes.len() {
        if i + 7 <= bytes.len() && bytes[i..i + 7].eq_ignore_ascii_case(b"rtmp://") {
            return Some(i);
        }
        if i + 8 <= bytes.len() && bytes[i..i + 8].eq_ignore_ascii_case(b"rtmps://") {
            return Some(i);
        }
    }
    None
}

fn mask_single_rtmp_url(url: &str) -> String {
    let Some(scheme_sep) = url.find("://") else {
        return url.to_string();
    };
    let scheme = &url[..scheme_sep];
    let after_scheme = &url[scheme_sep + 3..];
    let path_or_query_start = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let raw_authority = &after_scheme[..path_or_query_start];
    let remainder = &after_scheme[path_or_query_start..];
    let host = match raw_authority.rsplit_once('@') {
        Some((_, h)) => h,
        None => raw_authority,
    };
    if remainder.is_empty() {
        return format!("{scheme}://{host}");
    }
    let path_only = remainder.split(['?', '#']).next().unwrap_or("");
    let segments: Vec<&str> = path_only.split('/').filter(|s| !s.is_empty()).collect();
    if segments.len() >= 2 {
        format!("{scheme}://{host}/{}/***", segments[0])
    } else if segments.len() == 1 {
        if remainder.contains('?') || remainder.contains('#') {
            format!("{scheme}://{host}/{}/***", segments[0])
        } else {
            format!("{scheme}://{host}/***")
        }
    } else {
        format!("{scheme}://{host}/***")
    }
}

/// 音声バイナリを `FFmpeg` (`pipe:0`) で 48kHz ステレオ PCM (i16) へデコードする
pub(crate) fn decode_audio_bytes_with_ffmpeg(
    ffmpeg: &Path,
    raw_bytes: Vec<u8>,
) -> Option<Vec<i16>> {
    decode_audio_bytes_with_ffmpeg_limited(ffmpeg, raw_bytes, MAX_DECODED_PCM_BYTES)
}

pub(super) fn decode_audio_bytes_with_ffmpeg_limited(
    ffmpeg: &Path,
    raw_bytes: Vec<u8>,
    max_pcm_bytes: usize,
) -> Option<Vec<i16>> {
    if raw_bytes.is_empty() || max_pcm_bytes == 0 {
        return None;
    }
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-hide_banner", "-loglevel", "error", "-i", "pipe:0"])
        .args(["-f", "s16le", "-ar", "48000", "-ac", "2", "pipe:1"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let mut child = cmd.spawn().ok()?;
    let (Some(mut stdin), Some(mut stdout)) = (child.stdin.take(), child.stdout.take()) else {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };
    let stderr = child.stderr.take();
    let writer_handle = thread::spawn(move || -> std::io::Result<()> {
        let result = match stdin.write_all(&raw_bytes) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == ErrorKind::BrokenPipe => Ok(()),
            Err(err) => Err(err),
        };
        drop(stdin);
        result
    });
    let stderr_handle = stderr.map(|mut err_pipe| {
        thread::spawn(move || {
            let mut tail = Vec::new();
            let mut buf = [0u8; 1024];
            while let Ok(n) = err_pipe.read(&mut buf) {
                if n == 0 {
                    break;
                }
                tail.extend_from_slice(&buf[..n]);
                if tail.len() > STDERR_TAIL_LIMIT_BYTES {
                    let cut = tail.len() - STDERR_TAIL_LIMIT_BYTES;
                    tail.drain(..cut);
                }
            }
            String::from_utf8_lossy(&tail).trim().to_string()
        })
    });

    let limit = (max_pcm_bytes as u64).saturating_add(1);
    let mut pcm_bytes = Vec::new();
    let read_result = (&mut stdout).take(limit).read_to_end(&mut pcm_bytes);
    let exceeded_limit = pcm_bytes.len() > max_pcm_bytes;
    drop(stdout);
    if read_result.is_err() || exceeded_limit {
        let _ = child.kill();
    }
    let status = child.wait().ok();
    let write_result = writer_handle.join();
    let stderr_msg = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if read_result.is_err() || exceeded_limit {
        if exceeded_limit {
            log::warn!(
                "FFmpeg 音声デコード出力が上限（{max_pcm_bytes} バイト）を超えたため中断しました"
            );
        }
        return None;
    }
    let status = status?;
    if !status.success() {
        if !stderr_msg.is_empty() {
            log::warn!("FFmpeg 音声デコードに失敗しました: {stderr_msg}");
        }
        return None;
    }
    if !matches!(write_result, Ok(Ok(()))) {
        return None;
    }

    let mut samples = Vec::with_capacity(pcm_bytes.len() / 2);
    for chunk in pcm_bytes.as_chunks::<2>().0 {
        samples.push(i16::from_le_bytes([chunk[0], chunk[1]]));
    }
    Some(samples)
}

/// Ogg Opus バイナリを `FFmpeg` で 48kHz ステレオ PCM (i16) へデコードする
pub(crate) fn decode_opus_to_pcm(file_name: &str) -> Option<Vec<i16>> {
    let current_rev = ASSET_REVISION.load(Ordering::SeqCst);
    if let Ok(mut cache) = DECODED_AUDIO_CACHE.lock()
        && let Some(hit) = cache.get(current_rev, file_name)
    {
        return Some(hit);
    }
    let (raw_bytes, snapshot_rev) = {
        let locked = AUDIO_BLOBS_CACHE.lock().ok()?;
        let rev = ASSET_REVISION.load(Ordering::SeqCst);
        (locked.get(file_name).cloned()?, rev)
    };
    let ffmpeg = resolve_ffmpeg_path()?;
    let samples = decode_audio_bytes_with_ffmpeg(&ffmpeg, raw_bytes)?;
    if !samples.is_empty()
        && let Ok(mut cache) = DECODED_AUDIO_CACHE.lock()
    {
        cache.insert(snapshot_rev, file_name.to_string(), samples.clone());
    }
    Some(samples)
}
