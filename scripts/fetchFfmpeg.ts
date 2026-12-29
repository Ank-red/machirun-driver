/** 定期安定版（n<major>.<minor>）自動解決・SHA-256 厳格検証付きで OS 別 FFmpeg サイドカーを取得するスクリプト */
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { $ } from "bun";

const BIN_DIR = path.resolve("src-tauri", "binaries");
const FORCE = process.argv.includes("--force");

/** GitHub Releases API のプライマリ取得先（最新リリース） */
export const FFMPEG_LATEST_RELEASE_API_URL =
  "https://api.github.com/repos/FFmpeg-Builds/FFmpeg-Builds/releases/tags/latest";

/** GitHub Releases API のフォールバック取得先（直近リリース一覧） */
export const FFMPEG_RELEASES_FALLBACK_API_URL =
  "https://api.github.com/repos/FFmpeg-Builds/FFmpeg-Builds/releases?per_page=20";

/** 許可するダウンロード URL プレフィックス */
export const ALLOWED_DOWNLOAD_URL_PREFIX =
  "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/";

const USER_AGENT = "machirun-driver-ffmpeg-fetcher";

const STABLE_GPL_ASSET_PATTERN =
  /^ffmpeg-n(\d+)\.(\d+)(?:\.(\d+))?-(?:latest|\d+-g[0-9a-f]+)-(win64|linux64)-gpl-(\d+)\.(\d+)\.(zip|tar\.xz)$/;

const DIGEST_SHA256_PATTERN = /^sha256:([0-9a-fA-F]{64})$/i;
const CHECKSUM_LINE_PATTERN = /^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/;

/** プラットフォーム別の FFmpeg 取得仕様 */
export interface PlatformFfmpegSpec {
  /** アセットファイル名に含まれる OS トークン（`"win64"` または `"linux64"`） */
  osToken: "win64" | "linux64";
  /** アーカイブ拡張子（`"zip"` または `"tar.xz"`） */
  ext: "zip" | "tar.xz";
  /** `src-tauri/binaries/` 配下へ配置するサイドカーファイル名 */
  outName: string;
  /** Windows ターゲットかどうか */
  isWindows: boolean;
}

/** 定期安定版 GPL アセット名から抽出したバージョン情報 */
export interface StableGplAssetVersion {
  /** メジャーバージョン番号（非負整数） */
  major: number;
  /** マイナーバージョン番号（非負整数） */
  minor: number;
  /** パッチバージョン番号（非負整数、省略時は `0`） */
  patch: number;
  /** リリース系列表記（例: `"9.1"`） */
  series: string;
}

/** リリース JSON から選定された定期安定版 FFmpeg アセット情報 */
export interface SelectedStableFfmpegAsset {
  /** アセットファイル名 */
  name: string;
  /** 検証済みダウンロード URL */
  url: string;
  /** 所属リリースタグ名（未提供時は `null`） */
  tagName: string | null;
  /** アセット名から抽出したバージョン情報 */
  version: StableGplAssetVersion;
  /** 解決済みの SHA-256 ハッシュ（小文字 16 進 64 文字、未確定時は `null`） */
  sha256: string | null;
  /** 同リリース内 `checksums.sha256` の検証済みダウンロード URL（未存在時は `null`） */
  checksumsUrl: string | null;
  /** 配置先のサイドカーバイナリ名 */
  outName: string;
  /** Windows ターゲットかどうか */
  isWindows: boolean;
}

/** 検証済みで確定した FFmpeg ダウンロード対象情報 */
export interface FfmpegTargetInfo {
  /** 検証済みダウンロード URL */
  url: string;
  /** 期待されるアーカイブの SHA-256（小文字 16 進 64 文字） */
  sha256: string;
  /** 配置先のサイドカーバイナリ名 */
  outName: string;
  /** Windows ターゲットかどうか */
  isWindows: boolean;
  /** 解決されたアセットファイル名 */
  assetName: string;
  /** 解決されたリリース系列表記（例: `"9.1"`） */
  series: string;
  /** 所属リリースタグ名（未提供時は `null`） */
  tagName: string | null;
}

const PLATFORM_SPECS: Record<"win32" | "linux", PlatformFfmpegSpec> = {
  win32: {
    osToken: "win64",
    ext: "zip",
    outName: "ffmpeg-x86_64-pc-windows-msvc.exe",
    isWindows: true,
  },
  linux: {
    osToken: "linux64",
    ext: "tar.xz",
    outName: "ffmpeg-x86_64-unknown-linux-gnu",
    isWindows: false,
  },
};

/**
 * 指定プラットフォームに対応する FFmpeg 取得仕様を返す
 *
 * @param platform 対象プラットフォーム（省略時は `process.platform`）
 * @returns プラットフォーム仕様
 */
export function getPlatformSpec(
  platform: NodeJS.Platform = process.platform,
): PlatformFfmpegSpec {
  if (platform === "win32") {
    return { ...PLATFORM_SPECS.win32 };
  }
  if (platform === "linux") {
    return { ...PLATFORM_SPECS.linux };
  }
  throw new Error(`未対応のプラットフォームです: ${platform}`);
}

/**
 * アセット名が対象プラットフォームの定期安定版 GPL 静的ビルド形式に一致するか検証し、バージョン情報を抽出する `master`
 * 開発版、`lgpl`、`shared`、`arm64` 等の非対象アセットは `null` で除外する
 *
 * @param name GitHub Releases のアセットファイル名
 * @param platform 対象プラットフォーム（省略時は `process.platform`）
 * @returns 一致時はバージョン情報、不一致時は `null`
 */
export function parseStableGplAssetName(
  name: string,
  platform: NodeJS.Platform = process.platform,
): StableGplAssetVersion | null {
  const spec = getPlatformSpec(platform);
  const match = STABLE_GPL_ASSET_PATTERN.exec(name);
  if (!match) return null;

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] !== undefined ? Number(match[3]) : 0;
  const osToken = match[4];
  const tailMajor = Number(match[5]);
  const tailMinor = Number(match[6]);
  const ext = match[7];

  if (
    osToken !== spec.osToken ||
    ext !== spec.ext ||
    major !== tailMajor ||
    minor !== tailMinor
  ) {
    return null;
  }

  return {
    major,
    minor,
    patch,
    series: `${major}.${minor}`,
  };
}

/**
 * GitHub API の `digest` 値、または `checksums.sha256` 本文から対象アセットの SHA-256 ハッシュを抽出する
 *
 * @param digest GitHub Release アセットの `digest` フィールド
 * @param assetName 対象アセットのファイル名
 * @param checksumsText `checksums.sha256` のテキスト本文（任意）
 * @returns 小文字 16 進 64 文字の SHA-256 ハッシュ、抽出できない場合は `null`
 */
export function parseSha256FromDigestOrChecksums(
  digest: unknown,
  assetName: string,
  checksumsText?: string,
): string | null {
  if (typeof digest === "string") {
    const digestMatch = DIGEST_SHA256_PATTERN.exec(digest.trim());
    if (digestMatch?.[1]) {
      return digestMatch[1].toLowerCase();
    }
  }

  if (typeof checksumsText === "string" && checksumsText.length > 0) {
    for (const line of checksumsText.split(/\r?\n/)) {
      const lineMatch = CHECKSUM_LINE_PATTERN.exec(line);
      if (lineMatch?.[1] && lineMatch[2] === assetName) {
        return lineMatch[1].toLowerCase();
      }
    }
  }

  return null;
}

/**
 * GitHub Release JSON から対象プラットフォーム向けの最高バージョン定期安定版 GPL アセットを選定する ダウンロード URL
 * が許可プレフィックスで始まらない候補は除外する
 *
 * @param releaseJson GitHub Releases API の単一リリース JSON
 * @param platform 対象プラットフォーム（省略時は `process.platform`）
 * @param checksumsText 同リリースの `checksums.sha256` 本文（任意）
 * @returns 選定された安定版アセット情報、該当候補がない場合は `null`
 */
export function selectBestStableFfmpegAsset(
  releaseJson: unknown,
  platform: NodeJS.Platform = process.platform,
  checksumsText?: string,
): SelectedStableFfmpegAsset | null {
  const spec = getPlatformSpec(platform);
  const rawAssets = isRecord(releaseJson) ? releaseJson["assets"] : undefined;
  if (!isRecord(releaseJson) || !Array.isArray(rawAssets)) {
    return null;
  }

  const rawTagName = releaseJson["tag_name"];
  const tagName = typeof rawTagName === "string" ? rawTagName : null;

  let checksumsUrl: string | null = null;
  const candidates: Array<{
    name: string;
    url: string;
    digest: unknown;
    version: StableGplAssetVersion;
  }> = [];

  for (const rawAsset of rawAssets) {
    if (!isRecord(rawAsset)) continue;
    const name = rawAsset["name"];
    const url = rawAsset["browser_download_url"];
    if (typeof name !== "string" || typeof url !== "string") continue;
    if (!url.startsWith(ALLOWED_DOWNLOAD_URL_PREFIX)) continue;

    if (name === "checksums.sha256") {
      checksumsUrl = url;
      continue;
    }

    const version = parseStableGplAssetName(name, platform);
    if (!version) continue;

    candidates.push({
      name,
      url,
      digest: rawAsset["digest"],
      version,
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    if (b.version.major !== a.version.major) {
      return b.version.major - a.version.major;
    }
    if (b.version.minor !== a.version.minor) {
      return b.version.minor - a.version.minor;
    }
    if (b.version.patch !== a.version.patch) {
      return b.version.patch - a.version.patch;
    }
    return a.name.localeCompare(b.name);
  });

  const best = candidates[0];
  if (!best) return null;

  const sha256 = parseSha256FromDigestOrChecksums(
    best.digest,
    best.name,
    checksumsText,
  );

  return {
    name: best.name,
    url: best.url,
    tagName,
    version: best.version,
    sha256,
    checksumsUrl,
    outName: spec.outName,
    isWindows: spec.isWindows,
  };
}

/**
 * バイト列の SHA-256 ハッシュを算出し、期待値と一致することを検証する
 *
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
 * GitHub Releases API から最新の定期安定版 GPL FFmpeg アセットと SHA-256 を解決する `tags/latest`
 * を優先し、解決不能時のみ `releases?per_page=20` を順に走査する SHA-256
 * が確定できない場合は例外を送出する（Fail-Closed）
 *
 * @param platform 対象プラットフォーム（省略時は `process.platform`）
 * @param fetchFn HTTP 取得関数（単体テストで差し替え可能）
 * @returns SHA-256 確定済みのダウンロード対象情報
 */
export async function resolveStableFfmpegTarget(
  platform: NodeJS.Platform = process.platform,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<FfmpegTargetInfo> {
  // プラットフォーム未対応は通信前に即座に拒否する
  getPlatformSpec(platform);
  const headers = buildGitHubApiHeaders();
  const reasons: string[] = [];

  try {
    const latestRes = await fetchFn(FFMPEG_LATEST_RELEASE_API_URL, { headers });
    if (latestRes.ok) {
      const latestJson: unknown = await latestRes.json();
      const resolved = await finalizeReleaseTarget(
        latestJson,
        platform,
        fetchFn,
      );
      if (resolved) {
        return resolved;
      }
      reasons.push(
        "tags/latest に SHA-256 検証可能な定期安定版 GPL アセットがありませんでした",
      );
    } else {
      reasons.push(`tags/latest の取得失敗: HTTP ${latestRes.status}`);
    }
  } catch (err) {
    reasons.push(`tags/latest の取得例外: ${formatErrorMessage(err)}`);
  }

  const listResolved = await resolveFromReleaseList(
    platform,
    fetchFn,
    headers,
    reasons,
  );
  if (listResolved) {
    return listResolved;
  }

  throw new Error(
    `SHA-256 検証済みの定期安定版 FFmpeg を解決できませんでした: ${reasons.join(" / ")}`,
  );
}

/** Releases 一覧 API から SHA-256 検証可能な定期安定版 GPL アセットを探索する */
async function resolveFromReleaseList(
  platform: NodeJS.Platform,
  fetchFn: typeof fetch,
  headers: Record<string, string>,
  reasons: string[],
): Promise<FfmpegTargetInfo | null> {
  try {
    const listRes = await fetchFn(FFMPEG_RELEASES_FALLBACK_API_URL, {
      headers,
    });
    if (!listRes.ok) {
      reasons.push(`releases 一覧の取得失敗: HTTP ${listRes.status}`);
      return null;
    }
    const listJson: unknown = await listRes.json();
    if (!Array.isArray(listJson)) {
      reasons.push("releases 一覧レスポンスが配列ではありません");
      return null;
    }
    for (const release of listJson) {
      if (isRecord(release) && release["draft"] === true) continue;
      const resolved = await finalizeReleaseTarget(release, platform, fetchFn);
      if (resolved) {
        return resolved;
      }
    }
    reasons.push(
      "直近 20 件のリリース内に SHA-256 検証可能な定期安定版 GPL アセットがありませんでした",
    );
    return null;
  } catch (err) {
    reasons.push(`releases 一覧の取得例外: ${formatErrorMessage(err)}`);
    return null;
  }
}

/** FFmpeg の GPL 静的ビルドを定期安定版から自動解決し、SHA-256 検証後に `src-tauri/binaries/` へ配置する */
export async function main(): Promise<void> {
  const spec = getPlatformSpec();
  const destPath = path.join(BIN_DIR, spec.outName);

  if (!FORCE && (await Bun.file(destPath).exists())) {
    console.log(`✅ FFmpeg は既に配置済みです: ${spec.outName}`);
    return;
  }

  console.log("🔎 最新の定期安定版 FFmpeg リリースを解決中...");
  const target = await resolveStableFfmpegTarget();
  console.log(
    `🎯 解決完了: ${target.assetName} (FFmpeg ${target.series} / タグ: ${target.tagName ?? "不明"})`,
  );

  await mkdir(BIN_DIR, { recursive: true });
  const tempDir = path.join(BIN_DIR, ".tmp_ffmpeg");
  await rm(tempDir, { recursive: true, force: true });
  await mkdir(tempDir, { recursive: true });

  try {
    console.log(`⬇️ FFmpeg をダウンロード中... (${target.url})`);
    const res = await fetch(target.url);
    if (!res.ok) {
      throw new Error(`ダウンロード失敗: HTTP ${res.status}`);
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    console.log("🔐 SHA-256 ハッシュを検証中...");
    const verifiedHash = verifySha256Hex(bytes, target.sha256);
    console.log(`✅ SHA-256 検証成功: ${verifiedHash}`);

    const archivePath = path.join(
      tempDir,
      target.isWindows ? "ffmpeg.zip" : "ffmpeg.tar.xz",
    );
    await Bun.write(archivePath, bytes);

    console.log("📦 アーカイブを展開中...");
    if (target.isWindows) {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function buildGitHubApiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": USER_AGENT,
  };
  const token = (
    process.env["GITHUB_TOKEN"] ||
    process.env["GH_TOKEN"] ||
    ""
  ).trim();
  if (token.length > 0) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function finalizeReleaseTarget(
  releaseJson: unknown,
  platform: NodeJS.Platform,
  fetchFn: typeof fetch,
): Promise<FfmpegTargetInfo | null> {
  const candidate = selectBestStableFfmpegAsset(releaseJson, platform);
  if (!candidate) {
    return null;
  }

  let sha256 = candidate.sha256;
  if (!sha256 && candidate.checksumsUrl) {
    // リダイレクト先への認証ヘッダ漏洩を防ぐため Bearer トークンを付与しない
    const checksumRes = await fetchFn(candidate.checksumsUrl, {
      headers: {
        Accept: "text/plain",
        "User-Agent": USER_AGENT,
      },
    });
    if (checksumRes.ok) {
      const checksumsText = await checksumRes.text();
      sha256 = parseSha256FromDigestOrChecksums(
        undefined,
        candidate.name,
        checksumsText,
      );
    }
  }

  if (!sha256) {
    return null;
  }

  return {
    url: candidate.url,
    sha256,
    outName: candidate.outName,
    isWindows: candidate.isWindows,
    assetName: candidate.name,
    series: candidate.version.series,
    tagName: candidate.tagName,
  };
}

if (import.meta.main) {
  await main();
}
