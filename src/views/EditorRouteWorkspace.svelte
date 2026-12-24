<script lang="ts">
  // --- Imports ---

  import {
    DEFAULT_CUSTOM_COLOR,
    DEFAULT_ROUTE_COLOR,
    PresetService,
  } from "../core/preset.ts";
  import type { RoutePreset } from "../core/types.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";
  import EditorRouteInterruptsCard from "./EditorRouteInterruptsCard.svelte";
  import EditorRouteMapCard from "./EditorRouteMapCard.svelte";
  import EditorRouteStopsSection from "./EditorRouteStopsSection.svelte";
  import EditorRouteTimetableCard from "./EditorRouteTimetableCard.svelte";

  // --- Props ---

  let {
    preset = $bindable(),
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();

  let currentDirConfig = $derived(preset.directions[editor.editingDirection]);
</script>

<!-- ワークスペース①：運行・ダイヤ -->
<div class="workspace-stack">
  <!-- 路線基本設定 -->
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h2 class="section-heading max no-margin">
        <i>directions_bus</i>
        <span>基本設定</span>
      </h2>
      <label class="switch">
        <input
          id="ws-door-operation-toggle"
          name="doorOperationEnabled"
          type="checkbox"
          bind:checked={preset.doorOperationEnabled}
        />
        <span>ドア開閉あり</span>
      </label>
    </div>

    <div class="small-space"></div>

    <div class="meta-grid">
      <div class="field label border small no-margin">
        <input
          id="ws-preset-name"
          name="presetName"
          type="text"
          bind:value={preset.meta.name}
        />
        <label for="ws-preset-name">プリセット名</label>
      </div>

      <div class="field label border small no-margin">
        <input
          id="ws-route-name"
          name="routeName"
          type="text"
          bind:value={preset.meta.routeName}
          placeholder=" "
        />
        <label for="ws-route-name">路線名</label>
      </div>

      <div class="color-card surface-container round small-padding">
        <span class="small-text bold">路線色</span>
        <div class="row compact-row">
          <button
            type="button"
            class="circle small border color-swatch"
            style:background-color={PresetService.normalizeHexColor(
              preset.meta.routeColor,
              DEFAULT_ROUTE_COLOR,
            )}
            aria-label="路線カラーを選択"
          >
            <input
              id="ws-route-color-picker"
              name="routeColorPicker"
              type="color"
              aria-label="路線カラーピッカー"
              value={PresetService.normalizeHexColor(
                preset.meta.routeColor,
                DEFAULT_ROUTE_COLOR,
              )}
              oninput={(e) => {
                preset.meta.routeColor = e.currentTarget.value;
              }}
            />
          </button>
          <div class="field border small max no-margin">
            <input
              id="ws-route-color-hex"
              name="routeColor"
              type="text"
              class="mono-num"
              aria-label="路線カラー HEX"
              bind:value={preset.meta.routeColor}
              onchange={() => {
                preset.meta.routeColor = PresetService.normalizeHexColor(
                  preset.meta.routeColor,
                  DEFAULT_ROUTE_COLOR,
                );
              }}
            />
          </div>
        </div>
      </div>

      <div class="color-card surface-container round small-padding">
        <span class="small-text bold">テーマ色</span>
        <div class="row compact-row">
          <button
            type="button"
            class="circle small border color-swatch"
            style:background-color={PresetService.normalizeHexColor(
              preset.meta.customColor,
              DEFAULT_CUSTOM_COLOR,
            )}
            aria-label="カスタムカラーを選択"
          >
            <input
              id="ws-custom-color-picker"
              name="customColorPicker"
              type="color"
              aria-label="カスタムカラーピッカー"
              value={PresetService.normalizeHexColor(
                preset.meta.customColor,
                DEFAULT_CUSTOM_COLOR,
              )}
              oninput={(e) => {
                preset.meta.customColor = e.currentTarget.value;
              }}
            />
          </button>
          <div class="field border small max no-margin">
            <input
              id="ws-custom-color-hex"
              name="customColor"
              type="text"
              class="mono-num"
              aria-label="カスタムカラー HEX"
              bind:value={preset.meta.customColor}
              onchange={() => {
                preset.meta.customColor = PresetService.normalizeHexColor(
                  preset.meta.customColor,
                  DEFAULT_CUSTOM_COLOR,
                );
              }}
            />
          </div>
        </div>
      </div>
    </div>
  </article>

  <!-- ダイヤ取込 & 運行パターン管理 -->
  <EditorRouteTimetableCard bind:preset {editor} />

  <!-- ルートマッププレビュー（@ankred/toolkit-machirun 統合） -->
  <EditorRouteMapCard
    {preset}
    direction={editor.editingDirection}
    directionLabel={currentDirConfig.label}
  />

  <!-- 編集方向切替 & 階層型停留所リスト -->
  <EditorRouteStopsSection bind:preset {editor} />

  <!-- 割り込みアクション（降車ボタン等） -->
  <EditorRouteInterruptsCard bind:preset {editor} />
</div>

<style>
  .color-card {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .color-swatch {
    flex-shrink: 0;
    margin: 0;
    overflow: hidden;
    padding: 0;
    position: relative;
  }

  .color-swatch input[type="color"] {
    cursor: pointer;
    height: 200%;
    left: -50%;
    opacity: 0;
    position: absolute;
    top: -50%;
    width: 200%;
  }

  .compact-row {
    align-items: center;
    gap: 0.45rem;
  }

  .meta-grid {
    display: grid;
    gap: 0.75rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
  }

  .section-heading {
    align-items: center;
    display: inline-flex;
    font-size: 1rem;
    font-weight: 700;
    gap: 0.45rem;
    line-height: 1.35;
  }

  .workspace-stack {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
</style>
