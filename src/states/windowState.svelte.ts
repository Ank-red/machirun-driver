import { createTauriWindowAdapter } from "@ankred/toolkit-ui/tauri";
/** ボーダーレスウィンドウ操作・カラーモード・テーマアクセントカラーの状態管理 */
import {
  applyBeerCssColorMode,
  applyBeerCssThemeColor,
} from "@ankred/toolkit-ui/theme";
import type { TitlebarWindowAdapter } from "@ankred/toolkit-ui/types";
import { readStorageString, writeStorageString } from "../core/platform.ts";
import { DEFAULT_CUSTOM_COLOR, PresetService } from "../core/preset.ts";

/** カラーモードを永続化する localStorage キー */
const COLOR_MODE_STORAGE_KEY = "machirun_driver_color_mode";

/** ボーダーレスウィンドウ操作アダプタ・カラーモード・テーマアクセントカラーを管理する状態クラス */
export class WindowState {
  // --- State ---

  /** ウィンドウが現在最大化状態かどうか */
  isMaximized = $state<boolean>(false);

  /** 現在のカラーモード（ダーク / ライト） */
  colorMode = $state<"dark" | "light">("dark");

  /** 現在適用中のテーマアクセントカラー */
  themeColor = $state<string>(DEFAULT_CUSTOM_COLOR);

  /** Tauri ウィンドウ操作アダプタ */
  readonly windowAdapter: TitlebarWindowAdapter = createTauriWindowAdapter();

  // --- Lifecycle ---

  /**
   * カラーモード復元および最大化状態の同期を開始する
   *
   * @returns アンマウント時に実行するクリーンアップ関数
   */
  mount(): () => void {
    this.restoreColorMode();

    let disposed = false;
    let unlistenResize: (() => void) | null = null;

    if (this.windowAdapter.isSupported()) {
      const syncMaximized = async (): Promise<void> => {
        const maximized = await this.windowAdapter.isMaximized();
        if (!disposed) {
          this.isMaximized = maximized;
        }
      };

      const initResize = async (): Promise<void> => {
        await syncMaximized();
        const unlisten = await this.windowAdapter.onResized(() => {
          void syncMaximized();
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenResize = unlisten;
        }
      };

      void initResize();
    }

    return () => {
      disposed = true;
      unlistenResize?.();
    };
  }

  // --- Window Actions ---

  /** ウィンドウの最大化と元に戻すを切り替える */
  toggleMaximize(): void {
    if (!this.windowAdapter.isSupported()) return;
    void this.windowAdapter
      .toggleMaximize()
      .then(() => this.windowAdapter.isMaximized())
      .then((maximized) => {
        this.isMaximized = maximized;
      });
  }

  /** ウィンドウを閉じる */
  close(): void {
    if (!this.windowAdapter.isSupported()) return;
    void this.windowAdapter.close();
  }

  // --- Appearance Handlers ---

  /** ダークモードとライトモードを切り替えて設定を永続化する */
  toggleColorMode(): void {
    this.setColorMode(this.colorMode === "dark" ? "light" : "dark");
  }

  /** ダークモードまたはライトモードを明示設定して永続化する */
  setColorMode(mode: "dark" | "light"): void {
    this.colorMode = mode;
    applyBeerCssColorMode(this.colorMode);
    writeStorageString(COLOR_MODE_STORAGE_KEY, this.colorMode);
  }

  /** BeerCSS のテーマアクセントカラーを動的に反映する */
  setThemeColor(color: string): void {
    const normalized = PresetService.normalizeHexColor(
      color,
      DEFAULT_CUSTOM_COLOR,
    );
    this.themeColor = normalized;
    applyBeerCssThemeColor(this.themeColor);
  }

  // --- Private Helpers ---

  private restoreColorMode(): void {
    const saved = readStorageString(COLOR_MODE_STORAGE_KEY);
    if (saved === "dark" || saved === "light") {
      this.colorMode = saved;
    }
    applyBeerCssColorMode(this.colorMode);
    applyBeerCssThemeColor(this.themeColor);
  }
}
