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
    version = "1.4.2",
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
    hasAvailableUpdate: boolean;
    availableVersion: string | null;
    windowAdapter: TitlebarWindowAdapter;
    ontogglemaximize: () => void;
    onclose: () => void;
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
        {
          id: "view-settings",
          label: "設定",
          icon: "settings",
          selected: currentView === "settings",
          onSelect: () => onchangeview("settings"),
        },
        {
          id: "view-info",
          label: "ソフトウェア情報",
          icon: "info",
          selected: currentView === "info",
          onSelect: () => onchangeview("info"),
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
          onSelect: () => onchangeview("info"),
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
            onClick: () => onchangeview("info"),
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
  visibility="auto"
  {menus}
  {badges}
  {actions}
  {windowAdapter}
  legacyHeightCssVar="--machirun-titlebar-height"
/>
