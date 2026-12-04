import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { $ } from "bun";

const BIN_DIR = path.resolve("src-tauri", "binaries");
const FORCE = process.argv.includes("--force");

/** 現在のOSに対応するターゲット情報 */
function getTargetInfo(): {
  url: string;
  outName: string;
  isWindows: boolean;
} {
  if (process.platform === "win32") {
    return {
      url: "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip",
      outName: "ffmpeg-x86_64-pc-windows-msvc.exe",
      isWindows: true,
    };
  }
  if (process.platform === "linux") {
    return {
      url: "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz",
      outName: "ffmpeg-x86_64-unknown-linux-gnu",
      isWindows: false,
    };
  }
  throw new Error(`未対応のプラットフォームです: ${process.platform}`);
}

/**
 * FFmpegのGPL静的ビルドを取得して src-tauri/binaries/ へ配置する
 */
async function main(): Promise<void> {
  const { url, outName, isWindows } = getTargetInfo();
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

    const archivePath = path.join(
      tempDir,
      isWindows ? "ffmpeg.zip" : "ffmpeg.tar.xz",
    );
    await Bun.write(archivePath, await res.arrayBuffer());

    console.log("📦 アーカイブを展開中...");
    if (isWindows) {
      // Windows 10/11 標準の tar コマンドで zip 展開
      await $`tar -xf ${archivePath} -C ${tempDir}`;
      const glob = new Bun.Glob("**/bin/ffmpeg.exe");
      const found = await Array.fromAsync(glob.scan({ cwd: tempDir }));
      if (!found[0])
        throw new Error("ffmpeg.exe がアーカイブ内に見つかりません");
      await Bun.write(destPath, Bun.file(path.join(tempDir, found[0])));
    } else {
      await $`tar -xJf ${archivePath} -C ${tempDir}`;
      const glob = new Bun.Glob("**/bin/ffmpeg");
      const found = await Array.fromAsync(glob.scan({ cwd: tempDir }));
      if (!found[0]) throw new Error("ffmpeg がアーカイブ内に見つかりません");
      await Bun.write(destPath, Bun.file(path.join(tempDir, found[0])));
      await $`chmod +x ${destPath}`;
    }

    console.log(`✅ 配置完了: ${destPath}`);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

await main();
