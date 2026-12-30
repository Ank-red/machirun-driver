<script lang="ts">
  // --- Imports ---

  import {
    Button,
    Card,
    Chip,
    ControlField,
    Switch,
    TextInput,
  } from "aquarim/svelte";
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
<div class="aq-stack aq-gap-4">
  <!-- 路線基本設定 -->
  <Card as="article" headingLevel={2} title="基本設定" icon="directions_bus">
    {#snippet headerActions()}
      <Switch bind:checked={preset.doorOperationEnabled} label="ドア開閉あり" />
    {/snippet}

    <div class="aq-stack aq-gap-4">
      <div class="meta-grid">
        <TextInput bind:value={preset.meta.name} label="プリセット名" />

        <TextInput
          bind:value={preset.meta.routeName}
          label="路線名"
          placeholder="例: 町01 町林循環線"
        />

        <ControlField label="路線色" htmlFor="ws-route-color-picker">
          <div class="aq-cluster color-row">
            <label
              class="color-swatch"
              style:background-color={PresetService.normalizeHexColor(
                preset.meta.routeColor,
                DEFAULT_ROUTE_COLOR,
              )}
              title="路線カラーを選択"
            >
              <input
                id="ws-route-color-picker"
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
            </label>
            <div class="color-hex-grow">
              <TextInput
                bind:value={preset.meta.routeColor}
                ariaLabel="路線カラー HEX"
                onchange={() => {
                  preset.meta.routeColor = PresetService.normalizeHexColor(
                    preset.meta.routeColor,
                    DEFAULT_ROUTE_COLOR,
                  );
                }}
              />
            </div>
          </div>
        </ControlField>

        <ControlField label="テーマ色" htmlFor="ws-custom-color-picker">
          <div class="aq-cluster color-row">
            <label
              class="color-swatch"
              style:background-color={PresetService.normalizeHexColor(
                preset.meta.customColor,
                DEFAULT_CUSTOM_COLOR,
              )}
              title="カスタムカラーを選択"
            >
              <input
                id="ws-custom-color-picker"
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
            </label>
            <div class="color-hex-grow">
              <TextInput
                bind:value={preset.meta.customColor}
                ariaLabel="カスタムカラー HEX"
                onchange={() => {
                  preset.meta.customColor = PresetService.normalizeHexColor(
                    preset.meta.customColor,
                    DEFAULT_CUSTOM_COLOR,
                  );
                }}
              />
            </div>
          </div>
        </ControlField>
      </div>

      <!-- クレジット表記（{credit} プレビューと手動追加） -->
      <div class="aq-stack aq-gap-2 credit-box">
        <div class="aq-cluster credit-head">
          <strong class="credit-title">
            クレジット表記（LCD 変数 <code>&#123;credit&#125;</code>）
          </strong>
          <span class="aq-muted credit-preview">
            現在値: {resolvedCreditPreview || "（未設定・LCD上は自動非表示）"}
          </span>
        </div>

        {#if (preset.meta.credits ?? []).length > 0}
          <div class="aq-cluster">
            {#each preset.meta.credits ?? [] as credit, cIdx (`${credit.label}-${cIdx}`)}
              {#if credit.role === AUTO_VOICE_CREDIT_ROLE}
                <Chip label={`${credit.label} (自動)`} tone="secondary" />
              {:else}
                <Chip
                  label={credit.label}
                  onRemove={() => editor.voicevox.removePresetCreditAt(cIdx)}
                />
              {/if}
            {/each}
          </div>
        {/if}

        <div class="aq-cluster add-inline-row">
          <div class="add-input-grow">
            <TextInput
              bind:value={newCreditLabel}
              ariaLabel="追加するクレジット表記"
              placeholder="例: 路線データ: 町林市交通局"
              onEnter={() => addManualCredit()}
            />
          </div>
          <Button
            variant="outlined"
            size="sm"
            icon="add"
            disabled={!newCreditLabel.trim()}
            onclick={() => addManualCredit()}
          >
            追加
          </Button>
        </div>
      </div>
    </div>
  </Card>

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
  .add-inline-row {
    align-items: center;
  }

  .add-input-grow,
  .color-hex-grow {
    flex: 1 1 12rem;
    min-inline-size: 0;
  }

  .color-row {
    align-items: center;
  }

  .color-swatch {
    position: relative;
    flex-shrink: 0;
    inline-size: 2.35rem;
    block-size: 2.35rem;
    overflow: hidden;
    border: 1px solid var(--outline);
    border-radius: var(--aq-radius-full);
    cursor: pointer;
  }

  .color-swatch input[type="color"] {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    opacity: 0;
    cursor: pointer;
  }

  .credit-box {
    padding: var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .credit-head {
    justify-content: space-between;
  }

  .credit-preview {
    font-size: 0.82rem;
    overflow-wrap: anywhere;
  }

  .credit-title {
    font-size: 0.86rem;
  }

  .meta-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
    gap: var(--aq-space-3);
  }
</style>
