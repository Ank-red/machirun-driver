import { encode as encodeAvif } from "@jsquash/avif";
import { invoke } from "@tauri-apps/api/core";
import { strFromU8, strToU8, unzipSync, type Zippable, zipSync } from "fflate";
import { createOggEncoder } from "wasm-media-encoders";
import { IS_TAURI } from "./lcdSync";
import { PresetService } from "./preset";
import type {
  AudioAsset,
  ConvertedAssetResult,
  ImageAsset,
  LoadedArchive,
  RawFilePayload,
  RoutePreset,
  StartupLoadPayload,
} from "./types";

/** localStorage に保持する読み込み済みファイルパス一覧のキー */
const RECENT_PATHS_STORAGE_KEY = "machirun_recent_mchrn_paths";

/** localStorage に保持する最後に使用したディレクトリパスのキー */
const LAST_DIR_STORAGE_KEY = "machirun_last_directory";

/** ZIP/mchrn アーカイブの1エントリあたりの展開後最大サイズ (64 MiB) */
export const MAX_ZIP_ENTRY_SIZE_BYTES = 64 * 1024 * 1024;

/** ZIP/mchrn アーカイブ全体の展開後合計最大サイズ (512 MiB) */
export const MAX_ZIP_TOTAL_SIZE_BYTES = 512 * 1024 * 1024;

/** ZIP/mchrn アーカイブの最大エントリ数 */
export const MAX_ZIP_ENTRY_COUNT = 2_000;

/** ZIP展開時のセキュリティ上限制約オプション */
export interface ZipImportLimits {
  maxEntryBytes?: number;
  maxTotalBytes?: number;
  maxEntries?: number;
}

/**
 * 制御文字または NUL バイトを含む文字列かどうかを判定する
 */
function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * ZIPエントリパスが Zip Slip / 不正パスを含まない安全な相対パスかを検証する
 * @param entryPath ZIPエントリ名
 * @returns 安全な場合は true
 */
export function validateZipEntryPath(entryPath: string): boolean {
  if (!entryPath || hasControlChar(entryPath)) return false;
  if (entryPath.startsWith("/") || entryPath.startsWith("\\")) return false;
  if (entryPath.includes("\\")) return false;
  if (/^[A-Za-z]:/.test(entryPath)) return false;

  const trimmed = entryPath.endsWith("/") ? entryPath.slice(0, -1) : entryPath;
  if (!trimmed) return false;

  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      return false;
    }
  }
  return true;
}

/**
 * プリセット内アセットの単一ファイル名として安全かを検証する
 * @param fileName アセットファイル名
 * @returns 安全な場合は true
 */
export function validateSafeAssetFileName(fileName: string): boolean {
  if (!fileName || fileName === "." || fileName === "..") return false;
  if (hasControlChar(fileName)) return false;
  if (
    fileName.includes("/") ||
    fileName.includes("\\") ||
    fileName.includes("..") ||
    fileName.includes(":")
  ) {
    return false;
  }
  return true;
}

/**
 * アセットのAVIF/Opus変換および `.mchrn` アーカイブの入出力を担うサービスクラス
 */
export class ArchiveService {
  /**
   * Uint8Arrayをブラウザ標準のBlobオブジェクトへ変換する
   * @param bytes バイナリ配列
   * @param type MIMEタイプ文字列
   * @returns 生成されたBlobインスタンス
   */
  private static toBlob(bytes: Uint8Array, type?: string): Blob {
    return new Blob([bytes as BlobPart], type ? { type } : undefined);
  }

  /**
   * アセット用の16文字のランダムハッシュIDを生成する
   * @returns 16文字の英数字ID
   */
  static generateAssetId(): string {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  }

  /**
   * 任意の画像ファイルを透過維持のままAVIFへ変換し、アセット情報とバイナリを返す
   * @param file 入力画像ファイル
   * @param existingHashId 差し替え時に維持する既存ハッシュID（省略時は新規発行）
   * @returns 変換後の画像アセット結果
   */
  static async convertImageToAvif(
    file: File,
    existingHashId?: string,
  ): Promise<ConvertedAssetResult<ImageAsset>> {
    let avifBytes: Uint8Array;

    if (
      file.type === "image/avif" ||
      file.name.toLowerCase().endsWith(".avif")
    ) {
      avifBytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      bitmap.close();

      const encodedBuffer = await encodeAvif(imageData, {
        quality: 80,
        speed: 8,
      });
      avifBytes = new Uint8Array(encodedBuffer);
    }

    const hashId = existingHashId ?? ArchiveService.generateAssetId();
    const fileName = `${hashId}.avif`;
    const objectUrl = URL.createObjectURL(
      ArchiveService.toBlob(avifBytes, "image/avif"),
    );

    return {
      hashId,
      asset: { fileName, originalName: file.name },
      binary: avifBytes,
      objectUrl,
    };
  }

  /**
   * 任意の音声ファイルをOgg Opusへ変換し、アセット情報とバイナリを返す
   * @param file 入力音声ファイル
   * @param existingHashId 差し替え時に維持する既存ハッシュID（省略時は新規発行）
   * @returns 変換後の音声アセット結果
   */
  static async convertAudioToOpus(
    file: File,
    existingHashId?: string,
  ): Promise<ConvertedAssetResult<AudioAsset>> {
    let opusBytes: Uint8Array;

    if (
      file.name.toLowerCase().endsWith(".opus") ||
      file.type === "audio/opus" ||
      file.type === "audio/ogg"
    ) {
      opusBytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const arrayBuffer = await file.arrayBuffer();
      const targetSampleRate = 48000;
      const audioCtx = new AudioContext({ sampleRate: targetSampleRate });
      let audioBuffer: AudioBuffer;
      try {
        audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
      } finally {
        await audioCtx.close();
      }

      // 48kHz / 最大 2ch (モノラルまたはステレオ) へ正規化する
      const targetChannels: 1 | 2 = audioBuffer.numberOfChannels <= 1 ? 1 : 2;
      let normalizedBuffer = audioBuffer;
      if (
        audioBuffer.numberOfChannels > 2 ||
        audioBuffer.sampleRate !== targetSampleRate
      ) {
        const targetLength = Math.max(
          1,
          Math.ceil(audioBuffer.duration * targetSampleRate),
        );
        const offlineCtx = new OfflineAudioContext(
          targetChannels,
          targetLength,
          targetSampleRate,
        );
        const source = offlineCtx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(offlineCtx.destination);
        source.start(0);
        normalizedBuffer = await offlineCtx.startRendering();
      }

      const channelData: Float32Array[] = [];
      for (let c = 0; c < targetChannels; c++) {
        channelData.push(normalizedBuffer.getChannelData(c));
      }

      const encoder = await createOggEncoder();
      encoder.configure({
        channels: targetChannels,
        sampleRate: targetSampleRate,
        vbrQuality: 5,
      });

      const chunks: Uint8Array[] = [];
      const frameSize = 4096;
      const totalSamples = normalizedBuffer.length;
      for (let i = 0; i < totalSamples; i += frameSize) {
        const slice = channelData.map((ch) =>
          ch.subarray(i, Math.min(i + frameSize, totalSamples)),
        );
        const encoded = encoder.encode(slice);
        if (encoded.length > 0) chunks.push(new Uint8Array(encoded));
      }
      const finalChunk = encoder.finalize();
      if (finalChunk.length > 0) chunks.push(new Uint8Array(finalChunk));

      const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
      opusBytes = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        opusBytes.set(chunk, offset);
        offset += chunk.length;
      }
    }

    const hashId = existingHashId ?? ArchiveService.generateAssetId();
    const fileName = `${hashId}.opus`;
    const objectUrl = URL.createObjectURL(
      ArchiveService.toBlob(opusBytes, "audio/ogg; codecs=opus"),
    );

    return {
      hashId,
      asset: { fileName, originalName: file.name },
      binary: opusBytes,
      objectUrl,
    };
  }

  /**
   * 未保存変更（Dirty状態）を検知するための状態スナップショット文字列を生成する
   * @param preset 対象のプリセット
   * @param timetableCsv ダイヤグラムCSV文字列
   * @returns 比較用のJSON文字列
   */
  static createSnapshot(preset: RoutePreset, timetableCsv: string): string {
    return JSON.stringify({ preset, timetableCsv });
  }

  /**
   * 未保存変更の有無をRust側（ウィンドウ終了ガード用）へ同期する
   * @param dirty 未保存の変更がある場合はtrue
   */
  static async syncUnsavedState(dirty: boolean): Promise<void> {
    if (!IS_TAURI) return;
    try {
      await invoke("set_unsaved_changes", { dirty });
    } catch (err) {
      console.error("Failed to sync unsaved state:", err);
    }
  }

  /**
   * 読み込み済みファイルのフルパス一覧を localStorage へ保存する
   * @param paths ファイルパスの配列
   */
  static saveRecentPaths(paths: (string | undefined)[]): void {
    const validPaths = Array.from(
      new Set(paths.filter((p): p is string => Boolean(p))),
    );
    localStorage.setItem(RECENT_PATHS_STORAGE_KEY, JSON.stringify(validPaths));
  }

  /**
   * localStorage から前回保存されたファイルパス一覧を取得する
   * @returns ファイルパスの配列
   */
  static loadRecentPaths(): string[] {
    try {
      const raw = localStorage.getItem(RECENT_PATHS_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  }

  /**
   * 未保存の変更がある場合に確認ダイアログを表示する
   * @param message 確認メッセージ
   * @returns 破棄して続行する場合はtrue
   */
  static async confirmDiscardChanges(
    message: string = "保存されていない変更があります。破棄して移動しますか？",
  ): Promise<boolean> {
    if (!IS_TAURI) {
      return window.confirm(message);
    }
    return invoke<boolean>("confirm_unsaved_dialog", { message });
  }

  /**
   * ファイルのフルパスから親ディレクトリパスを抽出して localStorage に記憶する（Windows / Linux 両対応）
   * @param filePath ファイルのフルパス
   */
  static rememberDirectoryFromFile(filePath?: string): void {
    if (!filePath) return;
    const lastSepIdx = Math.max(
      filePath.lastIndexOf("/"),
      filePath.lastIndexOf("\\"),
    );
    if (lastSepIdx > 0) {
      const dir = filePath.slice(0, lastSepIdx);
      localStorage.setItem(LAST_DIR_STORAGE_KEY, dir);
    }
  }

  /**
   * 前回記憶したディレクトリパスを取得する
   * @returns ディレクトリパス（未記憶時は undefined）
   */
  static getLastDirectory(): string | undefined {
    return localStorage.getItem(LAST_DIR_STORAGE_KEY) ?? undefined;
  }

  /**
   * ネイティブダイアログを開いて `.mchrn` ファイルを読み込む（Tauri専用）
   * @returns 読み込まれた生ファイルデータの配列
   */
  static async openFilesNative(): Promise<RawFilePayload[]> {
    if (!IS_TAURI) return [];
    const defaultDir = ArchiveService.getLastDirectory();
    return invoke<RawFilePayload[]>("open_mchrn_files_dialog", { defaultDir });
  }

  /**
   * 指定されたパス配列から `.mchrn` ファイルを読み込む（起動時の自動復元用）
   * @param paths ファイルパスの配列
   * @returns 読み込めたファイル配列と、移動・削除されたパス配列
   */
  static async readFilesByPaths(paths: string[]): Promise<StartupLoadPayload> {
    if (!IS_TAURI || paths.length === 0) {
      return { loaded: [], missing: [] };
    }
    return invoke<StartupLoadPayload>("read_mchrn_files_by_paths", { paths });
  }

  /**
   * プリセットデータ一式を `.mchrn` として圧縮し、上書き保存または名前をつけて保存する
   * （上書き保存時に元フォルダが移動・削除されていた場合は保存ダイアログへ自動フォールバック）
   * @param data 保存対象のプリセット・CSV・画像/音声バイナリ
   * @param targetPath 上書き保存先のフルパス（省略時は「名前をつけて保存」ダイアログを表示）
   * @returns 保存されたファイルパス（Web時はファイル名）、キャンセル・失敗時は null
   */
  static async saveMchrn(
    data: Pick<
      LoadedArchive,
      "preset" | "timetableCsv" | "imageBlobs" | "audioBlobs"
    >,
    targetPath?: string,
  ): Promise<string | null> {
    const files: Zippable = {
      "preset.json": [
        strToU8(JSON.stringify(data.preset, null, 2)),
        { level: 9 },
      ],
      "timetable.csv": [strToU8(data.timetableCsv), { level: 9 }],
    };

    for (const [fileName, bin] of Object.entries(data.imageBlobs)) {
      files[`image/${fileName}`] = [bin, { level: 0 }];
    }
    for (const [fileName, bin] of Object.entries(data.audioBlobs)) {
      files[`audio/${fileName}`] = [bin, { level: 0 }];
    }

    const zippedBytes = zipSync(files);
    const defaultName = `${data.preset.meta.name || "preset"}.mchrn`;

    if (!IS_TAURI) {
      if (typeof document === "undefined") return null;
      const blobBytes = new Uint8Array(zippedBytes.byteLength);
      blobBytes.set(zippedBytes);
      const blob = new Blob([blobBytes.buffer], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = defaultName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return defaultName;
    }

    const byteArray = Array.from(zippedBytes);

    if (targetPath) {
      try {
        const saved = await invoke<string>("write_mchrn_file_direct", {
          path: targetPath,
          data: byteArray,
        });
        ArchiveService.rememberDirectoryFromFile(saved);
        return saved;
      } catch (err) {
        console.warn(
          "Direct write failed, falling back to Save As dialog:",
          err,
        );
      }
    }

    try {
      const saved = await invoke<string>("save_mchrn_file", {
        defaultName,
        defaultDir: ArchiveService.getLastDirectory(),
        data: byteArray,
      });
      ArchiveService.rememberDirectoryFromFile(saved);
      return saved;
    } catch (err) {
      if (err !== "Cancelled") console.error("Save failed:", err);
      return null;
    }
  }

  /**
   * バイト配列（Uint8Array）からアーカイブを展開する
   * （Zip Slip / Zip Bomb 対策としてエントリパス・個別サイズ・合計サイズ・エントリ数上限を検証する）
   * @param buffer ZIP/mchrn のバイナリ配列
   * @param limits 上限オーバーライド（テスト・境界検証用）
   * @returns 展開されたプリセット・CSV・バイナリ・Object URL一式
   */
  static importFromBytes(
    buffer: Uint8Array,
    limits: ZipImportLimits = {},
  ): LoadedArchive {
    const maxEntryBytes = limits.maxEntryBytes ?? MAX_ZIP_ENTRY_SIZE_BYTES;
    const maxTotalBytes = limits.maxTotalBytes ?? MAX_ZIP_TOTAL_SIZE_BYTES;
    const maxEntries = limits.maxEntries ?? MAX_ZIP_ENTRY_COUNT;

    let entryCount = 0;
    let declaredTotalBytes = 0;
    const unzipped = unzipSync(buffer, {
      filter: (file) => {
        entryCount += 1;
        if (entryCount > maxEntries) {
          throw new Error(
            `アーカイブのエントリ数が上限 (${maxEntries}) を超えています`,
          );
        }
        if (!validateZipEntryPath(file.name)) {
          throw new Error(
            `アーカイブ内に不正なファイルパスが含まれています: ${file.name}`,
          );
        }
        if (file.originalSize > maxEntryBytes) {
          throw new Error(
            `アーカイブ内のエントリサイズが上限 (${maxEntryBytes} バイト) を超えています: ${file.name}`,
          );
        }
        declaredTotalBytes += file.originalSize;
        if (declaredTotalBytes > maxTotalBytes) {
          throw new Error(
            `アーカイブ全体の展開サイズが上限 (${maxTotalBytes} バイト) を超えています`,
          );
        }
        return true;
      },
    });

    // ヘッダ偽装された ZIP でも実展開後のバイト数・件数・パスを再検証する
    const unzippedEntries = Object.entries(unzipped);
    if (unzippedEntries.length > maxEntries) {
      throw new Error(
        `アーカイブの実エントリ数が上限 (${maxEntries}) を超えています`,
      );
    }
    let actualTotalBytes = 0;
    for (const [entryPath, entryBytes] of unzippedEntries) {
      if (!validateZipEntryPath(entryPath)) {
        throw new Error(
          `アーカイブ内に不正なファイルパスが含まれています: ${entryPath}`,
        );
      }
      if (entryBytes.byteLength > maxEntryBytes) {
        throw new Error(
          `アーカイブ内のエントリ実サイズが上限 (${maxEntryBytes} バイト) を超えています: ${entryPath}`,
        );
      }
      actualTotalBytes += entryBytes.byteLength;
      if (actualTotalBytes > maxTotalBytes) {
        throw new Error(
          `アーカイブ全体の実展開サイズが上限 (${maxTotalBytes} バイト) を超えています`,
        );
      }
    }

    const presetJson = unzipped["preset.json"]
      ? strFromU8(unzipped["preset.json"])
      : "{}";
    const timetableCsv = unzipped["timetable.csv"]
      ? strFromU8(unzipped["timetable.csv"])
      : "";
    const preset: RoutePreset = PresetService.ensureMigrated(
      JSON.parse(presetJson),
    );
    if (!preset.audioGroups) preset.audioGroups = {};

    const imageBlobs: Record<string, Uint8Array> = {};
    const imageUrls: Record<string, string> = {};
    const audioBlobs: Record<string, Uint8Array> = {};
    const audioUrls: Record<string, string> = {};

    for (const [hashId, asset] of Object.entries(preset.images || {})) {
      if (!validateSafeAssetFileName(asset.fileName)) {
        throw new Error(
          `画像アセットのファイル名が不正です: ${asset.fileName}`,
        );
      }
      const path = `image/${asset.fileName}`;
      if (unzipped[path]) {
        imageBlobs[asset.fileName] = unzipped[path];
        imageUrls[hashId] = URL.createObjectURL(
          ArchiveService.toBlob(unzipped[path], "image/avif"),
        );
      }
    }

    for (const [hashId, asset] of Object.entries(preset.audios || {})) {
      if (!validateSafeAssetFileName(asset.fileName)) {
        throw new Error(
          `音声アセットのファイル名が不正です: ${asset.fileName}`,
        );
      }
      const path = `audio/${asset.fileName}`;
      if (unzipped[path]) {
        audioBlobs[asset.fileName] = unzipped[path];
        audioUrls[hashId] = URL.createObjectURL(
          ArchiveService.toBlob(unzipped[path], "audio/ogg; codecs=opus"),
        );
      }
    }

    return {
      preset,
      timetableCsv,
      imageBlobs,
      imageUrls,
      audioBlobs,
      audioUrls,
    };
  }
}
