/** 設定画面（外観・配信・オーディオ・VRオーバーレイ・単一送信調停付きテレメトリ）の状態管理 */
import {
  IS_TAURI,
  readStorageBoolean,
  readStorageString,
  writeStorageBoolean,
  writeStorageString,
} from "../core/platform.ts";
import { DEFAULT_CUSTOM_COLOR, PresetService } from "../core/preset.ts";
import { StreamService } from "../core/stream.ts";
import {
  DriverTelemetryService,
  syncDriverTelemetryOwnership,
} from "../core/telemetry.ts";
import type { TelemetryOwnerRole } from "../core/telemetry.ts";
import type { PositionSample, WorldBounds3D } from "@ankred/toolkit-machirun";
import type { StreamSettings } from "../core/typesRuntime.ts";

/** アプリ既定テーマカラーを永続化する localStorage キー */
const DEFAULT_THEME_COLOR_STORAGE_KEY = "machirun_driver_default_theme_color";

/** プリセットごとのカスタムカラー優先設定を永続化する localStorage キー */
const USE_PRESET_COLOR_STORAGE_KEY = "machirun_driver_use_preset_color";

/** プロセス間テレメトリ単一送信オーナー調停の定期同期・ハートビート周期（ミリ秒） */
const TELEMETRY_OWNERSHIP_POLL_INTERVAL_MS = 2_000;

/**
 * 設定画面（外観・配信・オーディオ・VRオーバーレイ連携）の状態管理クラス
 */
export class SettingsState {
  /** アプリ全体の既定テーマカラー */
  defaultThemeColor = $state<string>(SettingsState.loadDefaultThemeColor());

  /** プリセットの customColor をテーマカラーへ反映するかどうか */
  usePresetCustomColor = $state<boolean>(
    SettingsState.loadUsePresetCustomColor(),
  );

  /** VRChat視聴用URLコピー完了フラグ */
  watchUrlCopied = $state(false);

  /** 匿名走行データ収集オプトイン状態（既定 false、Fail-Closed） */
  telemetryOptIn = $state<boolean>(DriverTelemetryService.loadOptIn());

  /** プロセス間の単一送信オーナー調停における自アプリのロール（`"disabled"` / `"owner"` / `"standby"`） */
  telemetryOwnerRole = $state<TelemetryOwnerRole>("disabled");

  /** 現在代表して送信を担当しているアプリの名称（待機中表示用） */
  telemetryOwnerName = $state<string | null>(null);

  /** 匿名走行データ収集エラー文言 */
  telemetryError = $state<string>("");

  /** 匿名走行データ送信完了・保留通知文言 */
  telemetryNotice = $state<string>("");

  /** 匿名走行データ手動／定期送信の実行中フラグ */
  telemetryIsFlushing = $state<boolean>(false);

  /** 未送信の匿名走行データバッファ件数 */
  telemetryBufferedCount = $state<number>(0);

  /** 単一送信オーナー調停のハートビート兼バッファ件数 UI 同期タイマー */
  private telemetryPollTimer: ReturnType<typeof setInterval> | null = null;

  /** 直近に同期した未送信バッファ件数（定期自動送信成功時のエラークリア判定用） */
  private lastTelemetryBufferedCount = 0;

  /** 配信設定ユーティリティ参照 */
  private readonly streamService = StreamService;

  /** テレメトリ収集・送信サービス（@ankred/toolkit-machirun/cloud ラッパー、OSC 受信はローカル追跡側が管理） */
  private readonly telemetry = new DriverTelemetryService({
    manageOscListener: false,
    onBufferChange: (count) => {
      this.lastTelemetryBufferedCount = count;
      this.telemetryBufferedCount = count;
    },
    onError: (err) => {
      this.telemetryNotice = "";
      this.telemetryError = err instanceof Error ? err.message : String(err);
    },
  });

  /**
   * 起動時に保存済みオプトイン状態が true の場合のみ単一送信オーナー調停・未送信件数同期を開始し、
   * 終了／`beforeunload` 時はオプトイン中かつ自アプリがオーナーで未送信があればベストエフォート送信してから破棄する
   */
  mountTelemetry(): () => void {
    this.telemetryBufferedCount = this.telemetry.bufferedCount;
    this.lastTelemetryBufferedCount = this.telemetryBufferedCount;
    const handleBeforeUnload = (): void => {
      if (
        this.telemetry.optedIn &&
        !this.telemetry.suspendedByPeer &&
        this.telemetry.bufferedCount > 0
      ) {
        void this.telemetry.flush();
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("beforeunload", handleBeforeUnload);
    }
    void this.refreshTelemetryOwnership();
    if (this.telemetryOptIn) {
      this.startTelemetryPoll();
    }
    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("beforeunload", handleBeforeUnload);
      }
      this.stopTelemetryPoll();
      this.telemetry.dispose({ flushPending: true });
    };
  }

  /**
   * プロセス間のテレメトリ単一送信オーナー権を即時同期し、他アプリが代表送信中の場合は待機状態へ切り替える
   */
  async refreshTelemetryOwnership(): Promise<void> {
    if (!IS_TAURI) return;
    try {
      const status = await syncDriverTelemetryOwnership(this.telemetryOptIn);
      if (!status) return;
      this.telemetryOwnerRole = status.role;
      this.telemetryOwnerName = status.ownerDisplayName;
      this.telemetry.setSuspendedByPeer(status.role === "standby");
      const nextCount = this.telemetry.bufferedCount;
      this.lastTelemetryBufferedCount = nextCount;
      this.telemetryBufferedCount = nextCount;
    } catch {
      // ネイティブ応答待ちの一時失敗時は直近状態を維持する
    }
  }

  /**
   * ローカル OSC 追跡から転送された位置スナップショット／サンプルをテレメトリ送信器へ渡す
   * （未同意時・待機中は Fail-Closed で完全 No-Op）
   */
  recordTelemetrySample(sample: PositionSample): boolean {
    return this.telemetry.recordSample(sample);
  }

  /**
   * 記録許可 3D ワールド空間境界を設定する
   */
  setTelemetryValidBounds(bounds: WorldBounds3D | null): void {
    this.telemetry.setValidBounds(bounds);
  }

  /**
   * 未送信の匿名走行データを手動で即時送信する（成功時はエラー表示を自動クリア）
   */
  async flushTelemetryNow(): Promise<boolean> {
    if (
      !this.telemetryOptIn ||
      this.telemetryOwnerRole === "standby" ||
      this.telemetryIsFlushing ||
      this.telemetry.bufferedCount <= 0
    ) {
      return false;
    }
    const beforeCount = this.telemetry.bufferedCount;
    this.telemetryIsFlushing = true;
    this.telemetryError = "";
    this.telemetryNotice = "";
    try {
      const sent = await this.telemetry.flush();
      const afterCount = this.telemetry.bufferedCount;
      this.lastTelemetryBufferedCount = afterCount;
      this.telemetryBufferedCount = afterCount;
      if (sent) {
        const sentCount = Math.max(0, beforeCount - afterCount);
        this.telemetryError = "";
        this.telemetryNotice =
          sentCount > 0 ? `${sentCount} 件を送信しました` : "送信しました";
      } else if (!this.telemetryError) {
        this.telemetryNotice =
          afterCount > 0
            ? "送信は保留されました"
            : "送信するデータはありません";
      }
      return sent;
    } finally {
      this.telemetryIsFlushing = false;
    }
  }

  /**
   * 匿名走行データ収集・クラウド自動送信のオプトインを切り替え、単一送信オーナー調停を更新する
   */
  async setTelemetryOptIn(enabled: boolean): Promise<void> {
    this.telemetryError = "";
    this.telemetryNotice = "";
    try {
      await this.telemetry.setOptedIn(enabled);
      this.telemetryOptIn = this.telemetry.optedIn;
      this.lastTelemetryBufferedCount = this.telemetry.bufferedCount;
      this.telemetryBufferedCount = this.telemetry.bufferedCount;
      await this.refreshTelemetryOwnership();
      if (this.telemetryOptIn) {
        this.startTelemetryPoll();
      } else {
        this.telemetryOwnerRole = "disabled";
        this.telemetryOwnerName = null;
        this.stopTelemetryPoll();
      }
    } catch (err) {
      this.telemetryOptIn = false;
      this.telemetryOwnerRole = "disabled";
      this.telemetryOwnerName = null;
      this.lastTelemetryBufferedCount = 0;
      this.telemetryBufferedCount = 0;
      this.stopTelemetryPoll();
      this.telemetryError = err instanceof Error ? err.message : String(err);
    }
  }

  /**
   * 単一送信オーナー調停のハートビート送信および未送信バッファ件数の UI 同期タイマーを開始する
   */
  private startTelemetryPoll(): void {
    this.stopTelemetryPoll();
    this.telemetryPollTimer = setInterval(() => {
      const nextCount = this.telemetry.bufferedCount;
      if (nextCount < this.lastTelemetryBufferedCount && this.telemetryOptIn) {
        this.telemetryError = "";
      }
      this.lastTelemetryBufferedCount = nextCount;
      this.telemetryBufferedCount = nextCount;
      void this.refreshTelemetryOwnership();
    }, TELEMETRY_OWNERSHIP_POLL_INTERVAL_MS);
  }

  /**
   * ハートビート・未送信バッファ件数の UI 同期タイマーを停止する
   */
  private stopTelemetryPoll(): void {
    if (this.telemetryPollTimer !== null) {
      clearInterval(this.telemetryPollTimer);
      this.telemetryPollTimer = null;
    }
  }

  /**
   * 保存済みのアプリ既定テーマカラーを読み込む
   */
  private static loadDefaultThemeColor(): string {
    const saved = readStorageString(DEFAULT_THEME_COLOR_STORAGE_KEY);
    return PresetService.normalizeHexColor(saved, DEFAULT_CUSTOM_COLOR);
  }

  /**
   * 保存済みのプリセットカスタムカラー適用フラグを読み込む
   */
  private static loadUsePresetCustomColor(): boolean {
    return readStorageBoolean(USE_PRESET_COLOR_STORAGE_KEY, true);
  }

  /**
   * アプリ全体の既定テーマカラーを更新して保存する
   */
  setDefaultThemeColor(color: string): void {
    this.defaultThemeColor = PresetService.normalizeHexColor(
      color,
      DEFAULT_CUSTOM_COLOR,
    );
    writeStorageString(DEFAULT_THEME_COLOR_STORAGE_KEY, this.defaultThemeColor);
  }

  /**
   * アプリ全体の既定テーマカラーを初期色（#40804b）へ戻す
   */
  resetDefaultThemeColor(): void {
    this.setDefaultThemeColor(DEFAULT_CUSTOM_COLOR);
  }

  /**
   * プリセットカスタムカラーの優先適用設定を更新して保存する
   */
  setUsePresetCustomColor(enabled: boolean): void {
    this.usePresetCustomColor = enabled;
    writeStorageBoolean(USE_PRESET_COLOR_STORAGE_KEY, enabled);
  }

  /**
   * 配信設定からVRChat動画プレイヤー用の視聴URLを組み立てる
   */
  getWatchUrl(settings: StreamSettings): string {
    return this.streamService.buildWatchUrl(settings);
  }

  /**
   * VRChat視聴用URLをクリップボードへコピーする
   */
  async copyWatchUrl(settings: StreamSettings): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(this.getWatchUrl(settings));
      this.watchUrlCopied = true;
      setTimeout(() => {
        this.watchUrlCopied = false;
      }, 2000);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * ストリームキーをランダムに再生成する
   */
  regenerateStreamKey(settings: StreamSettings, onSave?: () => void): void {
    settings.streamKey = this.streamService.generateStreamKey();
    onSave?.();
  }
}
