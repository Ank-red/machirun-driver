/** Rust 側への LCD RGBA フレーム送出および放送音声差分同期サービス */
import { invoke } from "@tauri-apps/api/core";
import { LCD_FRAME_BYTE_LEN } from "./lcdRenderer.ts";
import { IS_TAURI } from "./platform.ts";
import type { AudioDispatchPayload } from "./types.ts";

/** ブラウザ間・PassengerApp連携用のBroadcastChannel名（将来拡張用） */
export const LCD_BROADCAST_CHANNEL_NAME = "machirun_lcd_sync";

/** ブラウザ間同期用のBroadcastChannelインスタンス */
export const lcdChannel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel(LCD_BROADCAST_CHANNEL_NAME)
    : null;

const UTF8_ENCODER = new TextEncoder();

/**
 * Blob 差分同期用の Raw IPC バイナリペイロードを構築する
 * 形式（Little-Endian）:
 *   `[keepCount: u32][keepNameLen: u32, keepNameUtf8]...`
 *   `[upsertCount: u32][nameLen: u32, nameUtf8, dataLen: u32, dataBytes]...`
 * @param keepNames Rust 側キャッシュに残すファイル名一覧
 * @param upserts 新規登録または更新する `[ファイル名, バイナリ]` の配列
 * @returns Tauri Raw IPC でそのまま送信できる `Uint8Array`
 */
export function packBlobSyncPayload(
  keepNames: string[],
  upserts: [string, Uint8Array][],
): Uint8Array {
  const encodedKeeps = keepNames.map((name) => UTF8_ENCODER.encode(name));
  const encodedUpserts = upserts.map(([name, data]) => ({
    name: UTF8_ENCODER.encode(name),
    data,
  }));

  let totalBytes = 4 + 4;
  for (const nameBytes of encodedKeeps) {
    totalBytes += 4 + nameBytes.byteLength;
  }
  for (const entry of encodedUpserts) {
    totalBytes += 4 + entry.name.byteLength + 4 + entry.data.byteLength;
  }

  const buffer = new Uint8Array(totalBytes);
  const view = new DataView(buffer.buffer);
  let offset = 0;

  view.setUint32(offset, encodedKeeps.length, true);
  offset += 4;
  for (const nameBytes of encodedKeeps) {
    view.setUint32(offset, nameBytes.byteLength, true);
    offset += 4;
    buffer.set(nameBytes, offset);
    offset += nameBytes.byteLength;
  }

  view.setUint32(offset, encodedUpserts.length, true);
  offset += 4;
  for (const entry of encodedUpserts) {
    view.setUint32(offset, entry.name.byteLength, true);
    offset += 4;
    buffer.set(entry.name, offset);
    offset += entry.name.byteLength;
    view.setUint32(offset, entry.data.byteLength, true);
    offset += 4;
    buffer.set(entry.data, offset);
    offset += entry.data.byteLength;
  }

  return buffer;
}

/**
 * Rust 側（RTMP 配信・マイク割り込み放送）への RGBA フレーム送出および音声同期を担うサービスクラス
 */
export class LcdSyncService {
  /** 直近で Rust 側へ登録済みの音声バイナリ参照キャッシュ（差分転送用） */
  private static syncedAudios = new Map<string, Uint8Array>();

  /** 直近で Rust 側へ送出した描画状態キー（イベント駆動差分同期用） */
  private static lastPushedFrameKey = "";

  /** 音声登録・フレーム送出・音声トリガーの順序を保証する単一直列キュー */
  private static syncQueue: Promise<void> = Promise.resolve();

  /**
   * 同期タスクを単一キューへ直列投入する（前段エラーでも後続を詰まらせない）
   */
  private static enqueue(task: () => Promise<void>): Promise<void> {
    const next = LcdSyncService.syncQueue.then(task, task);
    LcdSyncService.syncQueue = next;
    return next;
  }

  /**
   * 音声バイナリ一式を Rust 側のキャッシュへ差分登録する（直列キュー経由）
   * @param audioBlobs ファイル名から Opus バイナリへのマップ
   */
  static registerAudioBlobs(
    audioBlobs: Record<string, Uint8Array>,
  ): Promise<void> {
    if (!IS_TAURI) return Promise.resolve();
    const snapshot = { ...audioBlobs };

    return LcdSyncService.enqueue(async () => {
      const entries = Object.entries(snapshot);
      const keepNames = entries.map(([name]) => name);
      const currentKeySet = new Set(keepNames);

      let hasRemoval = false;
      for (const prevKey of LcdSyncService.syncedAudios.keys()) {
        if (!currentKeySet.has(prevKey)) {
          hasRemoval = true;
          break;
        }
      }

      const upserts: [string, Uint8Array][] = [];
      for (const [name, bytes] of entries) {
        if (LcdSyncService.syncedAudios.get(name) !== bytes) {
          upserts.push([name, bytes]);
        }
      }

      if (!hasRemoval && upserts.length === 0) {
        return;
      }

      const payload = packBlobSyncPayload(keepNames, upserts);
      try {
        await invoke("register_audio_blobs", payload);
        LcdSyncService.syncedAudios.clear();
        for (const [name, bytes] of entries) {
          LcdSyncService.syncedAudios.set(name, bytes);
        }
      } catch (err) {
        LcdSyncService.syncedAudios.clear();
        console.error("Failed to invoke register_audio_blobs:", err);
      }
    });
  }

  /**
   * 描画状態キーが前回送出分から変化した場合のみ、
   * 1280×720 RGBA 生バイト列（3,686,400 bytes）を Raw IPC (`push_lcd_frame`) で Rust 側へ送出する
   * @param renderKey 解決済みの描画状態キー
   * @param produceRgbaBytes キー変化時のみ呼び出される RGBA ラスタライズ関数
   * @param force 配信開始直前など、同一キーでも強制再送したい場合は true
   */
  static pushFrameIfChanged(
    renderKey: string,
    produceRgbaBytes: () => Uint8Array,
    force: boolean = false,
  ): Promise<void> {
    if (!IS_TAURI) return Promise.resolve();
    if (!force && renderKey === LcdSyncService.lastPushedFrameKey) {
      return Promise.resolve();
    }

    const rgba = produceRgbaBytes();
    if (rgba.byteLength !== LCD_FRAME_BYTE_LEN) {
      console.error(
        `Invalid LCD frame size: expected ${LCD_FRAME_BYTE_LEN}, got ${rgba.byteLength}`,
      );
      return Promise.resolve();
    }

    LcdSyncService.lastPushedFrameKey = renderKey;
    // コピーして非同期送信中の元バッファ上書きを防止
    const payload = new Uint8Array(rgba.byteLength);
    payload.set(rgba);

    return LcdSyncService.enqueue(async () => {
      try {
        await invoke("push_lcd_frame", payload);
      } catch (err) {
        LcdSyncService.lastPushedFrameKey = "";
        console.error("Failed to invoke push_lcd_frame:", err);
      }
    });
  }

  /**
   * 放送音声トリガーを Rust 側（RTMP 配信・マイク割り込み共通 PCM 供給）へ送出する
   * @param payload 再生音声ファイル名配列と単調増加ノンス
   */
  static dispatchBroadcastAudio(payload: AudioDispatchPayload): Promise<void> {
    if (!IS_TAURI) return Promise.resolve();
    const cleanPayload: AudioDispatchPayload = {
      playingAudioFiles: [...payload.playingAudioFiles],
      audioNonce: Number(payload.audioNonce) || 0,
    };
    return LcdSyncService.enqueue(async () => {
      try {
        await invoke("dispatch_broadcast_audio", { payload: cleanPayload });
      } catch (err) {
        console.error("Failed to invoke dispatch_broadcast_audio:", err);
      }
    });
  }

  /**
   * RTMP 配信およびマイク割り込み双方の放送音声キューと進行中デコードを一括停止・クリアする（直列キュー経由）
   */
  static clearBroadcastAudio(): Promise<void> {
    if (!IS_TAURI) return Promise.resolve();
    return LcdSyncService.enqueue(async () => {
      try {
        await invoke("clear_broadcast_audio");
      } catch (err) {
        console.error("Failed to invoke clear_broadcast_audio:", err);
      }
    });
  }

  /**
   * フロントエンド側の送信済みキャッシュ記録をクリアする（テスト・再同期用）
   */
  static resetSyncCache(): void {
    LcdSyncService.syncedAudios.clear();
    LcdSyncService.lastPushedFrameKey = "";
  }
}
