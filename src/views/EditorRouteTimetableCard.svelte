<script lang="ts">
  // --- Imports ---

  import {
    Badge,
    Button,
    Card,
    Chip,
    FileTrigger,
    IconButton,
    TextInput,
  } from "aquarim/svelte";
  import { DEFAULT_ROUTE_COLOR } from "../core/preset.ts";
  import type { RoutePreset } from "../core/types.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";

  // --- Props ---

  let {
    preset = $bindable(),
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();

  const weekDayLabels = ["日", "月", "火", "水", "木", "金", "土"];

  let patternTripCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const trip of preset.trips) {
      counts.set(trip.patternId, (counts.get(trip.patternId) ?? 0) + 1);
    }
    return counts;
  });
</script>

<!-- ダイヤ取込 & 運行パターン管理 -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  ondragover={(e) => e.preventDefault()}
  ondrop={(e) =>
    editor.handleFileDrop(
      e,
      (files) => void editor.importTimetableFiles(files),
    )}
>
  <Card
    as="article"
    headingLevel={2}
    title="ダイヤ・運行パターン"
    subtitle="OptDia (.optd: 2026.11.001)・OuDiaSecond (.oud2)・Excel (.xlsx)・ODS (.ods) を選択またはドロップ"
    icon="calendar_month"
  >
    {#snippet headerActions()}
      <Badge value={`${preset.trips.length} 便`} tone="secondary" />
      <FileTrigger
        buttonLabel="ダイヤ読込"
        icon="upload_file"
        accept=".optd,.optdia,.oud2,.xlsx,.ods,application/gzip,application/json,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.oasis.opendocument.spreadsheet"
        variant="filled"
        onFiles={(files) => void editor.importTimetableFiles(files)}
      />
    {/snippet}

    <div class="aq-stack aq-gap-3">
      {#if editor.pendingOptDiaImport}
        <div class="aq-stack aq-gap-2 optdia-picker">
          <div class="aq-cluster picker-head">
            <strong class="picker-title">
              取り込む路線を選択（{editor.pendingOptDiaImport.fileName}）
            </strong>
            <Button
              variant="outlined"
              size="sm"
              onclick={() => editor.cancelOptDiaRouteImport()}
            >
              キャンセル
            </Button>
          </div>
          <div class="aq-stack aq-gap-1">
            {#each editor.pendingOptDiaImport.routes as route (route.routeId)}
              <button
                type="button"
                class="optdia-route-btn"
                onclick={() => editor.confirmOptDiaRouteImport(route.routeId)}
              >
                <span
                  class="optdia-route-dot"
                  style:background-color={route.routeColor ??
                    DEFAULT_ROUTE_COLOR}
                ></span>
                <span class="aq-truncate optdia-route-name">
                  {route.routeName}
                </span>
                <span class="aq-muted mono-num optdia-route-meta">
                  下り {route.outboundTripCount} / 上り {route.inboundTripCount}
                  {#if route.outboundTripCount + route.inboundTripCount === 0}
                    （時刻設定済みの便なし）
                  {/if}
                </span>
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <div class="aq-stack aq-gap-2">
        {#each preset.servicePatterns as pattern (pattern.id)}
          <div class="aq-stack aq-gap-2 pattern-card">
            <div class="aq-cluster pattern-head">
              <div class="pattern-name-grow">
                <TextInput
                  bind:value={pattern.name}
                  ariaLabel="運行パターン名"
                  placeholder="パターン名"
                />
              </div>
              <Badge
                value={`${patternTripCounts.get(pattern.id) ?? 0} 便`}
                tone="neutral"
              />
              <IconButton
                icon="delete"
                size="sm"
                ariaLabel="運行パターンを削除"
                disabled={preset.servicePatterns.length <= 1}
                onclick={() => editor.removeServicePattern(pattern.id)}
              />
            </div>

            <div class="aq-cluster weekday-row">
              <span class="aq-muted weekday-caption">自動適用する曜日:</span>
              {#each weekDayLabels as label, dayIdx (dayIdx)}
                <Chip
                  {label}
                  selected={pattern.autoMatchDays.includes(dayIdx)}
                  onclick={() => editor.togglePatternDay(pattern.id, dayIdx)}
                />
              {/each}
              {#if pattern.autoMatchDays.length === 0}
                <span class="aq-muted weekday-caption">（手動選択のみ）</span>
              {/if}
            </div>
          </div>
        {/each}
      </div>

      <div class="aq-cluster add-pattern-row">
        <div class="pattern-name-grow">
          <TextInput
            bind:value={editor.newPatternName}
            ariaLabel="追加する運行パターン名"
            placeholder="追加するパターン名（例: 臨時・休日ダイヤ）"
            onEnter={() => editor.addServicePattern()}
          />
        </div>
        <Button
          variant="outlined"
          size="sm"
          icon="add"
          onclick={() => editor.addServicePattern()}
        >
          パターン追加
        </Button>
      </div>
    </div>
  </Card>
</div>

<style>
  .add-pattern-row,
  .pattern-head,
  .weekday-row {
    align-items: center;
  }

  .optdia-picker,
  .pattern-card {
    padding: var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .optdia-route-btn {
    display: flex;
    align-items: center;
    gap: var(--aq-space-2);
    inline-size: 100%;
    padding: 0.5rem 0.75rem;
    text-align: start;
    background-color: var(--surface-container);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-sm);
    cursor: pointer;
  }

  @media (hover: hover) {
    .optdia-route-btn:hover {
      background-color: var(--surface-container-high);
    }
  }

  .optdia-route-dot {
    flex-shrink: 0;
    inline-size: 0.75rem;
    block-size: 0.75rem;
    border-radius: var(--aq-radius-full);
  }

  .optdia-route-meta {
    flex-shrink: 0;
    font-size: 0.8rem;
  }

  .optdia-route-name {
    flex: 1 1 auto;
    font-weight: 600;
  }

  .pattern-name-grow {
    flex: 1 1 12rem;
    min-inline-size: 0;
  }

  .picker-head {
    justify-content: space-between;
    align-items: center;
  }

  .picker-title {
    font-size: 0.86rem;
  }

  .weekday-caption {
    font-size: 0.8rem;
  }
</style>
