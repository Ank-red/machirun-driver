/** デスクトップアプリ向けソフトウェア自動更新アダプタ（@ankred/toolkit-ui/updater 利用） */

import {
  ALLOWED_RELEASE_DOWNLOAD_HOSTS,
  classifyVersionUpgrade,
  compareReleaseSemver,
  createUpdateController,
  formatByteSize,
  parseSemverTag,
  selectUpdateEndpointsFromReleases,
  validateReleaseDownloadUrl,
} from "@ankred/toolkit-ui/updater";
import type {
  UpdateBackendCheckResult,
  UpdateCheckOutcome,
  UpdateController,
} from "@ankred/toolkit-ui/updater";
import { IS_TAURI, TAURI_ONLY_ERROR_MESSAGE } from "./platform.ts";
import type {
  UpdateChannel,
  UpdateCheckSummary,
  UpdateProgressEvent,
  UpdateScope,
} from "./types.ts";

export {
  ALLOWED_RELEASE_DOWNLOAD_HOSTS,
  classifyVersionUpgrade,
  compareReleaseSemver,
  formatByteSize,
  parseSemverTag,
  selectUpdateEndpointsFromReleases,
  validateReleaseDownloadUrl,
};

/** 選択中のアップデートチャンネルを保持する localStorage キー */
const CHANNEL_STORAGE_KEY = "machirun_driver_update_channel";

/** 安定版チャンネル用のフォールバック固定エンドポイント */
const STABLE_ENDPOINT =
  "https://github.com/Ank-red/machirun-driver/releases/latest/download/latest.json";

/** GitHub Releases 一覧 API（安定版・プレリリース版エンドポイント解決用） */
const GITHUB_RELEASES_API =
  "https://api.github.com/repos/Ank-red/machirun-driver/releases?per_page=100";

/** Rust 側から構造化進捗イベントを受信するイベント名 */
const EVENT_UPDATE_PROGRESS = "machirun://update-progress";

/**
 * 共通ヘッドレス更新コントローラ（`@ankred/toolkit-ui/updater`）のアプリインスタンス
 */
export const updaterController: UpdateController = createUpdateController({
  appVersion:
    typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0-test",
  channelStorageKey: CHANNEL_STORAGE_KEY,
  releasesApiUrl: GITHUB_RELEASES_API,
  stableFallbackEndpoint: STABLE_ENDPOINT,
  isSupported: () => IS_TAURI,
  checkEndpoint: async (endpoint) => {
    if (!IS_TAURI) {
      throw new Error(TAURI_ONLY_ERROR_MESSAGE);
    }
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<UpdateBackendCheckResult>("check_update_with_endpoint", {
      endpoint,
    });
  },
  installEndpoint: async ({ endpoint, expectedVersion, onProgress }) => {
    if (!IS_TAURI) {
      throw new Error(TAURI_ONLY_ERROR_MESSAGE);
    }
    const [{ invoke }, { listen }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/api/event"),
    ]);
    const unlisten = await listen<UpdateProgressEvent>(
      EVENT_UPDATE_PROGRESS,
      (event) => {
        onProgress?.(event.payload);
      },
    );
    try {
      return await invoke<{ readonly shouldRelaunch: boolean }>(
        "install_update_with_endpoint",
        { endpoint, expectedVersion },
      );
    } finally {
      unlisten();
    }
  },
  relaunchApp: async () => {
    if (!IS_TAURI) return;
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  },
});

function toSummary(outcome: UpdateCheckOutcome): UpdateCheckSummary {
  return {
    sameMajor: outcome.sameMajor
      ? {
          version: outcome.sameMajor.version,
          body: outcome.sameMajor.body,
          date: outcome.sameMajor.date,
        }
      : null,
    majorUpgrade: outcome.majorUpgrade
      ? {
          version: outcome.majorUpgrade.version,
          body: outcome.majorUpgrade.body,
          date: outcome.majorUpgrade.date,
        }
      : null,
  };
}

/** 現在のアップデートチャンネルを取得する */
export function getUpdateChannel(): UpdateChannel {
  return updaterController.getChannel();
}

/** アップデートチャンネルを保存し、保留中の更新候補をリセットする */
export function setUpdateChannel(channel: UpdateChannel): void {
  updaterController.setChannel(channel);
}

/** 直近の更新確認で発生した案内メッセージを取得する */
export function getLastUpdateCheckNotice(): string {
  return updaterController.getLastCheckNotice();
}

/** 同一メジャー優先更新と大型アップデートの有無を確認する（古い世代応答時は `stale: true` を返す） */
export async function checkAllUpdates(
  channel?: UpdateChannel,
  throwOnError: boolean = false,
): Promise<{
  readonly summary: UpdateCheckSummary;
  readonly notice: string;
  readonly stale: boolean;
}> {
  const outcome = await updaterController.check(channel, { throwOnError });
  return {
    summary: toSummary(outcome),
    notice: outcome.notice,
    stale: outcome.stale,
  };
}

/** 承認済みのアップデートをダウンロード・インストールし、必要に応じて再起動する */
export async function downloadAndInstallUpdate(
  onProgress?: (progress: UpdateProgressEvent) => void,
  scope: UpdateScope = "same-major",
): Promise<void> {
  await updaterController.install(scope, onProgress);
}
