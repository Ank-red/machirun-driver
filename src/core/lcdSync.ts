import { invoke } from "@tauri-apps/api/core";
import { clonePlainObject } from "./preset";
import type { LcdSyncPayload } from "./types";

/** Tauriデスクトップ環境で動作しているかどうかの判定フラグ（BarHeader.svelte共用） */
export const IS_TAURI =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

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
 * Rust 側（RTMP 配信・マイク割り込み放送・VR 手首パネル）への LCD 状態と素材の同期を担うサービスクラス
 */
export class LcdSyncService {
  /** 直近で Rust 側へ登録済みの画像バイナリ参照キャッシュ（差分転送用） */
  private static syncedImages = new Map<string, Uint8Array>();

  /** 直近で Rust 側へ登録済みの音声バイナリ参照キャッシュ（差分転送用） */
  private static syncedAudios = new Map<string, Uint8Array>();

  /** Blob 登録と LCD 状態同期の順序を保証する単一直列キュー */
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
   * 指定キャッシュと現行バイナリマップの差分のみを Raw IPC で Rust 側へ同期する
   */
  private static async syncBlobMap(
    command: "register_image_blobs" | "register_audio_blobs",
    syncedCache: Map<string, Uint8Array>,
    currentBlobs: Record<string, Uint8Array>,
  ): Promise<void> {
    if (!IS_TAURI) return;

    const entries = Object.entries(currentBlobs);
    const keepNames = entries.map(([name]) => name);
    const currentKeySet = new Set(keepNames);

    let hasRemoval = false;
    for (const prevKey of syncedCache.keys()) {
      if (!currentKeySet.has(prevKey)) {
        hasRemoval = true;
        break;
      }
    }

    const upserts: [string, Uint8Array][] = [];
    for (const [name, bytes] of entries) {
      if (syncedCache.get(name) !== bytes) {
        upserts.push([name, bytes]);
      }
    }

    if (!hasRemoval && upserts.length === 0) {
      return;
    }

    const payload = packBlobSyncPayload(keepNames, upserts);
    try {
      await invoke(command, payload);
      syncedCache.clear();
      for (const [name, bytes] of entries) {
        syncedCache.set(name, bytes);
      }
    } catch (err) {
      syncedCache.clear();
      console.error(`Failed to invoke ${command}:`, err);
    }
  }

  /**
   * 画像バイナリ一式を Rust 側のキャッシュへ差分登録する（直列キュー経由）
   * @param imageBlobs ファイル名から AVIF バイナリへのマップ
   */
  static registerImageBlobs(
    imageBlobs: Record<string, Uint8Array>,
  ): Promise<void> {
    const snapshot = { ...imageBlobs };
    return LcdSyncService.enqueue(() =>
      LcdSyncService.syncBlobMap(
        "register_image_blobs",
        LcdSyncService.syncedImages,
        snapshot,
      ),
    );
  }

  /**
   * 音声バイナリ一式を Rust 側のキャッシュへ差分登録する（直列キュー経由）
   * @param audioBlobs ファイル名から Opus バイナリへのマップ
   */
  static registerAudioBlobs(
    audioBlobs: Record<string, Uint8Array>,
  ): Promise<void> {
    const snapshot = { ...audioBlobs };
    return LcdSyncService.enqueue(() =>
      LcdSyncService.syncBlobMap(
        "register_audio_blobs",
        LcdSyncService.syncedAudios,
        snapshot,
      ),
    );
  }

  /**
   * 画像・音声バイナリの差分登録を同一キューへ直列投入する
   * （直後の `syncState` より必ず先に Rust 側キャッシュへ反映させる）
   */
  static enqueueAssets(
    imageBlobs: Record<string, Uint8Array>,
    audioBlobs: Record<string, Uint8Array>,
  ): Promise<void> {
    const imageSnapshot = { ...imageBlobs };
    const audioSnapshot = { ...audioBlobs };
    return LcdSyncService.enqueue(async () => {
      await LcdSyncService.syncBlobMap(
        "register_image_blobs",
        LcdSyncService.syncedImages,
        imageSnapshot,
      );
      await LcdSyncService.syncBlobMap(
        "register_audio_blobs",
        LcdSyncService.syncedAudios,
        audioSnapshot,
      );
    });
  }

  /**
   * 現在のプリセット構造と LCD 表示状態を Rust 側へ直列同期する
   * @param payload 同期する LCD 状態ペイロード
   */
  static syncState(payload: LcdSyncPayload): Promise<void> {
    if (!IS_TAURI) return Promise.resolve();
    const state = {
      preset: payload.preset ? clonePlainObject(payload.preset) : null,
      group_no: String(payload.groupNo),
      slide_idx: Number(payload.slideIdx),
      layer_indices: clonePlainObject(payload.layerIndices),
      playing_audio_files: payload.playingAudioFiles ?? [],
      audio_nonce: payload.audioNonce ?? 0,
    };

    return LcdSyncService.enqueue(async () => {
      try {
        await invoke("sync_lcd_to_rust", { state });
      } catch (err) {
        console.error("Failed to sync LCD state:", err);
      }
    });
  }

  /**
   * フロントエンド側の送信済みキャッシュ記録をクリアする（テスト・再同期用）
   */
  static resetSyncCache(): void {
    LcdSyncService.syncedImages.clear();
    LcdSyncService.syncedAudios.clear();
  }
}
