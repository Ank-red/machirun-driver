/** FFmpeg による直接 RTMP 配信の設定管理および Rust 連携サービス */
import { invoke } from "@tauri-apps/api/core";
import { LcdSyncService } from "./lcdSync.ts";
import { IS_TAURI, readStorageJson, writeStorageJson } from "./platform.ts";
import type { StreamSettings, StreamStatus } from "./typesRuntime.ts";

/** 配信設定を永続化する localStorage キー */
const STREAM_SETTINGS_STORAGE_KEY = "machirun_stream_settings";

/** 既定のTopazChat RTMPプッシュ先ベースURL */
const DEFAULT_RTMP_BASE_URL = "rtmp://topaz.chat/live";

/** 既定のTopazChat VRChat視聴用ベースURL */
const DEFAULT_WATCH_BASE_URL = "rtspt://topaz.chat/live";

/** 配信音声の既定音量倍率 (100%) */
export const DEFAULT_STREAM_AUDIO_VOLUME = 1.0;

/** 配信音声の最大音量倍率 (300%) */
export const MAX_STREAM_AUDIO_VOLUME = 3.0;

/** 配信音声の音量倍率を安全な範囲 (0.0〜3.0) へ正規化する */
function normalizeStreamAudioVolume(volume: unknown): number {
  if (typeof volume === "number" && Number.isFinite(volume)) {
    return Math.min(MAX_STREAM_AUDIO_VOLUME, Math.max(0, volume));
  }
  return DEFAULT_STREAM_AUDIO_VOLUME;
}

/** ランダムなストリームキーを生成する */
function generateStreamKey(): string {
  return `machirun_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

/** 配信設定を localStorage へ保存する */
function saveStreamSettings(settings: StreamSettings): void {
  writeStorageJson(STREAM_SETTINGS_STORAGE_KEY, {
    ...settings,
    audioVolume: normalizeStreamAudioVolume(settings.audioVolume),
  });
}

/** 配信先 RTMP フル URL を組み立てる */
function buildStreamRtmpUrl(settings: StreamSettings): string {
  const base = settings.rtmpBaseUrl.trim().replace(/\/+$/, "");
  const key = settings.streamKey.trim().replace(/^\/+/, "");
  return key ? `${base}/${key}` : base;
}

/** FFmpeg による直接 RTMP 配信の設定管理および Rust 連携を担うサービス */
export const StreamService = {
  /**
   * ランダムなストリームキーを生成する
   *
   * @returns 生成されたストリームキー文字列
   */
  generateStreamKey,

  /**
   * 配信音声の音量倍率を安全な範囲 (0.0〜3.0) へ正規化する
   *
   * @param volume 入力音量倍率
   * @returns 正規化済み音量倍率
   */
  normalizeAudioVolume: normalizeStreamAudioVolume,

  /**
   * 保存済みの配信設定を取得する（初回時はランダムキーを自動生成して保存）
   *
   * @returns 配信設定オブジェクト
   */
  loadSettings(): StreamSettings {
    const parsed = readStorageJson(
      STREAM_SETTINGS_STORAGE_KEY,
    ) as Partial<StreamSettings> | null;
    if (parsed && typeof parsed === "object") {
      return {
        rtmpBaseUrl: parsed.rtmpBaseUrl || DEFAULT_RTMP_BASE_URL,
        watchBaseUrl: parsed.watchBaseUrl || DEFAULT_WATCH_BASE_URL,
        streamKey: parsed.streamKey || generateStreamKey(),
        audioVolume: normalizeStreamAudioVolume(parsed.audioVolume),
      };
    }

    const initial: StreamSettings = {
      rtmpBaseUrl: DEFAULT_RTMP_BASE_URL,
      watchBaseUrl: DEFAULT_WATCH_BASE_URL,
      streamKey: generateStreamKey(),
      audioVolume: DEFAULT_STREAM_AUDIO_VOLUME,
    };
    saveStreamSettings(initial);
    return initial;
  },

  /**
   * 配信設定を localStorage へ保存する
   *
   * @param settings 保存する配信設定
   */
  saveSettings: saveStreamSettings,

  /**
   * 配信先RTMPフルURLを組み立てる
   *
   * @param settings 配信設定
   * @returns RTMPフルURL
   */
  buildRtmpUrl: buildStreamRtmpUrl,

  /**
   * VRChat動画プレイヤーへ貼り付ける視聴用URLを組み立てる
   *
   * @param settings 配信設定
   * @returns 視聴用フルURL
   */
  buildWatchUrl(settings: StreamSettings): string {
    const base = settings.watchBaseUrl.replace(/\/+$/, "");
    const key = settings.streamKey.trim();
    return key ? `${base}/${key}` : base;
  },

  /**
   * 現在の配信ステータスをRust側から取得する
   *
   * @returns 配信ステータス
   */
  async getStatus(): Promise<StreamStatus> {
    if (!IS_TAURI) {
      return {
        isStreaming: false,
        rtmpUrl: "",
        lastError: "",
        ffmpegAvailable: false,
      };
    }
    return invoke<StreamStatus>("get_stream_status");
  },

  /**
   * RTMP直接配信を開始する
   *
   * @param settings 配信設定
   * @returns 開始後の配信ステータス
   */
  async start(settings: StreamSettings): Promise<StreamStatus> {
    if (!IS_TAURI) {
      throw new Error("RTMP直接配信はデスクトップアプリ版でのみ利用できます");
    }
    const rtmpUrl = buildStreamRtmpUrl(settings);
    const audioVolume = normalizeStreamAudioVolume(settings.audioVolume);
    return invoke<StreamStatus>("start_rtmp_stream", { rtmpUrl, audioVolume });
  },

  /**
   * 配信音声の音量倍率をリアルタイムに Rust 側へ反映する
   *
   * @param audioVolume 配信音声の音量倍率 (0.0〜3.0)
   */
  async setVolume(audioVolume: number): Promise<void> {
    if (!IS_TAURI) return;
    await invoke("set_stream_volume", {
      audioVolume: normalizeStreamAudioVolume(audioVolume),
    });
  },

  /**
   * 実行中のRTMP直接配信を停止する
   *
   * @returns 停止後の配信ステータス
   */
  async stop(): Promise<StreamStatus> {
    if (!IS_TAURI) {
      throw new Error("RTMP直接配信はデスクトップアプリ版でのみ利用できます");
    }
    return invoke<StreamStatus>("stop_rtmp_stream");
  },

  /** RTMP配信およびマイク割り込み双方の放送音声キューと進行中デコードを一括停止・クリアする */
  clearAudio(): Promise<void> {
    return LcdSyncService.clearBroadcastAudio();
  },
} as const;
