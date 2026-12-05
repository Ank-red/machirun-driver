import { openUrl } from "@tauri-apps/plugin-opener";
import { StreamService } from "../core/stream";
import type {
  AvailableUpdateInfo,
  CommitEntry,
  LicenseAttribution,
  StreamSettings,
  UpdateChannel,
  UpdateProgressEvent,
} from "../core/types";
import { UpdaterService } from "../core/updater";

/** 整形後のコミット表示アイテム */
export interface CommitItem {
  hash: string;
  date: string;
  message: string;
}

/** カテゴリごとに分類されたコミットグループ */
export interface CategoryGroup {
  key: string;
  label: string;
  icon: string;
  commits: CommitItem[];
}

/** リリースバージョン単位のセクション */
export interface ReleaseSection {
  version: string;
  date: string;
  categories: CategoryGroup[];
}

/** コミットプレフィックスと表示カテゴリの定義 */
const CATEGORY_RULES: {
  key: string;
  label: string;
  icon: string;
  prefixes: string[];
}[] = [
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

/** ソフトウェア情報画面で表示するライセンス・OSS 帰属一覧 */
const LICENSE_ATTRIBUTIONS: LicenseAttribution[] = [
  {
    name: "Machirun Driver",
    license: "GPL-3.0-only",
    description:
      "VRChatワールド「町林市 - ドライブ＆フライト」バス運転手向け車載器・LCD・放送配信アプリ本体。",
    url: "https://github.com/Ank-red/machirun-driver",
  },
  {
    name: "FFmpeg (GPL Static Build)",
    license: "GPL-3.0",
    description:
      "VRChat 動画プレイヤー向け RTMP 直接配信エンコーダ（BtbN/FFmpeg-Builds 静的ビルドを同梱）。",
    url: "https://ffmpeg.org/",
  },
  {
    name: "Tauri v2 / Svelte 5 / BeerCSS",
    license: "MIT / Apache-2.0",
    description:
      "デスクトップアプリ基盤（Windows / Linux 両対応）およびリアクティブ UI フレームワーク。",
    url: "https://v2.tauri.app/",
  },
];

/**
 * ソフトウェア情報画面の状態管理・イベントハンドラを担うクラス
 */
export class InfoState {
  /** アプリケーションタイトル */
  readonly title = __APP_TITLE__;

  /** アプリケーションバージョン */
  readonly version = __APP_VERSION__;

  /** アプリケーション説明文 */
  readonly description = __APP_DESCRIPTION__;

  /** ライセンス表記 */
  readonly license =
    typeof __APP_LICENSE__ === "string" ? __APP_LICENSE__ : "GPL-3.0-only";

  /** 作者名 */
  readonly authorName = __APP_AUTHOR_NAME__;

  /** 作者 URL */
  readonly authorUrl = __APP_AUTHOR_URL__;

  /** リポジトリ URL */
  readonly repositoryUrl = __APP_REPOSITORY_URL__;

  /** Issues URL */
  readonly issuesUrl: string;

  /** ホームページ URL */
  readonly homepageUrl = __APP_HOMEPAGE__;

  /** ライセンス・OSS 帰属一覧 */
  readonly licenseAttributions: LicenseAttribution[] = LICENSE_ATTRIBUTIONS;

  /** OBSブラウザソースに設定するローカルサーバーURL */
  readonly obsUrl = "http://localhost:14280/";

  /** ビルド時に注入されたGitコミット履歴をバージョン・カテゴリ別に整形した配列 */
  readonly sections: ReleaseSection[];

  /** VRChat視聴用URLコピー完了フラグ */
  watchUrlCopied = $state(false);

  /** OBS URLのクリップボードコピー完了フラグ */
  obsUrlCopied = $state(false);

  /** アップデートチャンネルの選択肢 */
  readonly channelOptions: { value: UpdateChannel; label: string }[] = [
    { value: "stable", label: "安定版 (Stable)" },
    { value: "pre-release", label: "プレリリース版 (Pre-release)" },
  ];

  /** 選択中のアップデートチャンネル */
  updateChannel = $state<UpdateChannel>(UpdaterService.getChannel());

  /** アップデート手動確認中フラグ */
  isCheckingUpdate = $state(false);

  /** アップデート確認結果のステータスメッセージ */
  updateStatusMessage = $state("");

  /** アップデート確認時のエラーメッセージ */
  updateErrorMessage = $state("");

  constructor() {
    this.issuesUrl = `${this.repositoryUrl.replace(/\/+$/, "")}/issues`;
    this.sections = this.buildReleaseSections(__APP_CHANGELOG__ ?? []);
  }

  /**
   * ダウンロード進捗バイト表記を整形する
   */
  formatDownloadBytes(progress: UpdateProgressEvent | null): string {
    if (!progress) return "";
    const dl = UpdaterService.formatBytes(progress.downloadedBytes);
    if (progress.totalBytes && progress.totalBytes > 0) {
      return `${dl} / ${UpdaterService.formatBytes(progress.totalBytes)}`;
    }
    return dl;
  }

  /**
   * 外部 URL を OS 既定のブラウザで開く
   */
  async openExternalUrl(url: string): Promise<void> {
    const trimmed = url.trim();
    if (!trimmed) return;
    try {
      await openUrl(trimmed);
    } catch {
      window.open(trimmed, "_blank", "noopener,noreferrer");
    }
  }

  /**
   * 配信設定からVRChat動画プレイヤー用の視聴URLを組み立てる
   */
  getWatchUrl(settings: StreamSettings): string {
    return StreamService.buildWatchUrl(settings);
  }

  /**
   * VRChat視聴用URLをクリップボードへコピーする
   */
  async copyWatchUrl(settings: StreamSettings): Promise<void> {
    await navigator.clipboard.writeText(this.getWatchUrl(settings));
    this.watchUrlCopied = true;
    setTimeout(() => {
      this.watchUrlCopied = false;
    }, 2000);
  }

  /**
   * OBS連携用URLをクリップボードへコピーする
   */
  async copyObsUrl(): Promise<void> {
    await navigator.clipboard.writeText(this.obsUrl);
    this.obsUrlCopied = true;
    setTimeout(() => {
      this.obsUrlCopied = false;
    }, 2000);
  }

  /**
   * ストリームキーをランダムに再生成する
   */
  regenerateStreamKey(settings: StreamSettings, onSave?: () => void): void {
    settings.streamKey = StreamService.generateStreamKey();
    onSave?.();
  }

  /**
   * アップデートチャンネルを変更して再確認する
   */
  async changeChannel(
    nextChannel: UpdateChannel,
    onResult: (info: AvailableUpdateInfo | null) => void,
    isUpdating: boolean,
  ): Promise<void> {
    this.updateChannel = nextChannel;
    UpdaterService.setChannel(nextChannel);
    onResult(null);
    this.updateStatusMessage = "";
    this.updateErrorMessage = "";
    await this.checkUpdate(onResult, isUpdating);
  }

  /**
   * 手動で最新アップデートの有無を確認する
   */
  async checkUpdate(
    onResult: (info: AvailableUpdateInfo | null) => void,
    isUpdating: boolean,
  ): Promise<void> {
    if (this.isCheckingUpdate || isUpdating) return;
    this.isCheckingUpdate = true;
    this.updateStatusMessage = "";
    this.updateErrorMessage = "";
    try {
      const info = await UpdaterService.checkForUpdates(
        this.updateChannel,
        true,
      );
      onResult(info);
      if (!info) {
        this.updateStatusMessage = `お使いの ${this.title} (v${this.version}) は最新です。`;
      }
    } catch (err) {
      this.updateErrorMessage =
        err instanceof Error ? err.message : String(err);
    } finally {
      this.isCheckingUpdate = false;
    }
  }

  private buildReleaseSections(rawCommits: CommitEntry[]): ReleaseSection[] {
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

    for (const c of rawCommits) {
      const trimmed = c.subject.trim();
      const isVersionOnly =
        /^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/i.test(trimmed);
      const isInternalCommit =
        /^(?:dev|chore|ci|test|build)(?:\([^)]*\))?!?\s*[:：]/i.test(trimmed) ||
        /^temp$/i.test(trimmed);

      if (c.versionTag) {
        if (current.commits.length > 0) {
          rawSections.push(current);
        }
        current = {
          version: `v${c.versionTag}`,
          date: c.date,
          commits: [],
        };
        if (!isVersionOnly && !isInternalCommit) {
          current.commits.push(c);
        }
      } else if (!isVersionOnly && !isInternalCommit) {
        current.commits.push(c);
      }
    }

    if (current.commits.length > 0) {
      rawSections.push(current);
    }

    return rawSections.map((sec) => ({
      version: sec.version,
      date: sec.date,
      categories: this.groupCommitsByCategory(sec.commits),
    }));
  }

  private parseCommitSubject(subject: string): {
    categoryKey: string;
    cleanMessage: string;
  } {
    const match = subject.match(/^([a-zA-Z]+)(?:\([^)]+\))?\s*[:：]\s*(.+)$/);
    if (match) {
      const prefix = match[1].toLowerCase();
      const body = match[2].trim();
      for (const rule of CATEGORY_RULES) {
        if (rule.prefixes.includes(prefix)) {
          return { categoryKey: rule.key, cleanMessage: body };
        }
      }
    }
    return { categoryKey: "other", cleanMessage: subject.trim() };
  }

  private groupCommitsByCategory(commits: CommitEntry[]): CategoryGroup[] {
    const map = new Map<string, CommitItem[]>();

    for (const c of commits) {
      const { categoryKey, cleanMessage } = this.parseCommitSubject(c.subject);
      const list = map.get(categoryKey) ?? [];
      list.push({ hash: c.hash, date: c.date, message: cleanMessage });
      map.set(categoryKey, list);
    }

    return CATEGORY_RULES.filter((rule) => map.has(rule.key)).map((rule) => ({
      key: rule.key,
      label: rule.label,
      icon: rule.icon,
      commits: map.get(rule.key)!,
    }));
  }
}
