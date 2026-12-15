import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { relaunch } from "@tauri-apps/plugin-process";
import { IS_TAURI } from "./lcdSync";
import {
  compareReleaseSemver,
  parseSemverTag,
  validateReleaseDownloadUrl,
} from "./siteReleases";
import type {
  AvailableUpdateInfo,
  UpdateChannel,
  UpdateCheckSummary,
  UpdateProgressEvent,
  UpdateScope,
} from "./types";

/** 選択中のアップデートチャンネルを保持する localStorage キー */
const CHANNEL_STORAGE_KEY = "machirun_driver_update_channel";

/** 安定版チャンネル用のフォールバック固定エンドポイント */
const STABLE_ENDPOINT =
  "https://github.com/Ank-red/machirun-driver/releases/latest/download/latest.json";

/** GitHub Releases 一覧API（安定版・プレリリース版エンドポイント解決用） */
const GITHUB_RELEASES_API =
  "https://api.github.com/repos/Ank-red/machirun-driver/releases?per_page=100";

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

/** GitHub Releases 一覧から抽出した同一メジャー／メジャー引き上げ別エンドポイント */
export interface SelectedUpdateEndpoints {
  sameMajorEndpoint: string | null;
  sameMajorTag: string | null;
  majorUpgradeEndpoint: string | null;
  majorUpgradeTag: string | null;
  hasAnyChannelRelease: boolean;
}

type ResolvedEndpointPlan =
  | { mode: "split"; selected: SelectedUpdateEndpoints }
  | { mode: "fallback-latest"; endpoint: string };

/**
 * 現在バージョンと候補バージョンを比較し、同一メジャー更新・メジャー引き上げ・対象外を分類する
 */
export function classifyVersionUpgrade(
  currentVersion: string,
  candidateVersion: string,
): UpdateScope | null {
  const cur = parseSemverTag(currentVersion);
  const cand = parseSemverTag(candidateVersion);
  if (!cur || !cand) return null;
  if (compareReleaseSemver(candidateVersion, currentVersion) <= 0) {
    return null;
  }
  if (cand.major === cur.major) return "same-major";
  if (cand.major > cur.major) return "major";
  return null;
}

/**
 * GitHub Releases 一覧 JSON から、現在バージョン基準で
 * 同一メジャー優先エンドポイントとメジャー引き上げエンドポイントを分離解決する
 */
export function selectUpdateEndpointsFromReleases(
  rawReleases: unknown,
  channel: UpdateChannel,
  currentVersion: string,
): SelectedUpdateEndpoints {
  const empty: SelectedUpdateEndpoints = {
    sameMajorEndpoint: null,
    sameMajorTag: null,
    majorUpgradeEndpoint: null,
    majorUpgradeTag: null,
    hasAnyChannelRelease: false,
  };
  if (!Array.isArray(rawReleases)) return empty;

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

  if (candidates.length === 0) return empty;

  candidates.sort((a, b) =>
    compareReleaseSemver(b.tagName, a.tagName, b.publishedAt, a.publishedAt),
  );

  let sameMajorEndpoint: string | null = null;
  let sameMajorTag: string | null = null;
  let majorUpgradeEndpoint: string | null = null;
  let majorUpgradeTag: string | null = null;

  for (const cand of candidates) {
    const scope = classifyVersionUpgrade(currentVersion, cand.tagName);
    if (scope === "same-major" && !sameMajorEndpoint) {
      sameMajorEndpoint = cand.endpoint;
      sameMajorTag = cand.tagName;
    } else if (scope === "major" && !majorUpgradeEndpoint) {
      majorUpgradeEndpoint = cand.endpoint;
      majorUpgradeTag = cand.tagName;
    }
    if (sameMajorEndpoint && majorUpgradeEndpoint) break;
  }

  return {
    sameMajorEndpoint,
    sameMajorTag,
    majorUpgradeEndpoint,
    majorUpgradeTag,
    hasAnyChannelRelease: true,
  };
}

/**
 * GitHub Releases 一覧 JSON から指定チャンネルに対応する `latest.json` URL を解決する
 * `currentVersion` 指定時は同一メジャーバージョンの最高 SemVer を優先返却する
 * @param rawReleases GitHub Releases API の JSON 値
 * @param channel 対象のアップデートチャンネル
 * @param currentVersion 実行中バージョン（省略時はチャンネル全体の最高 SemVer）
 * @returns 解決された `latest.json` URL（該当なしの場合は null）
 */
export function selectUpdateEndpointFromReleases(
  rawReleases: unknown,
  channel: UpdateChannel,
  currentVersion?: string,
): string | null {
  if (currentVersion && currentVersion.trim().length > 0) {
    return selectUpdateEndpointsFromReleases(
      rawReleases,
      channel,
      currentVersion,
    ).sameMajorEndpoint;
  }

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
  /** 直近の確認で解決された同一メジャー更新対象エンドポイント */
  private static pendingSameMajorEndpoint: string | null = null;

  /** 直近の確認で解決されたメジャー引き上げ更新対象エンドポイント */
  private static pendingMajorUpgradeEndpoint: string | null = null;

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
    UpdaterService.pendingSameMajorEndpoint = null;
    UpdaterService.pendingMajorUpgradeEndpoint = null;
    UpdaterService.lastCheckNotice = "";
  }

  /**
   * 指定チャンネルに対応する更新エンドポイント候補を解決する
   * （Releases API 取得失敗時の安定版フォールバック時も呼び出し側でメジャー番号を再照合する）
   */
  private static async resolveEndpoints(
    channel: UpdateChannel,
  ): Promise<ResolvedEndpointPlan> {
    UpdaterService.lastCheckNotice = "";

    try {
      const res = await fetch(GITHUB_RELEASES_API, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (res.ok) {
        const releases: unknown = await res.json();
        const selected = selectUpdateEndpointsFromReleases(
          releases,
          channel,
          __APP_VERSION__,
        );
        if (!selected.hasAnyChannelRelease && channel === "stable") {
          UpdaterService.lastCheckNotice =
            "現在、安定版リリースはまだ公開されていません。プレリリース版チャンネルから最新版を確認できます。";
        }
        return { mode: "split", selected };
      }
      // API レート制限等でも安定版は固定 URL へフォールバック試行する
      if (channel === "stable" && res.status === 403) {
        return { mode: "fallback-latest", endpoint: STABLE_ENDPOINT };
      }
      throw new Error(
        `GitHub Releases API からの取得に失敗しました (HTTP ${res.status})`,
      );
    } catch (err) {
      if (channel === "stable" && err instanceof TypeError) {
        return { mode: "fallback-latest", endpoint: STABLE_ENDPOINT };
      }
      throw err;
    }
  }

  /**
   * 同一メジャーバージョン内の更新と、メジャーバージョンを引き上げる大型アップデートを分離確認する
   * @param channel 確認対象チャンネル（省略時は保存済みの設定を使用）
   * @param throwOnError true の場合は失敗時にエラーを再送出する（手動確認用）
   * @returns 同一メジャー優先更新と大型アップデートの確認結果
   */
  static async checkAllUpdates(
    channel: UpdateChannel = UpdaterService.getChannel(),
    throwOnError: boolean = false,
  ): Promise<UpdateCheckSummary> {
    if (!IS_TAURI) {
      if (throwOnError) {
        throw new Error(
          "自動アップデートはデスクトップアプリ版でのみ利用できます",
        );
      }
      return { sameMajor: null, majorUpgrade: null };
    }

    UpdaterService.pendingSameMajorEndpoint = null;
    UpdaterService.pendingMajorUpgradeEndpoint = null;

    try {
      const plan = await UpdaterService.resolveEndpoints(channel);
      let sameMajor: AvailableUpdateInfo | null = null;
      let majorUpgrade: AvailableUpdateInfo | null = null;

      if (plan.mode === "split") {
        const { sameMajorEndpoint, majorUpgradeEndpoint } = plan.selected;

        if (sameMajorEndpoint) {
          const res = await invoke<RustUpdateCheckInfo>(
            "check_update_with_endpoint",
            { endpoint: sameMajorEndpoint },
          );
          const baseVer = res.currentVersion || __APP_VERSION__;
          if (
            res.available &&
            res.version &&
            classifyVersionUpgrade(baseVer, res.version) === "same-major"
          ) {
            UpdaterService.pendingSameMajorEndpoint = sameMajorEndpoint;
            sameMajor = {
              version: res.version,
              body: res.body ?? "",
              date: res.date,
            };
          }
        }

        if (majorUpgradeEndpoint) {
          try {
            const res = await invoke<RustUpdateCheckInfo>(
              "check_update_with_endpoint",
              { endpoint: majorUpgradeEndpoint },
            );
            const baseVer = res.currentVersion || __APP_VERSION__;
            if (
              res.available &&
              res.version &&
              classifyVersionUpgrade(baseVer, res.version) === "major"
            ) {
              UpdaterService.pendingMajorUpgradeEndpoint = majorUpgradeEndpoint;
              majorUpgrade = {
                version: res.version,
                body: res.body ?? "",
                date: res.date,
              };
            }
          } catch (majorErr) {
            if (!sameMajor) {
              throw majorErr;
            }
            console.warn("Major update check skipped:", majorErr);
          }
        }
      } else {
        const res = await invoke<RustUpdateCheckInfo>(
          "check_update_with_endpoint",
          { endpoint: plan.endpoint },
        );
        const baseVer = res.currentVersion || __APP_VERSION__;
        if (res.available && res.version) {
          const scope = classifyVersionUpgrade(baseVer, res.version);
          if (scope === "same-major") {
            UpdaterService.pendingSameMajorEndpoint = plan.endpoint;
            sameMajor = {
              version: res.version,
              body: res.body ?? "",
              date: res.date,
            };
          } else if (scope === "major") {
            UpdaterService.pendingMajorUpgradeEndpoint = plan.endpoint;
            majorUpgrade = {
              version: res.version,
              body: res.body ?? "",
              date: res.date,
            };
          }
        }
      }

      return { sameMajor, majorUpgrade };
    } catch (err) {
      UpdaterService.pendingSameMajorEndpoint = null;
      UpdaterService.pendingMajorUpgradeEndpoint = null;
      if (channel === "stable" && isNotFoundErrorMessage(err)) {
        UpdaterService.lastCheckNotice =
          "現在、安定版リリースはまだ公開されていません。プレリリース版チャンネルから最新版を確認できます。";
        return { sameMajor: null, majorUpgrade: null };
      }
      if (throwOnError) {
        throw err;
      }
      console.warn("Update check skipped or failed:", err);
      return { sameMajor: null, majorUpgrade: null };
    }
  }

  /**
   * 同一メジャーバージョン内の最新アップデート有無を確認する
   * @param channel 確認対象チャンネル（省略時は保存済みの設定を使用）
   * @param throwOnError true の場合は失敗時にエラーを再送出する（手動確認用）
   * @returns 同一メジャー更新が存在する場合はバージョン情報、なければ null
   */
  static async checkForUpdates(
    channel: UpdateChannel = UpdaterService.getChannel(),
    throwOnError: boolean = false,
  ): Promise<AvailableUpdateInfo | null> {
    const summary = await UpdaterService.checkAllUpdates(channel, throwOnError);
    return summary.sameMajor;
  }

  /**
   * 検出済みのアップデートをダウンロード・インストールしてアプリを再起動する
   * @param onProgress ダウンロード進捗コールバック
   * @param scope 適用対象（既定は同一メジャー更新のみ。大型アップデートは明示的に "major" を指定）
   */
  static async downloadAndInstall(
    onProgress?: (progress: UpdateProgressEvent) => void,
    scope: UpdateScope = "same-major",
  ): Promise<void> {
    if (!IS_TAURI) {
      throw new Error(
        "自動アップデートはデスクトップアプリ版でのみ利用できます",
      );
    }

    const hasPendingTarget =
      scope === "major"
        ? Boolean(UpdaterService.pendingMajorUpgradeEndpoint)
        : Boolean(UpdaterService.pendingSameMajorEndpoint);

    if (!hasPendingTarget) {
      await UpdaterService.checkAllUpdates(UpdaterService.getChannel(), true);
    }

    if (scope === "major" && UpdaterService.pendingSameMajorEndpoint) {
      throw new Error(
        "同じメジャーバージョンの更新が公開されています。事故防止のため、先にそちらの更新を適用してください",
      );
    }

    const targetEndpoint =
      scope === "major"
        ? UpdaterService.pendingMajorUpgradeEndpoint
        : UpdaterService.pendingSameMajorEndpoint;

    if (!targetEndpoint) {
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
          endpoint: targetEndpoint,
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
