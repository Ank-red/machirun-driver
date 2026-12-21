/** 設定画面（外観・配信・オーディオ・VRオーバーレイ連携）の状態管理 */
import {
  readStorageBoolean,
  readStorageString,
  writeStorageBoolean,
  writeStorageString,
} from "../core/platform.ts";
import { DEFAULT_CUSTOM_COLOR, PresetService } from "../core/preset.ts";
import { StreamService } from "../core/stream.ts";
import { DriverTelemetryService } from "../core/telemetry.ts";
import type { PositionSample } from "@ankred/toolkit-machirun";
import type { StreamSettings } from "../core/types.ts";

/** アプリ既定テーマカラーを永続化する localStorage キー */
const DEFAULT_THEME_COLOR_STORAGE_KEY = "machirun_driver_default_theme_color";

/** プリセットごとのカスタムカラー優先設定を永続化する localStorage キー */
const USE_PRESET_COLOR_STORAGE_KEY = "machirun_driver_use_preset_color";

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

  /** 匿名走行データ収集エラー文言 */
  telemetryError = $state<string>("");

  /** 未送信の匿名走行データバッファ件数 */
  telemetryBufferedCount = $state<number>(0);

  /** 自動フラッシュ後の件数減少を画面へ反映するための低頻度同期タイマー */
  private telemetryPollTimer: ReturnType<typeof setInterval> | null = null;

  /** テレメトリ収集・送信サービス（@ankred/toolkit-machirun/cloud ラッパー、OSC 受信はローカル追跡側が管理） */
  private readonly telemetry = new DriverTelemetryService({
    manageOscListener: false,
    onBufferChange: (count) => {
      this.telemetryBufferedCount = count;
    },
    onError: (err) => {
      this.telemetryError = err instanceof Error ? err.message : String(err);
    },
  });

  /**
   * 起動時に保存済みオプトイン状態が true の場合のみ未送信件数の定期 UI 同期を開始する
   * （ローカルループバック OSC 受信の開始／停止は DriverState 側が一元管理する）
   */
  mountTelemetry(): () => void {
    this.telemetryBufferedCount = this.telemetry.bufferedCount;
    if (this.telemetryOptIn) {
      this.startTelemetryPoll();
    }
    return () => {
      this.stopTelemetryPoll();
      this.telemetry.dispose();
    };
  }

  /**
   * ローカル OSC 追跡から転送された生位置サンプルをテレメトリ送信器へ渡す
   * （未同意時は Fail-Closed で完全 No-Op）
   */
  recordTelemetrySample(sample: PositionSample): boolean {
    return this.telemetry.recordSample(sample);
  }

  /**
   * 匿名走行データ収集・クラウド自動送信（ループバック限定 OSC 受信）のオプトインを切り替える
   */
  async setTelemetryOptIn(enabled: boolean): Promise<void> {
    this.telemetryError = "";
    try {
      await this.telemetry.setOptedIn(enabled);
      this.telemetryOptIn = this.telemetry.optedIn;
      this.telemetryBufferedCount = this.telemetry.bufferedCount;
      if (this.telemetryOptIn) {
        this.startTelemetryPoll();
      } else {
        this.stopTelemetryPoll();
      }
    } catch (err) {
      this.telemetryOptIn = false;
      this.telemetryBufferedCount = 0;
      this.stopTelemetryPoll();
      this.telemetryError = err instanceof Error ? err.message : String(err);
    }
  }

  /**
   * 60 秒周期の自動送信後に未送信バッファ件数を UI へ反映する軽量タイマーを開始する
   */
  private startTelemetryPoll(): void {
    this.stopTelemetryPoll();
    this.telemetryPollTimer = setInterval(() => {
      this.telemetryBufferedCount = this.telemetry.bufferedCount;
    }, 5_000);
  }

  /**
   * 未送信バッファ件数の UI 同期タイマーを停止する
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
   * アプリ全体の既定テーマカラーを初期色（#106f10）へ戻す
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
    return StreamService.buildWatchUrl(settings);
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
    settings.streamKey = StreamService.generateStreamKey();
    onSave?.();
  }
}
