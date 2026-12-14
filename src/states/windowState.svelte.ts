import type { UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { IS_TAURI } from "../core/lcdSync";
import { DEFAULT_CUSTOM_COLOR, PresetService } from "../core/preset";

/** カラーモードを永続化する localStorage キー */
const COLOR_MODE_STORAGE_KEY = "machirun_driver_color_mode";

/** タイトルバーのドロップダウンメニュー識別子 */
export type TitleMenuId = "file" | "view" | "help";

/**
 * ボーダーレスウィンドウ操作・カスタムタイトルバーメニュー・テーマ切替を一元管理する状態クラス
 */
export class WindowState {
  // --- State ---

  /** ウィンドウが現在最大化状態かどうか */
  isMaximized = $state<boolean>(false);

  /** 現在のカラーモード（ダーク / ライト） */
  colorMode = $state<"dark" | "light">("dark");

  /** 現在適用中のテーマアクセントカラー */
  themeColor = $state<string>(DEFAULT_CUSTOM_COLOR);

  /** 現在開いているタイトルバーメニュー（未展開時は null） */
  openMenu = $state<TitleMenuId | null>(null);

  // --- Lifecycle ---

  /**
   * テーマ復元・最大化状態の同期・メニュー外クリック／Escape 監視を開始する
   * @returns アンマウント時に実行するクリーンアップ関数
   */
  mount(): () => void {
    document.documentElement.style.setProperty(
      "--machirun-titlebar-height",
      IS_TAURI ? "2.25rem" : "0px",
    );
    this.restoreColorMode();

    let disposed = false;
    let unlistenResize: UnlistenFn | null = null;

    if (IS_TAURI) {
      const initWindowListeners = async (): Promise<void> => {
        try {
          const win = getCurrentWindow();
          const maximized = await win.isMaximized();
          if (!disposed) {
            this.isMaximized = maximized;
          }
          const unlisten = await win.onResized(async () => {
            try {
              const current = await win.isMaximized();
              if (!disposed) {
                this.isMaximized = current;
              }
            } catch {
              // ウィンドウ破棄直後の取得エラーは無視
            }
          });
          if (disposed) {
            unlisten();
          } else {
            unlistenResize = unlisten;
          }
        } catch {
          // 非 Tauri 環境ではスキップ
        }
      };
      void initWindowListeners();
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && this.openMenu !== null) {
        event.preventDefault();
        event.stopPropagation();
        this.openMenu = null;
      }
    };

    const handlePointerDown = (event: PointerEvent): void => {
      if (this.openMenu === null) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("[data-titlebar-menu-root]")
      ) {
        return;
      }
      this.openMenu = null;
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("pointerdown", handlePointerDown);

    return () => {
      disposed = true;
      unlistenResize?.();
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }

  // --- Menu Handlers ---

  /**
   * 指定メニューの開閉をトグルする
   */
  toggleMenu(menu: TitleMenuId): void {
    this.openMenu = this.openMenu === menu ? null : menu;
  }

  /**
   * 既にいずれかのメニューが開いている場合、ホバー先メニューへ切り替える
   */
  hoverMenu(menu: TitleMenuId): void {
    if (this.openMenu !== null && this.openMenu !== menu) {
      this.openMenu = menu;
    }
  }

  /**
   * 開いているメニューをすべて閉じる
   */
  closeMenu(): void {
    this.openMenu = null;
  }

  // --- Window Control Handlers ---

  /**
   * タイトルバー左ドラッグによるウィンドウ移動を開始する（ダブルクリック時は最大化へ委譲）
   */
  startDrag(event: MouseEvent): void {
    if (!IS_TAURI || event.button !== 0 || event.detail !== 1) return;
    this.openMenu = null;
    void getCurrentWindow()
      .startDragging()
      .catch(() => {});
  }

  /**
   * ウィンドウを最小化する
   */
  minimize(): void {
    if (!IS_TAURI) return;
    this.openMenu = null;
    void getCurrentWindow()
      .minimize()
      .catch(() => {});
  }

  /**
   * ウィンドウの最大化と元に戻すを切り替える
   */
  toggleMaximize(): void {
    if (!IS_TAURI) return;
    this.openMenu = null;
    const win = getCurrentWindow();
    void win
      .toggleMaximize()
      .then(() => win.isMaximized())
      .then((maximized) => {
        this.isMaximized = maximized;
      })
      .catch(() => {});
  }

  /**
   * ウィンドウを閉じる（Rust 側の CloseRequested で未保存確認＆配信停止を実行）
   */
  close(): void {
    if (!IS_TAURI) return;
    this.openMenu = null;
    void getCurrentWindow()
      .close()
      .catch(() => {});
  }

  // --- Appearance & Utility Handlers ---

  /**
   * ダークモードとライトモードを切り替えて設定を永続化する
   */
  toggleColorMode(): void {
    this.setColorMode(this.colorMode === "dark" ? "light" : "dark");
    this.openMenu = null;
  }

  /**
   * ダークモードまたはライトモードを明示設定して永続化する
   */
  setColorMode(mode: "dark" | "light"): void {
    this.colorMode = mode;
    this.applyColorMode();
    try {
      localStorage.setItem(COLOR_MODE_STORAGE_KEY, this.colorMode);
    } catch {
      // 無視
    }
  }

  /**
   * BeerCSS のテーマアクセントカラーを動的に反映する
   */
  setThemeColor(color: string): void {
    const normalized = PresetService.normalizeHexColor(
      color,
      DEFAULT_CUSTOM_COLOR,
    );
    this.themeColor = normalized;
    if (typeof ui === "function") {
      void ui("theme", this.themeColor);
    }
  }

  /**
   * フロントエンド画面を再読み込みする（未保存の変更がある場合は確認ダイアログを表示）
   * @param isDirty 未保存の変更がある場合は true
   */
  reloadPage(isDirty: boolean = false): void {
    this.openMenu = null;
    if (isDirty) {
      const ok = window.confirm(
        "保存されていない変更があります。破棄して画面を再読み込みしますか？",
      );
      if (!ok) return;
    }
    window.location.reload();
  }

  // --- Private Helpers ---

  private restoreColorMode(): void {
    try {
      const saved = localStorage.getItem(COLOR_MODE_STORAGE_KEY);
      if (saved === "dark" || saved === "light") {
        this.colorMode = saved;
      }
    } catch {
      // 読み込み不可環境では既定のダークモードを使用
    }
    this.applyColorMode();
  }

  private applyColorMode(): void {
    if (typeof ui === "function") {
      ui("mode", this.colorMode);
      void ui("theme", this.themeColor);
    }
  }
}
