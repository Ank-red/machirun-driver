<script lang="ts">
  // --- Imports ---

  import FieldFileButton from "../components/FieldFileButton.svelte";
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
<article
  class="border round surface-container-low"
  ondragover={(e) => e.preventDefault()}
  ondrop={(e) =>
    editor.handleFileDrop(
      e,
      (files) => void editor.importTimetableFiles(files),
    )}
>
  <div class="row wrap">
    <h2 class="section-heading max no-margin">
      <i>calendar_month</i>
      <span>ダイヤ</span>
    </h2>
    <span class="chip small border no-margin mono-num">
      {preset.trips.length} 便
    </span>
    <FieldFileButton
      label="ダイヤ読込"
      icon="upload_file"
      accept=".optd,.optdia,.oud2,.xlsx,.ods,application/gzip,application/json,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.oasis.opendocument.spreadsheet"
      variant="primary small"
      onselect={(files) => void editor.importTimetableFiles(files)}
    />
  </div>

  <p class="small-text muted-text">
    OptDia (<code>.optd</code> / <code>.optdia</code>: スキーマ
    2026.11.001)、OuDiaSecond (<code>.oud2</code>)、Excel (<code>.xlsx</code
    >)、ODS (<code>.ods</code>) に対応
  </p>

  {#if editor.pendingOptDiaImport}
    <div class="surface-container round small-padding optdia-route-picker">
      <div class="row wrap">
        <span class="small-text bold max">
          取り込む路線を選択（{editor.pendingOptDiaImport.fileName}）
        </span>
        <button
          type="button"
          class="border small no-margin"
          onclick={() => editor.cancelOptDiaRouteImport()}
        >
          キャンセル
        </button>
      </div>
      <div class="optdia-route-list">
        {#each editor.pendingOptDiaImport.routes as route (route.routeId)}
          <button
            type="button"
            class="border small optdia-route-btn no-margin"
            onclick={() => editor.confirmOptDiaRouteImport(route.routeId)}
          >
            <span
              class="optdia-route-dot"
              style:background-color={route.routeColor ?? DEFAULT_ROUTE_COLOR}
            ></span>
            <span class="max left-align truncate">{route.routeName}</span>
            <span class="small-text muted-text mono-num">
              下り {route.outboundTripCount} / 上り {route.inboundTripCount}
              {#if route.outboundTripCount + route.inboundTripCount === 0}
                （時刻設定済みの便なし）
              {/if}
            </span>
          </button>
        {/each}
      </div>
    </div>
    <div class="small-space"></div>
  {/if}

  <div class="pattern-list">
    {#each preset.servicePatterns as pattern (pattern.id)}
      <div class="pattern-row surface-container round small-padding">
        <div class="row wrap">
          <div class="field border small max no-margin">
            <input
              id={`pattern-name-${pattern.id}`}
              name={`patternName_${pattern.id}`}
              type="text"
              bind:value={pattern.name}
              aria-label="運行パターン名"
              placeholder="パターン名"
            />
          </div>
          <span class="chip tiny border no-margin mono-num">
            {patternTripCounts.get(pattern.id) ?? 0} 便
          </span>
          <button
            type="button"
            class="circle transparent small"
            disabled={preset.servicePatterns.length <= 1}
            aria-label="運行パターンを削除"
            onclick={() => editor.removeServicePattern(pattern.id)}
          >
            <i>delete</i>
          </button>
        </div>
        <div class="row wrap weekday-row">
          <span class="small-text muted-text">曜日:</span>
          {#each weekDayLabels as label, dayIdx (dayIdx)}
            <button
              type="button"
              class={pattern.autoMatchDays.includes(dayIdx)
                ? "chip tiny primary no-margin"
                : "chip tiny border no-margin"}
              aria-pressed={pattern.autoMatchDays.includes(dayIdx)}
              onclick={() => editor.togglePatternDay(pattern.id, dayIdx)}
            >
              {label}
            </button>
          {/each}
          {#if pattern.autoMatchDays.length === 0}
            <span class="small-text muted-text">手動</span>
          {/if}
        </div>
      </div>
    {/each}
  </div>

  <div class="small-space"></div>
  <div class="row wrap">
    <div class="field border small max no-margin">
      <input
        id="new-pattern-name-input"
        name="newPatternName"
        type="text"
        bind:value={editor.newPatternName}
        aria-label="追加する運行パターン名"
        placeholder="パターン名（例: 臨時）"
      />
    </div>
    <button
      type="button"
      class="border small"
      onclick={() => editor.addServicePattern()}
    >
      <i>add</i>
      <span>追加</span>
    </button>
  </div>
</article>

<style>
  .muted-text {
    opacity: 0.78;
  }

  .optdia-route-btn {
    display: flex;
    justify-content: flex-start;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
  }

  .optdia-route-dot {
    flex-shrink: 0;
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 50%;
  }

  .optdia-route-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin-top: 0.5rem;
  }

  .optdia-route-picker {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .pattern-list {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .pattern-row {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .section-heading {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .weekday-row {
    align-items: center;
    gap: 0.3rem;
  }
</style>
