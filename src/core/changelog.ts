/** ビルド時注入の変更履歴リリース配列を共通設定画面向けへ整形するヘルパー */
import type { SettingsChangelogRelease } from "@ankred/toolkit-ui/types";

/** `__APP_CHANGELOG__`（`releases` 形式）の最小互換入力型 */
export interface RawChangelogRelease {
  /** リリースバージョン表記（例: `"v2.0.6"` または `"開発中 (未リリース)"`） */
  readonly version?: string;
  /** リリース日（YYYY-MM-DD） */
  readonly date?: string;
  /** リリースに含まれるコミット一覧 */
  readonly commits?: ReadonlyArray<
    string | { readonly message?: string; readonly subject?: string }
  >;
}

const INTERNAL_COMMIT_PATTERN =
  /^(?:dev|chore|ci|test|build)(?:\([^)]*\))?!?\s*[:：]/i;

/**
 * `@ankred/toolkit-dev/vite` が注入した変更履歴リリース配列から内部コミットを除外し、
 * `@ankred/toolkit-ui` の `SettingsAboutPanel` 互換形式へ整形する
 */
export function buildAboutChangelogReleases(
  rawReleases: readonly RawChangelogRelease[],
): SettingsChangelogRelease[] {
  const result: SettingsChangelogRelease[] = [];
  for (const rel of rawReleases) {
    const rawVersion = (rel.version ?? "").trim();
    if (!rawVersion) continue;
    const version = /^\d+\.\d+\.\d+/.test(rawVersion)
      ? `v${rawVersion}`
      : rawVersion;
    const commits: { message: string }[] = [];
    for (const item of rel.commits ?? []) {
      const message = (
        typeof item === "string" ? item : (item.message ?? item.subject ?? "")
      ).trim();
      if (
        !message ||
        INTERNAL_COMMIT_PATTERN.test(message) ||
        /^temp$/i.test(message)
      ) {
        continue;
      }
      commits.push({ message });
    }
    if (commits.length === 0) continue;
    result.push({
      version,
      ...(rel.date ? { date: rel.date } : {}),
      commits,
    });
  }
  return result;
}
