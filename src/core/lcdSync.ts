import { invoke } from "@tauri-apps/api/core";
import { clonePlainObject } from "./preset";
import type { LcdHttpServerStatus, LcdSyncPayload } from "./types";

/** Tauriデスクトップ環境で動作しているかどうかの判定フラグ（Header.svelte共用） */
export const IS_TAURI =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** OBS 向けローカル HTTP サーバー稼働状態通知イベント名 */
export const EVENT_LCD_SERVER_STATUS = "machirun://lcd-server-status";

/** ブラウザ間・PassengerApp連携用のBroadcastChannel名（将来拡張用） */
export const LCD_BROADCAST_CHANNEL_NAME = "machirun_lcd_sync";

/** ブラウザ間同期用のBroadcastChannelインスタンス */
export const lcdChannel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel(LCD_BROADCAST_CHANNEL_NAME)
    : null;

/**
 * Rust側ローカルHTTPサーバー（OBSブラウザソース配信用）との同期を担うサービスクラス
 */
export class LcdSyncService {
  /**
   * 画像バイナリ一式をRust側のキャッシュへ登録する
   * @param imageBlobs ファイル名からAVIFバイナリへのマップ
   */
  static async registerImageBlobs(
    imageBlobs: Record<string, Uint8Array>,
  ): Promise<void> {
    if (!IS_TAURI) return;
    const blobs: Record<string, number[]> = {};
    for (const [name, bytes] of Object.entries(imageBlobs)) {
      blobs[name] = Array.from(bytes);
    }

    try {
      await invoke("register_image_blobs", { blobs });
    } catch (err) {
      console.error("Failed to register image blobs:", err);
    }
  }

  /**
   * 音声バイナリ一式をRust側のキャッシュへ登録する
   * @param audioBlobs ファイル名からOpusバイナリへのマップ
   */
  static async registerAudioBlobs(
    audioBlobs: Record<string, Uint8Array>,
  ): Promise<void> {
    if (!IS_TAURI) return;
    const blobs: Record<string, number[]> = {};
    for (const [name, bytes] of Object.entries(audioBlobs)) {
      blobs[name] = Array.from(bytes);
    }

    try {
      await invoke("register_audio_blobs", { blobs });
    } catch (err) {
      console.error("Failed to register audio blobs:", err);
    }
  }

  /**
   * 現在のプリセット構造とLCD表示状態をRust側のローカルHTTPサーバーへ同期する
   * @param payload 同期するLCD状態ペイロード
   */
  static async syncState(payload: LcdSyncPayload): Promise<void> {
    if (!IS_TAURI) return;
    try {
      await invoke("sync_lcd_to_rust", {
        state: {
          preset: payload.preset ? clonePlainObject(payload.preset) : null,
          group_no: String(payload.groupNo),
          slide_idx: Number(payload.slideIdx),
          layer_indices: clonePlainObject(payload.layerIndices),
          playing_audio_files: payload.playingAudioFiles ?? [],
          audio_nonce: payload.audioNonce ?? 0,
        },
      });
    } catch (err) {
      console.error("Failed to sync LCD state:", err);
    }
  }

  /**
   * OBS向けローカルHTTPサーバー（127.0.0.1:14280）の起動状態を取得する
   */
  static async getServerStatus(): Promise<LcdHttpServerStatus> {
    if (!IS_TAURI) {
      return {
        isRunning: false,
        bindAddress: "127.0.0.1:14280",
        lastError: null,
      };
    }
    try {
      return await invoke<LcdHttpServerStatus>("get_lcd_server_status");
    } catch (err) {
      return {
        isRunning: false,
        bindAddress: "127.0.0.1:14280",
        lastError: String(err),
      };
    }
  }
}
