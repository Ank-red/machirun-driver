<script lang="ts">
  // --- Imports ---

  import type { ControlSize, MenuEntry } from "aquarim";
  import { Menu } from "aquarim/svelte";
  import type { PresetSwitcherOption } from "../core/driverViewModels.ts";

  // --- Props ---

  let {
    activePresetId = "",
    activeLabel = "",
    hasDiskFile = false,
    isDirty = false,
    isTauri = true,
    size = "md",
    options = [],
    onselectpreset,
    onopennativefiles,
    onopenbrowserfiles,
    oncreatenew,
    ontrashactive,
  }: {
    /** 現在選択中のプリセット ID */
    activePresetId: string;
    /** トリガーボタンに表示する現在の路線名・プリセット名 */
    activeLabel: string;
    /** アクティブプリセットが実ファイルパスを持つかどうか */
    hasDiskFile?: boolean;
    /** アクティブプリセットに未保存変更があるか */
    isDirty?: boolean;
    /** Tauri デスクトップ環境かどうか */
    isTauri?: boolean;
    /** トリガーボタンのサイズ */
    size?: ControlSize;
    /** 読込済みプリセット一覧 */
    options: readonly PresetSwitcherOption[];
    /** プリセット切替コールバック */
    onselectpreset?: (presetId: string) => void;
    /** ネイティブ追加読込コールバック */
    onopennativefiles?: () => void;
    /** ブラウザ環境での追加読込コールバック */
    onopenbrowserfiles?: (files: FileList) => void;
    /** 新規プリセット作成コールバック */
    oncreatenew?: () => void;
    /** アクティブプリセットのゴミ箱移動（または破棄）コールバック */
    ontrashactive?: () => void;
  } = $props();

  // --- Local State & Derived ---

  let browserInputEl = $state<HTMLInputElement | null>(null);

  const triggerLabel = $derived(activeLabel.trim() || "プリセットを選択");

  const activeRouteColor = $derived(
    options.find((opt) => opt.id === activePresetId)?.routeColor,
  );

  function handleTriggerOpen(): void {
    if (isTauri) {
      onopennativefiles?.();
      return;
    }
    browserInputEl?.click();
  }

  function handleBrowserInputChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      onopenbrowserfiles?.(input.files);
      input.value = "";
    }
  }

  const menuItems = $derived.by((): readonly MenuEntry[] => {
    const entries: MenuEntry[] = options.map((opt) => ({
      id: `preset-${opt.id}`,
      label: opt.label,
      description:
        opt.fileName && opt.fileName !== opt.label ? opt.fileName : undefined,
      swatchColor: opt.routeColor,
      role: "menuitemradio",
      checked: opt.id === activePresetId,
      dot: opt.isDirty,
      onSelect: () => {
        if (opt.id !== activePresetId) {
          onselectpreset?.(opt.id);
        }
      },
    }));

    if (entries.length > 0) {
      entries.push({ kind: "separator", id: "sep-presets" });
    }

    entries.push(
      {
        id: "open-more",
        label: "プリセットを追加読込...",
        icon: "folder_open",
        onSelect: handleTriggerOpen,
      },
      {
        id: "create-new",
        label: "新規プリセット作成",
        icon: "note_add",
        onSelect: () => oncreatenew?.(),
      },
    );

    if (activePresetId) {
      entries.push(
        { kind: "separator", id: "sep-danger" },
        {
          id: "trash-active",
          label:
            isTauri && hasDiskFile
              ? "このプリセットをゴミ箱へ移動..."
              : "このプリセットを破棄...",
          icon: "delete",
          tone: "danger",
          onSelect: () => ontrashactive?.(),
        },
      );
    }

    return entries;
  });
</script>

<div class="preset-switcher-wrap">
  <Menu
    label={triggerLabel}
    triggerIcon={activeRouteColor ? undefined : "directions_bus"}
    triggerSwatchColor={activeRouteColor}
    triggerDot={isDirty}
    ariaLabel={`路線プリセット切替（現在: ${activeLabel || "未選択"}）`}
    variant="outlined"
    {size}
    placement="bottom-end"
    items={menuItems}
  />
  {#if !isTauri}
    <input
      bind:this={browserInputEl}
      type="file"
      accept=".mchrn,.zip"
      multiple
      hidden
      onchange={handleBrowserInputChange}
    />
  {/if}
</div>

<style>
  .preset-switcher-wrap {
    display: inline-flex;
    min-inline-size: 0;
    max-inline-size: min(100%, 22rem);
  }

  .preset-switcher-wrap :global(.aq-menu-host),
  .preset-switcher-wrap :global(.aq-btn) {
    max-inline-size: 100%;
  }
</style>
