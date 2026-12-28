<script lang="ts">
  // --- Imports ---

  import {
    DEFAULT_CUSTOM_COLOR,
    DEFAULT_ROUTE_COLOR,
    PresetService,
  } from "../core/preset.ts";
  import type { RoutePreset } from "../core/types.ts";
  import { AUTO_VOICE_CREDIT_ROLE } from "../core/voicevox.ts";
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

  let newCreditLabel = $state("");
  let currentDirConfig = $derived(preset.directions[editor.editingDirection]);
  let resolvedCreditPreview = $derived(
    PresetService.resolveLcdVariables({
      preset,
      direction: editor.editingDirection,
      stopIndex: 0,
      masterStopIndex: 0,
    }).credit,
  );

  function addManualCredit(): void {
    const trimmed = newCreditLabel.trim();
    if (!trimmed) return;
    editor.voicevox.addPresetCredit(trimmed);
    newCreditLabel = "";
  }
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

    <div class="small-space"></div>

    <!-- クレジット表記（{credit} プレビューと手動追加） -->
    <div class="surface-container round small-padding credit-box">
      <div class="row wrap">
        <span class="small-text bold max">
          クレジット表記（LCD 変数 <code>&#123;credit&#125;</code>）
        </span>
      </div>
      <p class="small-text muted-text no-margin credit-preview">
        現在値: {resolvedCreditPreview || "（未設定・LCD上は自動非表示）"}
      </p>
      {#if (preset.meta.credits ?? []).length > 0}
        <div class="credit-chip-list">
          {#each preset.meta.credits ?? [] as credit, cIdx (`${credit.label}-${cIdx}`)}
            <span class="chip tiny border no-margin credit-chip">
              <span>{credit.label}</span>
              {#if credit.role === AUTO_VOICE_CREDIT_ROLE}
                <span class="small-text muted-text">(自動)</span>
              {:else}
                <button
                  type="button"
                  class="circle transparent small credit-remove-btn"
                  aria-label={`${credit.label} を削除`}
                  onclick={() => editor.voicevox.removePresetCreditAt(cIdx)}
                >
                  <i>close</i>
                </button>
              {/if}
            </span>
          {/each}
        </div>
      {/if}
      <div class="row wrap compact-row">
        <div class="field border small max no-margin">
          <input
            id="ws-new-credit-label"
            name="newCreditLabel"
            type="text"
            bind:value={newCreditLabel}
            aria-label="追加するクレジット表記"
            placeholder="例: 路線データ: 町林市交通局"
          />
        </div>
        <button
          type="button"
          class="border small no-margin"
          disabled={!newCreditLabel.trim()}
          onclick={() => addManualCredit()}
        >
          <i>add</i>
          <span>追加</span>
        </button>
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
    position: relative;
    flex-shrink: 0;
    margin: 0;
    padding: 0;
    overflow: hidden;
  }

  .color-swatch input[type="color"] {
    position: absolute;
    top: -50%;
    left: -50%;
    width: 200%;
    height: 200%;
    opacity: 0;
    cursor: pointer;
  }

  .compact-row {
    align-items: center;
    gap: 0.45rem;
  }

  .credit-box {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .credit-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
  }

  .credit-chip-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .credit-preview {
    overflow-wrap: anywhere;
  }

  .credit-remove-btn {
    inline-size: 1.25rem;
    block-size: 1.25rem;
    margin: 0;
    padding: 0;
  }

  .muted-text {
    opacity: 0.78;
  }

  .meta-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
    gap: 0.75rem;
  }

  .section-heading {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .workspace-stack {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
</style>
