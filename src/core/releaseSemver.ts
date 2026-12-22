/** リリースタグの SemVer 比較・解析およびダウンロード URL 厳格検証ヘルパー */

// --- 定数 ---

/** ダウンロードリンクとして許可するホスト名一覧（小文字） */
export const ALLOWED_RELEASE_DOWNLOAD_HOSTS: ReadonlySet<string> = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

// --- 型定義 ---

/** SemVer 2.0 形式のタグ文字列（`v1.4.0-pre.10` 等）の構造化表現 */
export interface ParsedSemver {
  /** メジャーバージョン番号（0 以上の整数） */
  major: number;
  /** マイナーバージョン番号（0 以上の整数） */
  minor: number;
  /** パッチバージョン番号（0 以上の整数） */
  patch: number;
  /** プレリリース識別子配列（安定版では空配列） */
  prerelease: string[];
}

// --- 公開関数 ---

/**
 * ダウンロード URL が `https:` スキームかつ許可ホストのみを指すことを厳格検証する
 * @param rawUrl 検証対象の URL 文字列
 * @returns 安全な正規化 URL（不正時は `null`）
 */
export function validateReleaseDownloadUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (!ALLOWED_RELEASE_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) {
    return null;
  }

  return parsed.toString();
}

/**
 * SemVer 2.0 形式のタグ文字列（`v1.4.0-pre.10` 等）を構造化パースする
 * @param tag 対象のリリースタグ文字列
 * @returns パース結果（不正形式時は `null`）
 */
export function parseSemverTag(tag: string): ParsedSemver | null {
  const cleaned = tag.trim().replace(/^v/i, "").split("+")[0] ?? "";
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(cleaned);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/**
 * 2 つのリリースタグを SemVer 2.0 優先・公開日時フォールバックで比較する
 * @param tagA 比較元タグ
 * @param tagB 比較先タグ
 * @param publishedAtA 比較元の公開日時 ISO 文字列（任意）
 * @param publishedAtB 比較先の公開日時 ISO 文字列（任意）
 * @returns `tagA > tagB` なら正、`tagA < tagB` なら負、同順位なら 0
 */
export function compareReleaseSemver(
  tagA: string,
  tagB: string,
  publishedAtA?: string,
  publishedAtB?: string,
): number {
  const semA = parseSemverTag(tagA);
  const semB = parseSemverTag(tagB);

  if (semA && semB) {
    if (semA.major !== semB.major) return semA.major - semB.major;
    if (semA.minor !== semB.minor) return semA.minor - semB.minor;
    if (semA.patch !== semB.patch) return semA.patch - semB.patch;

    const aHasPre = semA.prerelease.length > 0;
    const bHasPre = semB.prerelease.length > 0;
    if (!aHasPre && bHasPre) return 1;
    if (aHasPre && !bHasPre) return -1;

    const len = Math.max(semA.prerelease.length, semB.prerelease.length);
    for (let i = 0; i < len; i++) {
      const idA = semA.prerelease[i];
      const idB = semB.prerelease[i];
      if (idA === undefined) return -1;
      if (idB === undefined) return 1;
      if (idA === idB) continue;

      const aIsNum = /^\d+$/.test(idA);
      const bIsNum = /^\d+$/.test(idB);
      if (aIsNum && bIsNum) {
        return Number(idA) - Number(idB);
      }
      if (aIsNum !== bIsNum) {
        return aIsNum ? -1 : 1;
      }
      return idA < idB ? -1 : 1;
    }
  }

  const timeA = publishedAtA ? Date.parse(publishedAtA) : Number.NaN;
  const timeB = publishedAtB ? Date.parse(publishedAtB) : Number.NaN;
  if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
    return timeA - timeB;
  }

  if (semA && !semB) return 1;
  if (!semA && semB) return -1;
  return 0;
}
