<script lang="ts">
  // --- Imports ---

  import type { DriverViewMode } from "../states/driverState.svelte";
  import type { TitleMenuId } from "../states/windowState.svelte";

  // --- Props ---

  let {
    title = "Machirun Driver",
    version = "1.3.0",
    currentView = "driver",
    hasActivePreset = false,
    activeFileName = "",
    isDirty = false,
    hasAnyDirty = false,
    isMaximized = false,
    colorMode = "dark",
    openMenu = null,
    hasAvailableUpdate = false,
    availableVersion = null,
    onstartdrag,
    onminimize,
    ontogglemaximize,
    onclose,
    ontogglemenu,
    onhovermenu,
    onclosemenu,
    oncreatenew,
    onopenfiles,
    onsave,
    onsaveas,
    onchangeview,
    ontogglecolormode,
    onreload,
    oncheckupdates,
    onopenrepository,
    onopenissues,
  }: {
    title?: string;
    version?: string;
    currentView: DriverViewMode;
    hasActivePreset: boolean;
    activeFileName?: string;
    isDirty?: boolean;
    hasAnyDirty?: boolean;
    isMaximized: boolean;
    colorMode: "dark" | "light";
    openMenu: TitleMenuId | null;
    hasAvailableUpdate: boolean;
    availableVersion: string | null;
    onstartdrag: (event: MouseEvent) => void;
    onminimize: () => void;
    ontogglemaximize: () => void;
    onclose: () => void;
    ontogglemenu: (menu: TitleMenuId) => void;
    onhovermenu: (menu: TitleMenuId) => void;
    onclosemenu: () => void;
    oncreatenew: () => void;
    onopenfiles: () => void;
    onsave: () => void;
    onsaveas: () => void;
    onchangeview: (view: DriverViewMode) => void;
    ontogglecolormode: () => void;
    onreload: () => void;
    oncheckupdates: () => void;
    onopenrepository: () => void;
    onopenissues: () => void;
  } = $props();

  // --- Helpers ---

  function runAndClose(action: () => void): void {
    onclosemenu();
    action();
  }
</script>

<!-- ヘッダーおよび左右カラムドロワーから完全独立した全幅固定カスタムタイトルバー -->
<div class="titlebar" role="region" aria-label="ウィンドウタイトルバー">
  <!-- 左側: ブランドアイコン + メニューバー（ファイル / 表示 / ヘルプ） -->
  <div class="titlebar-left" data-titlebar-menu-root>
    <div class="brand-mark" aria-hidden="true">
      <i class="primary-text tiny">directions_bus</i>
    </div>

    <div class="menu-bar" role="menubar" aria-label="アプリケーションメニュー">
      <!-- ファイルメニュー -->
      <div class="menu-item">
        <button
          type="button"
          class="menu-trigger"
          class:active={openMenu === "file"}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={openMenu === "file"}
          onclick={() => ontogglemenu("file")}
          onmouseenter={() => onhovermenu("file")}
        >
          ファイル
        </button>

        {#if openMenu === "file"}
          <div
            class="dropdown-menu surface-container elevate"
            role="menu"
            data-titlebar-dropdown-open
          >
            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(oncreatenew)}
            >
              <i class="tiny">note_add</i>
              <span class="max">新規プリセット</span>
            </button>

            <div class="menu-separator" role="separator"></div>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(onopenfiles)}
            >
              <i class="tiny">folder_open</i>
              <span class="max">追加読込 (.mchrn)</span>
            </button>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              disabled={!hasActivePreset}
              onclick={() => runAndClose(onsave)}
            >
              <i class="tiny">save</i>
              <span class="max">保存</span>
              {#if isDirty}
                <span class="menu-dirty-dot" aria-label="未保存">●</span>
              {/if}
            </button>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              disabled={!hasActivePreset}
              onclick={() => runAndClose(onsaveas)}
            >
              <i class="tiny">save_as</i>
              <span class="max">名前を付けて保存</span>
            </button>

            <div class="menu-separator" role="separator"></div>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(onclose)}
            >
              <i class="tiny">close</i>
              <span class="max">終了</span>
            </button>
          </div>
        {/if}
      </div>

      <!-- 表示メニュー -->
      <div class="menu-item">
        <button
          type="button"
          class="menu-trigger"
          class:active={openMenu === "view"}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={openMenu === "view"}
          onclick={() => ontogglemenu("view")}
          onmouseenter={() => onhovermenu("view")}
        >
          表示
        </button>

        {#if openMenu === "view"}
          <div
            class="dropdown-menu surface-container elevate"
            role="menu"
            data-titlebar-dropdown-open
          >
            <button
              type="button"
              class="dropdown-item"
              class:selected={currentView === "driver"}
              role="menuitem"
              onclick={() => runAndClose(() => onchangeview("driver"))}
            >
              <i class="tiny">directions_bus</i>
              <span class="max">車載器</span>
              {#if currentView === "driver"}
                <i class="tiny primary-text">check</i>
              {/if}
            </button>

            <button
              type="button"
              class="dropdown-item"
              class:selected={currentView === "editor"}
              role="menuitem"
              onclick={() => runAndClose(() => onchangeview("editor"))}
            >
              <i class="tiny">edit_road</i>
              <span class="max">停留所エディタ</span>
              {#if currentView === "editor"}
                <i class="tiny primary-text">check</i>
              {/if}
            </button>

            <button
              type="button"
              class="dropdown-item"
              class:selected={currentView === "settings"}
              role="menuitem"
              onclick={() => runAndClose(() => onchangeview("settings"))}
            >
              <i class="tiny">settings</i>
              <span class="max">設定</span>
              {#if currentView === "settings"}
                <i class="tiny primary-text">check</i>
              {/if}
            </button>

            <button
              type="button"
              class="dropdown-item"
              class:selected={currentView === "info"}
              role="menuitem"
              onclick={() => runAndClose(() => onchangeview("info"))}
            >
              <i class="tiny">info</i>
              <span class="max">ソフトウェア情報</span>
              {#if currentView === "info"}
                <i class="tiny primary-text">check</i>
              {/if}
            </button>

            <div class="menu-separator" role="separator"></div>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(ontogglecolormode)}
            >
              <i class="tiny">
                {colorMode === "dark" ? "light_mode" : "dark_mode"}
              </i>
              <span class="max">
                {colorMode === "dark"
                  ? "ライトテーマへ切り替え"
                  : "ダークテーマへ切り替え"}
              </span>
            </button>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(ontogglemaximize)}
            >
              <i class="tiny">{isMaximized ? "filter_none" : "crop_square"}</i>
              <span class="max">
                {isMaximized ? "元のサイズに戻す" : "ウィンドウを最大化"}
              </span>
            </button>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(onreload)}
            >
              <i class="tiny">refresh</i>
              <span class="max">画面を再読み込み</span>
            </button>
          </div>
        {/if}
      </div>

      <!-- ヘルプメニュー -->
      <div class="menu-item">
        <button
          type="button"
          class="menu-trigger"
          class:active={openMenu === "help"}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={openMenu === "help"}
          onclick={() => ontogglemenu("help")}
          onmouseenter={() => onhovermenu("help")}
        >
          <span>ヘルプ</span>
          {#if hasAvailableUpdate}
            <span class="update-dot" aria-hidden="true"></span>
          {/if}
        </button>

        {#if openMenu === "help"}
          <div
            class="dropdown-menu surface-container elevate"
            role="menu"
            data-titlebar-dropdown-open
          >
            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(oncheckupdates)}
            >
              <i class="tiny">system_update</i>
              <span class="max">アップデートの確認</span>
              {#if hasAvailableUpdate && availableVersion}
                <span class="menu-badge primary">v{availableVersion}</span>
              {/if}
            </button>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(() => onchangeview("info"))}
            >
              <i class="tiny">info</i>
              <span class="max">Machirun Driver について</span>
            </button>

            <div class="menu-separator" role="separator"></div>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(onopenrepository)}
            >
              <i class="tiny">code</i>
              <span class="max">GitHub リポジトリ</span>
            </button>

            <button
              type="button"
              class="dropdown-item"
              role="menuitem"
              onclick={() => runAndClose(onopenissues)}
            >
              <i class="tiny">bug_report</i>
              <span class="max">不具合報告・要望 (Issues)</span>
            </button>
          </div>
        {/if}
      </div>
    </div>
  </div>

  <!-- 中央: ウィンドウドラッグ領域 & タイトル・未保存サイン表示 -->
  <div
    class="titlebar-drag"
    role="presentation"
    data-tauri-drag-region
    onmousedown={onstartdrag}
    ondblclick={ontogglemaximize}
  >
    <span class="title-text truncate" data-tauri-drag-region>
      {title}
      <span class="version-text">v{version}</span>
      {#if hasActivePreset && activeFileName}
        <span class="active-file-sep" aria-hidden="true">—</span>
        <span class="active-file-name">{activeFileName}</span>
      {/if}
    </span>
    {#if isDirty || hasAnyDirty}
      <span
        class="dirty-badge"
        title={isDirty
          ? "保存されていない変更があります (Ctrl+S で保存)"
          : "他のプリセットに保存されていない変更があります"}
        aria-label="未保存の変更があります"
      >
        <span class="dirty-dot" aria-hidden="true"></span>
        <span>{isDirty ? "未保存" : "他プリセット未保存"}</span>
      </span>
    {/if}
  </div>

  <!-- 右側: 更新通知ピル & ウィンドウ制御ボタン -->
  <div class="titlebar-right">
    {#if hasAvailableUpdate && availableVersion}
      <button
        type="button"
        class="update-pill primary"
        title="新しいバージョン v{availableVersion} が利用可能です"
        onclick={() => onchangeview("info")}
      >
        <i class="tiny">system_update</i>
        <span>v{availableVersion}</span>
      </button>
    {/if}

    <button
      type="button"
      class="win-btn"
      aria-label="最小化"
      title="最小化"
      onclick={onminimize}
    >
      <i class="tiny">remove</i>
    </button>

    <button
      type="button"
      class="win-btn"
      aria-label={isMaximized ? "元のサイズに戻す" : "最大化"}
      title={isMaximized ? "元のサイズに戻す" : "最大化"}
      onclick={ontogglemaximize}
    >
      <i class="tiny">{isMaximized ? "filter_none" : "crop_square"}</i>
    </button>

    <button
      type="button"
      class="win-btn close-btn"
      aria-label="閉じる"
      title="閉じる"
      onclick={onclose}
    >
      <i class="tiny">close</i>
    </button>
  </div>
</div>

<style>
  .active-file-name {
    font-weight: 500;
  }

  .active-file-sep {
    margin-inline: 0.35rem;
    opacity: 0.55;
  }

  .brand-mark {
    align-items: center;
    display: inline-flex;
    flex-shrink: 0;
    justify-content: center;
    padding-inline: 0.5rem 0.25rem;
  }

  .close-btn:hover {
    background-color: #e81123;
    color: #ffffff;
  }

  .dirty-badge {
    align-items: center;
    background-color: rgba(245, 158, 11, 0.2);
    border: 1px solid rgba(245, 158, 11, 0.55);
    border-radius: 9999px;
    display: inline-flex;
    flex-shrink: 0;
    font-size: 0.68rem;
    font-weight: 600;
    gap: 0.28rem;
    line-height: 1;
    margin-left: 0.45rem;
    padding: 0.16rem 0.48rem;
    pointer-events: none;
  }

  .dirty-dot {
    background-color: #f59e0b;
    block-size: 0.42rem;
    border-radius: 9999px;
    display: inline-block;
    inline-size: 0.42rem;
  }

  .dropdown-item {
    align-items: center;
    background: transparent;
    block-size: auto;
    border: none;
    border-radius: 0.35rem;
    box-shadow: none;
    box-sizing: border-box;
    color: inherit;
    cursor: pointer;
    display: flex;
    font-size: 0.8rem;
    gap: 0.5rem;
    inline-size: 100%;
    justify-content: flex-start;
    line-height: 1.25;
    margin: 0;
    min-block-size: 2rem;
    overflow: hidden;
    padding: 0.38rem 0.65rem;
    text-align: left;
    text-transform: none;
  }

  .dropdown-item::after,
  .dropdown-item::before {
    content: none;
    display: none;
  }

  .dropdown-item:hover:not(:disabled) {
    background-color: rgba(128, 128, 128, 0.16);
  }

  .dropdown-item:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }

  .dropdown-item.selected {
    font-weight: 600;
  }

  .dropdown-menu {
    border: 1px solid rgba(128, 128, 128, 0.25);
    border-radius: 0.5rem;
    inset-block-start: calc(100% + 0.15rem);
    inset-inline-start: 0;
    min-inline-size: 14.5rem;
    padding: 0.3rem;
    position: absolute;
    z-index: 1100;
  }

  .menu-badge {
    border-radius: 9999px;
    font-size: 0.68rem;
    font-weight: 600;
    padding: 0.05rem 0.4rem;
  }

  .menu-dirty-dot {
    color: #f59e0b;
    font-size: 0.65rem;
    line-height: 1;
  }

  .menu-bar {
    align-items: center;
    block-size: 100%;
    display: inline-flex;
    gap: 0.1rem;
  }

  .menu-item {
    align-items: center;
    block-size: 100%;
    display: inline-flex;
    position: relative;
  }

  .menu-separator {
    background-color: rgba(128, 128, 128, 0.24);
    block-size: 1px;
    margin: 0.25rem 0.35rem;
  }

  .menu-trigger {
    align-items: center;
    background: transparent;
    block-size: 1.65rem;
    border: none;
    border-radius: 0.35rem;
    box-shadow: none;
    box-sizing: border-box;
    color: inherit;
    cursor: pointer;
    display: inline-flex;
    font-size: 0.78rem;
    gap: 0.3rem;
    line-height: 1;
    margin: 0;
    min-block-size: 0;
    min-inline-size: 0;
    overflow: hidden;
    padding: 0 0.6rem;
    text-transform: none;
  }

  .menu-trigger::after,
  .menu-trigger::before {
    content: none;
    display: none;
  }

  .menu-trigger:hover,
  .menu-trigger.active {
    background-color: rgba(128, 128, 128, 0.18);
  }

  .title-text {
    font-size: 0.76rem;
    font-weight: 600;
    opacity: 0.82;
    pointer-events: none;
  }

  .titlebar {
    align-items: center;
    background-color: var(--surface-container-low, var(--surface));
    block-size: var(--machirun-titlebar-height, 2.25rem);
    border-bottom: 1px solid rgba(128, 128, 128, 0.2);
    box-sizing: border-box;
    display: flex;
    inline-size: 100%;
    inset-block-start: 0;
    inset-inline: 0;
    position: fixed;
    user-select: none;
    z-index: 1000;
  }

  .titlebar-drag {
    align-items: center;
    block-size: 100%;
    display: flex;
    flex: 1 1 auto;
    justify-content: center;
    min-width: 0;
    padding-inline: 0.5rem;
  }

  .titlebar-left {
    align-items: center;
    block-size: 100%;
    display: inline-flex;
    flex-shrink: 0;
  }

  .titlebar-right {
    align-items: center;
    block-size: 100%;
    display: inline-flex;
    flex-shrink: 0;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .update-dot {
    background-color: var(--primary);
    block-size: 0.42rem;
    border-radius: 9999px;
    display: inline-block;
    inline-size: 0.42rem;
  }

  .update-pill {
    align-items: center;
    block-size: 1.45rem;
    border: none;
    border-radius: 9999px;
    box-shadow: none;
    box-sizing: border-box;
    cursor: pointer;
    display: inline-flex;
    font-size: 0.7rem;
    gap: 0.25rem;
    line-height: 1;
    margin: 0 0.35rem 0 0;
    min-block-size: 0;
    min-inline-size: 0;
    overflow: hidden;
    padding: 0 0.55rem;
    text-transform: none;
  }

  .update-pill::after,
  .update-pill::before {
    content: none;
    display: none;
  }

  .version-text {
    font-weight: 400;
    margin-left: 0.3rem;
    opacity: 0.72;
  }

  .win-btn {
    align-items: center;
    background: transparent;
    block-size: 100%;
    border: none;
    border-radius: 0;
    box-shadow: none;
    box-sizing: border-box;
    color: inherit;
    cursor: pointer;
    display: inline-flex;
    inline-size: 2.75rem;
    justify-content: center;
    line-height: 1;
    margin: 0;
    min-block-size: 0;
    min-inline-size: 0;
    overflow: hidden;
    padding: 0;
  }

  .win-btn::after,
  .win-btn::before {
    content: none;
    display: none;
  }

  .win-btn:hover {
    background-color: rgba(128, 128, 128, 0.18);
  }
</style>
