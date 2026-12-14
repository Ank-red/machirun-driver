<script lang="ts">
  // --- Imports ---

  import FieldFileButton from "../components/FieldFileButton.svelte";
  import type { ActionStep, BusTrip, StopSchedule } from "../core/types";

  // --- Props ---

  let {
    isLoading = false,
    isTauri = true,
    hasLoadedPresets,
    hasTimetable = true,
    routeName = "",
    routeColor = "",
    currentTrip,
    currentStop,
    currentStopIdx,
    currentActionIdx,
    actions,
    now,
    canSkipNextStop = false,
    nextSkipStopName = "",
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
    routeName?: string;
    routeColor?: string;
    currentTrip: BusTrip | null;
    currentStop: StopSchedule | null;
    currentStopIdx: number;
    currentActionIdx: number;
    actions: ActionStep[];
    now: Date;
    canSkipNextStop?: boolean;
    nextSkipStopName?: string;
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
</script>

<!-- 車載器メイン運行画面 -->
<article class="border round center-align">
  {#if isLoading}
    <div class="large-padding center-align">
      <progress class="circle large"></progress>
      <h6 class="top-margin">プリセットファイルを読み込み中...</h6>
    </div>
  {:else if !hasLoadedPresets}
    <div class="padding">
      <h5>.mchrn プリセットファイルが読み込まれていません</h5>
      <p class="small-text">
        {#if isTauri}
          タイトルバーの「ファイル → 追加読込
          (.mchrn)」または下のボタンから運行プリセットファイルを選択してください。
        {:else}
          ブラウザプレビューモードで動作中です。下のボタンから運行プリセットファイル（.mchrn）を選択するか、表示切替の「編集モード」で新規作成してください。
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
    {#if routeName.trim()}
      <div class="route-banner">
        <span
          class="route-color-bar"
          style:background-color={routeColor || "#106f10"}
          aria-hidden="true"
        ></span>
        <span class="chip small border route-chip">{routeName}</span>
      </div>
    {/if}

    <div class="stop-header-row">
      <div
        class="bold padding fill round center-align large-text stop-side-card stop-count-card"
      >
        停留所 <br />({currentStopIdx + 1} / {currentTrip.stops.length})
      </div>
      <h1 class="bold center-align stop-name-heading">
        {currentStop.name}
      </h1>
      <h3
        class="bold padding fill round center-align stop-side-card stop-clock-card"
      >
        {now.toLocaleTimeString("ja-JP", { hour12: false })}
      </h3>
    </div>

    {#if hasPresetActions}
      <div class="sub-action-bar">
        <div class="step-info-cell">
          {#if currentActionIdx < 0}
            <h3 class="amber-text no-margin">運行準備中</h3>
          {:else if currentActionStep}
            <span class="large-text step-status-text">
              ステップ ({currentActionIdx + 1} / {actions.length}):
              <b>{currentActionStep.label}</b>
            </span>
          {/if}
        </div>

        {#if onskipstop}
          <button
            type="button"
            class="border small skip-stop-btn"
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

    <div class="row center-align schedule-cards-row">
      {#if currentStop.arrival}
        <article class="max small fill center-align middle-align">
          <div>
            <h2 class="bold">予定着</h2>
            <h2 class="bold">{currentStop.arrival}</h2>
          </div>
        </article>
      {/if}
      {#if currentStop.departure}
        <article class="max small fill center-align middle-align">
          <div>
            <h2 class="bold">予定発</h2>
            <h2 class="bold">{currentStop.departure}</h2>
          </div>
        </article>
      {/if}
    </div>

    <nav class="action-nav">
      {#if currentActionIdx < 0}
        <button
          type="button"
          class="max extra large-text advance-btn"
          onclick={onadvance}
          disabled={hasPresetActions && currentActionIdx >= actions.length - 1}
        >
          運行開始
        </button>
      {:else}
        <button
          type="button"
          class="extra retreat-btn"
          onclick={onretreat}
          disabled={hasPresetActions
            ? currentActionIdx < 0
            : currentStopIdx === 0}
        >
          ◀ 前へ
        </button>

        <button
          type="button"
          class="max extra large-text advance-btn"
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
    <div class="padding">
      <p class="empty">本日の運行便はありません</p>
      {#if !hasTimetable}
        <p class="small-text">
          時刻表（timetable.csv）が未設定です。「編集モード → 時刻表設定」から
          CSV を追加してください。
        </p>
      {/if}
    </div>
  {/if}
</article>

<style>
  .action-nav {
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .advance-btn {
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

  .retreat-btn {
    flex-shrink: 0;
  }

  .route-banner {
    align-items: center;
    display: flex;
    gap: 0.5rem;
    justify-content: center;
    margin-bottom: 0.55rem;
  }

  .route-chip {
    font-weight: 600;
    margin: 0;
  }

  .route-color-bar {
    block-size: 0.9rem;
    border-radius: 9999px;
    flex-shrink: 0;
    inline-size: 0.35rem;
  }

  .skip-stop-btn {
    flex-shrink: 1;
    margin: 0;
    max-inline-size: 100%;
    min-width: 0;
  }

  .skip-stop-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .step-info-cell {
    flex: 1 1 16rem;
    min-width: 0;
  }

  .step-status-text {
    display: block;
    min-width: 0;
    overflow-wrap: anywhere;
    padding-inline: 0.5rem;
  }

  .sub-action-bar {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.65rem;
    justify-content: center;
    margin-block: 0.65rem;
  }

  .schedule-cards-row {
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .stop-header-row {
    align-items: center;
    display: grid;
    gap: 0.75rem;
    grid-template-columns: minmax(7.5rem, 10rem) minmax(12rem, 1fr) minmax(
        7.5rem,
        max-content
      );
  }

  .stop-name-heading {
    font-size: clamp(1.35rem, 3.2vw, 2.5rem);
    line-height: 1.25;
    margin: 0;
    min-width: 0;
    overflow-wrap: break-word;
    word-break: keep-all;
  }

  .stop-side-card {
    margin: 0;
    min-width: 0;
    white-space: nowrap;
  }

  .stop-clock-card {
    font-size: clamp(1.25rem, 2.6vw, 2rem);
    font-variant-numeric: tabular-nums;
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
  }
</style>
