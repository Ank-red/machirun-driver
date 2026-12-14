<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import type { ActionStep, BusTrip, StopSchedule } from "../core/types";

  // --- Props ---

  let {
    isLoading = false,
    isTauri = true,
    hasLoadedPresets,
    hasTimetable = true,
    presetName = "",
    routeName = "",
    routeColor = "",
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
    onselecttrip,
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
    onselecttrip?: (tripIdx: number) => void;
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
</script>

<!-- 車載器メイン運行画面 -->
<article class="border round center-align driver-console-card">
  {#if isLoading}
    <div class="empty-state-panel center-align">
      <progress class="circle large"></progress>
      <h6 class="top-margin">プリセットファイルを読み込み中...</h6>
    </div>
  {:else if !hasLoadedPresets}
    <div class="empty-state-panel">
      <h5>.mchrn プリセットファイルが読み込まれていません</h5>
      <p class="small-text">
        {#if isTauri}
          タイトルバーの「ファイル → 追加読込
          (.mchrn)」または下のボタンから運行プリセットファイルを選択してください。
        {:else}
          ブラウザプレビューモードで動作中です。下のボタンから運行プリセットファイル（.mchrn）を選択するか、上部の「エディタ」タブから新規作成してください。
        {/if}
      </p>
      <nav class="center-align top-margin">
        {#if isTauri}
          {#if onopennativefiles}
            <button type="button" class="primary" onclick={onopennativefiles}>
              <i>folder_open</i>
              <span>追加読込 (.mchrn)</span>
            </button>
          {/if}
        {:else if onopenbrowserfiles}
          <FieldFileButton
            label="追加読込 (.mchrn)"
            icon="upload_file"
            accept=".mchrn,.zip"
            multiple={true}
            variant="primary"
            onselect={onopenbrowserfiles}
          />
        {/if}
      </nav>
    </div>
  {:else if currentTrip && currentStop}
    {#if displayRouteLabel || tripOptions.length > 0}
      <div class="console-meta-bar">
        {#if displayRouteLabel}
          <div class="route-banner">
            <span
              class="route-color-bar"
              style:background-color={routeColor || "#106f10"}
              aria-hidden="true"
            ></span>
            <span class="chip small border route-chip">{displayRouteLabel}</span
            >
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
    {/if}

    <div class="stop-header-row">
      <div class="bold fill round center-align stop-side-card stop-count-card">
        <span class="stop-count-label">停留所</span>
        <span class="stop-count-value"
          >{currentStopIdx + 1} / {currentTrip.stops.length}</span
        >
      </div>
      <h1 class="bold center-align stop-name-heading">
        {currentStop.name}
      </h1>
      <div class="bold fill round center-align stop-side-card stop-clock-card">
        {now.toLocaleTimeString("ja-JP", { hour12: false })}
      </div>
    </div>

    {#if hasPresetActions}
      <div class="sub-action-bar">
        <div class="step-info-cell">
          {#if currentActionIdx < 0}
            <div class="amber-text bold standby-heading">運行準備中</div>
          {:else if currentActionStep}
            <span class="step-status-text">
              ステップ ({currentActionIdx + 1} / {actions.length}):
              <b>{currentActionStep.label}</b>
            </span>
          {/if}
        </div>

        {#if onskipstop}
          <button
            type="button"
            class="border skip-stop-btn"
            disabled={!canSkipNextStop}
            onclick={onskipstop}
            title={canSkipNextStop
              ? `次の停留所「${nextSkipStopName}」の先頭へ移動し、その停留所の音声を再生します`
              : "スキップ可能な次の停留所はありません"}
          >
            <i>skip_next</i>
            <span class="skip-stop-label">
              停留所スキップ{canSkipNextStop && nextSkipStopName
                ? `（${nextSkipStopName}）`
                : ""}
            </span>
          </button>
        {/if}
      </div>
    {/if}

    <div class="schedule-cards-row">
      {#if currentStop.arrival}
        <article class="fill round center-align middle-align schedule-card">
          <div class="schedule-card-inner">
            <div class="bold schedule-label">予定着</div>
            <div class="bold schedule-time">{currentStop.arrival}</div>
          </div>
        </article>
      {/if}
      {#if currentStop.departure}
        <article class="fill round center-align middle-align schedule-card">
          <div class="schedule-card-inner">
            <div class="bold schedule-label">予定発</div>
            <div class="bold schedule-time">{currentStop.departure}</div>
          </div>
        </article>
      {/if}
    </div>

    <nav class="action-nav">
      {#if currentActionIdx < 0}
        <button
          type="button"
          class="max primary advance-btn console-action-btn"
          onclick={onadvance}
          disabled={hasPresetActions && currentActionIdx >= actions.length - 1}
        >
          <i>play_arrow</i>
          <span>運行開始</span>
        </button>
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

        <button
          type="button"
          class="max primary advance-btn console-action-btn"
          onclick={onadvance}
          disabled={hasPresetActions && currentActionIdx >= actions.length - 1}
        >
          <span class="advance-btn-label">
            {actions[currentActionIdx + 1]?.label ?? "終点"}
          </span>
          <span class="advance-btn-arrow" aria-hidden="true">▶</span>
        </button>
      {/if}
    </nav>
  {:else}
    <div class="empty-state-panel">
      <p class="empty">本日の運行便はありません</p>
      {#if !hasTimetable}
        <p class="small-text">
          時刻表（timetable.csv）が未設定です。「エディタ → 詳細設定」から CSV
          を追加してください。
        </p>
      {/if}
    </div>
  {/if}
</article>

<style>
  .action-nav {
    display: flex;
    flex-wrap: wrap;
    gap: clamp(0.55rem, 1.4vmin, 1.15rem);
    inline-size: 100%;
    margin: 0;
  }

  .advance-btn {
    flex: 1 1 14rem;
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
    font-size: clamp(1.1rem, 2.7vmin, 2.25rem);
    font-weight: 700;
    margin: 0;
    min-block-size: clamp(3.5rem, 11vh, 7.25rem);
    padding-block: clamp(0.65rem, 1.8vh, 1.4rem);
    padding-inline: clamp(1rem, 2.6vw, 2.4rem);
  }

  .console-meta-bar {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    justify-content: center;
  }

  .driver-console-card {
    box-sizing: border-box;
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: clamp(0.75rem, 2vh, 1.65rem);
    inline-size: 100%;
    justify-content: space-between;
    margin: 0;
    padding: clamp(0.9rem, 2.4vmin, 2.25rem);
  }

  .empty-state-panel {
    align-items: center;
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    justify-content: center;
    padding: clamp(1.5rem, 4vmin, 3rem);
  }

  .retreat-btn {
    flex: 0 0 auto;
    min-inline-size: clamp(6.5rem, 14vw, 13rem);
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
    flex: 1 1 14rem;
    margin: 0;
    min-block-size: clamp(5.2rem, 16vh, 13rem);
    padding: clamp(0.85rem, 2.2vmin, 1.85rem);
  }

  .schedule-card-inner {
    display: flex;
    flex-direction: column;
    gap: clamp(0.2rem, 0.8vh, 0.55rem);
  }

  .schedule-cards-row {
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    gap: clamp(0.75rem, 1.8vmin, 1.4rem);
    inline-size: 100%;
  }

  .schedule-label {
    font-size: clamp(0.95rem, 2.1vmin, 1.65rem);
    opacity: 0.82;
  }

  .schedule-time {
    font-size: clamp(1.85rem, 5.2vmin, 4.35rem);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }

  .skip-stop-btn {
    flex-shrink: 1;
    font-size: clamp(0.88rem, 1.6vmin, 1.15rem);
    margin: 0;
    max-inline-size: 100%;
    min-block-size: clamp(2.4rem, 4.8vh, 3.3rem);
    min-width: 0;
    padding-inline: clamp(0.85rem, 1.6vw, 1.35rem);
  }

  .skip-stop-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .standby-heading {
    font-size: clamp(1.25rem, 3.1vmin, 2.35rem);
    line-height: 1.25;
  }

  .step-info-cell {
    flex: 1 1 16rem;
    min-width: 0;
  }

  .step-status-text {
    display: block;
    font-size: clamp(1.02rem, 2.3vmin, 1.85rem);
    line-height: 1.35;
    min-width: 0;
    overflow-wrap: anywhere;
    padding-inline: 0.5rem;
  }

  .stop-clock-card {
    font-size: clamp(1.35rem, 3.6vmin, 3.1rem);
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
    font-size: clamp(0.82rem, 1.6vmin, 1.2rem);
    opacity: 0.8;
  }

  .stop-count-value {
    font-size: clamp(1.15rem, 2.6vmin, 2.1rem);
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
    font-size: clamp(1.7rem, 5.2vmin, 4.4rem);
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

  .sub-action-bar {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    justify-content: center;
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

    .retreat-btn {
      flex: 1 1 7rem;
    }
  }
</style>
