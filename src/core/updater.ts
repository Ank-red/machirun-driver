import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { relaunch } from "@tauri-apps/plugin-process";
import { IS_TAURI } from "./lcdSync";
import type {
  AvailableUpdateInfo,
  UpdateChannel,
  UpdateProgressEvent,
} from "./types";

/** 選択中のアップデートチャンネルを保持する localStorage キー */
const CHANNEL_STORAGE_KEY = "machirun_driver_update_channel";

/** 安定版チャンネル用の固定エンドポイント */
const STABLE_ENDPOINT =
  "https://github.com/Ank-red/machirun-driver/releases/latest/download/latest.json";

/** GitHub Releases 一覧API（プレリリース版エンドポイント解決用） */
const GITHUB_RELEASES_API =
  "https://api.github.com/repos/Ank-red/machirun-driver/releases?per_page=15";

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

/**
 * アプリケーションの自動アップデート確認および進捗付き適用を担うサービスクラス
 */
export class UpdaterService {
  /** 直近の確認で解決されたアップデート対象エンドポイント */
  private static pendingEndpoint: string | null = null;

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
  }

  /**
   * 指定チャンネルに対応する latest.json のURLを解決する
   * @param channel 対象のチャンネル
   * @returns エンドポイントURL（取得失敗時は null）
   */
  private static async resolveEndpoint(
    channel: UpdateChannel,
  ): Promise<string | null> {
    if (channel === "stable") {
      return STABLE_ENDPOINT;
    }

    const res = await fetch(GITHUB_RELEASES_API, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) {
      throw new Error(
        `GitHub Releases API からの取得に失敗しました (HTTP ${res.status})`,
      );
    }

    const releases = (await res.json()) as {
      draft?: boolean;
      assets?: { name?: string; browser_download_url?: string }[];
    }[];

    for (const rel of releases) {
      if (rel.draft) continue;
      const latestAsset = rel.assets?.find((a) => a.name === "latest.json");
      if (latestAsset?.browser_download_url) {
        return latestAsset.browser_download_url;
      }
    }

    return null;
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
      if (!endpoint) return null;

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
