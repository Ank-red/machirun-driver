<script lang="ts">
  // --- Imports ---

  import type { PositionSnapshot } from "@ankred/toolkit-machirun";
  import type { SegmentedItem } from "aquarim";
  import {
    Button,
    Chip,
    FileTrigger,
    Icon,
    Progress,
    SegmentedButton,
    Select,
  } from "aquarim/svelte";
  import DriverNavMapPane from "../components/DriverNavMapPane.svelte";
  import PresetSwitcherMenu from "../components/PresetSwitcherMenu.svelte";
  import type { DriverRouteGuideSnapshot } from "../core/driverRouteGuide.ts";
  import { resolveDoorToggleAction } from "../core/driverStepEngine.ts";
  import type { PresetSwitcherOption } from "../core/driverViewModels.ts";
  import { readStorageBoolean, writeStorageBoolean } from "../core/platform.ts";
  import type { RouteMapPreviewData } from "../core/routeMapPreview.ts";
  import { TimetableService } from "../core/timetable.ts";
  import type { BusTrip, DirectionId, StopSchedule } from "../core/types.ts";
  import type { DriverControlState } from "../core/typesRuntime.ts";

  // --- Constants ---

  const NAV_MAP_OPEN_STORAGE_KEY = "machirun_driver_nav_pane_open";

  // --- Props ---

  let {
    isLoading = false,
    isTauri = true,
    hasLoadedPresets,
    hasTimetable = true,
    activePresetId = "",
    hasActiveDiskFile = false,
    isDirty = false,
    presetName = "",
    routeName = "",
    presetOptions = [],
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
    routeGuide,
    routeMapPreview = null,
    currentPose = null,
    onselectpreset,
    onselectpattern,
    onselectdirection,
    onselecttrip,
    ondooropen,
    ondoorclose,
    onprevstop,
    onprimarynext,
    onopennativefiles,
    onopenbrowserfiles,
    oncreatenew,
    ontrashactive,
  }: {
    isLoading?: boolean;
    isTauri?: boolean;
    hasLoadedPresets: boolean;
    hasTimetable?: boolean;
    activePresetId?: string;
    hasActiveDiskFile?: boolean;
    isDirty?: boolean;
    presetName?: string;
    routeName?: string;
    presetOptions?: readonly PresetSwitcherOption[];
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
    routeGuide: DriverRouteGuideSnapshot;
    routeMapPreview?: RouteMapPreviewData | null;
    currentPose?: PositionSnapshot | null;
    onselectpreset?: (presetId: string) => void;
    onselectpattern?: (patternVal: string) => void;
    onselectdirection?: (direction: DirectionId) => void;
    onselecttrip?: (tripIdx: number) => void;
    ondooropen: () => void;
    ondoorclose: () => void;
    onprevstop: () => void;
    onprimarynext: () => void;
    onopennativefiles?: () => void;
    onopenbrowserfiles?: (files: ArrayLike<File>) => void;
    oncreatenew?: () => void;
    ontrashactive?: () => void;
  } = $props();

  // --- State & Derived ---

  let navMapOpen = $state(readStorageBoolean(NAV_MAP_OPEN_STORAGE_KEY, false));

  /** 表示用の路線・プリセットラベル */
  const displayRouteLabel = $derived(routeName.trim() || presetName.trim());

  /** 相互排他の単一扉開閉トグル仕様 */
  const doorToggle = $derived(resolveDoorToggleAction(controlState));

  /** 方向切替 SegmentedButton 用アイテム配列 */
  const directionSegmentItems = $derived<readonly SegmentedItem[]>(
    directionOptions.map((dir) => ({
      value: dir.id,
      label: dir.label,
      badge: dir.tripCount,
    })),
  );

  /** VR オーバーレイと同一基準で算出した予定時刻との差（遅延・早着） */
  const scheduleDiff = $derived(
    TimetableService.computeScheduleDiff(
      now,
      currentStop?.arrival,
      currentStop?.departure,
    ),
  );

  /** 現在の運行ステータスバッジのトーン */
  const statusTone = $derived.by(() => {
    if (controlState.statusBadgeLabel === "待機中") return "warning";
    if (controlState.isDoorOpen) return "primary";
    return "secondary";
  });

  function toggleNavMapPane(): void {
    navMapOpen = !navMapOpen;
    writeStorageBoolean(NAV_MAP_OPEN_STORAGE_KEY, navMapOpen);
  }
</script>

<!-- 車載器メイン運行画面 -->
<section class="driver-console" aria-label="車載器">
  {#if isLoading}
    <article class="empty-state-panel">
      <Progress
        variant="ring"
        size="2.75rem"
        ariaLabel="プリセット読み込み中"
      />
      <h1 class="empty-heading">読み込み中...</h1>
    </article>
  {:else if !hasLoadedPresets}
    <article class="empty-state-panel">
      <div class="empty-hero-icon" aria-hidden="true">
        <Icon name="directions_bus" size="2.25rem" />
      </div>
      <h1 class="empty-heading">路線プリセットが読み込まれていません</h1>
      <p class="aq-muted empty-desc">
        <code>.mchrn</code> ファイルを開いて運行を開始するか、新規プリセットを作成してください。
      </p>
      <nav class="aq-cluster empty-nav" aria-label="ファイル読込操作">
        {#if isTauri}
          {#if onopennativefiles}
            <Button
              variant="filled"
              size="lg"
              icon="folder_open"
              onClick={onopennativefiles}
            >
              プリセットを開く
            </Button>
          {/if}
        {:else if onopenbrowserfiles}
          <FileTrigger
            buttonLabel="プリセットを開く"
            icon="upload_file"
            accept=".mchrn,.zip"
            multiple
            variant="filled"
            onFiles={(files) => onopenbrowserfiles(files)}
          />
        {/if}
        {#if oncreatenew}
          <Button variant="outlined" size="lg" icon="add" onClick={oncreatenew}>
            新規作成
          </Button>
        {/if}
      </nav>
    </article>
  {:else}
    <!-- 上部メタバー（エディタ画面と統一した枠付き左右配置） -->
    <header class="console-meta-bar">
      <div class="console-meta-start">
        {#if patternOptions.length >= 2}
          <div class="meta-select-wrap">
            <Select
              value={patternSelectValue}
              ariaLabel="ダイヤパターン"
              options={patternOptions}
              onChange={(val) => onselectpattern?.(String(val))}
            />
          </div>
        {/if}

        {#if directionSegmentItems.length >= 2}
          <SegmentedButton
            value={selectedDirection}
            options={directionSegmentItems}
            size="sm"
            ariaLabel="方向切替"
            onChange={(val) => onselectdirection?.(val as DirectionId)}
          />
        {/if}

        {#if tripOptions.length >= 2}
          <div class="trip-select-wrap">
            <Select
              value={selectedTripIdx}
              ariaLabel="運行便"
              options={tripOptions}
              searchable={tripOptions.length >= 8}
              searchPlaceholder="便番号・行先で検索..."
              onChange={(idx) => onselecttrip?.(Number(idx))}
            />
          </div>
        {:else if tripOptions.length === 1 && tripOptions[0]}
          <Chip
            label={tripOptions[0].label}
            icon="directions_bus"
            tone="secondary"
          />
        {/if}
      </div>

      <div class="console-meta-end">
        {#if !navMapOpen && routeGuide.mapCaption}
          <Chip
            label={routeGuide.mapCaption}
            icon="navigation"
            tone="secondary"
          />
        {/if}

        <Button
          variant={navMapOpen ? "tonal" : "outlined"}
          size="md"
          icon="map"
          pressed={navMapOpen}
          ariaLabel={navMapOpen
            ? "ナビマップを閉じる"
            : "ナビマップを横ペインで開く"}
          title={navMapOpen
            ? "ナビマップを閉じる"
            : "ナビマップを横ペインで表示"}
          onClick={toggleNavMapPane}
        >
          ナビ
        </Button>

        <PresetSwitcherMenu
          {activePresetId}
          activeLabel={displayRouteLabel}
          hasDiskFile={hasActiveDiskFile}
          {isDirty}
          {isTauri}
          options={presetOptions}
          {onselectpreset}
          {onopennativefiles}
          onopenbrowserfiles={onopenbrowserfiles
            ? (files) => onopenbrowserfiles(files)
            : undefined}
          {oncreatenew}
          {ontrashactive}
        />
      </div>
    </header>

    {#if currentTrip && currentStop}
      <div class={["console-body", navMapOpen && "has-map-pane"]}>
        <article class="stop-console-panel">
          <!-- 上段：停留所進捗・現在停留所名＋状態バッジ・デジタル時計 -->
          <header class="stop-header-row">
            <div class="stop-side-card stop-count-card" aria-label="停留所進捗">
              <span class="side-caption">停留所</span>
              <span class="side-value mono-num">
                {currentStopIdx + 1}
                <span class="side-sep">/</span>
                {currentTrip.stops.length}
              </span>
            </div>

            <div class="stop-title-center">
              {#if controlState.statusBadgeLabel}
                <div class="status-chip-row">
                  <Chip
                    label={controlState.statusBadgeLabel}
                    tone={statusTone}
                  />
                </div>
              {/if}
              <h1 class="stop-name-heading">
                {currentStop.name.trim() || `停留所 #${currentStopIdx + 1}`}
              </h1>
            </div>

            <div class="stop-side-card stop-clock-card">
              <span class="side-caption">現在時刻</span>
              <time class="side-value mono-num" aria-label="現在時刻">
                {now.toLocaleTimeString("ja-JP", { hour12: false })}
              </time>
            </div>
          </header>

          <!-- 中段：予定時刻（着・発）および予定差メーター -->
          <section class="schedule-cards-row" aria-label="予定時刻と差分">
            {#if currentStop.arrival}
              <div class="schedule-card">
                <span class="schedule-label">着時刻</span>
                <span class="schedule-time mono-num">
                  {currentStop.arrival}
                </span>
              </div>
            {/if}
            {#if currentStop.departure}
              <div class="schedule-card">
                <span class="schedule-label">発時刻</span>
                <span class="schedule-time mono-num">
                  {currentStop.departure}
                </span>
              </div>
            {/if}
            <div
              class="schedule-card schedule-diff-card"
              data-diff={scheduleDiff.tone}
            >
              <span class="schedule-label">予定差</span>
              <span class="schedule-diff-value mono-num">
                {scheduleDiff.label}
              </span>
            </div>
          </section>

          <!-- 下段：大型運行アクションバー -->
          <nav class="action-nav" aria-label="運行操作">
            <button
              type="button"
              class="console-btn is-prev"
              disabled={!canPrevStop}
              onclick={onprevstop}
              title="1 つ前の停留所へ戻り、案内音声を再再生します"
            >
              <Icon name="skip_previous" size="1.3em" />
              <span class="aq-truncate">{prevStopLabel}</span>
            </button>

            {#if controlState.doorOperationEnabled}
              <button
                type="button"
                class={[
                  "console-btn is-door",
                  doorToggle.action === "close"
                    ? "is-door-close"
                    : "is-door-open",
                ]}
                aria-pressed={doorToggle.isOpen}
                disabled={!doorToggle.enabled}
                onclick={() =>
                  doorToggle.action === "open" ? ondooropen() : ondoorclose()}
              >
                <Icon name={doorToggle.icon} size="1.25em" />
                <span class="aq-truncate">{doorToggle.label}</span>
              </button>
            {/if}

            <button
              type="button"
              class="console-btn is-advance"
              disabled={!controlState.canPrimaryNext}
              onclick={onprimarynext}
            >
              <span class="aq-truncate">{controlState.nextButtonLabel}</span>
              {#if controlState.canPrimaryNext}
                <Icon name="play_arrow" size="1.25em" />
              {/if}
            </button>
          </nav>
        </article>

        {#if navMapOpen}
          <DriverNavMapPane
            {routeGuide}
            {routeMapPreview}
            {currentPose}
            onclose={toggleNavMapPane}
          />
        {/if}
      </div>
    {:else}
      <article class="empty-state-panel">
        <h1 class="empty-heading">運行便がありません</h1>
        <p class="aq-muted empty-desc">
          {#if !hasTimetable}
            エディタの「運行」からダイヤを読み込んでください。
          {:else}
            上のダイヤパターンや方向を切り替えてください。
          {/if}
        </p>
      </article>
    {/if}
  {/if}
</section>

<style>
  .action-nav {
    display: flex;
    flex: 0.85 0 auto;
    flex-wrap: wrap;
    align-items: stretch;
    gap: clamp(0.6rem, 1.5vmin, 1.1rem);
    inline-size: 100%;
  }

  .console-body {
    display: flex;
    flex: 1 1 auto;
    align-items: stretch;
    gap: clamp(0.65rem, 1.5vmin, 1.1rem);
    min-inline-size: 0;
    min-block-size: 0;
  }

  .console-btn {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.55rem;
    min-inline-size: 0;
    min-block-size: clamp(3.65rem, 10.5vh, 6.75rem);
    margin: 0;
    padding-block: clamp(0.6rem, 1.4vh, 1.25rem);
    padding-inline: clamp(1rem, 2.2vw, 1.85rem);
    font-size: clamp(1.05rem, 2.4vmin, 2rem);
    font-weight: 700;
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-lg);
    transition:
      background-color var(--aq-duration-fast) var(--aq-ease-effect),
      border-color var(--aq-duration-fast) var(--aq-ease-effect),
      transform var(--aq-duration-fast) var(--aq-ease-spatial);
    cursor: pointer;
  }

  .console-btn:active:not(:disabled) {
    transform: scale(0.985);
  }

  .console-btn:disabled {
    opacity: 0.36;
    cursor: not-allowed;
  }

  .console-btn.is-prev {
    flex: 1 1 10rem;
    color: var(--on-surface);
    background-color: var(--surface-container-high);
  }

  .console-btn.is-door {
    flex: 1.15 1 10.5rem;
  }

  .console-btn.is-door-open {
    color: var(--on-secondary-container);
    background-color: var(--secondary-container);
    border-color: color-mix(in oklab, var(--secondary) 45%, transparent);
  }

  .console-btn.is-door-close {
    color: var(--on-tertiary-container);
    background-color: var(--tertiary-container);
    border-color: color-mix(in oklab, var(--tertiary) 50%, transparent);
  }

  .console-btn.is-advance {
    flex: 2.2 1 13rem;
    color: var(--on-primary);
    background-color: var(--primary);
    border-color: transparent;
    box-shadow: var(--aq-shadow-1);
  }

  @media (hover: hover) {
    .console-btn.is-prev:hover:not(:disabled) {
      background-color: var(--surface-container-highest);
    }

    .console-btn.is-door-open:hover:not(:disabled) {
      background-color: color-mix(
        in oklab,
        var(--secondary-container) 88%,
        var(--on-secondary-container)
      );
    }

    .console-btn.is-door-close:hover:not(:disabled) {
      background-color: color-mix(
        in oklab,
        var(--tertiary-container) 88%,
        var(--on-tertiary-container)
      );
    }

    .console-btn.is-advance:hover:not(:disabled) {
      background-color: color-mix(
        in oklab,
        var(--primary) 90%,
        var(--on-primary)
      );
    }
  }

  .console-meta-bar {
    display: flex;
    flex-shrink: 0;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--aq-space-2);
    padding: var(--aq-space-2) var(--aq-space-3);
    background-color: var(--surface-container);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-lg);
  }

  .console-meta-end {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--aq-space-2);
    min-inline-size: 0;
    margin-inline-start: auto;
  }

  .console-meta-start {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--aq-space-2);
    min-inline-size: 0;
  }

  .driver-console {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: clamp(0.65rem, 1.5vh, 1.1rem);
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 0;
    padding: var(--aq-space-3) var(--aq-space-4) var(--aq-space-4);
    overflow-x: clip;
    overflow-y: auto;
    overscroll-behavior-y: contain;
  }

  .empty-desc {
    max-inline-size: 30rem;
    margin: 0;
    font-size: 0.92rem;
    text-align: center;
  }

  .empty-heading {
    margin: 0;
    font-size: clamp(1.2rem, 2.5vmin, 1.5rem);
    font-weight: 700;
    line-height: 1.35;
    text-align: center;
  }

  .empty-hero-icon {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    inline-size: 4rem;
    block-size: 4rem;
    color: var(--on-primary-container);
    background-color: var(--primary-container);
    border-radius: var(--aq-radius-xl);
  }

  .empty-nav {
    justify-content: center;
    margin-block-start: var(--aq-space-2);
  }

  .empty-state-panel {
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: var(--aq-space-3);
    padding: clamp(1.75rem, 4vmin, 3.25rem);
    background-color: var(--surface-container);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-xl);
  }

  .meta-select-wrap {
    min-inline-size: 0;
    max-inline-size: min(92vw, 15rem);
  }

  .schedule-card {
    display: flex;
    flex: 1 1 10.5rem;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: clamp(0.15rem, 0.5vh, 0.4rem);
    min-block-size: clamp(4.5rem, 12.5vh, 10.5rem);
    padding: clamp(0.75rem, 1.8vmin, 1.45rem);
    background-color: var(--surface-container-high);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-lg);
  }

  .schedule-cards-row {
    display: flex;
    flex: 1.15 0 auto;
    flex-wrap: wrap;
    align-items: stretch;
    gap: clamp(0.6rem, 1.5vmin, 1.1rem);
    inline-size: 100%;
  }

  .schedule-diff-card[data-diff="danger"] {
    background-color: color-mix(
      in oklab,
      var(--error-container) 55%,
      var(--surface-container-high)
    );
    border-color: var(--error);
  }

  .schedule-diff-card[data-diff="danger"] .schedule-diff-value {
    color: var(--error);
  }

  .schedule-diff-card[data-diff="warning"] {
    background-color: color-mix(
      in oklab,
      var(--warning-container) 55%,
      var(--surface-container-high)
    );
    border-color: var(--warning);
  }

  .schedule-diff-card[data-diff="warning"] .schedule-diff-value {
    color: var(--warning);
  }

  .schedule-diff-card[data-diff="success"] {
    background-color: color-mix(
      in oklab,
      var(--success-container) 45%,
      var(--surface-container-high)
    );
    border-color: var(--success);
  }

  .schedule-diff-card[data-diff="success"] .schedule-diff-value {
    color: var(--success);
  }

  .schedule-diff-card[data-diff="info"] {
    background-color: color-mix(
      in oklab,
      var(--info-container) 45%,
      var(--surface-container-high)
    );
    border-color: var(--info);
  }

  .schedule-diff-card[data-diff="info"] .schedule-diff-value {
    color: var(--info);
  }

  .schedule-diff-value {
    font-size: clamp(1.45rem, 3.8vmin, 3.75rem);
    font-weight: 700;
    line-height: 1.15;
    white-space: nowrap;
  }

  .schedule-label {
    font-size: clamp(0.85rem, 1.7vmin, 1.25rem);
    font-weight: 700;
    color: var(--on-surface-variant);
  }

  .schedule-time {
    font-size: clamp(1.75rem, 4.6vmin, 4.5rem);
    font-weight: 700;
    line-height: 1.15;
  }

  .side-caption {
    font-size: clamp(0.72rem, 1.2vmin, 0.9rem);
    font-weight: 600;
    color: var(--on-surface-variant);
  }

  .side-sep {
    margin-inline: 0.1rem;
    opacity: 0.55;
  }

  .side-value {
    font-size: clamp(1.2rem, 2.8vmin, 2.45rem);
    font-weight: 700;
    line-height: 1.15;
    white-space: nowrap;
  }

  .status-chip-row {
    display: flex;
    justify-content: center;
  }

  .stop-console-panel {
    display: flex;
    flex: 1 1 28rem;
    flex-direction: column;
    gap: clamp(0.7rem, 1.7vh, 1.35rem);
    min-inline-size: 0;
    min-block-size: 0;
    padding: clamp(0.9rem, 2.1vmin, 1.85rem);
    background-color: var(--surface-container);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-xl);
  }

  .stop-header-row {
    display: grid;
    flex: 1.4 0 auto;
    grid-template-columns:
      minmax(6.75rem, clamp(8rem, 13vw, 13.5rem))
      minmax(10rem, 1fr)
      minmax(8rem, clamp(10rem, 16vw, 16rem));
    align-items: stretch;
    gap: clamp(0.65rem, 1.5vmin, 1.2rem);
  }

  .stop-name-heading {
    min-inline-size: 0;
    margin: 0;
    font-size: clamp(1.75rem, 4.8vmin, 4.75rem);
    font-weight: 800;
    line-height: 1.2;
    text-align: center;
    word-break: keep-all;
    overflow-wrap: break-word;
  }

  .stop-side-card {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 0.2rem;
    min-inline-size: 0;
    padding: clamp(0.55rem, 1.4vmin, 1.1rem);
    background-color: var(--surface-container-high);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-lg);
  }

  .stop-title-center {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: var(--aq-space-2);
    min-inline-size: 0;
  }

  .trip-select-wrap {
    min-inline-size: 0;
    max-inline-size: min(92vw, 24rem);
  }

  @media (max-width: 960px) {
    .console-body.has-map-pane {
      flex-direction: column;
    }

    .console-body.has-map-pane .stop-console-panel {
      flex: 1 0 auto;
    }
  }

  @media (max-width: 780px) {
    .console-btn.is-advance {
      flex: 1 1 100%;
    }

    .console-btn.is-door,
    .console-btn.is-prev {
      flex: 1 1 calc(50% - 0.5rem);
    }

    .stop-header-row {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .stop-title-center {
      grid-row: 1;
      grid-column: 1 / -1;
      padding-block: 0.2rem;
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
