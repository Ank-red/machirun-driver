/** 独立公式ダウンロード＆使い方ガイドページの状態管理 */
import type { ReadmeTocItem } from "@ankred/toolkit-dev/readme";
import { buildReleaseSections } from "../core/changelog.ts";
import type { ReleaseSection } from "../core/changelog.ts";
import { readStorageString, writeStorageString } from "../core/platform.ts";
import { DEFAULT_CUSTOM_COLOR } from "../core/preset.ts";
import {
  fetchGitHubReleases,
  GITHUB_RELEASES_PAGE_URL,
  MACHIRUN_PASSENGER_PORTAL_URL,
} from "../core/siteReleases.ts";
import type { SiteReleaseEntry } from "../core/siteReleases.ts";
import type { UpdateChannel } from "../core/types.ts";

/** サイトテーマモード保存用 localStorage キー */
const SITE_COLOR_MODE_STORAGE_KEY = "machirun_driver_site_color_mode";

/** 公式サイトのセクションタブ種別 */
export type SiteSection = "download" | "guide" | "spec";

/**
 * 独立公式ダウンロード＆使い方ガイドページの状態管理クラス
 */
export class SiteReleaseState {
  // --- Static App Metadata ---

  readonly appTitle = __APP_TITLE__;
  readonly appVersion = __APP_VERSION__;
  readonly appDescription = __APP_DESCRIPTION__;
  readonly appLicense =
    typeof __APP_LICENSE__ === "string" ? __APP_LICENSE__ : "GPL-3.0-only";
  readonly authorName = __APP_AUTHOR_NAME__;
  readonly authorUrl = __APP_AUTHOR_URL__;
  readonly repositoryUrl = __APP_REPOSITORY_URL__;
  readonly issuesUrl: string;
  readonly releasesPageUrl = GITHUB_RELEASES_PAGE_URL;
  readonly passengerPortalUrl = MACHIRUN_PASSENGER_PORTAL_URL;
  readonly readmeHtml: string;
  readonly readmeToc: ReadmeTocItem[];
  readonly changelogSections: ReleaseSection[];

  // --- Reactive UI State ---

  /** 現在表示中のメインセクションタブ */
  activeSection = $state<SiteSection>("download");

  /** 選択中のダウンロードチャンネル（安定版 / プレリリース） */
  selectedChannel = $state<UpdateChannel>("stable");

  /** カラーモード（ダーク / ライト） */
  colorMode = $state<"dark" | "light">("dark");

  /** GitHub Releases API 読み込み中フラグ */
  isLoading = $state<boolean>(true);

  /** 403 レート制限に該当したかどうか */
  isRateLimited = $state<boolean>(false);

  /** 取得失敗時の案内メッセージ */
  errorMessage = $state<string>("");

  /** 最新の安定版リリース */
  stableRelease = $state<SiteReleaseEntry | null>(null);

  /** 最新のプレリリース版 */
  prerelease = $state<SiteReleaseEntry | null>(null);

  /** 二重リクエスト抑止フラグ */
  private hasFetched = false;

  // --- Derived ---

  /** 現在選択中チャンネルの表示対象リリース */
  readonly activeRelease: SiteReleaseEntry | null;

  /** ガイド目次（レベル 2〜3 の見出しのみ抽出） */
  readonly guideTocItems: ReadmeTocItem[];

  constructor() {
    this.issuesUrl = `${this.repositoryUrl.replace(/\/+$/, "")}/issues`;
    this.readmeHtml =
      typeof __APP_README_HTML__ === "string" ? __APP_README_HTML__ : "";
    this.readmeToc = Array.isArray(__APP_README_TOC__)
      ? __APP_README_TOC__
      : [];
    this.changelogSections = buildReleaseSections(__APP_CHANGELOG__ ?? []);

    this.activeRelease = $derived(
      this.selectedChannel === "stable" ? this.stableRelease : this.prerelease,
    );
    this.guideTocItems = $derived(
      this.readmeToc.filter((item) => item.level >= 2 && item.level <= 3),
    );
  }

  /**
   * ページマウント時のカラーモード復元および単発リリース情報取得を実行する
   */
  mount(): void {
    this.restoreColorMode();
    if (!this.hasFetched) {
      this.hasFetched = true;
      void this.loadReleases();
    }
  }

  /**
   * GitHub Releases API から最新リリースを取得する（自動リトライなし）
   */
  async loadReleases(): Promise<void> {
    this.isLoading = true;
    this.errorMessage = "";
    this.isRateLimited = false;

    const result = await fetchGitHubReleases();
    this.isLoading = false;

    if (!result.ok) {
      this.isRateLimited = result.rateLimited;
      this.errorMessage = result.errorMessage;
      return;
    }

    this.stableRelease = result.releases.stable;
    this.prerelease = result.releases.prerelease;

    // 安定版が未公開でプレリリースのみ存在する場合はプレリリースを初期選択する
    if (!this.stableRelease && this.prerelease) {
      this.selectedChannel = "pre-release";
    }
  }

  /**
   * 表示セクションタブを切り替える
   */
  selectSection(section: SiteSection): void {
    this.activeSection = section;
  }

  /**
   * ダウンロードチャンネルを切り替える
   */
  selectChannel(channel: UpdateChannel): void {
    this.selectedChannel = channel;
  }

  /**
   * ダーク／ライトテーマを切り替えて保存する
   */
  toggleColorMode(): void {
    this.colorMode = this.colorMode === "dark" ? "light" : "dark";
    this.applyColorMode();
    writeStorageString(SITE_COLOR_MODE_STORAGE_KEY, this.colorMode);
  }

  private restoreColorMode(): void {
    const saved = readStorageString(SITE_COLOR_MODE_STORAGE_KEY);
    if (saved === "dark" || saved === "light") {
      this.colorMode = saved;
    }
    this.applyColorMode();
  }

  private applyColorMode(): void {
    if (typeof ui === "function") {
      ui("mode", this.colorMode);
      void ui("theme", DEFAULT_CUSTOM_COLOR);
    }
  }
}
