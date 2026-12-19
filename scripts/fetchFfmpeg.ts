/** 固定タグ・SHA-256 検証付きで OS 別 FFmpeg サイドカーを取得するスクリプト */
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { $ } from "bun";

const BIN_DIR = path.resolve("src-tauri", "binaries");
const FORCE = process.argv.includes("--force");

/** ピン留めされた FFmpeg リリース情報 */
export interface FfmpegTargetInfo {
  /** 固定タグ付きダウンロード URL */
  url: string;
  /** 期待されるアーカイブの SHA-256（小文字 16 進 64 文字） */
  sha256: string;
  /** 配置先のサイドカーバイナリ名 */
  outName: string;
  /** Windows ターゲットかどうか */
  isWindows: boolean;
}

/** 不変タグ `autobuild-2026-12-07-13-42`（FFmpeg 9.1 安定版）のターゲット定義 */
const FFMPEG_TARGETS: Record<"win32" | "linux", FfmpegTargetInfo> = {
  win32: {
    url: "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-07-13-42/ffmpeg-n9.1-12-g79619c55e3-win64-gpl-9.1.zip",
    sha256: "59012303ddd4821c18f2b45e39a1e09a370cdc272a5b126bae7e8f6838aa1e3c",
    outName: "ffmpeg-x86_64-pc-windows-msvc.exe",
    isWindows: true,
  },
  linux: {
    url: "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-07-13-42/ffmpeg-n9.1-12-g79619c55e3-linux64-gpl-9.1.tar.xz",
    sha256: "1457804afa34a9fd0b68b1736ca6c76d0c36cb91748e3128e53d32adb2ed4a11",
    outName: "ffmpeg-x86_64-unknown-linux-gnu",
    isWindows: false,
  },
};

/**
 * 指定プラットフォームに対応する固定タグ・SHA-256 付き FFmpeg ターゲット情報を返す
 * @param platform 対象プラットフォーム（省略時は `process.platform`）
 * @returns ターゲット情報
 */
export function getTargetInfo(
  platform: NodeJS.Platform = process.platform,
): FfmpegTargetInfo {
  if (platform === "win32") {
    return { ...FFMPEG_TARGETS.win32 };
  }
  if (platform === "linux") {
    return { ...FFMPEG_TARGETS.linux };
  }
  throw new Error(`未対応のプラットフォームです: ${platform}`);
}

/**
 * バイト列の SHA-256 ハッシュを算出し、期待値と一致することを検証する
 * @param bytes 検証対象のバイト列
 * @param expected 期待される SHA-256 ハッシュ（16 進 64 文字）
 * @returns 算出された小文字 SHA-256 ハッシュ文字列
 */
export function verifySha256Hex(
  bytes: Uint8Array | ArrayBuffer,
  expected: string,
): string {
  const normalizedExpected = expected.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalizedExpected)) {
    throw new Error(`期待される SHA-256 ハッシュ形式が不正です: ${expected}`);
  }

  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(data);
  const actual = hasher.digest("hex").toLowerCase();

  if (actual !== normalizedExpected) {
    throw new Error(
      `FFmpeg アーカイブの SHA-256 ハッシュ検証に失敗しました (期待: ${normalizedExpected}, 実際: ${actual})`,
    );
  }
  return actual;
}

/**
 * FFmpeg の GPL 静的ビルドを固定タグから取得し、SHA-256 検証後に `src-tauri/binaries/` へ配置する
 */
export async function main(): Promise<void> {
  const { url, sha256, outName, isWindows } = getTargetInfo();
  const destPath = path.join(BIN_DIR, outName);

  if (!FORCE && (await Bun.file(destPath).exists())) {
    console.log(`✅ FFmpeg は既に配置済みです: ${outName}`);
    return;
  }

  await mkdir(BIN_DIR, { recursive: true });
  const tempDir = path.join(BIN_DIR, ".tmp_ffmpeg");
  await rm(tempDir, { recursive: true, force: true });
  await mkdir(tempDir, { recursive: true });

  try {
    console.log(`⬇️ FFmpeg をダウンロード中... (${url})`);
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`ダウンロード失敗: HTTP ${res.status}`);
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    console.log("🔐 SHA-256 ハッシュを検証中...");
    verifySha256Hex(bytes, sha256);

    const archivePath = path.join(
      tempDir,
      isWindows ? "ffmpeg.zip" : "ffmpeg.tar.xz",
    );
    await Bun.write(archivePath, bytes);

    console.log("📦 アーカイブを展開中...");
    if (isWindows) {
      // Windows 10/11 標準の tar コマンドで zip 展開
      await $`tar -xf ${archivePath} -C ${tempDir}`;
      const glob = new Bun.Glob("**/bin/ffmpeg.exe");
      const found = await Array.fromAsync(glob.scan({ cwd: tempDir }));
      if (!found[0]) {
        throw new Error("ffmpeg.exe がアーカイブ内に見つかりません");
      }
      await Bun.write(destPath, Bun.file(path.join(tempDir, found[0])));
    } else {
      await $`tar -xJf ${archivePath} -C ${tempDir}`;
      const glob = new Bun.Glob("**/bin/ffmpeg");
      const found = await Array.fromAsync(glob.scan({ cwd: tempDir }));
      if (!found[0]) {
        throw new Error("ffmpeg がアーカイブ内に見つかりません");
      }
      await Bun.write(destPath, Bun.file(path.join(tempDir, found[0])));
      await $`chmod +x ${destPath}`;
    }

    console.log(`✅ 配置完了: ${destPath}`);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  await main();
}
