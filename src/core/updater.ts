import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { relaunch } from "@tauri-apps/plugin-process";
import { IS_TAURI } from "./lcdSync";
import {
  compareReleaseSemver,
  validateReleaseDownloadUrl,
} from "./siteReleases";
import type {
  AvailableUpdateInfo,
  UpdateChannel,
  UpdateProgressEvent,
} from "./types";

/** 選択中のアップデートチャンネルを保持する localStorage キー */
const CHANNEL_STORAGE_KEY = "machirun_driver_update_channel";

/** 安定版チャンネル用のフォールバック固定エンドポイント */
const STABLE_ENDPOINT =
  "https://github.com/Ank-red/machirun-driver/releases/latest/download/latest.json";

/** GitHub Releases 一覧API（安定版・プレリリース版エンドポイント解決用） */
const GITHUB_RELEASES_API =
  "https://api.github.com/repos/Ank-red/machirun-driver/releases?per_page=30";

/** Rust 側から構造化進捗イベントを受信するイベント名 */
const EVENT_UPDATE_PROGRESS = "machirun://update-progress";

interface RustUpdateCheckInfo {
  available: boolean;
  currentVersion: string;
  version: string | null;
  body: string | null;
  date: string | null;
}

interface RustUpdateInstallResult {
  shouldRelaunch: boolean;
}

interface GitHubReleaseCandidate {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  published_at?: unknown;
  assets?: { name?: unknown; browser_download_url?: unknown }[];
}

/**
 * GitHub Releases 一覧 JSON から指定チャンネルに対応する最高 SemVer の `latest.json` URL を解決する
 * @param rawReleases GitHub Releases API の JSON 値
 * @param channel 対象のアップデートチャンネル
 * @returns 解決された `latest.json` URL（該当なしの場合は null）
 */
export function selectUpdateEndpointFromReleases(
  rawReleases: unknown,
  channel: UpdateChannel,
): string | null {
  if (!Array.isArray(rawReleases)) return null;

  const candidates: {
    tagName: string;
    publishedAt: string;
    endpoint: string;
  }[] = [];

  for (const item of rawReleases) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rel = item as GitHubReleaseCandidate;
    if (rel.draft === true) continue;
    if (channel === "stable" && rel.prerelease === true) continue;

    const tagName = typeof rel.tag_name === "string" ? rel.tag_name.trim() : "";
    if (!tagName) continue;

    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const latestAsset = assets.find(
      (a) => a && typeof a === "object" && a.name === "latest.json",
    );
    const rawUrl =
      typeof latestAsset?.browser_download_url === "string"
        ? latestAsset.browser_download_url
        : "";
    const safeUrl = validateReleaseDownloadUrl(rawUrl);
    if (!safeUrl) continue;

    candidates.push({
      tagName,
      publishedAt:
        typeof rel.published_at === "string" ? rel.published_at.trim() : "",
      endpoint: safeUrl,
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) =>
    compareReleaseSemver(b.tagName, a.tagName, b.publishedAt, a.publishedAt),
  );
  return candidates[0]?.endpoint ?? null;
}

/**
 * 安定版未公開による 404 エラーメッセージかどうかを判定する
 */
function isNotFoundErrorMessage(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b404\b|not found/i.test(msg);
}

/**
 * アプリケーションの自動アップデート確認および進捗付き適用を担うサービスクラス
 */
export class UpdaterService {
  /** 直近の確認で解決されたアップデート対象エンドポイント */
  private static pendingEndpoint: string | null = null;

  /** 直近の更新確認で発生した案内メッセージ（例: 安定版未公開） */
  private static lastCheckNotice: string = "";

  /**
   * 直近の更新確認で設定された案内メッセージを取得する
   */
  static getLastCheckNotice(): string {
    return UpdaterService.lastCheckNotice;
  }

  /**
   * 現在のアップデートチャンネルを取得する（未設定時は実行中バージョンから自動判定）
   * @returns 選択中のアップデートチャンネル
   */
  static getChannel(): UpdateChannel {
    try {
      const saved = localStorage.getItem(CHANNEL_STORAGE_KEY);
      if (saved === "stable" || saved === "pre-release") {
        return saved;
      }
    } catch {
      // localStorage 利用不可環境では既定値へフォールバック
    }
    return __APP_VERSION__.includes("-") ? "pre-release" : "stable";
  }

  /**
   * アップデートチャンネルを保存し、キャッシュ済みの更新対象をリセットする
   * @param channel 設定するチャンネル
   */
  static setChannel(channel: UpdateChannel): void {
    try {
      localStorage.setItem(CHANNEL_STORAGE_KEY, channel);
    } catch {
      // 無視
    }
    UpdaterService.pendingEndpoint = null;
    UpdaterService.lastCheckNotice = "";
  }

  /**
   * 指定チャンネルに対応する latest.json のURLを SemVer 降順で解決する
   * （安定版未公開時に 404 エラーとならないよう、Releases API を優先して判定する）
   * @param channel 対象のチャンネル
   * @returns エンドポイントURL（該当リリース未公開時は null）
   */
  private static async resolveEndpoint(
    channel: UpdateChannel,
  ): Promise<string | null> {
    UpdaterService.lastCheckNotice = "";

    try {
      const res = await fetch(GITHUB_RELEASES_API, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (res.ok) {
        const releases: unknown = await res.json();
        const resolved = selectUpdateEndpointFromReleases(releases, channel);
        if (!resolved && channel === "stable") {
          UpdaterService.lastCheckNotice =
            "現在、安定版リリースはまだ公開されていません。プレリリース版チャンネルから最新版を確認できます。";
        }
        return resolved;
      }
      // API レート制限等でも安定版は固定 URL へフォールバック試行する
      if (channel === "stable" && res.status === 403) {
        return STABLE_ENDPOINT;
      }
      throw new Error(
        `GitHub Releases API からの取得に失敗しました (HTTP ${res.status})`,
      );
    } catch (err) {
      if (channel === "stable") {
        // 一時的な API 到達不可時は従来の固定エンドポイントもフォールバック対象とする
        if (err instanceof TypeError) {
          return STABLE_ENDPOINT;
        }
      }
      throw err;
    }
  }

  /**
   * 最新バージョンの有無を確認する
   * @param channel 確認対象チャンネル（省略時は保存済みの設定を使用）
   * @param throwOnError true の場合は失敗時にエラーを再送出する（手動確認用）
   * @returns 更新が存在する場合はバージョン情報、なければ null
   */
  static async checkForUpdates(
    channel: UpdateChannel = UpdaterService.getChannel(),
    throwOnError: boolean = false,
  ): Promise<AvailableUpdateInfo | null> {
    if (!IS_TAURI) {
      if (throwOnError) {
        throw new Error(
          "自動アップデートはデスクトップアプリ版でのみ利用できます",
        );
      }
      return null;
    }
    try {
      const endpoint = await UpdaterService.resolveEndpoint(channel);
      if (!endpoint) {
        UpdaterService.pendingEndpoint = null;
        return null;
      }

      const result = await invoke<RustUpdateCheckInfo>(
        "check_update_with_endpoint",
        { endpoint },
      );

      if (result.available && result.version) {
        UpdaterService.pendingEndpoint = endpoint;
        return {
          version: result.version,
          body: result.body ?? "",
          date: result.date,
        };
      }

      UpdaterService.pendingEndpoint = null;
      return null;
    } catch (err) {
      if (channel === "stable" && isNotFoundErrorMessage(err)) {
        UpdaterService.pendingEndpoint = null;
        UpdaterService.lastCheckNotice =
          "現在、安定版リリースはまだ公開されていません。プレリリース版チャンネルから最新版を確認できます。";
        return null;
      }
      if (throwOnError) {
        throw err;
      }
      console.warn("Update check skipped or failed:", err);
      return null;
    }
  }

  /**
   * 検出済みのアップデートをダウンロード・インストールしてアプリを再起動する
   * @param onProgress ダウンロード進捗コールバック
   */
  static async downloadAndInstall(
    onProgress?: (progress: UpdateProgressEvent) => void,
  ): Promise<void> {
    if (!IS_TAURI) {
      throw new Error(
        "自動アップデートはデスクトップアプリ版でのみ利用できます",
      );
    }
    if (!UpdaterService.pendingEndpoint) {
      await UpdaterService.checkForUpdates(UpdaterService.getChannel(), true);
    }
    if (!UpdaterService.pendingEndpoint) {
      throw new Error("適用可能な新しいバージョンが見つかりませんでした");
    }

    const unlisten = await listen<UpdateProgressEvent>(
      EVENT_UPDATE_PROGRESS,
      (event) => {
        onProgress?.(event.payload);
      },
    );

    let installResult: RustUpdateInstallResult;
    try {
      installResult = await invoke<RustUpdateInstallResult>(
        "install_update_with_endpoint",
        {
          endpoint: UpdaterService.pendingEndpoint,
        },
      );
    } finally {
      unlisten();
    }

    if (installResult.shouldRelaunch) {
      await relaunch();
    }
  }

  /**
   * バイト数を人間が読みやすい単位（KB / MB）へ整形する
   * @param bytes バイト数
   * @returns 整形済み文字列
   */
  static formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
