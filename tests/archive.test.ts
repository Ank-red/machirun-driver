/** ArchiveService の Zip Slip / Zip Bomb 対策およびバイナリパッキング単体テスト */
import { describe, expect, spyOn, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import {
  ArchiveService,
  isOggOpusBytes,
  MAX_ZIP_ENTRY_COUNT,
  MAX_ZIP_ENTRY_SIZE_BYTES,
  MAX_ZIP_TOTAL_SIZE_BYTES,
  packFramedBinaryPayload,
  sanitizeMchrnFileName,
  validateSafeAssetFileName,
  validateZipEntryPath,
} from "../src/core/archive.ts";
import { packBlobSyncPayload } from "../src/core/lcdSync.ts";

/**
 * 指定エントリ名の Local File Header / Central Directory Header の uncompressed size を
 * 0 へ書き換えた偽装ヘッダ ZIP バイト列を生成する（Zip Bomb 偽装テスト用）
 */
function forgeUncompressedSizeZero(
  source: Uint8Array,
  targetEntryName: string,
): Uint8Array {
  const bytes = new Uint8Array(source);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nameBytes = strToU8(targetEntryName);

  let patchedLocal = 0;
  let patchedCentral = 0;

  for (let i = 0; i + 30 <= bytes.length; i++) {
    const sig = view.getUint32(i, true);
    // Local File Header (PK\x03\x04)
    if (sig === 0x04034b50) {
      const nameLen = view.getUint16(i + 26, true);
      if (nameLen === nameBytes.length && i + 30 + nameLen <= bytes.length) {
        const matched = nameBytes.every((b, idx) => bytes[i + 30 + idx] === b);
        if (matched) {
          view.setUint32(i + 22, 0, true);
          patchedLocal += 1;
        }
      }
    }
    // Central Directory Header (PK\x01\x02)
    if (sig === 0x02014b50 && i + 46 <= bytes.length) {
      const nameLen = view.getUint16(i + 28, true);
      if (nameLen === nameBytes.length && i + 46 + nameLen <= bytes.length) {
        const matched = nameBytes.every((b, idx) => bytes[i + 46 + idx] === b);
        if (matched) {
          view.setUint32(i + 24, 0, true);
          patchedCentral += 1;
        }
      }
    }
  }

  expect(patchedLocal).toBe(1);
  expect(patchedCentral).toBe(1);
  return bytes;
}

describe("ArchiveService Zip Slip / Zip Bomb 対策・読込堅牢化", () => {
  test("既定上限値が単一 64MB / 合計 512MB / 2,000 件に設定されている", () => {
    expect(MAX_ZIP_ENTRY_SIZE_BYTES).toBe(64 * 1024 * 1024);
    expect(MAX_ZIP_TOTAL_SIZE_BYTES).toBe(512 * 1024 * 1024);
    expect(MAX_ZIP_ENTRY_COUNT).toBe(2_000);
  });

  test("validateZipEntryPath が Zip Slip・絶対パス・ドライブ文字・制御文字を拒否する", () => {
    expect(validateZipEntryPath("preset.json")).toBe(true);
    expect(validateZipEntryPath("image/slide_01.avif")).toBe(true);
    expect(validateZipEntryPath("audio/voice_01.opus")).toBe(true);

    expect(validateZipEntryPath("")).toBe(false);
    expect(validateZipEntryPath("../preset.json")).toBe(false);
    expect(validateZipEntryPath("image/../../secret.txt")).toBe(false);
    expect(validateZipEntryPath("/etc/passwd")).toBe(false);
    expect(validateZipEntryPath("\\windows\\win.ini")).toBe(false);
    expect(validateZipEntryPath("image\\bad.avif")).toBe(false);
    expect(validateZipEntryPath("C:bad.txt")).toBe(false);
    expect(validateZipEntryPath("image/bad\x00.avif")).toBe(false);
    expect(validateZipEntryPath("image/./bad.avif")).toBe(false);
  });

  test("validateSafeAssetFileName がディレクトリトラバーサルを含むアセット名を拒否する", () => {
    expect(validateSafeAssetFileName("slide_01.avif")).toBe(true);
    expect(validateSafeAssetFileName("")).toBe(false);
    expect(validateSafeAssetFileName("..")).toBe(false);
    expect(validateSafeAssetFileName("../evil.avif")).toBe(false);
    expect(validateSafeAssetFileName("sub/evil.avif")).toBe(false);
    expect(validateSafeAssetFileName("sub\\evil.avif")).toBe(false);
    expect(validateSafeAssetFileName("bad\x00.avif")).toBe(false);
  });

  test("sanitizeMchrnFileName が OS 禁止文字・制御文字・Windows 予約名を安全化する", () => {
    expect(sanitizeMchrnFileName("町林循環線")).toBe("町林循環線.mchrn");
    expect(sanitizeMchrnFileName('A/B\\C:D*E?F"G<H>I|J\x01')).toBe(
      "A_B_C_D_E_F_G_H_I_J_.mchrn",
    );
    expect(sanitizeMchrnFileName("CON")).toBe("_CON.mchrn");
    expect(sanitizeMchrnFileName("...   ...")).toBe("preset.mchrn");
    expect(sanitizeMchrnFileName("line1.mchrn")).toBe("line1.mchrn");
  });

  test("正常な .mchrn アーカイブを安全に展開できる", () => {
    const zipBytes = zipSync({
      "preset.json": strToU8(
        JSON.stringify({
          meta: { name: "テスト路線", routeName: "101系統" },
          images: { img1: { fileName: "bg.avif", originalName: "bg.png" } },
          audios: {},
        }),
      ),
      "timetable.csv": strToU8("便名,発車\n1便,08:00"),
      "image/bg.avif": new Uint8Array([1, 2, 3, 4]),
    });

    const loaded = ArchiveService.importFromBytes(zipBytes);
    try {
      expect(loaded.preset.meta.name).toBe("テスト路線");
      expect(loaded.preset.meta.routeName).toBe("101系統");
      expect(loaded.imageBlobs["bg.avif"]).toEqual(
        new Uint8Array([1, 2, 3, 4]),
      );
      expect(typeof loaded.imageUrls["img1"]).toBe("string");
    } finally {
      for (const u of Object.values(loaded.imageUrls)) URL.revokeObjectURL(u);
      for (const u of Object.values(loaded.audioUrls)) URL.revokeObjectURL(u);
    }
  });

  test("Zip Slip を含むアーカイブの展開を拒否する", () => {
    const zipBytes = zipSync({
      "preset.json": strToU8("{}"),
      "../escape.txt": strToU8("pwn"),
    });

    expect(() => ArchiveService.importFromBytes(zipBytes)).toThrow(
      "不正なファイルパス",
    );
  });

  test("preset.json 内の不正なアセットファイル名を参照するアーカイブを拒否し、先行生成済み Object URL を解放する", () => {
    const revokeSpy = spyOn(URL, "revokeObjectURL");
    const zipBytes = zipSync({
      "preset.json": strToU8(
        JSON.stringify({
          images: {
            img1: { fileName: "valid.avif", originalName: "ok.png" },
            img2: { fileName: "../escape.avif", originalName: "x.png" },
          },
        }),
      ),
      "image/valid.avif": new Uint8Array([1, 2, 3, 4]),
    });

    try {
      expect(() => ArchiveService.importFromBytes(zipBytes)).toThrow(
        "画像アセットのファイル名が不正です",
      );
      expect(revokeSpy).toHaveBeenCalled();
    } finally {
      revokeSpy.mockRestore();
    }
  });

  test("preset.json が配列・null・プリミティブ・不正フィールド型の場合は拒否する", () => {
    for (const badJson of [
      "[]",
      "null",
      "123",
      '"text"',
      "true",
      '{"meta": []}',
      '{"actions": {}}',
      '{"images": "invalid"}',
      "{broken-json",
    ]) {
      const zipBytes = zipSync({
        "preset.json": strToU8(badJson),
      });
      expect(() => ArchiveService.importFromBytes(zipBytes)).toThrow();
    }
  });

  test("単一エントリサイズ上限 (64MB) を超える Zip Bomb を拒否する", () => {
    const oversize = new Uint8Array(MAX_ZIP_ENTRY_SIZE_BYTES + 1);
    const zipBytes = zipSync({
      "preset.json": strToU8("{}"),
      "image/bomb.avif": [oversize, { level: 9 }],
    });

    expect(() => ArchiveService.importFromBytes(zipBytes)).toThrow(
      "エントリサイズが上限",
    );
  });

  test("ZIP ヘッダの originalSize を 0 に偽装した圧縮 Zip Bomb をストリーミング展開途中で即遮断する", () => {
    // 256 KiB のゼロ配列を高圧縮し、ヘッダ上の展開後サイズを 0 に改ざん
    const payload = new Uint8Array(256 * 1024);
    const rawZip = zipSync({
      "preset.json": strToU8("{}"),
      "image/forged.avif": [payload, { level: 9 }],
    });
    const forgedZip = forgeUncompressedSizeZero(rawZip, "image/forged.avif");

    expect(() =>
      ArchiveService.importFromBytes(forgedZip, {
        maxEntryBytes: 32 * 1024,
        maxTotalBytes: 64 * 1024,
      }),
    ).toThrow("エントリサイズが上限");

    expect(() =>
      ArchiveService.importFromBytes(forgedZip, {
        maxEntryBytes: 512 * 1024,
        maxTotalBytes: 64 * 1024,
      }),
    ).toThrow("アーカイブ全体の展開サイズが上限");
  });

  test("エントリ数上限 (2,000 件) の境界では許可し、+1 件 (2,001 件) で拒否する", () => {
    const justRightEntries: Record<string, Uint8Array> = {
      "preset.json": strToU8("{}"),
    };
    for (let i = 1; i < MAX_ZIP_ENTRY_COUNT; i++) {
      justRightEntries[`extra/${i}.txt`] = new Uint8Array(0);
    }
    const okZip = zipSync(justRightEntries);
    expect(() => ArchiveService.importFromBytes(okZip)).not.toThrow();

    const overEntries: Record<string, Uint8Array> = {
      ...justRightEntries,
      "extra/overflow.txt": new Uint8Array(0),
    };
    const badZip = zipSync(overEntries);
    expect(() => ArchiveService.importFromBytes(badZip)).toThrow(
      "エントリ数が上限",
    );
  });

  test("合計展開サイズ上限の境界では許可し、+1 バイト超過で拒否する", () => {
    const zipBytes = zipSync({
      "preset.json": strToU8("{}"),
      "timetable.csv": new Uint8Array(10),
      "image/a.avif": new Uint8Array(18),
    });

    expect(() =>
      ArchiveService.importFromBytes(zipBytes, { maxTotalBytes: 30 }),
    ).not.toThrow();
    expect(() =>
      ArchiveService.importFromBytes(zipBytes, { maxTotalBytes: 29 }),
    ).toThrow("アーカイブ全体の展開サイズが上限");
  });
});

describe("Ogg Opus 判定および Raw IPC バイナリパッキング", () => {
  /** 先頭パケット文字列を格納した最小 Ogg ページを生成するテストヘルパー */
  function buildOggPage(firstPacket: Uint8Array): Uint8Array {
    const out = new Uint8Array(27 + 1 + firstPacket.byteLength);
    // "OggS" + version 0
    out.set([0x4f, 0x67, 0x67, 0x53, 0x00], 0);
    // page_segments = 1, segment_table[0] = firstPacket.length
    out[26] = 1;
    out[27] = firstPacket.byteLength;
    out.set(firstPacket, 28);
    return out;
  }

  test("isOggOpusBytes が Ogg Opus を許可し、Ogg Vorbis や不正バイト列を拒否する", () => {
    const opusPacket = new Uint8Array(19);
    opusPacket.set(strToU8("OpusHead"), 0);
    expect(isOggOpusBytes(buildOggPage(opusPacket))).toBe(true);

    // Ogg Vorbis (\x01vorbis)
    const vorbisPacket = new Uint8Array(30);
    vorbisPacket[0] = 0x01;
    vorbisPacket.set(strToU8("vorbis"), 1);
    expect(isOggOpusBytes(buildOggPage(vorbisPacket))).toBe(false);

    // 非 Ogg (RIFF/WAV 等) や短すぎる配列
    expect(isOggOpusBytes(strToU8("RIFF....WAVEfmt "))).toBe(false);
    expect(isOggOpusBytes(new Uint8Array(10))).toBe(false);
  });

  test("packFramedBinaryPayload が日本語メタ JSON と生バイナリを長さプレフィックス付きでパックできる", () => {
    const body = new Uint8Array([1, 2, 3, 4]);
    const packed = packFramedBinaryPayload(
      { path: "C:\\データ\\路線.mchrn" },
      body,
    );
    const view = new DataView(
      packed.buffer,
      packed.byteOffset,
      packed.byteLength,
    );
    const metaLen = view.getUint32(0, true);
    const metaJson = new TextDecoder().decode(packed.subarray(4, 4 + metaLen));
    expect(JSON.parse(metaJson)).toEqual({ path: "C:\\データ\\路線.mchrn" });
    expect(packed.subarray(4 + metaLen)).toEqual(body);
  });

  test("packBlobSyncPayload が keepNames と upserts を仕様通りのバイト列へパックできる", () => {
    const packed = packBlobSyncPayload(
      ["a.avif", "b.avif"],
      [["b.avif", new Uint8Array([7, 8, 9])]],
    );
    const view = new DataView(
      packed.buffer,
      packed.byteOffset,
      packed.byteLength,
    );
    expect(view.getUint32(0, true)).toBe(2);
    expect(packed.byteLength).toBe(4 + (4 + 6) + (4 + 6) + 4 + (4 + 6 + 4 + 3));
  });
});
