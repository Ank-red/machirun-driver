<script lang="ts">
  // --- Imports ---

  import type {
    MenuEntry,
    ThemeMode,
    TitlebarAction,
    TitlebarBadge,
    TitlebarMenu,
    TitlebarWindowAdapter,
  } from "aquarim";
  import { BarTitle as AquarimBarTitle } from "aquarim/svelte";
  import type { DriverViewMode } from "../states/driverState.svelte.ts";

  // --- Props ---

  let {
    title = "Machirun Driver",
    version = "",
    isTauri = true,
    currentView = "driver",
    hasActivePreset = false,
    activeFileName = "",
    activePresetId = "",
    presetOptions = [],
    isDirty = false,
    hasAnyDirty = false,
    isStreaming = false,
    isTogglingStream = false,
    ffmpegAvailable = false,
    isVrAvailable = false,
    isVrBusy = false,
    isVrRunning = false,
    isSteamVrConnected = false,
    vrStatusLabel = "停止中",
    isMicActive = false,
    isMicConnected = false,
    isTogglingMic = false,
    isMaximized = false,
    themeMode = "dark",
    colorMode = "dark",
    hasAvailableUpdate = false,
    availableVersion = null,
    windowAdapter,
    ontogglemaximize,
    onclose,
    oncreatenew,
    onopenfiles,
    onopenbrowserfiles,
    onsave,
    onsaveas,
    onchangepreset,
    onchangeview,
    ontogglestream,
    oncopywatchurl,
    ontogglevr,
    ontogglemic,
    onopensettings,
    ontogglecolormode,
    onreload,
    oncheckupdates,
    onopenrepository,
    onopenissues,
  }: {
    /** タイトルバー表示タイトル */
    title?: string;
    /** バージョン表記文字列 */
    version?: string;
    /** デスクトップ（Tauri）実行環境フラグ */
    isTauri?: boolean;
    /** 現在表示中のメイン画面 */
    currentView: DriverViewMode;
    /** アクティブプリセット読込済みフラグ */
    hasActivePreset: boolean;
    /** アクティブプリセットのファイル名 */
    activeFileName?: string;
    /** アクティブプリセット ID */
    activePresetId?: string;
    /** 読込済みプリセット選択肢一覧 */
    presetOptions?: { value: string; label: string }[];
    /** アクティブプリセットの未保存フラグ */
    isDirty?: boolean;
    /** 他プリセット含む未保存フラグ */
    hasAnyDirty?: boolean;
    /** 直接 RTMP 配信中フラグ */
    isStreaming?: boolean;
    /** 配信開始・停止切替中フラグ */
    isTogglingStream?: boolean;
    /** FFmpeg 検出済みフラグ */
    ffmpegAvailable?: boolean;
    /** VR オーバーレイ利用可能フラグ */
    isVrAvailable?: boolean;
    /** VR オーバーレイ処理中フラグ */
    isVrBusy?: boolean;
    /** VR オーバーレイ稼働中フラグ */
    isVrRunning?: boolean;
    /** SteamVR 接続済みフラグ */
    isSteamVrConnected?: boolean;
    /** VR オーバーレイ状態ラベル */
    vrStatusLabel?: string;
    /** マイク割り込み放送稼働中フラグ */
    isMicActive?: boolean;
    /** マイク割り込み接続済みフラグ */
    isMicConnected?: boolean;
    /** マイク割り込み切替中フラグ */
    isTogglingMic?: boolean;
    /** 最大化状態フラグ */
    isMaximized: boolean;
    /** 選択中のテーマモード */
    themeMode?: ThemeMode;
    /** 解決済みの実効カラーモード */
    colorMode: "dark" | "light";
    /** 更新利用可能フラグ */
    hasAvailableUpdate: boolean;
    /** 利用可能な最新バージョン */
    availableVersion: string | null;
    /** Tauri ウィンドウ操作アダプタ */
    windowAdapter: TitlebarWindowAdapter;
    /** 最大化切替コールバック */
    ontogglemaximize: () => void;
    /** ウィンドウ終了コールバック */
    onclose: () => void;
    /** 新規プリセット作成コールバック */
    oncreatenew: () => void;
    /** 追加読込コールバック（Tauri ネイティブ選択） */
    onopenfiles: () => void;
    /** ブラウザ環境での追加読込コールバック */
    onopenbrowserfiles?: (files: FileList) => void;
    /** 上書き保存コールバック */
    onsave: () => void;
    /** 名前を付けて保存コールバック */
    onsaveas: () => void;
    /** アクティブプリセット切替コールバック */
    onchangepreset?: (presetId: string) => void;
    /** メイン画面切替コールバック */
    onchangeview: (view: DriverViewMode) => void;
    /** 直接配信開始・停止切替コールバック */
    ontogglestream?: () => void;
    /** 視聴 URL コピーコールバック */
    oncopywatchurl?: () => void;
    /** VR オーバーレイ開始・停止切替コールバック */
    ontogglevr?: () => void;
    /** マイク割り込み開始・停止切替コールバック */
    ontogglemic?: () => void;
    /** 設定ダイアログ表示コールバック（任意カテゴリ ID 指定） */
    onopensettings: (categoryId?: string) => void;
    /** テーマ切替コールバック */
    ontogglecolormode: () => void;
    /** アプリ再読込コールバック */
    onreload: () => void;
    /** アップデート確認コールバック */
    oncheckupdates: () => void;
    /** リポジトリ URL 起動コールバック */
    onopenrepository: () => void;
    /** Issues URL 起動コールバック */
    onopenissues: () => void;
  } = $props();

  // --- Pure Helpers ---

  let browserFileInput = $state<HTMLInputElement | null>(null);

  function triggerOpenMenuAction(): void {
    if (isTauri) {
      onopenfiles();
      return;
    }
    browserFileInput?.click();
  }

  function handleBrowserFileChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      onopenbrowserfiles?.(input.files);
      input.value = "";
    }
  }

  function buildFileMenuItems(): MenuEntry[] {
    const items: MenuEntry[] = [
      {
        id: "new",
        label: "新規プリセット",
        icon: "note_add",
        onSelect: oncreatenew,
      },
      { kind: "separator" },
      {
        id: "open",
        label: "追加読込 (.mchrn)",
        icon: "folder_open",
        onSelect: triggerOpenMenuAction,
      },
      {
        id: "save",
        label: "保存",
        icon: "save",
        shortcut: "Ctrl+S",
        dot: isDirty,
        disabled: !hasActivePreset,
        onSelect: onsave,
      },
      {
        id: "save-as",
        label: "名前を付けて保存",
        icon: "save_as",
        shortcut: "Ctrl+Shift+S",
        disabled: !hasActivePreset,
        onSelect: onsaveas,
      },
    ];

    if (presetOptions.length >= 2) {
      items.push({ kind: "separator" });
      for (const opt of presetOptions) {
        items.push({
          id: `preset-${opt.value}`,
          label: opt.label,
          role: "menuitemradio",
          checked: opt.value === activePresetId,
          onSelect: () => onchangepreset?.(opt.value),
        });
      }
    }

    if (isTauri) {
      items.push(
        { kind: "separator" },
        {
          id: "exit",
          label: "終了",
          icon: "close",
          onSelect: onclose,
        },
      );
    }

    return items;
  }

  function buildStatusBadges(): TitlebarBadge[] {
    const list: TitlebarBadge[] = [];
    if (isDirty || hasAnyDirty) {
      list.push({
        id: "dirty",
        label: isDirty ? "未保存" : "他プリセット未保存",
        tone: "warning",
        title: isDirty
          ? "保存されていない変更があります (Ctrl+S で保存)"
          : "他のプリセットに保存されていない変更があります",
        ariaLabel: "未保存の変更があります",
      });
    }
    if (isStreaming) {
      list.push({
        id: "stream-active",
        label: "配信中",
        icon: "sensors",
        tone: "error",
        title: "直接 RTMP 配信の設定を開く",
        onClick: () => onopensettings("stream"),
      });
    }
    if (isVrRunning) {
      list.push({
        id: "vr-active",
        label: `VR ${vrStatusLabel}`,
        icon: "vrpano",
        tone: isSteamVrConnected ? "primary" : "secondary",
        title: "VR オーバーレイの設定を開く",
        onClick: () => onopensettings("vr"),
      });
    }
    if (isMicActive) {
      list.push({
        id: "mic-active",
        label: isMicConnected ? "マイク放送中" : "マイク待機",
        icon: "mic",
        tone: isMicConnected ? "success" : "warning",
        title: "音声・マイク割り込みの設定を開く",
        onClick: () => onopensettings("audio"),
      });
    }
    return list;
  }

  // --- Derived Titlebar Data ---

  const menus = $derived<readonly TitlebarMenu[]>([
    {
      id: "file",
      label: "ファイル",
      dot: isDirty || hasAnyDirty,
      items: buildFileMenuItems(),
    },
    {
      id: "view",
      label: "表示",
      items: [
        {
          id: "view-driver",
          label: "車載器",
          icon: "directions_bus",
          role: "menuitemradio",
          checked: currentView === "driver",
          onSelect: () => onchangeview("driver"),
        },
        {
          id: "view-editor",
          label: "停留所エディタ",
          icon: "edit_road",
          role: "menuitemradio",
          checked: currentView === "editor",
          onSelect: () => onchangeview("editor"),
        },
        { kind: "separator" },
        {
          id: "open-settings",
          label: "設定...",
          icon: "settings",
          shortcut: "Ctrl+,",
          onSelect: () => onopensettings(),
        },
        { kind: "separator" },
        {
          id: "toggle-theme",
          label:
            colorMode === "dark"
              ? "テーマを切り替え（現在: ダーク）"
              : "テーマを切り替え（現在: ライト）",
          icon: colorMode === "dark" ? "light_mode" : "dark_mode",
          onSelect: ontogglecolormode,
        },
        ...(isTauri
          ? ([
              {
                id: "toggle-maximize",
                label: isMaximized ? "元のサイズに戻す" : "ウィンドウを最大化",
                icon: isMaximized ? "filter_none" : "crop_square",
                onSelect: ontogglemaximize,
              },
            ] satisfies MenuEntry[])
          : []),
        {
          id: "reload",
          label: "画面を再読み込み",
          icon: "refresh",
          onSelect: onreload,
        },
      ],
    },
    {
      id: "broadcast",
      label: "配信・連携",
      dot: isStreaming || isVrRunning || isMicActive,
      items: [
        {
          id: "toggle-stream",
          label: isStreaming ? "直接配信を停止" : "直接配信を開始",
          icon: isStreaming ? "stop_circle" : "sensors",
          dot: isStreaming,
          disabled: !isTauri || isTogglingStream || !ffmpegAvailable,
          onSelect: () => ontogglestream?.(),
        },
        {
          id: "copy-watch-url",
          label: "視聴URLをコピー",
          icon: "link",
          onSelect: () => oncopywatchurl?.(),
        },
        { kind: "separator" },
        {
          id: "toggle-vr",
          label: isVrRunning
            ? "VR オーバーレイを停止"
            : "VR オーバーレイを開始",
          icon: "vrpano",
          dot: isVrRunning,
          disabled: !isVrAvailable || isVrBusy,
          onSelect: () => ontogglevr?.(),
        },
        {
          id: "toggle-mic",
          label: isMicActive
            ? "マイク割り込み放送を停止"
            : "マイク割り込み放送を開始",
          icon: "mic",
          dot: isMicActive,
          disabled: !isTauri || isTogglingMic,
          onSelect: () => ontogglemic?.(),
        },
      ],
    },
    {
      id: "help",
      label: "ヘルプ",
      dot: hasAvailableUpdate,
      items: [
        {
          id: "check-updates",
          label: "アップデートの確認",
          icon: "system_update",
          badge:
            hasAvailableUpdate && availableVersion
              ? `v${availableVersion}`
              : undefined,
          onSelect: oncheckupdates,
        },
        {
          id: "about",
          label: "Machirun Driver について",
          icon: "info",
          onSelect: () => onopensettings("about"),
        },
        { kind: "separator" },
        {
          id: "repository",
          label: "GitHub リポジトリ",
          icon: "code",
          onSelect: onopenrepository,
        },
        {
          id: "issues",
          label: "不具合報告・要望 (Issues)",
          icon: "bug_report",
          onSelect: onopenissues,
        },
      ],
    },
  ]);

  const badges = $derived<readonly TitlebarBadge[]>(buildStatusBadges());

  const actions = $derived<readonly TitlebarAction[]>([
    ...(hasAvailableUpdate && availableVersion
      ? ([
          {
            id: "available-update",
            label: `v${availableVersion}`,
            icon: "system_update",
            tone: "primary",
            variant: "chip",
            title: `新しいバージョン v${availableVersion} が利用可能です`,
            onClick: () => onopensettings("about"),
          },
        ] satisfies TitlebarAction[])
      : []),
    {
      id: "switch-view",
      label: currentView === "driver" ? "エディタ" : "車載器",
      icon: currentView === "driver" ? "edit_road" : "directions_bus",
      variant: "chip",
      active: currentView === "editor",
      title:
        currentView === "driver"
          ? "停留所エディタへ切り替え"
          : "車載器画面へ戻る",
      onClick: () =>
        onchangeview(currentView === "driver" ? "editor" : "driver"),
    },
    {
      id: "quick-settings",
      icon: "settings",
      ariaLabel: "設定を開く",
      title: "設定 (Ctrl+,)",
      onClick: () => onopensettings(),
    },
  ]);
</script>

<AquarimBarTitle
  {title}
  {version}
  subtitle={hasActivePreset && activeFileName ? activeFileName : ""}
  icon="directions_bus"
  position="flow"
  visibility="always"
  enableShortcuts={false}
  showThemeToggle
  {themeMode}
  onToggleTheme={ontogglecolormode}
  {menus}
  {badges}
  {actions}
  {windowAdapter}
  legacyHeightCssVar="--machirun-titlebar-height"
/>
{#if !isTauri}
  <input
    id="titlebar-browser-mchrn-input"
    name="titlebarBrowserMchrnInput"
    bind:this={browserFileInput}
    type="file"
    accept=".mchrn,.zip"
    multiple
    hidden
    onchange={handleBrowserFileChange}
  />
{/if}
