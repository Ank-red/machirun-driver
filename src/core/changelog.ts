/** ビルド時注入の変更履歴リリース配列をソフトウェア情報画面（`AboutPanel`）向けへ整形する純粋ヘルパー */
import type { ReleaseChangeGroup, ReleaseNoteEntry, ToneRole } from "aquarim";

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

/** 内部コミット除外済みのバージョン別変更履歴レコード */
export interface FilteredChangelogRelease {
  readonly version: string;
  readonly date?: string;
  readonly commits: { readonly message: string }[];
}

type PublicChangePrefix = "add" | "change" | "fix" | "remove" | "other";

const INTERNAL_COMMIT_PATTERN =
  /^(?:dev|chore|ci|test|build)(?:\([^)]*\))?!?\s*[:：]/i;
const PUBLIC_PREFIX_PATTERN = /^\s*(add|change|fix|remove)\s*:\s*/i;

const CHANGE_GROUP_META: Readonly<
  Record<
    PublicChangePrefix,
    {
      readonly id: string;
      readonly label: string;
      readonly icon: string;
      readonly tone: ToneRole;
    }
  >
> = {
  add: {
    id: "add",
    label: "新機能・追加",
    icon: "add_circle",
    tone: "primary",
  },
  change: {
    id: "change",
    label: "変更・改善",
    icon: "sync",
    tone: "secondary",
  },
  fix: {
    id: "fix",
    label: "不具合修正",
    icon: "bug_report",
    tone: "info",
  },
  remove: {
    id: "remove",
    label: "削除・廃止",
    icon: "remove",
    tone: "error",
  },
  other: {
    id: "other",
    label: "その他",
    icon: "info",
    tone: "neutral",
  },
};

const GROUP_ORDER: readonly PublicChangePrefix[] = [
  "add",
  "change",
  "fix",
  "remove",
  "other",
];

/** `@ankred/toolkit-dev/vite` が注入した変更履歴リリース配列から内部コミットを除外して返す */
export function buildAboutChangelogReleases(
  rawReleases: readonly RawChangelogRelease[],
): FilteredChangelogRelease[] {
  const result: FilteredChangelogRelease[] = [];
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

/** 変更履歴リリース配列を `aquarim` の `AboutPanel` 用 `ReleaseNoteEntry[]` へカテゴリ分類して変換する */
export function buildAquarimReleaseNotes(
  rawReleases: readonly RawChangelogRelease[],
): ReleaseNoteEntry[] {
  const filtered = buildAboutChangelogReleases(rawReleases);
  return filtered.map((rel) => {
    const buckets = new Map<PublicChangePrefix, string[]>();
    for (const commit of rel.commits) {
      const firstLine = commit.message.split(/\r?\n/, 1)[0] ?? "";
      const match = PUBLIC_PREFIX_PATTERN.exec(firstLine);
      const key = (match?.[1]?.toLowerCase() ?? "other") as PublicChangePrefix;
      const summary = firstLine.replace(PUBLIC_PREFIX_PATTERN, "").trim();
      if (!summary) continue;
      const list = buckets.get(key);
      if (list) {
        list.push(summary);
      } else {
        buckets.set(key, [summary]);
      }
    }

    const groups: ReleaseChangeGroup[] = [];
    for (const key of GROUP_ORDER) {
      const items = buckets.get(key);
      if (!items || items.length === 0) continue;
      const meta = CHANGE_GROUP_META[key];
      groups.push({
        id: meta.id,
        label: meta.label,
        icon: meta.icon,
        tone: meta.tone,
        items,
      });
    }

    return {
      version: rel.version,
      ...(rel.date ? { date: rel.date } : {}),
      groups,
    };
  });
}
