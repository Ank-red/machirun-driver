/** ボーダーレスウィンドウ操作・テーマモード・HCT シードカラーの状態管理 */
import {
  applySeedThemeToDocument,
  generateM3ColorPair,
  ThemeController,
} from "aquarim";
import type {
  ResolvedColorMode,
  ThemeMode,
  TitlebarWindowAdapter,
} from "aquarim";
import { createTauriWindowAdapter } from "aquarim/tauri";
import { DEFAULT_CUSTOM_COLOR, PresetService } from "../core/preset.ts";

/** カラーモードを永続化する localStorage キー */
const COLOR_MODE_STORAGE_KEY = "machirun_driver_color_mode";

/** ボーダーレスウィンドウ操作アダプタ・カラーモード・HCT シードカラーを管理する状態クラス */
export class WindowState {
  // --- State ---

  /** ウィンドウが現在最大化状態かどうか */
  isMaximized = $state<boolean>(false);

  /** 選択中のテーマモード（ダーク / ライト / システム連動） */
  themeMode = $state<ThemeMode>("dark");

  /** 解決済みの実効カラーモード（ダーク / ライト） */
  colorMode = $state<ResolvedColorMode>("dark");

  /** 現在適用中のテーマアクセントカラー（HCT シード） */
  themeColor = $state<string>(DEFAULT_CUSTOM_COLOR);

  /** Tauri ウィンドウ操作アダプタ */
  readonly windowAdapter: TitlebarWindowAdapter = createTauriWindowAdapter();

  private readonly themeController = new ThemeController({
    storageKey: COLOR_MODE_STORAGE_KEY,
    defaultMode: "dark",
    allowSystem: true,
  });

  // --- Lifecycle ---

  /**
   * カラーモード復元・OS テーマ変化追従および最大化状態の同期を開始する
   *
   * @returns アンマウント時に実行するクリーンアップ関数
   */
  mount(): () => void {
    this.themeMode = this.themeController.restore();
    this.colorMode = this.themeController.resolved;
    applySeedThemeToDocument(this.themeColor);
    this.syncResolvedCanvasPalette();

    const stopSystemObserve = this.themeController.observeSystemTheme(
      (mode, resolved) => {
        this.themeMode = mode;
        this.colorMode = resolved;
        this.syncResolvedCanvasPalette();
      },
    );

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
      stopSystemObserve();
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

  /** テーマモードを次の候補（ライト → ダーク → システム連動）へ切り替えて永続化する */
  toggleColorMode(): void {
    const next = this.themeController.cycle();
    this.themeMode = next.mode;
    this.colorMode = next.resolved;
    this.syncResolvedCanvasPalette();
  }

  /** テーマモードを明示設定して永続化する */
  setColorMode(mode: ThemeMode): void {
    const resolved = this.themeController.setMode(mode);
    this.themeMode = this.themeController.mode;
    this.colorMode = resolved;
    this.syncResolvedCanvasPalette();
  }

  /** Material 3 (HCT) のシードテーマカラーを動的に反映する */
  setThemeColor(color: string): void {
    const normalized = PresetService.normalizeHexColor(
      color,
      DEFAULT_CUSTOM_COLOR,
    );
    this.themeColor = normalized;
    applySeedThemeToDocument(this.themeColor);
    this.syncResolvedCanvasPalette();
  }

  /**
   * Canvas 2D API 描画（`MapCanvas` 等）向けに `light-dark()` 解決済みの HEX トークンを `:root`
   * へ同期する
   */
  private syncResolvedCanvasPalette(): void {
    if (typeof document === "undefined" || !document.documentElement) return;
    const pair = generateM3ColorPair(this.themeColor);
    const roles = this.colorMode === "light" ? pair.light : pair.dark;
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--map-canvas-bg", roles.surfaceContainerLow);
    rootStyle.setProperty("--map-canvas-outline", roles.outlineVariant);
    rootStyle.setProperty("--map-canvas-primary", roles.primary);
    rootStyle.setProperty("--map-canvas-fg", roles.onSurface);
    document.documentElement.dataset["theme"] = this.colorMode;
  }
}
