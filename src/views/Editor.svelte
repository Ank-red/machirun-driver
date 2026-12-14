<script lang="ts">
  // --- Imports ---

  import { onDestroy, type Snippet } from "svelte";
  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import { PresetService } from "../core/preset";
  import type { RoutePreset } from "../core/types";
  import { EditorState } from "../states/editorState.svelte";
  import EditorLcdScreen from "./EditorLcdScreen.svelte";
  import EditorSettingsDialog from "./EditorSettingsDialog.svelte";

  // --- Props ---

  let {
    preset = $bindable(),
    timetableCsv = $bindable(""),
    imageBlobs = $bindable({}),
    imageUrls = $bindable({}),
    audioBlobs = $bindable({}),
    audioUrls = $bindable({}),
    isMuted = false,
    isWide = true,
    leftPane = $bindable<Snippet | null>(null),
    rightPane = $bindable<Snippet | null>(null),
    leftOpen = $bindable(false),
    rightOpen = $bindable(false),
    onnotice,
  }: {
    preset: RoutePreset;
    timetableCsv: string;
    imageBlobs: Record<string, Uint8Array>;
    imageUrls: Record<string, string>;
    audioBlobs: Record<string, Uint8Array>;
    audioUrls: Record<string, string>;
    isMuted?: boolean;
    isWide?: boolean;
    leftPane?: Snippet | null;
    rightPane?: Snippet | null;
    leftOpen?: boolean;
    rightOpen?: boolean;
    onnotice?: (message: string) => void;
  } = $props();

  // --- State ---

  const state = new EditorState({
    getPreset: () => preset,
    getTimetableCsv: () => timetableCsv,
    setTimetableCsv: (val) => (timetableCsv = val),
    getImageBlobs: () => imageBlobs,
    setImageBlobs: (val) => (imageBlobs = val),
    getImageUrls: () => imageUrls,
    setImageUrls: (val) => (imageUrls = val),
    getAudioBlobs: () => audioBlobs,
    setAudioBlobs: (val) => (audioBlobs = val),
    getAudioUrls: () => audioUrls,
    setAudioUrls: (val) => (audioUrls = val),
    setLeftOpen: (val) => (leftOpen = val),
    setRightOpen: (val) => (rightOpen = val),
    onNotice: (msg) => onnotice?.(msg),
  });

  // --- Effects & Lifecycle ---

  $effect(() => {
    state.setMuted(isMuted);
  });

  $effect(() => {
    state.clampIndices();
  });

  $effect(() => {
    leftPane = stepListPane;
    rightPane = inspectorPane;
    return () => {
      leftPane = null;
      rightPane = null;
    };
  });

  onDestroy(() => {
    state.destroy();
  });
</script>

<svelte:window onkeydown={(e) => state.handleKeydown(e)} />

<!-- 左ペイン用 Snippet：進行ステップ一覧 -->
{#snippet stepListPane()}
  <div class="row">
    <h6 class="small max no-margin">進行ステップ</h6>
    {#if !isWide}
      <button
        type="button"
        class="circle transparent"
        aria-label="ステップ一覧を閉じる"
        onclick={() => (leftOpen = false)}
      >
        <i>close</i>
      </button>
    {/if}
  </div>

  <div class="small-space"></div>

  {#if state.effectiveActions.length === 0}
    <p class="small-text">
      詳細設定から時刻表CSVを読み込むとステップが表示されます。
    </p>
  {:else}
    <ul class="list no-space">
      {#each state.effectiveActions as step, i (`${i}-${step.stepNo}-${step.label}`)}
        <li>
          <a
            href="#step-{i}"
            class="row round small-padding"
            class:active={i === state.selectedStepIndex}
            onclick={(e) => {
              e.preventDefault();
              state.selectStep(i);
            }}
          >
            <span class="small-text">{i + 1}</span>
            <div class="max truncate">{step.label}</div>
          </a>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<!-- 右ペイン用 Snippet：選択中ステップのインスペクタ -->
{#snippet inspectorPane()}
  <div class="row">
    <h6 class="small max no-margin">ステップ設定</h6>
    {#if !isWide}
      <button
        type="button"
        class="circle transparent"
        aria-label="設定パネルを閉じる"
        onclick={() => (rightOpen = false)}
      >
        <i>close</i>
      </button>
    {/if}
  </div>

  {#if !state.currentStep}
    <div class="small-space"></div>
    <p class="small-text">ステップを選択してください。</p>
  {:else}
    <div class="small-space"></div>

    <!-- LCDグループ / スライド / ベース画像 -->
    <article
      class="surface-container-low round small-padding"
      ondragover={(e) => e.preventDefault()}
      ondrop={(e) =>
        state.handleFileDrop(e, (files) => state.replaceBaseImage(files))}
    >
      <div class="bold small-text">LCDグループ / スライド</div>
      <div class="small-space"></div>

      <FieldDropdown
        value={state.currentStepLcdOverride}
        options={state.lcdGroupOptions}
        label={`表示中: #${state.resolvedState.lcdGroupNo} ${state.currentLcdGroup?.name ?? ""}`}
        full={true}
        onchange={(val) => state.updateStepLcdGroup(val)}
      />

      {#if state.currentLcdGroup}
        <div class="small-space"></div>
        <nav class="wrap">
          {#each state.currentLcdGroup.slides as _, sIdx (sIdx)}
            <button
              type="button"
              class="chip small round"
              class:fill={sIdx === state.selectedSlideIndex}
              onclick={() => (state.selectedSlideIndex = sIdx)}
            >
              スライド {sIdx + 1}
            </button>
          {/each}
          <button
            type="button"
            class="circle transparent small"
            title="スライドを追加"
            aria-label="スライドを追加"
            onclick={() => state.addSlideToCurrentGroup()}
          >
            <i>add</i>
          </button>
          {#if state.currentLcdGroup.slides.length > 1}
            <button
              type="button"
              class="circle transparent small"
              title="このスライドを削除"
              aria-label="このスライドを削除"
              onclick={() => state.removeCurrentSlide()}
            >
              <i>delete</i>
            </button>
          {/if}
        </nav>
      {/if}

      {#if state.currentSlide}
        <div class="small-space"></div>
        <div class="row">
          <FieldDropdown
            bind:value={state.currentSlide.baseImageId}
            options={state.imageOptions}
            label="ベース画像"
            full={true}
            onchange={() => state.pruneUnusedImages()}
          />
          <FieldFileButton
            label={state.currentSlide.baseImageId ? "差し替え" : "設定"}
            icon="add_photo_alternate"
            accept="image/*"
            disabled={state.isConverting}
            onselect={(files) => state.replaceBaseImage(files)}
          />
        </div>

        <div class="small-space"></div>
        <div class="field label border small">
          <input
            id="editor-slide-duration-sec"
            type="number"
            min="1"
            max="300"
            value={state.currentSlide.durationSec}
            oninput={(e) =>
              state.updateCurrentSlideDuration(e.currentTarget.value, false)}
            onchange={(e) => {
              state.updateCurrentSlideDuration(e.currentTarget.value, true);
              if (state.currentSlide) {
                e.currentTarget.value = String(state.currentSlide.durationSec);
              }
            }}
          />
          <label for="editor-slide-duration-sec">表示秒数（秒）</label>
        </div>

        <!-- このスライドで重ねるレイヤーのON/OFF -->
        {#if Object.keys(preset.layerSlots).length > 0}
          <div class="small-text bold">重ねるレイヤー</div>
          <nav class="wrap">
            {#each Object.entries(preset.layerSlots) as [slotKey, slot] (slotKey)}
              {@const checked =
                state.currentSlide.visibleLayers.includes(slotKey)}
              <label class="checkbox">
                <input
                  type="checkbox"
                  {checked}
                  onchange={(e) => {
                    if (state.currentSlide) {
                      PresetService.toggleSlideLayer(
                        state.currentSlide,
                        slotKey,
                        e.currentTarget.checked,
                      );
                    }
                  }}
                />
                <span class="small-text">{slot.name}</span>
              </label>
            {/each}
          </nav>
        {/if}
      {/if}
    </article>

    <div class="small-space"></div>

    <!-- 有効なレイヤー画像一覧 -->
    <article class="surface-container-low round small-padding">
      <div class="bold small-text">
        表示レイヤー（停留所 #{state.resolvedState.stopIndex + 1}）
      </div>
      <div class="small-space"></div>

      {#if (state.currentSlide?.visibleLayers ?? []).length === 0}
        <p class="small-text no-margin">表示レイヤーはありません。</p>
      {:else}
        {#each state.currentSlide?.visibleLayers ?? [] as slotKey (slotKey)}
          {@const slot = preset.layerSlots[slotKey]}
          {@const isManualLayer = slot?.linkedToCsvStop === false}
          {@const overrideIdx = state.currentSlide?.layerOverrides?.[slotKey]}
          {@const hasOverride = typeof overrideIdx === "number"}
          {@const itemIdx =
            overrideIdx ?? state.resolvedState.layerIndices[slotKey]}
          {@const idxKey = typeof itemIdx === "number" ? String(itemIdx) : ""}
          {@const directId = idxKey && slot ? (slot.items[idxKey] ?? "") : ""}
          {@const resolvedId = PresetService.resolveLayerImageHash(
            slot,
            itemIdx,
          )}
          {@const isHidden = Boolean(state.hiddenPreviewLayers[slotKey])}

          {#if slot && (idxKey || isManualLayer)}
            <div
              class="small-padding round"
              role="region"
              aria-label={`${slot.name} の画像ドロップ領域`}
              ondragover={(e) => e.preventDefault()}
              ondrop={(e) =>
                state.handleFileDrop(e, (files) =>
                  state.replaceLayerImage(slotKey, files),
                )}
            >
              <div class="row">
                <button
                  type="button"
                  class="circle transparent small"
                  title={isHidden
                    ? "プレビューに表示"
                    : "プレビューから一時非表示"}
                  aria-label={isHidden
                    ? "プレビューに表示"
                    : "プレビューから一時非表示"}
                  onclick={() => state.togglePreviewLayer(slotKey)}
                >
                  <i>{isHidden ? "visibility_off" : "visibility"}</i>
                </button>
                <FieldDropdown
                  value={directId}
                  options={state.imageOptions}
                  label={isManualLayer
                    ? `${slot.name}（番号 #${idxKey || "非表示"}）`
                    : slot.name}
                  full={true}
                  disabled={!idxKey}
                  onchange={(val) => {
                    if (!idxKey) return;
                    slot.items[idxKey] = val;
                    state.pruneUnusedImages();
                  }}
                />
                <FieldFileButton
                  label={directId ? "差し替え" : "設定"}
                  icon="add_photo_alternate"
                  accept="image/*"
                  disabled={state.isConverting || !idxKey}
                  onselect={(files) => state.replaceLayerImage(slotKey, files)}
                />
              </div>
              {#if isManualLayer}
                <div class="row small-space-top manual-layer-row">
                  <div class="field label border small max no-margin">
                    <input
                      id={`editor-manual-layer-${slotKey}`}
                      type="number"
                      min="0"
                      step="1"
                      value={typeof itemIdx === "number" ? itemIdx : 0}
                      onchange={(e) => {
                        const parsed = Number(e.currentTarget.value);
                        if (Number.isFinite(parsed)) {
                          state.setCurrentSlideLayerOverride(slotKey, parsed);
                        }
                      }}
                    />
                    <label for={`editor-manual-layer-${slotKey}`}>
                      スライド固定レイヤー番号
                    </label>
                  </div>
                  {#if hasOverride}
                    <button
                      type="button"
                      class="border small"
                      title="スライド固定番号を解除してステップ連動値に戻す"
                      onclick={() =>
                        state.setCurrentSlideLayerOverride(slotKey, null)}
                    >
                      <span>固定解除</span>
                    </button>
                  {/if}
                </div>
              {/if}
              {#if !directId && resolvedId}
                <small class="truncate"
                  >↳ 継承中: {preset.images[resolvedId]?.originalName ??
                    resolvedId}</small
                >
              {/if}
            </div>
          {/if}
        {/each}
      {/if}
    </article>

    <div class="small-space"></div>

    <!-- 音声スロット -->
    <article class="surface-container-low round small-padding">
      <div class="bold small-text">
        音声スロット（停留所 #{state.resolvedState.stopIndex + 1}）
      </div>
      <div class="small-space"></div>

      {#if (state.currentStep.playAudioSlots ?? []).length === 0 && !state.currentExceptionAction}
        <p class="small-text no-margin">このステップの音声はありません。</p>
      {:else}
        {#each state.currentStep.playAudioSlots ?? [] as slotKey (slotKey)}
          {@const slot = preset.audioSlots[slotKey]}
          {@const stopKey = String(state.resolvedState.stopIndex)}
          {#if slot}
            {@const currentVal =
              slot.linkedToCsvStop === false
                ? (slot.defaultItemId ?? "")
                : (slot.items[stopKey] ?? "")}
            <div
              class="small-padding round"
              role="region"
              aria-label={`${slot.name} の音声ドロップ領域`}
              ondragover={(e) => e.preventDefault()}
              ondrop={(e) =>
                state.handleFileDrop(e, (files) =>
                  state.replaceSlotAudio(slotKey, files),
                )}
            >
              <div class="row">
                <FieldDropdown
                  value={currentVal}
                  options={state.audioOptions}
                  label={slot.name}
                  full={true}
                  onchange={(val) => {
                    if (slot.linkedToCsvStop === false) {
                      slot.defaultItemId = val;
                    } else {
                      slot.items[stopKey] = val;
                    }
                    state.pruneUnusedAudios();
                  }}
                />
                <FieldFileButton
                  label={currentVal ? "差し替え" : "設定"}
                  icon="audio_file"
                  accept="audio/*"
                  disabled={state.isConverting}
                  onselect={(files) => state.replaceSlotAudio(slotKey, files)}
                />
              </div>
            </div>
          {/if}
        {/each}

        {#if state.currentExceptionAction}
          {@const directAudioVal =
            state.currentExceptionAction.playAudioId ?? ""}
          <div
            class="small-padding round"
            role="region"
            aria-label="直接指定音声のドロップ領域"
            ondragover={(e) => e.preventDefault()}
            ondrop={(e) =>
              state.handleFileDrop(e, (files) =>
                state.replaceDirectAudio(files),
              )}
          >
            <div class="row">
              <FieldDropdown
                value={directAudioVal}
                options={state.audioOptions}
                label="直接指定音声"
                full={true}
                onchange={(val) => {
                  if (state.currentExceptionAction) {
                    state.currentExceptionAction.playAudioId = val || undefined;
                    state.pruneUnusedAudios();
                  }
                }}
              />
              <FieldFileButton
                label={directAudioVal ? "差し替え" : "設定"}
                icon="audio_file"
                accept="audio/*"
                disabled={state.isConverting}
                onselect={(files) => state.replaceDirectAudio(files)}
              />
            </div>
          </div>
        {/if}
      {/if}
    </article>
  {/if}
{/snippet}

<!-- 中央ペイン本体（App.svelte の <main class="responsive"> 内に展開） -->
<nav>
  {#if !isWide}
    <button
      type="button"
      class="chip round"
      onclick={() => {
        leftOpen = true;
        rightOpen = false;
      }}
    >
      <i>format_list_numbered</i>
      <span>ステップ</span>
    </button>
  {/if}

  <div class="max truncate">
    {#if state.currentStep}
      <strong>{state.currentStep.label}</strong>
      <span class="small-text">
        ({state.selectedStepIndex + 1} / {state.effectiveActions.length})</span
      >
    {:else}
      <strong>{preset.meta.name}</strong>
    {/if}
  </div>

  <button
    type="button"
    class="transparent small"
    onclick={() => (state.settingsOpen = true)}
  >
    <i>tune</i>
    <span>詳細設定</span>
  </button>

  {#if !isWide}
    <button
      type="button"
      class="chip round"
      onclick={() => {
        rightOpen = true;
        leftOpen = false;
      }}
    >
      <i>sliders</i>
      <span>編集</span>
    </button>
  {/if}
</nav>

<div class="small-space"></div>

<!-- LCDプレビュー本体 -->
<article class="surface-container-high round no-padding lcd-frame">
  <EditorLcdScreen
    slide={state.previewSlide}
    layerSlots={preset.layerSlots}
    {imageUrls}
    activeLayerIndices={state.resolvedState.layerIndices}
  />
</article>

<div class="space"></div>

<!-- ステップ移動・音声試聴バー -->
<nav class="center-align">
  <button
    type="button"
    class="circle fill"
    disabled={state.selectedStepIndex <= 0}
    aria-label="前のステップ"
    onclick={() => state.selectStep(state.selectedStepIndex - 1)}
  >
    <i>skip_previous</i>
  </button>

  <button
    type="button"
    class="primary"
    disabled={!state.currentStep}
    onclick={() => state.playCurrentStepAudio()}
  >
    <i>play_arrow</i>
    <span>音声試聴</span>
  </button>

  <button
    type="button"
    class="circle border"
    aria-label="音声停止"
    onclick={() => state.stopPreviewAudio()}
  >
    <i>stop</i>
  </button>

  <button
    type="button"
    class="circle fill"
    disabled={state.selectedStepIndex >= state.effectiveActions.length - 1}
    aria-label="次のステップ"
    onclick={() => state.selectStep(state.selectedStepIndex + 1)}
  >
    <i>skip_next</i>
  </button>
</nav>

<!-- 詳細設定モーダル -->
<EditorSettingsDialog
  bind:open={state.settingsOpen}
  bind:preset
  bind:timetableCsv
  masterStops={state.masterStops}
  outOfRangeStopData={state.outOfRangeStopData}
  isConverting={state.isConverting}
  onloadcsv={(files) => state.loadTimetableCsvFile(files)}
  oncleanupoutofrange={() => state.cleanupOutOfRangeStopData()}
  onregisteraudio={(file) => state.registerAudioFile(file)}
  onplayaudio={(slots, directId) => state.playPreviewAudio(slots, directId)}
  onpruneimages={() => state.pruneUnusedImages()}
  onpruneaudios={() => state.pruneUnusedAudios()}
/>

<style>
  .lcd-frame {
    aspect-ratio: 16 / 9;
    overflow: hidden;
  }

  .manual-layer-row {
    align-items: center;
    gap: 0.45rem;
    margin-top: 0.45rem;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
