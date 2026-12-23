/** コミット履歴のバージョン・カテゴリ別整形ヘルパー */
import type { CommitEntry } from "./types.ts";

/** 整形後のコミット表示アイテム */
export interface CommitItem {
  /** 短縮コミットハッシュ */
  hash: string;
  /** コミット日付 */
  date: string;
  /** 接頭辞除去後の表示メッセージ */
  message: string;
}

/** カテゴリごとに分類されたコミットグループ */
export interface CategoryGroup {
  /** カテゴリ識別キー */
  key: string;
  /** 表示ラベル */
  label: string;
  /** Material Symbols アイコン名 */
  icon: string;
  /** カテゴリに属するコミット一覧 */
  commits: CommitItem[];
}

/** リリースバージョン単位のセクション */
export interface ReleaseSection {
  /** 表示用バージョンラベル（例: "v1.4.0"） */
  version: string;
  /** リリース日付 */
  date: string;
  /** カテゴリ別コミット一覧 */
  categories: CategoryGroup[];
}

/** コミットプレフィックスと表示カテゴリの定義 */
export interface CategoryRule {
  /** カテゴリ識別キー */
  key: string;
  /** 表示ラベル */
  label: string;
  /** Material Symbols アイコン名 */
  icon: string;
  /** 対応する小文字コミット接頭辞一覧 */
  prefixes: string[];
}

/** コミットプレフィックスと表示カテゴリの共通ルール一覧 */
export const CATEGORY_RULES: readonly CategoryRule[] = [
  {
    key: "add",
    label: "追加",
    icon: "add_circle",
    prefixes: ["add", "feat", "feature", "new"],
  },
  {
    key: "change",
    label: "変更・改善",
    icon: "build",
    prefixes: ["change", "update", "improve", "refactor", "perf", "style"],
  },
  {
    key: "fix",
    label: "修正",
    icon: "bug_report",
    prefixes: ["fix", "bugfix", "hotfix"],
  },
  {
    key: "remove",
    label: "削除",
    icon: "delete",
    prefixes: ["remove", "del", "delete", "clean"],
  },
  {
    key: "other",
    label: "その他",
    icon: "commit",
    prefixes: [],
  },
];

/**
 * コミット 1 行メッセージからカテゴリキーと本文を抽出する
 */
export function parseCommitSubject(subject: string): {
  categoryKey: string;
  cleanMessage: string;
} {
  const match = subject.match(/^([a-zA-Z]+)(?:\([^)]+\))?\s*[:：]\s*(.+)$/);
  if (match) {
    const prefix = match[1].toLowerCase();
    const body = match[2].trim();
    const found = CATEGORY_RULES.find((rule) => rule.prefixes.includes(prefix));
    if (found) {
      return { categoryKey: found.key, cleanMessage: body };
    }
  }
  return { categoryKey: "other", cleanMessage: subject.trim() };
}

/**
 * コミット配列をカテゴリルール順にグルーピングする
 */
export function groupCommitsByCategory(
  commits: CommitEntry[],
): CategoryGroup[] {
  const map = new Map<string, CommitItem[]>();

  for (const commit of commits) {
    const { categoryKey, cleanMessage } = parseCommitSubject(commit.subject);
    const list = map.get(categoryKey) ?? [];
    list.push({
      hash: commit.hash,
      date: commit.date,
      message: cleanMessage,
    });
    map.set(categoryKey, list);
  }

  return CATEGORY_RULES.filter((rule) => map.has(rule.key)).map((rule) => ({
    key: rule.key,
    label: rule.label,
    icon: rule.icon,
    commits: map.get(rule.key)!,
  }));
}

/**
 * ビルド時注入のフラット変更履歴をバージョン・カテゴリ単位のセクション配列へ整形する
 */
export function buildReleaseSections(
  rawCommits: CommitEntry[],
): ReleaseSection[] {
  const rawSections: {
    version: string;
    date: string;
    commits: CommitEntry[];
  }[] = [];

  let current = {
    version: "最新 / 未リリース",
    date: rawCommits[0]?.date ?? "",
    commits: [] as CommitEntry[],
  };

  const seenHashes = new Set<string>();
  for (const commit of rawCommits) {
    const hash = commit.hash.trim();
    if (hash && seenHashes.has(hash)) {
      continue;
    }
    if (hash) {
      seenHashes.add(hash);
    }
    const trimmed = commit.subject.trim();
    const isVersionOnly =
      /^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/i.test(trimmed);
    const isInternalCommit =
      /^(?:dev|chore|ci|test|build)(?:\([^)]*\))?!?\s*[:：]/i.test(trimmed) ||
      /^temp$/i.test(trimmed);

    if (commit.versionTag) {
      if (current.commits.length > 0) {
        rawSections.push(current);
      }
      current = {
        version: `v${commit.versionTag}`,
        date: commit.date,
        commits: [],
      };
      if (!isVersionOnly && !isInternalCommit) {
        current.commits.push(commit);
      }
    } else if (!isVersionOnly && !isInternalCommit) {
      current.commits.push(commit);
    }
  }

  if (current.commits.length > 0) {
    rawSections.push(current);
  }

  return rawSections.map((section) => ({
    version: section.version,
    date: section.date,
    categories: groupCommitsByCategory(section.commits),
  }));
}

/**
 * `@ankred/toolkit-ui` の `SettingsAboutPanel` 互換の変更履歴リリース配列を生成する
 */
export function buildAboutChangelogReleases(rawCommits: CommitEntry[]): {
  version: string;
  date?: string;
  commits: { message: string }[];
}[] {
  const releases: {
    version: string;
    date?: string;
    commits: { message: string }[];
  }[] = [];
  let current: {
    version: string;
    date?: string;
    commits: { message: string }[];
  } = {
    version: "最新 / 未リリース",
    date: rawCommits[0]?.date || undefined,
    commits: [],
  };

  const seenHashes = new Set<string>();
  for (const commit of rawCommits) {
    const hash = commit.hash.trim();
    if (hash && seenHashes.has(hash)) continue;
    if (hash) seenHashes.add(hash);

    const trimmed = commit.subject.trim();
    const isVersionOnly =
      /^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/i.test(trimmed);
    const isInternalCommit =
      /^(?:dev|chore|ci|test|build)(?:\([^)]*\))?!?\s*[:：]/i.test(trimmed) ||
      /^temp$/i.test(trimmed);

    if (commit.versionTag) {
      if (current.commits.length > 0) {
        releases.push(current);
      }
      current = {
        version: `v${commit.versionTag}`,
        date: commit.date || undefined,
        commits: [],
      };
      if (!isVersionOnly && !isInternalCommit) {
        current.commits.push({ message: trimmed });
      }
    } else if (!isVersionOnly && !isInternalCommit) {
      current.commits.push({ message: trimmed });
    }
  }

  if (current.commits.length > 0) {
    releases.push(current);
  }
  return releases;
}
