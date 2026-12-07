import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI } from "./lcdSync";
import type { StreamSettings, StreamStatus } from "./types";

/** 配信設定を永続化する localStorage キー */
const STREAM_SETTINGS_STORAGE_KEY = "machirun_stream_settings";

/** 既定のTopazChat RTMPプッシュ先ベースURL */
const DEFAULT_RTMP_BASE_URL = "rtmp://topaz.chat/live";

/** 既定のTopazChat VRChat視聴用ベースURL */
const DEFAULT_WATCH_BASE_URL = "rtspt://topaz.chat/live";

/**
 * FFmpegによる直接RTMP配信の設定管理およびRust連携を担うサービスクラス
 */
export class StreamService {
  /**
   * ランダムなストリームキーを生成する
   * @returns 生成されたストリームキー文字列
   */
  static generateStreamKey(): string {
    return `machirun_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }

  /**
   * 保存済みの配信設定を取得する（初回時はランダムキーを自動生成して保存）
   * @returns 配信設定オブジェクト
   */
  static loadSettings(): StreamSettings {
    try {
      const raw = localStorage.getItem(STREAM_SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StreamSettings>;
        const settings: StreamSettings = {
          rtmpBaseUrl: parsed.rtmpBaseUrl || DEFAULT_RTMP_BASE_URL,
          watchBaseUrl: parsed.watchBaseUrl || DEFAULT_WATCH_BASE_URL,
          streamKey: parsed.streamKey || StreamService.generateStreamKey(),
        };
        return settings;
      }
    } catch {
      // パース失敗時は初期値を再生成
    }

    const initial: StreamSettings = {
      rtmpBaseUrl: DEFAULT_RTMP_BASE_URL,
      watchBaseUrl: DEFAULT_WATCH_BASE_URL,
      streamKey: StreamService.generateStreamKey(),
    };
    StreamService.saveSettings(initial);
    return initial;
  }

  /**
   * 配信設定を localStorage へ保存する
   * @param settings 保存する配信設定
   */
  static saveSettings(settings: StreamSettings): void {
    localStorage.setItem(STREAM_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  }

  /**
   * 配信先RTMPフルURLを組み立てる
   * @param settings 配信設定
   * @returns RTMPフルURL
   */
  static buildRtmpUrl(settings: StreamSettings): string {
    const base = settings.rtmpBaseUrl.replace(/\/+$/, "");
    const key = settings.streamKey.trim();
    return key ? `${base}/${key}` : base;
  }

  /**
   * VRChat動画プレイヤーへ貼り付ける視聴用URLを組み立てる
   * @param settings 配信設定
   * @returns 視聴用フルURL
   */
  static buildWatchUrl(settings: StreamSettings): string {
    const base = settings.watchBaseUrl.replace(/\/+$/, "");
    const key = settings.streamKey.trim();
    return key ? `${base}/${key}` : base;
  }

  /**
   * 現在の配信ステータスをRust側から取得する
   * @returns 配信ステータス
   */
  static async getStatus(): Promise<StreamStatus> {
    if (!IS_TAURI) {
      return {
        isStreaming: false,
        rtmpUrl: "",
        lastError: "",
        ffmpegAvailable: false,
      };
    }
    return invoke<StreamStatus>("get_stream_status");
  }

  /**
   * RTMP直接配信を開始する
   * @param settings 配信設定
   * @returns 開始後の配信ステータス
   */
  static async start(settings: StreamSettings): Promise<StreamStatus> {
    if (!IS_TAURI) {
      throw new Error("RTMP直接配信はデスクトップアプリ版でのみ利用できます");
    }
    const rtmpUrl = StreamService.buildRtmpUrl(settings);
    return invoke<StreamStatus>("start_rtmp_stream", { rtmpUrl });
  }

  /**
   * 実行中のRTMP直接配信を停止する
   * @returns 停止後の配信ステータス
   */
  static async stop(): Promise<StreamStatus> {
    if (!IS_TAURI) {
      throw new Error("RTMP直接配信はデスクトップアプリ版でのみ利用できます");
    }
    return invoke<StreamStatus>("stop_rtmp_stream");
  }

  /**
   * RTMP配信およびマイク割り込み双方の放送音声キューと進行中デコードを一括停止・クリアする
   */
  static async clearAudio(): Promise<void> {
    if (!IS_TAURI) return;
    await invoke("clear_broadcast_audio");
  }
}
