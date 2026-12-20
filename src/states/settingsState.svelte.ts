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

  /** テレメトリ収集サービス（@ankred/toolkit-machirun/telemetry ラッパー） */
  private readonly telemetry = new DriverTelemetryService();

  /**
   * 起動時に保存済みオプトイン状態が true の場合のみループバック OSC 受信を開始する
   */
  mountTelemetry(): () => void {
    if (this.telemetryOptIn) {
      void this.telemetry.startOscPoseListener().catch((err) => {
        this.telemetryError = err instanceof Error ? err.message : String(err);
      });
    }
    return () => {
      void this.telemetry.stopOscPoseListener();
    };
  }

  /**
   * 匿名走行データ収集（ループバック限定 OSC 受信）のオプトインを切り替える
   */
  async setTelemetryOptIn(enabled: boolean): Promise<void> {
    this.telemetryError = "";
    try {
      await this.telemetry.setOptedIn(enabled);
      this.telemetryOptIn = this.telemetry.optedIn;
    } catch (err) {
      this.telemetryOptIn = false;
      this.telemetryError = err instanceof Error ? err.message : String(err);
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
