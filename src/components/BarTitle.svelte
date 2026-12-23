<script lang="ts">
  // --- Imports ---

  import { BarTitle as ToolkitBarTitle } from "@ankred/toolkit-ui/svelte";
  import type {
    TitlebarAction,
    TitlebarBadge,
    TitlebarMenu,
    TitlebarWindowAdapter,
  } from "@ankred/toolkit-ui/types";
  import type { DriverViewMode } from "../states/driverState.svelte";

  // --- Props ---

  let {
    title = "Machirun Driver",
    version = "",
    currentView = "driver",
    hasActivePreset = false,
    activeFileName = "",
    isDirty = false,
    hasAnyDirty = false,
    isMaximized = false,
    colorMode = "dark",
    hasAvailableUpdate = false,
    availableVersion = null,
    windowAdapter,
    ontogglemaximize,
    onclose,
    oncreatenew,
    onopenfiles,
    onsave,
    onsaveas,
    onchangeview,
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
    /** 現在表示中のメイン画面 */
    currentView: DriverViewMode;
    /** アクティブプリセット読込済みフラグ */
    hasActivePreset: boolean;
    /** アクティブプリセットのファイル名 */
    activeFileName?: string;
    /** アクティブプリセットの未保存フラグ */
    isDirty?: boolean;
    /** 他プリセット含む未保存フラグ */
    hasAnyDirty?: boolean;
    /** 最大化状態フラグ */
    isMaximized: boolean;
    /** 現在のカラーモード */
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
    /** 追加読込コールバック */
    onopenfiles: () => void;
    /** 上書き保存コールバック */
    onsave: () => void;
    /** 名前を付けて保存コールバック */
    onsaveas: () => void;
    /** メイン画面切替コールバック */
    onchangeview: (view: DriverViewMode) => void;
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

  // --- Derived Titlebar Data ---

  const menus = $derived<readonly TitlebarMenu[]>([
    {
      id: "file",
      label: "ファイル",
      items: [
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
          onSelect: onopenfiles,
        },
        {
          id: "save",
          label: "保存",
          icon: "save",
          dot: isDirty,
          disabled: !hasActivePreset,
          onSelect: onsave,
        },
        {
          id: "save-as",
          label: "名前を付けて保存",
          icon: "save_as",
          disabled: !hasActivePreset,
          onSelect: onsaveas,
        },
        { kind: "separator" },
        {
          id: "exit",
          label: "終了",
          icon: "close",
          onSelect: onclose,
        },
      ],
    },
    {
      id: "view",
      label: "表示",
      items: [
        {
          id: "view-driver",
          label: "車載器",
          icon: "directions_bus",
          selected: currentView === "driver",
          onSelect: () => onchangeview("driver"),
        },
        {
          id: "view-editor",
          label: "停留所エディタ",
          icon: "edit_road",
          selected: currentView === "editor",
          onSelect: () => onchangeview("editor"),
        },
        { kind: "separator" },
        {
          id: "open-settings",
          label: "設定...",
          icon: "settings",
          shortcut: "Ctrl+,",
          onSelect: () => onopensettings("appearance"),
        },
        {
          id: "open-about",
          label: "ソフトウェア情報",
          icon: "info",
          onSelect: () => onopensettings("about"),
        },
        { kind: "separator" },
        {
          id: "toggle-theme",
          label:
            colorMode === "dark"
              ? "ライトテーマへ切り替え"
              : "ダークテーマへ切り替え",
          icon: colorMode === "dark" ? "light_mode" : "dark_mode",
          onSelect: ontogglecolormode,
        },
        {
          id: "toggle-maximize",
          label: isMaximized ? "元のサイズに戻す" : "ウィンドウを最大化",
          icon: isMaximized ? "filter_none" : "crop_square",
          onSelect: ontogglemaximize,
        },
        {
          id: "reload",
          label: "画面を再読み込み",
          icon: "refresh",
          onSelect: onreload,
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

  const badges = $derived<readonly TitlebarBadge[]>(
    isDirty || hasAnyDirty
      ? [
          {
            id: "dirty",
            label: isDirty ? "未保存" : "他プリセット未保存",
            tone: "warning",
            title: isDirty
              ? "保存されていない変更があります (Ctrl+S で保存)"
              : "他のプリセットに保存されていない変更があります",
            ariaLabel: "未保存の変更があります",
          },
        ]
      : [],
  );

  const actions = $derived<readonly TitlebarAction[]>(
    hasAvailableUpdate && availableVersion
      ? [
          {
            id: "available-update",
            label: `v${availableVersion}`,
            icon: "system_update",
            tone: "primary",
            variant: "chip",
            title: `新しいバージョン v${availableVersion} が利用可能です`,
            onClick: () => onopensettings("about"),
          },
        ]
      : [],
  );
</script>

<ToolkitBarTitle
  {title}
  {version}
  subtitle={hasActivePreset && activeFileName ? activeFileName : ""}
  icon="directions_bus"
  position="flow"
  visibility="auto"
  {menus}
  {badges}
  {actions}
  {windowAdapter}
  legacyHeightCssVar="--machirun-titlebar-height"
/>
