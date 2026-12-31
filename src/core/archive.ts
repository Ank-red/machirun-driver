/** .mchrn アーカイブの読み書き・検証・画像/音声アセット変換サービス */
import { encode as encodeAvif } from "@jsquash/avif";
import { invoke } from "@tauri-apps/api/core";
import { strFromU8, strToU8, zipSync } from "fflate";
import type { Zippable } from "fflate";
import { createOggEncoder } from "wasm-media-encoders";
import {
  isOggOpusBytes,
  isPlainObject,
  MAX_ZIP_ENTRY_COUNT,
  MAX_ZIP_ENTRY_SIZE_BYTES,
  MAX_ZIP_TOTAL_SIZE_BYTES,
  packFramedBinaryPayload,
  sanitizeMchrnFileName,
  streamUnzipWithLimits,
  validateParsedPresetRoot,
  validateSafeAssetFileName,
  validateZipEntryPath,
} from "./archiveValidation.ts";
import type { ZipImportLimits } from "./archiveValidation.ts";
import {
  IS_TAURI,
  readStorageJson,
  readStorageString,
  writeStorageJson,
  writeStorageString,
} from "./platform.ts";
import { PresetService } from "./preset.ts";
import type {
  AssetCredit,
  AudioAsset,
  ConvertedAssetResult,
  ImageAsset,
  LoadedArchive,
  RawFilePayload,
  RoutePreset,
  StartupLoadPayload,
} from "./types.ts";

export {
  isOggOpusBytes,
  MAX_ZIP_ENTRY_COUNT,
  MAX_ZIP_ENTRY_SIZE_BYTES,
  MAX_ZIP_TOTAL_SIZE_BYTES,
  packFramedBinaryPayload,
  sanitizeMchrnFileName,
  validateSafeAssetFileName,
  validateZipEntryPath,
};
export type { ZipImportLimits };

/** 画像変換時に許容する最大一辺ピクセル数および最大総画素数（OOM 防止） */
const MAX_IMAGE_DIMENSION_PX = 8192;
const MAX_IMAGE_TOTAL_PIXELS = 33_554_432;

/** LocalStorage に保持する読み込み済みファイルパス一覧のキー */
const RECENT_PATHS_STORAGE_KEY = "machirun_recent_mchrn_paths";

/** LocalStorage に保持する最後に使用したディレクトリパスのキー */
const LAST_DIR_STORAGE_KEY = "machirun_last_directory";

/** 非 Tauri ブラウザ環境向けに `<dialog>` 要素を用いた確認モーダルダイアログを表示する */
function confirmWithDialogElement(
  message: string,
  confirmLabel: string = "続行",
): Promise<boolean> {
  if (typeof document === "undefined") {
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "aq-dialog is-sm";

    const body = document.createElement("div");
    body.className = "aq-dialog-body";
    const text = document.createElement("p");
    text.textContent = message;
    text.style.margin = "0";
    text.style.lineHeight = "1.55";
    body.appendChild(text);

    const footer = document.createElement("div");
    footer.className = "aq-dialog-footer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "aq-btn";
    cancelBtn.dataset["variant"] = "text";
    cancelBtn.textContent = "キャンセル";

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "aq-btn";
    okBtn.dataset["variant"] = "filled";
    okBtn.textContent = confirmLabel;

    let settled = false;
    const finish = (confirmed: boolean): void => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(confirmed);
    };

    cancelBtn.addEventListener("click", () => finish(false));
    okBtn.addEventListener("click", () => finish(true));
    dialog.addEventListener("cancel", () => finish(false));

    footer.appendChild(cancelBtn);
    footer.appendChild(okBtn);
    dialog.appendChild(body);
    dialog.appendChild(footer);
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

/** Uint8Arrayをブラウザ標準のBlobオブジェクトへ変換する */
function toBlob(bytes: Uint8Array, type?: string): Blob {
  return new Blob([bytes as BlobPart], type ? { type } : undefined);
}

function importAssetSectionFromZip(params: {
  assets: Record<string, { fileName?: unknown }> | undefined;
  folder: "image" | "audio";
  mimeType: string;
  label: string;
  unzipped: Record<string, Uint8Array>;
}): { blobs: Record<string, Uint8Array>; urls: Record<string, string> } {
  const blobs: Record<string, Uint8Array> = {};
  const urls: Record<string, string> = {};
  try {
    for (const [hashId, asset] of Object.entries(params.assets || {})) {
      if (
        !isPlainObject(asset) ||
        typeof asset.fileName !== "string" ||
        !validateSafeAssetFileName(asset.fileName)
      ) {
        const invalidName =
          isPlainObject(asset) &&
          (typeof asset.fileName === "string" ||
            typeof asset.fileName === "number")
            ? String(asset.fileName)
            : "";
        throw new Error(
          `${params.label}アセットのファイル名が不正です: ${invalidName}`,
        );
      }
      const entryPath = `${params.folder}/${asset.fileName}`;
      const bin = params.unzipped[entryPath];
      if (bin) {
        blobs[asset.fileName] = bin;
        urls[hashId] = URL.createObjectURL(toBlob(bin, params.mimeType));
      }
    }
    return { blobs, urls };
  } catch (err) {
    for (const url of Object.values(urls)) {
      URL.revokeObjectURL(url);
    }
    throw err;
  }
}

/** アセットのAVIF/Opus変換および `.mchrn` アーカイブの入出力を担うサービス */
export const ArchiveService = {
  /**
   * アセット用の16文字のランダムハッシュIDを生成する
   *
   * @returns 16文字の英数字ID
   */
  generateAssetId(): string {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  },

  /**
   * Canvas 等から取得した RGBA `ImageData` を透過維持のまま AVIF へ変換し、アセット情報とバイナリを返す
   *
   * @param imageData エンコード対象の RGBA ピクセルデータ
   * @param originalName 表示用の元ファイル名
   * @param existingHashId 差し替え時に維持する既存ハッシュID（省略時は新規発行）
   * @returns 変換後の画像アセット結果
   */
  async encodeImageDataToAvif(
    imageData: ImageData,
    originalName: string,
    existingHashId?: string,
  ): Promise<ConvertedAssetResult<ImageAsset>> {
    const encodedBuffer = await encodeAvif(imageData, {
      quality: 80,
      speed: 8,
    });
    const avifBytes = new Uint8Array(encodedBuffer);
    const hashId = existingHashId ?? ArchiveService.generateAssetId();
    const fileName = `${hashId}.avif`;
    const objectUrl = URL.createObjectURL(toBlob(avifBytes, "image/avif"));
    return {
      hashId,
      asset: { fileName, originalName },
      binary: avifBytes,
      objectUrl,
    };
  },

  /**
   * 任意の画像ファイルを透過維持のままAVIFへ変換し、アセット情報とバイナリを返す
   *
   * @param file 入力画像ファイル
   * @param existingHashId 差し替え時に維持する既存ハッシュID（省略時は新規発行）
   * @returns 変換後の画像アセット結果
   */
  async convertImageToAvif(
    file: File,
    existingHashId?: string,
  ): Promise<ConvertedAssetResult<ImageAsset>> {
    if (
      file.type === "image/avif" ||
      file.name.toLowerCase().endsWith(".avif")
    ) {
      const avifBytes = new Uint8Array(await file.arrayBuffer());
      const hashId = existingHashId ?? ArchiveService.generateAssetId();
      const fileName = `${hashId}.avif`;
      const objectUrl = URL.createObjectURL(toBlob(avifBytes, "image/avif"));
      return {
        hashId,
        asset: { fileName, originalName: file.name },
        binary: avifBytes,
        objectUrl,
      };
    }

    const bitmap = await createImageBitmap(file);
    let imageData: ImageData;
    try {
      if (
        bitmap.width <= 0 ||
        bitmap.height <= 0 ||
        bitmap.width > MAX_IMAGE_DIMENSION_PX ||
        bitmap.height > MAX_IMAGE_DIMENSION_PX ||
        bitmap.width * bitmap.height > MAX_IMAGE_TOTAL_PIXELS
      ) {
        throw new Error(
          `画像解像度が大きすぎます (${bitmap.width}x${bitmap.height}px、上限: 一辺 ${MAX_IMAGE_DIMENSION_PX}px)`,
        );
      }
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        throw new Error("Canvas 2D コンテキストを初期化できませんでした");
      }
      ctx.drawImage(bitmap, 0, 0);
      imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    } finally {
      bitmap.close();
    }
    return ArchiveService.encodeImageDataToAvif(
      imageData,
      file.name,
      existingHashId,
    );
  },

  /**
   * 任意の音声ファイルをOgg Opusへ変換し、アセット情報とバイナリを返す
   *
   * @param file 入力音声ファイル
   * @param existingHashId 差し替え時に維持する既存ハッシュID（省略時は新規発行）
   * @param credit 音声合成等のクレジット表記情報（省略時は未付与）
   * @returns 変換後の音声アセット結果
   */
  async convertAudioToOpus(
    file: File,
    existingHashId?: string,
    credit?: AssetCredit,
  ): Promise<ConvertedAssetResult<AudioAsset>> {
    const arrayBuffer = await file.arrayBuffer();
    const rawBytes = new Uint8Array(arrayBuffer);
    let opusBytes: Uint8Array;

    const lowerType = file.type.toLowerCase();
    const isOpusCandidate =
      file.name.toLowerCase().endsWith(".opus") ||
      lowerType === "audio/opus" ||
      lowerType.includes("codecs=opus");

    if (isOpusCandidate && isOggOpusBytes(rawBytes)) {
      opusBytes = rawBytes;
    } else {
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
      toBlob(opusBytes, "audio/ogg; codecs=opus"),
    );

    return {
      hashId,
      asset: {
        fileName,
        originalName: file.name,
        ...(credit ? { credit } : {}),
      },
      binary: opusBytes,
      objectUrl,
    };
  },

  /**
   * 未保存変更（Dirty状態）を検知するための状態スナップショット文字列を生成する
   *
   * @param preset 対象のプリセット
   * @param timetableCsv ダイヤグラムCSV文字列
   * @returns 比較用のJSON文字列
   */
  createSnapshot(preset: RoutePreset, timetableCsv: string): string {
    return JSON.stringify({ preset, timetableCsv });
  },

  /**
   * 未保存変更の有無をRust側（ウィンドウ終了ガード用）へ同期する
   *
   * @param dirty 未保存の変更がある場合はtrue
   */
  async syncUnsavedState(dirty: boolean): Promise<void> {
    if (!IS_TAURI) return;
    try {
      await invoke("set_unsaved_changes", { dirty });
    } catch (err) {
      console.error("Failed to sync unsaved state:", err);
    }
  },

  /**
   * 読み込み済みファイルのフルパス一覧を localStorage へ保存する
   *
   * @param paths ファイルパスの配列
   */
  saveRecentPaths(paths: (string | undefined)[]): void {
    const validPaths = Array.from(
      new Set(paths.filter((p): p is string => Boolean(p))),
    );
    writeStorageJson(RECENT_PATHS_STORAGE_KEY, validPaths);
  },

  /**
   * LocalStorage から前回保存されたファイルパス一覧を取得する
   *
   * @returns ファイルパスの配列
   */
  loadRecentPaths(): string[] {
    const parsed = readStorageJson(RECENT_PATHS_STORAGE_KEY);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  },

  /**
   * 未保存の変更がある場合に確認ダイアログを表示する
   *
   * @param message 確認メッセージ
   * @param confirmLabel ブラウザ確認ダイアログの確定ボタンラベル（省略時は `"破棄して続行"`）
   * @returns 承認して続行する場合はtrue
   */
  async confirmDiscardChanges(
    message: string = "保存されていない変更があります。破棄して移動しますか？",
    confirmLabel: string = "破棄して続行",
  ): Promise<boolean> {
    if (!IS_TAURI) {
      return confirmWithDialogElement(message, confirmLabel);
    }
    return invoke<boolean>("confirm_unsaved_dialog", { message });
  },

  /**
   * ファイルのフルパスから親ディレクトリパスを抽出して localStorage に記憶する（Windows / Linux 両対応）
   *
   * @param filePath ファイルのフルパス
   */
  rememberDirectoryFromFile(filePath?: string): void {
    if (!filePath) return;
    const lastSepIdx = Math.max(
      filePath.lastIndexOf("/"),
      filePath.lastIndexOf("\\"),
    );
    if (lastSepIdx > 0) {
      let dir = filePath.slice(0, lastSepIdx);
      if (/^[A-Za-z]:$/.test(dir)) {
        dir = `${dir}${filePath[lastSepIdx] ?? "\\"}`;
      }
      writeStorageString(LAST_DIR_STORAGE_KEY, dir);
    }
  },

  /**
   * 前回記憶したディレクトリパスを取得する
   *
   * @returns ディレクトリパス（未記憶時は undefined）
   */
  getLastDirectory(): string | undefined {
    return readStorageString(LAST_DIR_STORAGE_KEY) ?? undefined;
  },

  /**
   * ネイティブダイアログを開いて `.mchrn` ファイルを読み込む（Tauri専用）
   *
   * @returns 読み込まれた生ファイルデータの配列
   */
  async openFilesNative(): Promise<RawFilePayload[]> {
    if (!IS_TAURI) return [];
    const defaultDir = ArchiveService.getLastDirectory();
    const files = await invoke<RawFilePayload[]>("open_mchrn_files_dialog", {
      defaultDir,
    });
    if (files.length > 0) {
      ArchiveService.rememberDirectoryFromFile(files[files.length - 1]?.path);
    }
    return files;
  },

  /**
   * 指定されたパス配列から `.mchrn` ファイルを読み込む（起動時の自動復元用）
   *
   * @param paths ファイルパスの配列
   * @returns 読み込めたファイル配列と、移動・削除されたパス配列
   */
  async readFilesByPaths(paths: string[]): Promise<StartupLoadPayload> {
    if (!IS_TAURI || paths.length === 0) {
      return { loaded: [], missing: [] };
    }
    return invoke<StartupLoadPayload>("read_mchrn_files_by_paths", { paths });
  },

  /**
   * プリセットデータ一式を `.mchrn` として圧縮し、上書き保存または名前をつけて保存する
   * （上書き保存時に元フォルダが移動・削除されていた場合は保存ダイアログへ自動フォールバック）
   *
   * @param data 保存対象のプリセット・CSV・画像/音声バイナリ
   * @param targetPath 上書き保存先のフルパス（省略時は「名前をつけて保存」ダイアログを表示）
   * @returns 保存されたファイルパス（Web時はファイル名）、キャンセル・失敗時は null
   */
  async saveMchrn(
    data: Pick<
      LoadedArchive,
      "preset" | "timetableCsv" | "imageBlobs" | "audioBlobs"
    >,
    targetPath?: string,
  ): Promise<string | null> {
    // 保存直前にスライド秒数および要素の数値フィールド（空欄 null・NaN・範囲外）を正規化しておく
    for (const group of Object.values(data.preset.lcdGroups ?? {})) {
      for (const slide of group.slides ?? []) {
        slide.durationSec = PresetService.normalizeSlideDurationSec(
          slide.durationSec,
        );
        slide.elements = (slide.elements ?? []).map(
          (el, idx) => PresetService.normalizeElement(el, idx) ?? el,
        );
      }
    }

    const files: Zippable = {
      "preset.json": [
        strToU8(JSON.stringify(data.preset, null, 2)),
        { level: 9 },
      ],
    };
    if (data.timetableCsv && data.timetableCsv.trim().length > 0) {
      files["timetable.csv"] = [strToU8(data.timetableCsv), { level: 9 }];
    }

    for (const [fileName, bin] of Object.entries(data.imageBlobs)) {
      files[`image/${fileName}`] = [bin, { level: 0 }];
    }
    for (const [fileName, bin] of Object.entries(data.audioBlobs)) {
      files[`audio/${fileName}`] = [bin, { level: 0 }];
    }

    const zippedBytes = zipSync(files);
    const defaultName = sanitizeMchrnFileName(
      data.preset.meta.name || "preset",
    );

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

    if (targetPath) {
      try {
        const directPayload = packFramedBinaryPayload(
          { path: targetPath },
          zippedBytes,
        );
        const saved = await invoke<string>(
          "write_mchrn_file_direct",
          directPayload,
        );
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
      const dialogPayload = packFramedBinaryPayload(
        {
          defaultName,
          defaultDir: ArchiveService.getLastDirectory() ?? null,
        },
        zippedBytes,
      );
      const saved = await invoke<string>("save_mchrn_file", dialogPayload);
      ArchiveService.rememberDirectoryFromFile(saved);
      return saved;
    } catch (err) {
      if (err !== "Cancelled") console.error("Save failed:", err);
      return null;
    }
  },

  /**
   * バイト配列（Uint8Array）からアーカイブをストリーミング展開する （Zip Slip / 偽装ヘッダ Zip Bomb
   * 対策として毎チャンク実展開バイト数・エントリ数・パス・JSONスキーマを厳格検証し、途中例外時は生成済み Object URL を確実に解放する）
   *
   * @param buffer ZIP/mchrn のバイナリ配列
   * @param limits 上限オーバーライド（テスト・境界検証用）
   * @returns 展開されたプリセット・CSV・バイナリ・Object URL一式
   */
  importFromBytes(
    buffer: Uint8Array,
    limits: ZipImportLimits = {},
  ): LoadedArchive {
    const unzipped = streamUnzipWithLimits(
      buffer,
      limits.maxEntryBytes ?? MAX_ZIP_ENTRY_SIZE_BYTES,
      limits.maxTotalBytes ?? MAX_ZIP_TOTAL_SIZE_BYTES,
      limits.maxEntries ?? MAX_ZIP_ENTRY_COUNT,
    );

    const hasPresetJson = unzipped["preset.json"] !== undefined;
    const hasTimetableCsv = unzipped["timetable.csv"] !== undefined;
    if (!hasPresetJson && !hasTimetableCsv) {
      throw new Error(
        "有効な路線プリセットデータ（preset.json）がアーカイブ内に見つかりません",
      );
    }

    const presetJson = hasPresetJson
      ? strFromU8(unzipped["preset.json"]!)
      : "{}";
    const timetableCsv = hasTimetableCsv
      ? strFromU8(unzipped["timetable.csv"]!)
      : "";

    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(presetJson);
    } catch (err) {
      throw new Error(
        `preset.json の解析に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const validatedRaw = validateParsedPresetRoot(parsedRaw);
    const preset: RoutePreset = PresetService.ensureMigrated(
      validatedRaw,
      timetableCsv,
    );
    if (!preset.audioGroups) preset.audioGroups = {};

    const importedImages = importAssetSectionFromZip({
      assets: preset.images,
      folder: "image",
      mimeType: "image/avif",
      label: "画像",
      unzipped,
    });
    let importedAudios: {
      blobs: Record<string, Uint8Array>;
      urls: Record<string, string>;
    };
    try {
      importedAudios = importAssetSectionFromZip({
        assets: preset.audios,
        folder: "audio",
        mimeType: "audio/ogg; codecs=opus",
        label: "音声",
        unzipped,
      });
    } catch (err) {
      for (const url of Object.values(importedImages.urls)) {
        URL.revokeObjectURL(url);
      }
      throw err;
    }

    return {
      preset,
      timetableCsv,
      imageBlobs: importedImages.blobs,
      imageUrls: importedImages.urls,
      audioBlobs: importedAudios.blobs,
      audioUrls: importedAudios.urls,
    };
  },
} as const;
