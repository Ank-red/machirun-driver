/** ソフトウェア情報画面の状態管理・アップデート確認・変更履歴整形 */
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  buildAboutChangelogReleases,
  buildReleaseSections,
} from "../core/changelog.ts";
import type {
  CategoryGroup,
  CommitItem,
  ReleaseSection,
} from "../core/changelog.ts";
import type { SettingsChangelogRelease } from "@ankred/toolkit-ui/types";
import type {
  LicenseAttribution,
  UpdateChannel,
  UpdateCheckSummary,
  UpdateProgressEvent,
} from "../core/types.ts";
import { UpdaterService } from "../core/updater.ts";

export type { CategoryGroup, CommitItem, ReleaseSection };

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
      "VRChat 動画プレイヤー向け RTMP 直接配信エンコーダ（FFmpeg-Builds 定期安定版静的ビルドを同梱）。",
    url: "https://ffmpeg.org/",
  },
  {
    name: "Tauri v2 / Svelte 5 / BeerCSS",
    license: "MIT / Apache-2.0",
    description:
      "デスクトップアプリ基盤（Windows / Linux 両対応）およびリアクティブ UI フレームワーク。",
    url: "https://v2.tauri.app/",
  },
  {
    name: "Noto Sans JP",
    license: "SIL Open Font License 1.1",
    description:
      "車載器 UI および公式配布ページに同梱している日本語バリアブルフォント。",
    url: "https://fonts.google.com/noto/specimen/Noto+Sans+JP",
  },
  {
    name: "Monaspace Neon",
    license: "SIL Open Font License 1.1",
    description:
      "運行時計・予定時刻・遅延表示・バージョン番号・コード表記に同梱している等幅フォント。",
    url: "https://monaspace.githubnext.com/",
  },
  {
    name: "toolkit-vr",
    license: "MPL-2.0 OR GPL-3.0-only",
    description:
      "SteamVR / OpenVR 向け手首・視界固定オーバーレイおよび入力・描画基盤クレート。",
    url: "https://github.com/Ank-red/toolkit-vr",
  },
  {
    name: "@ankred/toolkit-machirun",
    license: "MPL-2.0 OR GPL-3.0-only",
    description:
      "ルートマップ表示・経路探索・位置追跡・テレメトリ送信の共通基盤ライブラリ。",
    url: "https://github.com/Ank-red/toolkit-machirun",
  },
  {
    name: "@ankred/toolkit-ui",
    license: "MPL-2.0 OR GPL-3.0-only",
    description:
      "カスタムタイトルバー・テーマ制御などの共通 BeerCSS UI コンポーネント基盤。",
    url: "https://github.com/Ank-red/toolkit-ui",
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

  /** ビルド時にルート README.md から安全生成されたガイド HTML */
  readonly readmeHtml =
    typeof __APP_README_HTML__ === "string" ? __APP_README_HTML__ : "";

  /** ビルド時にルート README.md から抽出された見出し目次 */
  readonly readmeToc = Array.isArray(__APP_README_TOC__)
    ? __APP_README_TOC__
    : [];

  /** ライセンス・OSS 帰属一覧 */
  readonly licenseAttributions: LicenseAttribution[] = LICENSE_ATTRIBUTIONS;

  /** ビルド時に注入されたGitコミット履歴をバージョン・カテゴリ別に整形した配列 */
  readonly sections: ReleaseSection[];

  /** 共通 `SettingsAboutPanel` 向けの変更履歴リリース配列 */
  readonly aboutChangelog: readonly SettingsChangelogRelease[];

  /** アップデートチャンネルの選択肢 */
  readonly channelOptions: { value: UpdateChannel; label: string }[] = [
    { value: "stable", label: "安定版" },
    { value: "pre-release", label: "プレリリース" },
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
    this.sections = buildReleaseSections(__APP_CHANGELOG__ ?? []);
    this.aboutChangelog = buildAboutChangelogReleases(__APP_CHANGELOG__ ?? []);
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
   * アップデートチャンネルを変更して再確認する
   */
  async changeChannel(
    nextChannel: UpdateChannel,
    onResult: (summary: UpdateCheckSummary) => void,
    isUpdating: boolean,
  ): Promise<void> {
    this.updateChannel = nextChannel;
    UpdaterService.setChannel(nextChannel);
    onResult({ sameMajor: null, majorUpgrade: null });
    this.updateStatusMessage = "";
    this.updateErrorMessage = "";
    await this.checkUpdate(onResult, isUpdating);
  }

  /**
   * 手動で最新アップデートの有無を確認する
   */
  async checkUpdate(
    onResult: (summary: UpdateCheckSummary) => void,
    isUpdating: boolean,
  ): Promise<void> {
    if (this.isCheckingUpdate || isUpdating) return;
    this.isCheckingUpdate = true;
    this.updateStatusMessage = "";
    this.updateErrorMessage = "";
    try {
      const summary = await UpdaterService.checkAllUpdates(
        this.updateChannel,
        true,
      );
      onResult(summary);
      if (!summary.sameMajor) {
        const notice = UpdaterService.getLastCheckNotice();
        if (notice) {
          this.updateStatusMessage = notice;
        } else if (summary.majorUpgrade) {
          const currentMajor = this.version.split(".")[0] || "1";
          this.updateStatusMessage = `お使いの ${this.title} (v${this.version}) は現在の v${currentMajor} 系で最新です（下に大型アップデートの案内があります）。`;
        } else {
          this.updateStatusMessage = `お使いの ${this.title} (v${this.version}) は最新です。`;
        }
      }
    } catch (err) {
      this.updateErrorMessage =
        err instanceof Error ? err.message : String(err);
    } finally {
      this.isCheckingUpdate = false;
    }
  }
}
