/** 車載器の自動アップデート確認・ダウンロード進捗・適用状態スライス */
import { ArchiveService } from "../core/archive.ts";
import type {
  AvailableUpdateInfo,
  UpdateProgressEvent,
  UpdateScope,
} from "../core/types.ts";
import { checkAllUpdates, downloadAndInstallUpdate } from "../core/updater.ts";

/** DriverUpdateState が親状態と連携するためのコールバック群 */
export interface DriverUpdateDeps {
  hasAnyDirtyPreset: () => boolean;
  onNotice: (message: string) => void;
}

/**
 * 同一メジャー優先更新・メジャー引き上げ大型アップデートの状態と適用処理を一元管理するスライス
 */
export class DriverUpdateState {
  private readonly deps: DriverUpdateDeps;

  /** 利用可能なアップデート情報（同一メジャー内の通常更新） */
  availableUpdate = $state<AvailableUpdateInfo | null>(null);

  /** 利用可能な大型アップデート情報（メジャーバージョン引き上げ） */
  availableMajorUpdate = $state<AvailableUpdateInfo | null>(null);

  /** アップデートのダウンロード・インストール進行中フラグ */
  isUpdating = $state<boolean>(false);

  /** アップデートのダウンロード進捗率 (0〜100) */
  updateProgress = $state<number>(0);

  /** アップデートのダウンロード進捗詳細 */
  updateProgressEvent = $state<UpdateProgressEvent | null>(null);

  constructor(deps: DriverUpdateDeps) {
    this.deps = deps;
  }

  /**
   * 起動時の自動アップデート確認を実行する
   */
  checkOnStartup(): void {
    void checkAllUpdates().then(({ summary, stale }) => {
      if (stale) return;
      this.availableUpdate = summary.sameMajor;
      this.availableMajorUpdate = summary.majorUpgrade;
    });
  }

  /**
   * 検出された通常アップデート（同一メジャー内のパッチ・マイナー更新）を適用する
   */
  async applySameMajorUpdate(): Promise<void> {
    if (!this.availableUpdate || this.isUpdating) return;
    if (this.deps.hasAnyDirtyPreset()) {
      const ok = await ArchiveService.confirmDiscardChanges(
        "未保存の変更があります。アップデートを実行して再起動しますか？",
      );
      if (!ok) return;
    }
    await this.runInstall("same-major", "アップデート");
  }

  /**
   * 検出された大型アップデート（メジャーバージョン引き上げ）を確認ダイアログ経由で適用する
   */
  async applyMajorUpdate(): Promise<void> {
    if (!this.availableMajorUpdate || this.isUpdating) return;
    if (this.availableUpdate) {
      this.deps.onNotice(
        `同じメジャーバージョンの更新 (v${this.availableUpdate.version}) が利用可能です。先にそちらを優先適用してください`,
      );
      return;
    }

    const targetVersion = this.availableMajorUpdate.version;
    const confirmMessage = this.deps.hasAnyDirtyPreset()
      ? `未保存の変更があります。また v${targetVersion} はメジャーバージョンを引き上げる大型アップデートであり、データ形式や操作方法に大きな変更が含まれる場合があります。変更を破棄して大型アップデートを適用・再起動しますか？`
      : `大型アップデート (v${__APP_VERSION__} → v${targetVersion}) を適用します。メジャーバージョンの引き上げにはデータ形式や操作方法の大きな変更が含まれる場合があります。内容をご確認のうえ、適用して再起動しますか？`;

    const ok = await ArchiveService.confirmDiscardChanges(confirmMessage);
    if (!ok) return;
    await this.runInstall("major", "大型アップデート");
  }

  private async runInstall(scope: UpdateScope, label: string): Promise<void> {
    this.isUpdating = true;
    this.updateProgress = 0;
    this.updateProgressEvent = {
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0,
    };
    await ArchiveService.syncUnsavedState(false);
    try {
      await downloadAndInstallUpdate((progress) => {
        this.updateProgress = progress.percent;
        this.updateProgressEvent = progress;
      }, scope);
    } catch (err) {
      console.error(`${scope} update install failed:`, err);
      this.deps.onNotice(
        `${label}の適用に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
      this.isUpdating = false;
      void ArchiveService.syncUnsavedState(this.deps.hasAnyDirtyPreset());
    }
  }
}
