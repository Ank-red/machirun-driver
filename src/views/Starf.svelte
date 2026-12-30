<script lang="ts">
  // --- Imports ---

  import { MapCanvas } from "@ankred/toolkit-machirun/svelte";
  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import { resolveDoorToggleAction } from "../core/driverStepEngine.ts";
  import { DEFAULT_ROUTE_COLOR } from "../core/preset.ts";
  import type { RouteMapPreviewData } from "../core/routeMapPreview.ts";
  import { TimetableService } from "../core/timetable.ts";
  import type { BusTrip, DirectionId, StopSchedule } from "../core/types.ts";
  import type { DriverControlState } from "../core/typesRuntime.ts";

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
    canPrevStop = false,
    prevStopLabel = "前の停留所",
    now,
    routeMapPreview = null,
    onselectpattern,
    onselectdirection,
    onselecttrip,
    ondooropen,
    ondoorclose,
    onprevstop,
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
    canPrevStop?: boolean;
    prevStopLabel?: string;
    now: Date;
    routeMapPreview?: RouteMapPreviewData | null;
    onselectpattern?: (patternVal: string) => void;
    onselectdirection?: (direction: DirectionId) => void;
    onselecttrip?: (tripIdx: number) => void;
    ondooropen: () => void;
    ondoorclose: () => void;
    onprevstop: () => void;
    onprimarynext: () => void;
    onopennativefiles?: () => void;
    onopenbrowserfiles?: (files: FileList) => void;
  } = $props();

  // --- Derived ---

  /** 表示用の路線・プリセットラベル */
  const displayRouteLabel = $derived(routeName.trim() || presetName.trim());

  /** 相互排他の単一扉開閉トグル仕様 */
  const doorToggle = $derived(resolveDoorToggleAction(controlState));

  /** VR オーバーレイと同一基準で算出した予定時刻との差（遅延・早着） */
  const scheduleDiff = $derived(
    TimetableService.computeScheduleDiff(
      now,
      currentStop?.arrival,
      currentStop?.departure,
    ),
  );

  let mapCenter = $state({ lon: 139.0, lat: 35.0 });
  let mapZoom = $state(15);
  let hasInitializedMapView = false;

  $effect(() => {
    if (routeMapPreview?.hasGeometry && !hasInitializedMapView) {
      mapCenter = routeMapPreview.center;
      mapZoom = routeMapPreview.zoom;
      hasInitializedMapView = true;
    } else if (!routeMapPreview?.hasGeometry) {
      hasInitializedMapView = false;
    }
  });
</script>

<!-- 車載器メイン運行画面 -->
<section class="center-align driver-console-card" aria-label="車載器">
  {#if isLoading}
    <article class="empty-state-panel border round surface-container-high">
      <progress class="circle large"></progress>
      <h1 class="state-heading top-margin">読み込み中...</h1>
    </article>
  {:else if !hasLoadedPresets}
    <article class="empty-state-panel border round surface-container-high">
      <h1>データ未読込</h1>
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
    </article>
  {:else}
    <!-- 上部メタバー：路線・パターン・方向・便 -->
    <header class="console-meta-bar">
      {#if displayRouteLabel}
        <span class="route-banner">
          <span
            class="route-color-bar"
            style:background-color={routeColor || DEFAULT_ROUTE_COLOR}
            aria-hidden="true"
          ></span>
          <span class="chip border route-chip">
            <span class="chip-ellipsis">{displayRouteLabel}</span>
          </span>
        </span>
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

      {#if directionOptions.length >= 2}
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
              <span class="dir-count mono-num">{dir.tripCount}</span>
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
      {:else if tripOptions.length === 1 && tripOptions[0]}
        <span class="chip fill trip-static-chip mono-num">
          <span class="chip-ellipsis">{tripOptions[0].label}</span>
        </span>
      {/if}
    </header>

    {#if currentTrip && currentStop}
      <article class="stop-console-panel border round surface-container-high">
        <header class="stop-header-row">
          <span
            class="bold fill round center-align stop-side-card stop-count-card mono-num"
            aria-label="停留所進捗"
          >
            {currentStopIdx + 1} / {currentTrip.stops.length}
          </span>
          <h1 class="bold center-align stop-name-heading">
            {currentStop.name.trim() || `停留所 #${currentStopIdx + 1}`}
          </h1>
          <time
            class="bold fill round center-align stop-side-card stop-clock-card mono-num"
            aria-label="現在時刻"
          >
            {now.toLocaleTimeString("ja-JP", { hour12: false })}
          </time>
        </header>

        {#if controlState.statusBadgeLabel}
          <p class="step-status-row no-margin">
            <span
              class={controlState.statusBadgeLabel === "待機中"
                ? "amber-text bold status-badge-text"
                : controlState.isDoorOpen
                  ? "chip fill bold status-badge-chip door-open-chip"
                  : "chip fill bold status-badge-chip"}
            >
              {controlState.statusBadgeLabel}
            </span>
          </p>
        {/if}

        <section class="schedule-cards-row" aria-label="予定時刻と差分">
          {#if currentStop.arrival}
            <div class="fill round center-align middle-align schedule-card">
              <span class="bold schedule-label">着</span>
              <span class="bold schedule-time mono-num">
                {currentStop.arrival}
              </span>
            </div>
          {/if}
          {#if currentStop.departure}
            <div class="fill round center-align middle-align schedule-card">
              <span class="bold schedule-label">発</span>
              <span class="bold schedule-time mono-num">
                {currentStop.departure}
              </span>
            </div>
          {/if}
          <div
            class={`fill round center-align middle-align schedule-card schedule-diff-card diff-${scheduleDiff.tone}`}
          >
            <span class="bold schedule-label">差</span>
            <span class="bold schedule-diff-value mono-num">
              {scheduleDiff.label}
            </span>
          </div>
        </section>

        <nav class="action-nav" aria-label="運行操作">
          <button
            type="button"
            class="border prev-stop-btn console-action-btn"
            disabled={!canPrevStop}
            onclick={onprevstop}
            title="1 つ前の停留所へ戻り、案内音声を再再生します"
          >
            <i>skip_previous</i>
            <span class="action-btn-label">{prevStopLabel}</span>
          </button>

          {#if controlState.doorOperationEnabled}
            <button
              type="button"
              class={[
                "door-btn console-action-btn",
                doorToggle.action === "close"
                  ? doorToggle.enabled
                    ? "tertiary"
                    : "border"
                  : doorToggle.enabled
                    ? "secondary"
                    : "border",
              ]}
              aria-pressed={doorToggle.isOpen}
              disabled={!doorToggle.enabled}
              onclick={() =>
                doorToggle.action === "open" ? ondooropen() : ondoorclose()}
            >
              <i>{doorToggle.icon}</i>
              <span class="action-btn-label">{doorToggle.label}</span>
            </button>
          {/if}

          <button
            type="button"
            class="max primary advance-btn console-action-btn"
            disabled={!controlState.canPrimaryNext}
            onclick={onprimarynext}
          >
            <span class="action-btn-label">
              {controlState.nextButtonLabel}
            </span>
            {#if controlState.canPrimaryNext}
              <i class="advance-btn-arrow" aria-hidden="true">play_arrow</i>
            {/if}
          </button>
        </nav>
      </article>

      {#if routeMapPreview?.hasGeometry}
        <details
          class="driver-route-map-details border round surface-container-low"
        >
          <summary class="small-text bold driver-route-map-summary">
            <span class="route-map-summary-title">
              <i>map</i>
              <span>ルートマッププレビュー</span>
            </span>
            {#if routeMapPreview.guidanceText}
              <span class="chip tiny primary no-margin mono-num">
                {routeMapPreview.guidanceText}
              </span>
            {/if}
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
      <article class="empty-state-panel border round surface-container-high">
        <h1 class="empty">便がありません</h1>
        <p class="small-text">
          {#if !hasTimetable}
            エディタの「運行」からダイヤを読み込んでください
          {:else}
            上のダイヤや方向を切り替えてください
          {/if}
        </p>
      </article>
    {/if}
  {/if}
</section>

<style>
  .action-btn-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .action-nav {
    display: flex;
    flex-wrap: wrap;
    align-items: stretch;
    gap: clamp(0.6rem, 1.5vmin, 1.15rem);
    inline-size: 100%;
    margin: 0;
  }

  .advance-btn {
    flex: 2.2 1 13rem;
    gap: 0.45rem;
    min-width: 0;
  }

  .advance-btn-arrow {
    flex-shrink: 0;
    font-size: 1.15em;
  }

  .chip-ellipsis {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .console-action-btn {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.45rem;
    block-size: auto;
    min-block-size: clamp(4rem, 11.5vh, 7.25rem);
    margin: 0;
    padding-block: clamp(0.65rem, 1.6vh, 1.35rem);
    padding-inline: clamp(0.9rem, 2.2vw, 1.85rem);
    font-size: clamp(1.15rem, 2.7vmin, 2.15rem);
    font-weight: 700;
  }

  .console-action-btn i {
    font-size: 1.2em;
  }

  .console-action-btn:disabled {
    opacity: 0.34;
  }

  .console-meta-bar {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: 0.55rem;
  }

  .diff-danger {
    border: 1px solid rgb(239 68 68 / 55%);
  }

  .diff-danger .schedule-diff-value {
    color: #ef4444;
  }

  .diff-info {
    border: 1px solid rgb(59 130 246 / 45%);
  }

  .diff-info .schedule-diff-value {
    color: #3b82f6;
  }

  .diff-success {
    border: 1px solid rgb(34 197 94 / 50%);
  }

  .diff-success .schedule-diff-value {
    color: #22c55e;
  }

  .diff-warning {
    border: 1px solid rgb(245 158 11 / 55%);
  }

  .diff-warning .schedule-diff-value {
    color: #f59e0b;
  }

  .dir-btn {
    gap: 0.35rem;
    margin: 0;
    padding-inline: 0.85rem;
    font-size: clamp(0.9rem, 1.5vmin, 1.1rem);
  }

  .dir-count {
    font-size: 0.85em;
    opacity: 0.8;
  }

  .direction-switch {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }

  .door-btn {
    flex: 1.15 1 11rem;
    min-inline-size: clamp(8.5rem, 16vw, 14rem);
    white-space: nowrap;
  }

  .door-open-chip {
    background-color: color-mix(in srgb, var(--primary) 22%, transparent);
    border: 1px solid var(--primary);
  }

  .driver-console-card {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: clamp(0.65rem, 1.5vh, 1.15rem);
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: 0;
    margin: 0;
    padding: 0.35rem 0.75rem 1rem;
  }

  .driver-route-map-details {
    inline-size: 100%;
    overflow: hidden;
    text-align: left;
  }

  .driver-route-map-frame {
    position: relative;
    block-size: 15rem;
  }

  .driver-route-map-summary {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
    padding: 0.55rem 0.9rem;
    cursor: pointer;
    user-select: none;
  }

  .empty-state-panel {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    margin: 0;
    padding: clamp(1.5rem, 4vmin, 3rem);
  }

  .meta-dropdown-wrap {
    max-inline-size: min(92vw, 16rem);
    min-width: 0;
  }

  .prev-stop-btn {
    flex: 1 1 10.5rem;
    min-inline-size: clamp(8.5rem, 14vw, 13rem);
    white-space: nowrap;
  }

  .route-banner {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.5rem;
    max-inline-size: 100%;
    min-width: 0;
  }

  .route-chip {
    max-inline-size: 100%;
    margin: 0;
    overflow: hidden;
    font-size: clamp(0.95rem, 1.6vmin, 1.15rem);
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .route-color-bar {
    flex-shrink: 0;
    inline-size: 0.4rem;
    block-size: 1.15rem;
    border-radius: 9999px;
  }

  .route-map-summary-title {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }

  .schedule-card {
    display: flex;
    flex: 1 1 11rem;
    flex-direction: column;
    gap: clamp(0.15rem, 0.6vh, 0.45rem);
    box-sizing: border-box;
    min-block-size: clamp(4.75rem, 13vh, 11rem);
    margin: 0;
    padding: clamp(0.75rem, 1.8vmin, 1.5rem);
  }

  .schedule-cards-row {
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    align-items: stretch;
    gap: clamp(0.6rem, 1.5vmin, 1.15rem);
    inline-size: 100%;
  }

  .schedule-diff-value {
    font-size: clamp(1.5rem, 4vmin, 3.85rem);
    line-height: 1.15;
    white-space: nowrap;
  }

  .schedule-label {
    font-size: clamp(1rem, 2vmin, 1.6rem);
    opacity: 0.85;
  }

  .schedule-time {
    font-size: clamp(1.8rem, 4.9vmin, 4.65rem);
    line-height: 1.15;
  }

  .status-badge-chip {
    margin: 0;
    padding: 0.3rem 1.05rem;
    font-size: clamp(1rem, 2vmin, 1.55rem);
  }

  .status-badge-text {
    font-size: clamp(1.2rem, 2.7vmin, 2rem);
    line-height: 1.25;
  }

  .state-heading {
    margin: 0;
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .step-status-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: 0.55rem;
  }

  .stop-clock-card {
    font-size: clamp(1.3rem, 3.2vmin, 2.85rem);
    line-height: 1.15;
  }

  .stop-console-panel {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    justify-content: space-between;
    gap: clamp(0.7rem, 1.7vh, 1.35rem);
    box-sizing: border-box;
    min-block-size: 0;
    margin: 0;
    padding: clamp(0.95rem, 2.2vmin, 2rem);
  }

  .stop-count-card {
    font-size: clamp(1.3rem, 3vmin, 2.55rem);
    line-height: 1.15;
  }

  .stop-header-row {
    display: grid;
    grid-template-columns:
      minmax(6.5rem, clamp(8.5rem, 14vw, 14rem))
      minmax(12rem, 1fr)
      minmax(8.5rem, clamp(11rem, 18vw, 17rem));
    align-items: stretch;
    gap: clamp(0.65rem, 1.6vmin, 1.25rem);
  }

  .stop-name-heading {
    align-self: center;
    min-width: 0;
    margin: 0;
    font-size: clamp(1.85rem, 5.2vmin, 5rem);
    line-height: 1.2;
    word-break: keep-all;
    overflow-wrap: break-word;
  }

  .stop-side-card {
    display: flex;
    justify-content: center;
    align-items: center;
    min-width: 0;
    margin: 0;
    padding: clamp(0.6rem, 1.6vmin, 1.25rem);
    white-space: nowrap;
  }

  .trip-selector-wrap {
    max-inline-size: min(92vw, 32rem);
    min-width: 0;
  }

  .trip-static-chip {
    max-inline-size: 100%;
    margin: 0;
    overflow: hidden;
    font-size: clamp(0.95rem, 1.6vmin, 1.15rem);
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 780px) {
    .advance-btn {
      flex: 1 1 100%;
    }

    .door-btn,
    .prev-stop-btn {
      flex: 1 1 calc(50% - 0.5rem);
      min-inline-size: 0;
    }

    .stop-header-row {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .stop-name-heading {
      grid-row: 1;
      grid-column: 1 / -1;
      padding-block: 0.25rem;
    }

    .stop-count-card {
      grid-row: 2;
      grid-column: 1;
    }

    .stop-clock-card {
      grid-row: 2;
      grid-column: 2;
    }
  }
</style>
