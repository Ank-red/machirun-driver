<script lang="ts">
  // --- Imports ---

  import { MapCanvas } from "@ankred/toolkit-machirun/svelte";
  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import type { RouteMapPreviewData } from "../core/routeMapPreview.ts";
  import { TimetableService } from "../core/timetable.ts";
  import type {
    BusTrip,
    DirectionId,
    DriverControlState,
    StopSchedule,
  } from "../core/types.ts";

  // --- Props ---

  let {
    isLoading = false,
    isTauri = true,
    hasLoadedPresets,
    hasTimetable = true,
    presetName = "",
    routeName = "",
    routeColor = "",
    patternOptions = [],
    patternSelectValue = "__AUTO__",
    directionOptions = [],
    selectedDirection = "outbound",
    tripOptions = [],
    selectedTripIdx = 0,
    currentTrip,
    currentStop,
    currentStopIdx,
    controlState,
    now,
    routeMapPreview = null,
    onselectpattern,
    onselectdirection,
    onselecttrip,
    ondooropen,
    ondoorclose,
    onprimarynext,
    onopennativefiles,
    onopenbrowserfiles,
  }: {
    isLoading?: boolean;
    isTauri?: boolean;
    hasLoadedPresets: boolean;
    hasTimetable?: boolean;
    presetName?: string;
    routeName?: string;
    routeColor?: string;
    patternOptions?: { value: string; label: string }[];
    patternSelectValue?: string;
    directionOptions?: { id: DirectionId; label: string; tripCount: number }[];
    selectedDirection?: DirectionId;
    tripOptions?: { value: number; label: string }[];
    selectedTripIdx?: number;
    currentTrip: BusTrip | null;
    currentStop: StopSchedule | null;
    currentStopIdx: number;
    controlState: DriverControlState;
    now: Date;
    routeMapPreview?: RouteMapPreviewData | null;
    onselectpattern?: (patternVal: string) => void;
    onselectdirection?: (direction: DirectionId) => void;
    onselecttrip?: (tripIdx: number) => void;
    ondooropen: () => void;
    ondoorclose: () => void;
    onprimarynext: () => void;
    onopennativefiles?: () => void;
    onopenbrowserfiles?: (files: FileList) => void;
  } = $props();

  // --- Derived ---

  /** 表示用の路線・プリセットラベル */
  let displayRouteLabel = $derived(routeName.trim() || presetName.trim());

  /** VR オーバーレイと同一基準で算出した予定時刻との差（遅延・早着） */
  let scheduleDiff = $derived(
    TimetableService.computeScheduleDiff(
      now,
      currentStop?.arrival,
      currentStop?.departure,
    ),
  );

  let mapCenter = $state({ lon: 139.0, lat: 35.0 });
  let mapZoom = $state(15);

  $effect(() => {
    if (routeMapPreview?.hasGeometry) {
      mapCenter = routeMapPreview.center;
      mapZoom = routeMapPreview.zoom;
    }
  });
</script>

<!-- 車載器メイン運行画面 -->
<div class="center-align driver-console-card">
  {#if isLoading}
    <div class="empty-state-panel center-align">
      <progress class="circle large"></progress>
      <h6 class="top-margin">読み込み中...</h6>
    </div>
  {:else if !hasLoadedPresets}
    <div class="empty-state-panel">
      <h5>データ未読込</h5>
      <nav class="center-align top-margin">
        {#if isTauri}
          {#if onopennativefiles}
            <button type="button" class="primary" onclick={onopennativefiles}>
              <i>folder_open</i>
              <span>開く</span>
            </button>
          {/if}
        {:else if onopenbrowserfiles}
          <FieldFileButton
            label="開く"
            icon="upload_file"
            accept=".mchrn,.zip"
            multiple={true}
            variant="primary"
            onselect={onopenbrowserfiles}
          />
        {/if}
      </nav>
    </div>
  {:else}
    <!-- 上部メタバー：路線・パターン・方向・便 -->
    <div class="console-meta-bar">
      {#if displayRouteLabel}
        <div class="route-banner">
          <span
            class="route-color-bar"
            style:background-color={routeColor || "#106f10"}
            aria-hidden="true"
          ></span>
          <span class="chip border route-chip">
            <span class="chip-ellipsis">{displayRouteLabel}</span>
          </span>
        </div>
      {/if}

      {#if patternOptions.length >= 2}
        <div class="meta-dropdown-wrap">
          <FieldDropdown
            value={patternSelectValue}
            ariaLabel="ダイヤ"
            options={patternOptions}
            onchange={(val) => onselectpattern?.(val)}
          />
        </div>
      {/if}

      {#if directionOptions.length > 0}
        <div class="direction-switch" role="group" aria-label="方向切替">
          {#each directionOptions as dir (dir.id)}
            <button
              type="button"
              class={selectedDirection === dir.id
                ? "primary dir-btn"
                : "border dir-btn"}
              aria-pressed={selectedDirection === dir.id}
              onclick={() => onselectdirection?.(dir.id)}
            >
              <span>{dir.label}</span>
              <span class="dir-count">{dir.tripCount}</span>
            </button>
          {/each}
        </div>
      {/if}

      {#if tripOptions.length >= 2}
        <div class="trip-selector-wrap">
          <FieldDropdown
            value={selectedTripIdx}
            ariaLabel="運行便"
            options={tripOptions}
            onchange={(idx) => onselecttrip?.(idx)}
          />
        </div>
      {:else if tripOptions.length === 1}
        <span class="chip fill trip-static-chip">
          <span class="chip-ellipsis">{tripOptions[0].label}</span>
        </span>
      {/if}
    </div>

    {#if currentTrip && currentStop}
      <div class="stop-header-row">
        <div
          class="bold fill round center-align stop-side-card stop-count-card"
        >
          {currentStopIdx + 1} / {currentTrip.stops.length}
        </div>
        <h1 class="bold center-align stop-name-heading">
          {currentStop.name}
        </h1>
        <div
          class="bold fill round center-align stop-side-card stop-clock-card"
        >
          {now.toLocaleTimeString("ja-JP", { hour12: false })}
        </div>
      </div>

      {#if controlState.statusBadgeLabel}
        <div class="step-status-row">
          <span
            class={controlState.statusBadgeLabel === "待機中"
              ? "amber-text bold status-badge-text"
              : controlState.isDoorOpen
                ? "chip fill bold status-badge-chip door-open-chip"
                : "chip fill bold status-badge-chip"}
          >
            {controlState.statusBadgeLabel}
          </span>
        </div>
      {/if}

      <div class="schedule-cards-row">
        {#if currentStop.arrival}
          <div class="fill round center-align middle-align schedule-card">
            <div class="schedule-card-inner">
              <div class="bold schedule-label">着</div>
              <div class="bold schedule-time">{currentStop.arrival}</div>
            </div>
          </div>
        {/if}
        {#if currentStop.departure}
          <div class="fill round center-align middle-align schedule-card">
            <div class="schedule-card-inner">
              <div class="bold schedule-label">発</div>
              <div class="bold schedule-time">{currentStop.departure}</div>
            </div>
          </div>
        {/if}
        <div
          class={`fill round center-align middle-align schedule-card schedule-diff-card diff-${scheduleDiff.tone}`}
        >
          <div class="schedule-card-inner">
            <div class="bold schedule-label">差</div>
            <div class="bold schedule-diff-value">{scheduleDiff.label}</div>
          </div>
        </div>
      </div>

      <nav class="action-nav" aria-label="運行操作">
        {#if controlState.doorOperationEnabled}
          <button
            type="button"
            class={[
              "door-btn door-open-btn console-action-btn",
              controlState.canDoorOpen ? "secondary" : "border",
            ]}
            disabled={!controlState.canDoorOpen}
            onclick={ondooropen}
          >
            開け
          </button>

          <button
            type="button"
            class={[
              "door-btn door-close-btn console-action-btn",
              controlState.canDoorClose ? "tertiary" : "border",
            ]}
            disabled={!controlState.canDoorClose}
            onclick={ondoorclose}
          >
            閉め
          </button>

          <button
            type="button"
            class="max primary advance-btn console-action-btn"
            disabled={!controlState.canPrimaryNext}
            onclick={onprimarynext}
          >
            <span class="advance-btn-label">
              {controlState.nextButtonLabel}
            </span>
            {#if controlState.canPrimaryNext}
              <span class="advance-btn-arrow" aria-hidden="true">▶</span>
            {/if}
          </button>
        {:else}
          <button
            type="button"
            class="max primary advance-btn single-next-btn console-action-btn"
            disabled={!controlState.canPrimaryNext}
            onclick={onprimarynext}
          >
            <span class="advance-btn-label">
              {controlState.nextButtonLabel}
            </span>
            {#if controlState.canPrimaryNext}
              <span class="advance-btn-arrow" aria-hidden="true">▶</span>
            {/if}
          </button>
        {/if}
      </nav>

      {#if routeMapPreview?.hasGeometry}
        <details
          class="driver-route-map-details border round surface-container-low"
        >
          <summary class="small-text bold driver-route-map-summary">
            ルートマッププレビュー
          </summary>
          <div class="driver-route-map-frame">
            <MapCanvas
              layers={routeMapPreview.layers}
              coordinateTransform={routeMapPreview.coordinateTransform}
              bind:center={mapCenter}
              bind:zoom={mapZoom}
              ariaLabel="運行ルートマッププレビュー"
            />
          </div>
        </details>
      {/if}
    {:else}
      <div class="empty-state-panel">
        <p class="empty">便がありません</p>
        <p class="small-text">
          {#if !hasTimetable}
            エディタの「運行」からダイヤを読み込んでください
          {:else}
            上のダイヤや方向を切り替えてください
          {/if}
        </p>
      </div>
    {/if}
  {/if}
</div>

<style>
  .action-nav {
    align-items: stretch;
    display: flex;
    flex-wrap: wrap;
    gap: clamp(0.65rem, 1.5vmin, 1.25rem);
    inline-size: 100%;
    margin: 0;
  }

  .advance-btn {
    flex: 2.2 1 14rem;
    min-width: 0;
  }

  .advance-btn-arrow {
    flex-shrink: 0;
  }

  .advance-btn-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .console-action-btn {
    block-size: auto;
    font-size: clamp(1.35rem, 3.3vmin, 2.75rem);
    font-weight: 700;
    margin: 0;
    min-block-size: clamp(4.2rem, 12.5vh, 7.75rem);
    padding-block: clamp(0.75rem, 1.8vh, 1.5rem);
    padding-inline: clamp(1rem, 2.4vw, 2.25rem);
  }

  .console-action-btn:disabled {
    opacity: 0.32;
  }

  .console-meta-bar {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    justify-content: center;
  }

  .diff-danger {
    border: 1px solid rgba(239, 68, 68, 0.55);
  }

  .diff-danger .schedule-diff-value {
    color: #ef4444;
  }

  .diff-info {
    border: 1px solid rgba(59, 130, 246, 0.45);
  }

  .diff-info .schedule-diff-value {
    color: #3b82f6;
  }

  .diff-success {
    border: 1px solid rgba(34, 197, 94, 0.5);
  }

  .diff-success .schedule-diff-value {
    color: #22c55e;
  }

  .diff-warning {
    border: 1px solid rgba(245, 158, 11, 0.55);
  }

  .diff-warning .schedule-diff-value {
    color: #f59e0b;
  }

  .dir-btn {
    font-size: clamp(0.95rem, 1.5vmin, 1.15rem);
    gap: 0.4rem;
    margin: 0;
    padding-inline: 0.9rem;
  }

  .dir-count {
    font-size: 0.85em;
    opacity: 0.8;
  }

  .driver-route-map-details {
    inline-size: 100%;
    overflow: hidden;
    text-align: left;
  }

  .driver-route-map-frame {
    block-size: 14rem;
    position: relative;
  }

  .driver-route-map-summary {
    cursor: pointer;
    padding: 0.5rem 0.85rem;
  }

  .direction-switch {
    align-items: center;
    display: inline-flex;
    gap: 0.3rem;
  }

  .door-btn {
    flex: 1 1 8rem;
    min-inline-size: clamp(6.5rem, 13vw, 12rem);
    white-space: nowrap;
  }

  .door-open-chip {
    background-color: color-mix(in srgb, var(--primary) 22%, transparent);
    border: 1px solid var(--primary);
  }

  .driver-console-card {
    box-sizing: border-box;
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: clamp(0.75rem, 1.8vh, 1.5rem);
    inline-size: 100%;
    justify-content: space-between;
    margin: 0;
    padding: clamp(0.95rem, 2.4vmin, 2.15rem);
  }

  .empty-state-panel {
    align-items: center;
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    justify-content: center;
    padding: clamp(1.5rem, 4vmin, 3rem);
  }

  .meta-dropdown-wrap {
    max-inline-size: min(92vw, 16rem);
    min-width: 0;
  }

  .route-banner {
    align-items: center;
    display: inline-flex;
    gap: 0.5rem;
    justify-content: center;
    max-inline-size: 100%;
    min-width: 0;
  }

  .route-chip {
    font-size: clamp(0.95rem, 1.6vmin, 1.18rem);
    font-weight: 700;
    margin: 0;
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip-ellipsis {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .route-color-bar {
    block-size: 1.15rem;
    border-radius: 9999px;
    flex-shrink: 0;
    inline-size: 0.4rem;
  }

  .schedule-card {
    box-sizing: border-box;
    display: flex;
    flex: 1 1 11rem;
    margin: 0;
    min-block-size: clamp(5rem, 14vh, 12rem);
    padding: clamp(0.8rem, 2vmin, 1.65rem);
  }

  .schedule-card-inner {
    display: flex;
    flex-direction: column;
    gap: clamp(0.2rem, 0.7vh, 0.5rem);
  }

  .schedule-cards-row {
    align-items: stretch;
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    gap: clamp(0.65rem, 1.6vmin, 1.25rem);
    inline-size: 100%;
  }

  .schedule-diff-value {
    font-size: clamp(1.6rem, 4.3vmin, 4.2rem);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
    white-space: nowrap;
  }

  .schedule-label {
    font-size: clamp(1.05rem, 2.2vmin, 1.7rem);
    opacity: 0.85;
  }

  .schedule-time {
    font-size: clamp(1.85rem, 5.2vmin, 5rem);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }

  .single-next-btn {
    flex: 1 1 100%;
  }

  .status-badge-chip {
    font-size: clamp(1rem, 2.2vmin, 1.65rem);
    margin: 0;
    padding: 0.35rem 1.1rem;
  }

  .status-badge-text {
    font-size: clamp(1.25rem, 2.9vmin, 2.2rem);
    line-height: 1.25;
  }

  .step-status-row {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.55rem;
    justify-content: center;
  }

  .stop-clock-card {
    font-size: clamp(1.4rem, 3.6vmin, 3.2rem);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }

  .stop-count-card {
    font-size: clamp(1.4rem, 3.2vmin, 2.8rem);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }

  .stop-header-row {
    align-items: stretch;
    display: grid;
    gap: clamp(0.75rem, 1.8vmin, 1.4rem);
    grid-template-columns:
      minmax(7rem, clamp(9rem, 15vw, 15rem))
      minmax(12rem, 1fr)
      minmax(8rem, clamp(10.5rem, 18vw, 18rem));
  }

  .stop-name-heading {
    align-self: center;
    font-size: clamp(1.85rem, 5.4vmin, 5.4rem);
    line-height: 1.2;
    margin: 0;
    min-width: 0;
    overflow-wrap: break-word;
    word-break: keep-all;
  }

  .stop-side-card {
    align-items: center;
    display: flex;
    justify-content: center;
    margin: 0;
    min-width: 0;
    padding: clamp(0.65rem, 1.8vmin, 1.35rem);
    white-space: nowrap;
  }

  .trip-selector-wrap {
    max-inline-size: min(92vw, 32rem);
    min-width: 0;
  }

  .trip-static-chip {
    font-size: clamp(0.95rem, 1.6vmin, 1.18rem);
    font-weight: 700;
    margin: 0;
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 780px) {
    .door-btn {
      flex: 1 1 calc(50% - 0.5rem);
      min-inline-size: 0;
    }

    .advance-btn {
      flex: 1 1 100%;
    }

    .stop-header-row {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .stop-name-heading {
      grid-column: 1 / -1;
      grid-row: 1;
      padding-block: 0.25rem;
    }

    .stop-count-card {
      grid-column: 1;
      grid-row: 2;
    }

    .stop-clock-card {
      grid-column: 2;
      grid-row: 2;
    }
  }
</style>
