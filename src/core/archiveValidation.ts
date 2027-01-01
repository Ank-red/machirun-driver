/** .mchrn アーカイブの安全性検証・ストリーミング展開・バイナリパッキング補助 */
import { Unzip, UnzipInflate, UnzipPassThrough } from "fflate";
import type { RoutePreset } from "./types.ts";

/** ZIP/mchrn アーカイブの1エントリあたりの展開後最大サイズ (64 MiB) */
export const MAX_ZIP_ENTRY_SIZE_BYTES = 64 * 1024 * 1024;

/** ZIP/mchrn アーカイブ全体の展開後合計最大サイズ (512 MiB) */
export const MAX_ZIP_TOTAL_SIZE_BYTES = 512 * 1024 * 1024;

/** ZIP/mchrn アーカイブの最大エントリ数 */
export const MAX_ZIP_ENTRY_COUNT = 2_000;

/** ストリーミング展開時に `Unzip.push` へ渡す入力チャンクサイズ (64 KiB) */
const UNZIP_PUSH_CHUNK_BYTES = 64 * 1024;

/** Windows でファイル名として予約されているデバイス名 */
const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
]);

/** ZIP展開時のセキュリティ上限制約オプション */
export interface ZipImportLimits {
  maxEntryBytes?: number;
  maxTotalBytes?: number;
  maxEntries?: number;
}

/** 制御文字または NUL バイトを含む文字列かどうかを判定する */
function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/** 値がプレーンオブジェクト（非 null・非配列の object）かどうかを判定する */
export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** OS 禁止文字・制御文字を除去して安全な `.mchrn` 保存用ファイル名を生成する */
export function sanitizeMchrnFileName(rawName: string): string {
  const withoutExt = rawName.replace(/\.mchrn$/i, "");
  let cleaned = "";
  for (let i = 0; i < withoutExt.length; i++) {
    const ch = withoutExt[i]!;
    const code = withoutExt.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || '/\\:*?"<>|'.includes(ch)) {
      cleaned += "_";
    } else {
      cleaned += ch;
    }
  }

  cleaned = cleaned.trim().replace(/^[. ]+|[. ]+$/g, "");
  if (!cleaned) {
    cleaned = "preset";
  }

  if (WINDOWS_RESERVED_NAMES.has(cleaned.toUpperCase())) {
    cleaned = `_${cleaned}`;
  }

  return `${cleaned}.mchrn`;
}

/** ZIPエントリパスが Zip Slip / 不正パスを含まない安全な相対パスかを検証する */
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

/** プリセット内アセットの単一ファイル名として安全かを検証する */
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

/** `preset.json` のパース結果が有効なオブジェクト構造であることを基本検証する */
export function validateParsedPresetRoot(raw: unknown): Partial<RoutePreset> {
  if (!isPlainObject(raw)) {
    throw new Error(
      "preset.json の構造が不正です（JSON オブジェクト形式である必要があります）",
    );
  }

  const objectFields = [
    "meta",
    "commonAudio",
    "directions",
    "images",
    "layerSlots",
    "audios",
    "audioGroups",
    "audioSlots",
    "lcdGroups",
    "stopLcdOverrides",
  ] as const;
  for (const field of objectFields) {
    const val = raw[field];
    if (val !== undefined && !isPlainObject(val)) {
      throw new Error(
        `preset.json の "${field}" フィールドはオブジェクト形式である必要があります`,
      );
    }
  }

  const arrayFields = [
    "servicePatterns",
    "trips",
    "progressionPhases",
    "actions",
    "interrupts",
  ] as const;
  for (const field of arrayFields) {
    const val = raw[field];
    if (val !== undefined && !Array.isArray(val)) {
      throw new Error(
        `preset.json の "${field}" フィールドは配列形式である必要があります`,
      );
    }
  }

  // v2.0 メタ情報のオプショナル枠を基本検証（旧データとの後方互換を維持）
  const rawMeta = raw["meta"];
  if (isPlainObject(rawMeta)) {
    const { credits, agencyName, agencyUrl } = rawMeta;
    if (credits !== undefined && !Array.isArray(credits)) {
      throw new Error(
        'preset.json の "meta.credits" フィールドは配列形式である必要があります',
      );
    }
    if (agencyName !== undefined && typeof agencyName !== "string") {
      throw new Error(
        'preset.json の "meta.agencyName" フィールドは文字列である必要があります',
      );
    }
    if (agencyUrl !== undefined && typeof agencyUrl !== "string") {
      throw new Error(
        'preset.json の "meta.agencyUrl" フィールドは文字列である必要があります',
      );
    }
  }

  return raw;
}

/** チャンク配列を 1 本の Uint8Array へ結合する */
function mergeChunks(chunks: Uint8Array[], totalBytes: number): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0]!;
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const part of chunks) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return merged;
}

/** エントリの宣言メタデータを上限・安全性チェックする */
function validateEntryHeader(
  fileName: string,
  originalSize: number | undefined,
  state: {
    entryCount: number;
    declaredTotalBytes: number;
    maxEntries: number;
    maxEntryBytes: number;
    maxTotalBytes: number;
  },
): { error: Error | null; isDirectory: boolean; nextDeclaredTotal: number } {
  if (state.entryCount > state.maxEntries) {
    return {
      error: new Error(
        `アーカイブのエントリ数が上限 (${state.maxEntries}) を超えています`,
      ),
      isDirectory: false,
      nextDeclaredTotal: state.declaredTotalBytes,
    };
  }
  if (!validateZipEntryPath(fileName)) {
    return {
      error: new Error(
        `アーカイブ内に不正なファイルパスが含まれています: ${fileName}`,
      ),
      isDirectory: false,
      nextDeclaredTotal: state.declaredTotalBytes,
    };
  }
  if (fileName.endsWith("/")) {
    return {
      error: null,
      isDirectory: true,
      nextDeclaredTotal: state.declaredTotalBytes,
    };
  }
  if (typeof originalSize === "number" && originalSize > state.maxEntryBytes) {
    return {
      error: new Error(
        `アーカイブ内のエントリサイズが上限 (${state.maxEntryBytes} バイト) を超えています: ${fileName}`,
      ),
      isDirectory: false,
      nextDeclaredTotal: state.declaredTotalBytes,
    };
  }
  let nextDeclaredTotal = state.declaredTotalBytes;
  if (typeof originalSize === "number" && originalSize > 0) {
    nextDeclaredTotal += originalSize;
    if (nextDeclaredTotal > state.maxTotalBytes) {
      return {
        error: new Error(
          `アーカイブ全体の展開サイズが上限 (${state.maxTotalBytes} バイト) を超えています`,
        ),
        isDirectory: false,
        nextDeclaredTotal,
      };
    }
  }
  return { error: null, isDirectory: false, nextDeclaredTotal };
}

/**
 * `fflate` のストリーミング展開 (`Unzip` + `UnzipInflate` / `UnzipPassThrough`) により、
 * ヘッダ偽装 Zip Bomb を含めて毎チャンク実展開バイト数を監視しながら安全展開する
 */
export function streamUnzipWithLimits(
  buffer: Uint8Array,
  maxEntryBytes: number,
  maxTotalBytes: number,
  maxEntries: number,
): Record<string, Uint8Array> {
  const unzipped = Object.create(null) as Record<string, Uint8Array>;
  let entryCount = 0;
  let declaredTotalBytes = 0;
  let actualTotalBytes = 0;
  const abortState: { error: Error | null } = { error: null };

  const unzipper = new Unzip((file) => {
    if (abortState.error) {
      file.terminate();
      return;
    }

    entryCount += 1;
    const header = validateEntryHeader(file.name, file.originalSize, {
      entryCount,
      declaredTotalBytes,
      maxEntries,
      maxEntryBytes,
      maxTotalBytes,
    });
    declaredTotalBytes = header.nextDeclaredTotal;
    if (header.error) {
      abortState.error = header.error;
      file.terminate();
      return;
    }
    if (header.isDirectory) return;

    const chunks: Uint8Array[] = [];
    let entryActualBytes = 0;
    let entryAborted = false;

    const abortEntry = (err: Error): void => {
      entryAborted = true;
      abortState.error = err;
      file.terminate();
    };

    file.ondata = (err, chunk, final) => {
      if (entryAborted || abortState.error) {
        abortEntry(
          abortState.error ?? new Error("アーカイブ展開が中断されました"),
        );
        return;
      }
      if (err) {
        abortEntry(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      if (chunk && chunk.byteLength > 0) {
        entryActualBytes += chunk.byteLength;
        if (entryActualBytes > maxEntryBytes) {
          abortEntry(
            new Error(
              `アーカイブ内のエントリサイズが上限 (${maxEntryBytes} バイト) を超えています: ${file.name}`,
            ),
          );
          return;
        }
        actualTotalBytes += chunk.byteLength;
        if (actualTotalBytes > maxTotalBytes) {
          abortEntry(
            new Error(
              `アーカイブ全体の展開サイズが上限 (${maxTotalBytes} バイト) を超えています`,
            ),
          );
          return;
        }
        chunks.push(chunk);
      }

      if (final) {
        unzipped[file.name] = mergeChunks(chunks, entryActualBytes);
      }
    };

    try {
      file.start();
    } catch (err) {
      abortEntry(err instanceof Error ? err : new Error(String(err)));
    }
  });

  unzipper.register(UnzipPassThrough);
  unzipper.register(UnzipInflate);

  if (buffer.byteLength === 0) {
    throw new Error("アーカイブデータが空です");
  }
  if (
    buffer.byteLength < 4 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    !(
      (buffer[2] === 0x03 && buffer[3] === 0x04) ||
      (buffer[2] === 0x05 && buffer[3] === 0x06) ||
      (buffer[2] === 0x07 && buffer[3] === 0x08)
    )
  ) {
    throw new Error(
      "ZIP / .mchrn 形式のファイルではありません（ファイル形式を確認してください）",
    );
  }

  for (
    let offset = 0;
    offset < buffer.byteLength;
    offset += UNZIP_PUSH_CHUNK_BYTES
  ) {
    const end = Math.min(offset + UNZIP_PUSH_CHUNK_BYTES, buffer.byteLength);
    const isFinal = end >= buffer.byteLength;
    try {
      unzipper.push(buffer.subarray(offset, end), isFinal);
    } catch (err) {
      if (abortState.error) throw abortState.error;
      throw err instanceof Error ? err : new Error(String(err));
    }
    if (abortState.error) {
      throw abortState.error;
    }
  }

  if (abortState.error) {
    throw abortState.error;
  }

  return unzipped;
}

/** バイト列が Ogg コンテナ内の Opus (`OpusHead`) ストリームかどうかをヘッダ検証する */
export function isOggOpusBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 36) return false;

  if (
    bytes[0] !== 0x4f ||
    bytes[1] !== 0x67 ||
    bytes[2] !== 0x67 ||
    bytes[3] !== 0x53 ||
    bytes[4] !== 0x00
  ) {
    return false;
  }

  const pageSegments = bytes[26]!;
  if (pageSegments === 0) return false;

  const payloadOffset = 27 + pageSegments;
  if (payloadOffset + 8 > bytes.byteLength) return false;

  let firstPacketLen = 0;
  for (let i = 0; i < pageSegments; i++) {
    const segLen = bytes[27 + i]!;
    firstPacketLen += segLen;
    if (segLen < 255) break;
  }
  if (firstPacketLen < 8 || payloadOffset + firstPacketLen > bytes.byteLength) {
    return false;
  }

  return (
    bytes[payloadOffset] === 0x4f &&
    bytes[payloadOffset + 1] === 0x70 &&
    bytes[payloadOffset + 2] === 0x75 &&
    bytes[payloadOffset + 3] === 0x73 &&
    bytes[payloadOffset + 4] === 0x48 &&
    bytes[payloadOffset + 5] === 0x65 &&
    bytes[payloadOffset + 6] === 0x61 &&
    bytes[payloadOffset + 7] === 0x64
  );
}

/**
 * JSON メタデータと生バイナリを Tauri Raw IPC 用フレーム `[metaLen: u32
 * LE][metaJsonUtf8][binary]` へパックする
 */
export function packFramedBinaryPayload(
  meta: Record<string, unknown>,
  binary: Uint8Array,
): Uint8Array {
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const payload = new Uint8Array(4 + metaBytes.byteLength + binary.byteLength);
  const view = new DataView(payload.buffer);
  view.setUint32(0, metaBytes.byteLength, true);
  payload.set(metaBytes, 4);
  payload.set(binary, 4 + metaBytes.byteLength);
  return payload;
}
