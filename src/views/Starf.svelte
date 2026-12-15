<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import { TimetableService } from "../core/timetable";
  import type {
    ActionStep,
    BusTrip,
    DirectionId,
    StopSchedule,
  } from "../core/types";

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
    currentActionIdx,
    actions,
    now,
    canSkipNextStop = false,
    nextSkipStopName = "",
    isAtTerminalComplete = false,
    nextContinuousTripLabel = "",
    onselectpattern,
    onselectdirection,
    onselecttrip,
    oncontinuenexttrip,
    onadvance,
    onretreat,
    onskipstop,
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
    currentActionIdx: number;
    actions: ActionStep[];
    now: Date;
    canSkipNextStop?: boolean;
    nextSkipStopName?: string;
    isAtTerminalComplete?: boolean;
    nextContinuousTripLabel?: string;
    onselectpattern?: (patternVal: string) => void;
    onselectdirection?: (direction: DirectionId) => void;
    onselecttrip?: (tripIdx: number) => void;
    oncontinuenexttrip?: () => void;
    onadvance: () => void;
    onretreat: () => void;
    onskipstop?: () => void;
    onopennativefiles?: () => void;
    onopenbrowserfiles?: (files: FileList) => void;
  } = $props();

  // --- Derived ---

  /** プリセットにアクションステップが定義されているかどうか */
  let hasPresetActions = $derived(actions.length > 0);

  /** 現在実行中のアクションステップ */
  let currentActionStep = $derived(actions[currentActionIdx] ?? null);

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
      <h5>プリセット未読込</h5>
      <nav class="center-align top-margin">
        {#if isTauri}
          {#if onopennativefiles}
            <button type="button" class="primary" onclick={onopennativefiles}>
              <i>folder_open</i>
              <span>ファイルを開く</span>
            </button>
          {/if}
        {:else if onopenbrowserfiles}
          <FieldFileButton
            label="ファイルを開く"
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
    <!-- 上部メタバー：路線・運行パターン・上下方向・運行便 -->
    <div class="console-meta-bar">
      {#if displayRouteLabel}
        <div class="route-banner">
          <span
            class="route-color-bar"
            style:background-color={routeColor || "#106f10"}
            aria-hidden="true"
          ></span>
          <span class="chip small border route-chip">{displayRouteLabel}</span>
        </div>
      {/if}

      {#if patternOptions.length >= 2}
        <div class="meta-dropdown-wrap">
          <FieldDropdown
            value={patternSelectValue}
            ariaLabel="運行パターン"
            options={patternOptions}
            onchange={(val) => onselectpattern?.(val)}
          />
        </div>
      {/if}

      {#if directionOptions.length > 0}
        <div class="direction-switch" role="group" aria-label="運行方向切替">
          {#each directionOptions as dir (dir.id)}
            <button
              type="button"
              class={selectedDirection === dir.id
                ? "primary small dir-btn"
                : "border small dir-btn"}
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
        <span class="chip small fill trip-static-chip">
          {tripOptions[0].label}
        </span>
      {/if}
    </div>

    {#if currentTrip && currentStop}
      <div class="stop-header-row">
        <div
          class="bold fill round center-align stop-side-card stop-count-card"
        >
          <span class="stop-count-label">停留所</span>
          <span class="stop-count-value"
            >{currentStopIdx + 1} / {currentTrip.stops.length}</span
          >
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

      {#if hasPresetActions}
        <div class="step-status-row">
          {#if currentActionIdx < 0}
            <div class="amber-text bold standby-heading">運行準備中</div>
          {:else if currentActionStep}
            <span class="chip small fill step-count-chip">
              {currentActionIdx + 1} / {actions.length}
            </span>
            <span class="bold step-status-text">
              {currentActionStep.label}
            </span>
          {/if}
        </div>
      {/if}

      <div class="schedule-cards-row">
        {#if currentStop.arrival}
          <div class="fill round center-align middle-align schedule-card">
            <div class="schedule-card-inner">
              <div class="bold schedule-label">予定着</div>
              <div class="bold schedule-time">{currentStop.arrival}</div>
            </div>
          </div>
        {/if}
        {#if currentStop.departure}
          <div class="fill round center-align middle-align schedule-card">
            <div class="schedule-card-inner">
              <div class="bold schedule-label">予定発</div>
              <div class="bold schedule-time">{currentStop.departure}</div>
            </div>
          </div>
        {/if}
        <div
          class={`fill round center-align middle-align schedule-card schedule-diff-card diff-${scheduleDiff.tone}`}
        >
          <div class="schedule-card-inner">
            <div class="bold schedule-label">予定との差</div>
            <div class="bold schedule-diff-value">{scheduleDiff.label}</div>
          </div>
        </div>
      </div>

      <nav class="action-nav">
        {#if currentActionIdx < 0}
          <button
            type="button"
            class="max primary advance-btn console-action-btn"
            onclick={onadvance}
            disabled={hasPresetActions &&
              currentActionIdx >= actions.length - 1}
          >
            <i>play_arrow</i>
            <span>運行開始</span>
          </button>

          {#if hasPresetActions && onskipstop}
            <button
              type="button"
              class="border skip-stop-btn console-action-btn"
              disabled={!canSkipNextStop}
              onclick={onskipstop}
              title={canSkipNextStop
                ? `次の停留所「${nextSkipStopName}」へスキップ (Shift + →)`
                : "スキップ可能な次の停留所はありません"}
            >
              <i>skip_next</i>
              <span class="skip-btn-content">
                <span class="skip-btn-title">スキップ</span>
                {#if canSkipNextStop && nextSkipStopName}
                  <span class="skip-btn-sub">{nextSkipStopName}</span>
                {/if}
              </span>
            </button>
          {/if}
        {:else}
          <button
            type="button"
            class="border retreat-btn console-action-btn"
            onclick={onretreat}
            disabled={hasPresetActions
              ? currentActionIdx < 0
              : currentStopIdx === 0}
          >
            ◀ 前へ
          </button>

          {#if isAtTerminalComplete && nextContinuousTripLabel && oncontinuenexttrip}
            <button
              type="button"
              class="max primary advance-btn next-trip-btn console-action-btn"
              onclick={oncontinuenexttrip}
            >
              <i>autorenew</i>
              <span class="next-trip-content">
                <span class="next-trip-title">次便へ継続</span>
                <span class="next-trip-sub">{nextContinuousTripLabel}</span>
              </span>
            </button>
          {:else}
            <button
              type="button"
              class="max primary advance-btn console-action-btn"
              onclick={onadvance}
              disabled={hasPresetActions &&
                currentActionIdx >= actions.length - 1}
            >
              <span class="advance-btn-label">
                {actions[currentActionIdx + 1]?.label ?? "終点"}
              </span>
              <span class="advance-btn-arrow" aria-hidden="true">▶</span>
            </button>
          {/if}

          {#if hasPresetActions && onskipstop}
            <button
              type="button"
              class="border skip-stop-btn console-action-btn"
              disabled={!canSkipNextStop}
              onclick={onskipstop}
              title={canSkipNextStop
                ? `次の停留所「${nextSkipStopName}」へスキップ (Shift + →)`
                : "スキップ可能な次の停留所はありません"}
            >
              <i>skip_next</i>
              <span class="skip-btn-content">
                <span class="skip-btn-title">スキップ</span>
                {#if canSkipNextStop && nextSkipStopName}
                  <span class="skip-btn-sub">{nextSkipStopName}</span>
                {/if}
              </span>
            </button>
          {/if}
        {/if}
      </nav>
    {:else}
      <div class="empty-state-panel">
        <p class="empty">選択中の運行パターン・方向の運行便はありません</p>
        {#if !hasTimetable}
          <p class="small-text">
            時刻表が未設定です。エディタの「運行・ダイヤ」ワークスペースから
            .oud / .oud2 / OptDia CSV を取り込んでください。
          </p>
        {:else}
          <p class="small-text">
            上部の運行パターンまたは方向を切り替えて便を選択してください。
          </p>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .action-nav {
    align-items: stretch;
    display: flex;
    flex-wrap: wrap;
    gap: clamp(0.55rem, 1.4vmin, 1.15rem);
    inline-size: 100%;
    margin: 0;
  }

  .advance-btn {
    flex: 2 1 14rem;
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
    font-size: clamp(1.05rem, 2.5vmin, 2.1rem);
    font-weight: 700;
    margin: 0;
    min-block-size: clamp(3.5rem, 10.5vh, 6.75rem);
    padding-block: clamp(0.6rem, 1.6vh, 1.3rem);
    padding-inline: clamp(0.9rem, 2.2vw, 2rem);
  }

  .console-meta-bar {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.55rem;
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
    gap: 0.35rem;
    margin: 0;
    padding-inline: 0.7rem;
  }

  .dir-count {
    font-size: 0.78rem;
    opacity: 0.78;
  }

  .direction-switch {
    align-items: center;
    display: inline-flex;
    gap: 0.25rem;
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
    max-inline-size: min(92vw, 15rem);
    min-width: 0;
  }

  .next-trip-content {
    align-items: flex-start;
    display: flex;
    flex-direction: column;
    line-height: 1.2;
    min-width: 0;
    text-align: left;
  }

  .next-trip-sub {
    font-size: clamp(0.82rem, 1.5vmin, 1.15rem);
    font-weight: 500;
    max-inline-size: 100%;
    opacity: 0.92;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .next-trip-title {
    white-space: nowrap;
  }

  .retreat-btn {
    flex: 0.7 1 7.5rem;
    min-inline-size: clamp(6.5rem, 12vw, 11.5rem);
  }

  .route-banner {
    align-items: center;
    display: inline-flex;
    gap: 0.5rem;
    justify-content: center;
  }

  .route-chip {
    font-size: clamp(0.82rem, 1.5vmin, 1.05rem);
    font-weight: 600;
    margin: 0;
  }

  .route-color-bar {
    block-size: 1rem;
    border-radius: 9999px;
    flex-shrink: 0;
    inline-size: 0.38rem;
  }

  .schedule-card {
    box-sizing: border-box;
    display: flex;
    flex: 1 1 11rem;
    margin: 0;
    min-block-size: clamp(4.8rem, 14vh, 11.5rem);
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
    font-size: clamp(1.5rem, 4.1vmin, 3.35rem);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
    white-space: nowrap;
  }

  .schedule-label {
    font-size: clamp(0.9rem, 1.9vmin, 1.45rem);
    opacity: 0.82;
  }

  .schedule-time {
    font-size: clamp(1.75rem, 4.8vmin, 4rem);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }

  .skip-btn-content {
    align-items: flex-start;
    display: flex;
    flex-direction: column;
    line-height: 1.15;
    min-width: 0;
    text-align: left;
  }

  .skip-btn-sub {
    font-size: clamp(0.72rem, 1.25vmin, 0.95rem);
    font-weight: 500;
    max-inline-size: 11rem;
    opacity: 0.8;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .skip-btn-title {
    white-space: nowrap;
  }

  .skip-stop-btn {
    flex: 1 1 10rem;
    min-inline-size: clamp(8.5rem, 16vw, 15rem);
    min-width: 0;
  }

  .standby-heading {
    font-size: clamp(1.2rem, 2.9vmin, 2.2rem);
    line-height: 1.25;
  }

  .step-count-chip {
    font-size: clamp(0.85rem, 1.6vmin, 1.15rem);
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    margin: 0;
  }

  .step-status-row {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.55rem;
    justify-content: center;
  }

  .step-status-text {
    font-size: clamp(1rem, 2.2vmin, 1.75rem);
    line-height: 1.35;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .stop-clock-card {
    font-size: clamp(1.35rem, 3.5vmin, 3rem);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }

  .stop-count-card {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    justify-content: center;
  }

  .stop-count-label {
    font-size: clamp(0.82rem, 1.6vmin, 1.15rem);
    opacity: 0.8;
  }

  .stop-count-value {
    font-size: clamp(1.15rem, 2.5vmin, 2rem);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }

  .stop-header-row {
    align-items: stretch;
    display: grid;
    gap: clamp(0.75rem, 1.8vmin, 1.4rem);
    grid-template-columns:
      minmax(7.5rem, clamp(9.5rem, 16vw, 15rem))
      minmax(12rem, 1fr)
      minmax(8rem, clamp(10.5rem, 18vw, 18rem));
  }

  .stop-name-heading {
    align-self: center;
    font-size: clamp(1.7rem, 5vmin, 4.2rem);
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
    max-inline-size: min(92vw, 24rem);
    min-width: 0;
  }

  .trip-static-chip {
    font-size: clamp(0.82rem, 1.5vmin, 1.05rem);
    font-weight: 600;
    margin: 0;
  }

  @media (max-width: 780px) {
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

    .retreat-btn,
    .skip-stop-btn {
      flex: 1 1 8rem;
    }
  }
</style>
