import { DEFAULT_CUSTOM_COLOR, PresetService } from "../core/preset";
import { StreamService } from "../core/stream";
import type { StreamSettings } from "../core/types";

/** アプリ既定テーマカラーを永続化する localStorage キー */
const DEFAULT_THEME_COLOR_STORAGE_KEY = "machirun_driver_default_theme_color";

/** プリセットごとのカスタムカラー優先設定を永続化する localStorage キー */
const USE_PRESET_COLOR_STORAGE_KEY = "machirun_driver_use_preset_color";

/**
 * 設定画面（外観・配信・OBS連携・オーディオ・VRオーバーレイ連携）の状態管理クラス
 */
export class SettingsState {
  /** OBSブラウザソースに設定するローカルサーバーURL */
  readonly obsUrl = "http://127.0.0.1:14280/";

  /** アプリ全体の既定テーマカラー */
  defaultThemeColor = $state<string>(SettingsState.loadDefaultThemeColor());

  /** プリセットの customColor をテーマカラーへ反映するかどうか */
  usePresetCustomColor = $state<boolean>(
    SettingsState.loadUsePresetCustomColor(),
  );

  /** VRChat視聴用URLコピー完了フラグ */
  watchUrlCopied = $state(false);

  /** OBS URLのクリップボードコピー完了フラグ */
  obsUrlCopied = $state(false);

  /**
   * 保存済みのアプリ既定テーマカラーを読み込む
   */
  private static loadDefaultThemeColor(): string {
    try {
      const saved = localStorage.getItem(DEFAULT_THEME_COLOR_STORAGE_KEY);
      return PresetService.normalizeHexColor(saved, DEFAULT_CUSTOM_COLOR);
    } catch {
      return DEFAULT_CUSTOM_COLOR;
    }
  }

  /**
   * 保存済みのプリセットカスタムカラー適用フラグを読み込む
   */
  private static loadUsePresetCustomColor(): boolean {
    try {
      const saved = localStorage.getItem(USE_PRESET_COLOR_STORAGE_KEY);
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  }

  /**
   * アプリ全体の既定テーマカラーを更新して保存する
   */
  setDefaultThemeColor(color: string): void {
    this.defaultThemeColor = PresetService.normalizeHexColor(
      color,
      DEFAULT_CUSTOM_COLOR,
    );
    try {
      localStorage.setItem(
        DEFAULT_THEME_COLOR_STORAGE_KEY,
        this.defaultThemeColor,
      );
    } catch {
      // 無視
    }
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
    try {
      localStorage.setItem(USE_PRESET_COLOR_STORAGE_KEY, String(enabled));
    } catch {
      // 無視
    }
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
   * OBS連携用URLをクリップボードへコピーする
   */
  async copyObsUrl(): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(this.obsUrl);
      this.obsUrlCopied = true;
      setTimeout(() => {
        this.obsUrlCopied = false;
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
