<script lang="ts">
  // --- Imports ---

  import type { ActionStep, BusTrip, StopSchedule } from "../core/types";

  // --- Props ---

  let {
    isLoading = false,
    hasLoadedPresets,
    currentTrip,
    currentStop,
    currentStopIdx,
    currentActionIdx,
    actions,
    now,
    onadvance,
    onretreat,
  }: {
    isLoading?: boolean;
    hasLoadedPresets: boolean;
    currentTrip: BusTrip | null;
    currentStop: StopSchedule | null;
    currentStopIdx: number;
    currentActionIdx: number;
    actions: ActionStep[];
    now: Date;
    onadvance: () => void;
    onretreat: () => void;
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
        タイトルバーの「ファイル → 追加読込
        (.mchrn)」から運行プリセットファイルを選択してください。
      </p>
    </div>
  {:else if currentTrip && currentStop}
    <div class="row center-align stop-header-row">
      <div
        class="small-width bold padding fill round center-align large-text stop-side-card"
      >
        停留所 <br />({currentStopIdx + 1} / {currentTrip.stops.length})
      </div>
      <h1 class="max bold center-align stop-name-heading">
        {currentStop.name}
      </h1>
      <h3
        class="small-width bold padding fill round center-align stop-side-card"
      >
        {now.toLocaleTimeString("ja-JP", { hour12: false })}
      </h3>
    </div>

    {#if hasPresetActions}
      {#if currentActionIdx < 0}
        <div class="row center-align padding">
          <h3 class="amber-text">運行準備中</h3>
        </div>
      {:else if currentActionStep}
        <span class="large-text step-status-text">
          ステップ ({currentActionIdx + 1} / {actions.length}):
          <b>{currentActionStep.label}</b>
        </span>
      {/if}
    {/if}

    <div class="row center-align">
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
    <p class="empty">本日の運行便はありません</p>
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

  .step-status-text {
    display: block;
    min-width: 0;
    overflow-wrap: anywhere;
    padding-inline: 0.5rem;
  }

  .stop-header-row {
    align-items: center;
    gap: 0.75rem;
  }

  .stop-name-heading {
    font-size: clamp(1.35rem, 3.2vw, 2.5rem);
    line-height: 1.25;
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .stop-side-card {
    flex-shrink: 0;
  }
</style>
