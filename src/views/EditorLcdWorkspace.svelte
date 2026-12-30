<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import { IS_TAURI } from "../core/platform.ts";
  import type { DirectionId, RoutePreset } from "../core/types.ts";
  import type {
    EditorState,
    LcdMobilePane,
  } from "../states/editorState.svelte.ts";
  import EditorLcdCanvas from "./EditorLcdCanvas.svelte";
  import EditorLcdInspector from "./EditorLcdInspector.svelte";

  // --- Props ---

  let {
    preset = $bindable(),
    imageUrls,
    editor,
  }: {
    preset: RoutePreset;
    imageUrls: Record<string, string>;
    editor: EditorState;
  } = $props();

  const mobileTabs: { id: LcdMobilePane; label: string; icon: string }[] = [
    { id: "layers", label: "レイヤー", icon: "layers" },
    { id: "canvas", label: "キャンバス", icon: "tv" },
    { id: "inspector", label: "プロパティ", icon: "tune" },
  ];

  let previewTripOptions = $derived(
    editor.previewTrips.length === 0
      ? [{ value: "", label: "全停留所" }]
      : editor.previewTrips.map((t) => ({
          value: t.id,
          label: `${t.tripNumber}便 ${t.destination}`,
        })),
  );

  let previewPatternOptions = $derived(
    preset.servicePatterns.map((p, idx) => ({
      value: p.id,
      label: p.name.trim() || `パターン ${idx + 1}`,
    })),
  );

  let currentPreviewStep = $derived(
    editor.previewActions[editor.previewActionIdx] ?? null,
  );

  let selectedGroupIndex = $derived(
    editor.sortedLcdGroups.findIndex(
      ([no]) => no === editor.selectedLcdGroupNo,
    ),
  );

  let selectedElementIndex = $derived(
    editor.currentSlide?.elements.findIndex(
      (e) => e.id === editor.selectedElementId,
    ) ?? -1,
  );

  let elementCount = $derived(editor.currentSlide?.elements.length ?? 0);

  let reversedElements = $derived(
    editor.currentSlide ? [...editor.currentSlide.elements].reverse() : [],
  );
</script>

<!-- ワークスペース②：LCD Studio（固定3ペイン／モバイル切替） -->
<div class="lcd-studio-shell">
  <!-- モバイル幅向けペイン切替バー -->
  <nav class="mobile-pane-tabs" aria-label="LCDペイン切替">
    {#each mobileTabs as tab (tab.id)}
      <button
        type="button"
        class={editor.lcdMobilePane === tab.id
          ? "primary small max no-margin"
          : "border small max no-margin"}
        onclick={() => (editor.lcdMobilePane = tab.id)}
      >
        <i>{tab.icon}</i>
        <span>{tab.label}</span>
      </button>
    {/each}
  </nav>

  <div class="lcd-three-pane">
    <!-- 左ペイン：LCDグループ・スライド・要素レイヤースタック -->
    <aside
      class={[
        "pane-column surface-container-low border small-round",
        editor.lcdMobilePane !== "layers" && "mobile-hidden",
      ]}
    >
      <div class="pane-scroll">
        <!-- 他の .mchrn から LCD のみ読込 -->
        {#if IS_TAURI}
          <button
            type="button"
            class="border small no-margin"
            disabled={editor.isConverting}
            onclick={() => void editor.importLcdFromNativeDialog()}
          >
            <i aria-hidden="true">download</i>
            <span>他の .mchrn から LCD を読込</span>
          </button>
        {:else}
          <FieldFileButton
            label="他の .mchrn から LCD を読込"
            icon="download"
            accept=".mchrn,.zip"
            disabled={editor.isConverting}
            variant="border small no-margin"
            onselect={(files) => void editor.importLcdFromBrowserFiles(files)}
          />
        {/if}

        <hr />

        <!-- LCD グループ -->
        <div class="row compact-row">
          <span class="small-text bold max truncate">グループ</span>
          <button
            type="button"
            class="circle transparent small layer-icon-btn"
            title="LCD グループを追加"
            aria-label="LCD グループを追加"
            onclick={() => editor.addLcdGroup()}
          >
            <i>add</i>
          </button>
          <button
            type="button"
            class="circle transparent small layer-icon-btn"
            disabled={selectedGroupIndex <= 0}
            title="選択中グループを上へ"
            aria-label="選択中グループを上へ"
            onclick={() => editor.moveLcdGroup(editor.selectedLcdGroupNo, -1)}
          >
            <i>arrow_upward</i>
          </button>
          <button
            type="button"
            class="circle transparent small layer-icon-btn"
            disabled={selectedGroupIndex < 0 ||
              selectedGroupIndex >= editor.sortedLcdGroups.length - 1}
            title="選択中グループを下へ"
            aria-label="選択中グループを下へ"
            onclick={() => editor.moveLcdGroup(editor.selectedLcdGroupNo, 1)}
          >
            <i>arrow_downward</i>
          </button>
          <button
            type="button"
            class="circle transparent small layer-icon-btn"
            disabled={editor.sortedLcdGroups.length <= 1 ||
              selectedGroupIndex < 0}
            title="選択中グループを削除"
            aria-label="選択中グループを削除"
            onclick={() => editor.removeLcdGroup(editor.selectedLcdGroupNo)}
          >
            <i>delete</i>
          </button>
        </div>

        <div class="group-list">
          {#each editor.sortedLcdGroups as [groupNo, grp] (groupNo)}
            <div
              class={[
                "group-item small-round",
                editor.selectedLcdGroupNo === groupNo && "selected",
              ]}
            >
              <button
                type="button"
                class="transparent max left-align item-name-btn"
                title={`#${groupNo} ${grp.name}`}
                onclick={() => {
                  editor.selectedLcdGroupNo = groupNo;
                  editor.selectedSlideIndex = 0;
                  editor.selectedElementId = "";
                }}
              >
                <span class="bold group-no-badge mono-num">#{groupNo}</span>
                <span class="truncate item-name-text">{grp.name}</span>
              </button>
            </div>
          {/each}
        </div>

        {#if editor.currentLcdGroup}
          <div class="row compact-row">
            <div class="field border small max no-margin">
              <input
                id={`lcd-group-name-${editor.selectedLcdGroupNo}`}
                name={`lcdGroupName_${editor.selectedLcdGroupNo}`}
                type="text"
                bind:value={editor.currentLcdGroup.name}
                aria-label="選択中グループ名"
              />
            </div>
            <label class="checkbox">
              <input
                id={`lcd-group-loop-${editor.selectedLcdGroupNo}`}
                name={`lcdGroupLoop_${editor.selectedLcdGroupNo}`}
                type="checkbox"
                bind:checked={editor.currentLcdGroup.loop}
              />
              <span class="small-text">ループ</span>
            </label>
          </div>

          <hr />

          <!-- スライド切替 -->
          <div class="row">
            <span class="small-text bold max">スライド</span>
            <button
              type="button"
              class="circle transparent small"
              title="スライド追加"
              aria-label="スライド追加"
              onclick={() => editor.addSlide()}
            >
              <i>add</i>
            </button>
            <button
              type="button"
              class="circle transparent small"
              title="スライド複製"
              aria-label="スライド複製"
              onclick={() => editor.duplicateCurrentSlide()}
            >
              <i>content_copy</i>
            </button>
            <button
              type="button"
              class="circle transparent small"
              disabled={editor.currentLcdGroup.slides.length <= 1}
              title="スライド削除"
              aria-label="スライド削除"
              onclick={() => editor.removeCurrentSlide()}
            >
              <i>delete</i>
            </button>
          </div>

          <div class="slide-chips">
            {#each editor.currentLcdGroup.slides as _, sIdx (sIdx)}
              <button
                type="button"
                class={sIdx === editor.selectedSlideIndex
                  ? "chip tiny primary no-margin mono-num"
                  : "chip tiny border no-margin mono-num"}
                onclick={() => {
                  editor.selectedSlideIndex = sIdx;
                  editor.selectedElementId = "";
                }}
              >
                #{sIdx + 1}
              </button>
            {/each}
          </div>
        {/if}

        <hr />

        <!-- 要素レイヤースタック -->
        <div class="row">
          <span class="small-text bold max">レイヤー</span>
        </div>

        <div class="add-element-bar">
          <button
            type="button"
            class="border small no-margin"
            onclick={() => editor.addElement("text")}
          >
            <i>title</i>
            <span>文字</span>
          </button>
          <button
            type="button"
            class="border small no-margin"
            onclick={() => editor.addElement("shape")}
          >
            <i>shapes</i>
            <span>図形</span>
          </button>
          <button
            type="button"
            class="border small no-margin"
            onclick={() => editor.addElement("image")}
          >
            <i>image</i>
            <span>画像</span>
          </button>
        </div>

        <button
          type="button"
          class="border small no-margin"
          onclick={() => editor.addCreditTextElement()}
        >
          <i>copyright</i>
          <span>クレジット表記を追加</span>
        </button>

        <button
          type="button"
          class="border small no-margin"
          onclick={() =>
            editor.fareStage.openDialog({
              slotKey: "fare",
              direction: editor.previewDirection,
            })}
        >
          <i aria-hidden="true">table_chart</i>
          <span>運賃表・ステージ設定</span>
        </button>

        <div
          class="layer-action-bar"
          role="group"
          aria-label="選択中レイヤー操作"
        >
          <button
            type="button"
            class="border small no-margin"
            disabled={selectedElementIndex < 0 ||
              selectedElementIndex >= elementCount - 1}
            title="選択中の要素を前面へ移動"
            aria-label="前面へ"
            onclick={() => editor.moveElementOrder(editor.selectedElementId, 1)}
          >
            <i>arrow_upward</i>
            <span>前面</span>
          </button>
          <button
            type="button"
            class="border small no-margin"
            disabled={selectedElementIndex <= 0}
            title="選択中の要素を背面へ移動"
            aria-label="背面へ"
            onclick={() =>
              editor.moveElementOrder(editor.selectedElementId, -1)}
          >
            <i>arrow_downward</i>
            <span>背面</span>
          </button>
          <button
            type="button"
            class="border small no-margin"
            disabled={selectedElementIndex < 0}
            title="選択中の要素を複製"
            aria-label="複製"
            onclick={() => editor.duplicateSelectedElement()}
          >
            <i>content_copy</i>
            <span>複製</span>
          </button>
          <button
            type="button"
            class="border small no-margin"
            disabled={selectedElementIndex < 0}
            title="選択中の要素を削除"
            aria-label="要素削除"
            onclick={() => editor.removeElement(editor.selectedElementId)}
          >
            <i>delete</i>
            <span>削除</span>
          </button>
        </div>

        {#if editor.currentSlide}
          {#if reversedElements.length === 0}
            <p class="small-text muted-text">要素がありません。</p>
          {:else}
            <div class="layer-stack">
              {#each reversedElements as el (el.id)}
                <div
                  class={[
                    "layer-row small-round",
                    editor.selectedElementId === el.id && "selected",
                    !el.visible && "hidden-layer",
                  ]}
                >
                  <button
                    type="button"
                    class="transparent max left-align item-name-btn"
                    title={el.name}
                    onclick={() => (editor.selectedElementId = el.id)}
                  >
                    <i class="small layer-type-icon">
                      {el.type === "text"
                        ? "title"
                        : el.type === "image"
                          ? "image"
                          : "shapes"}
                    </i>
                    <span class="truncate item-name-text">{el.name}</span>
                  </button>
                  <button
                    type="button"
                    class="circle transparent small layer-icon-btn"
                    title={el.visible ? "非表示にする" : "表示する"}
                    aria-label={el.visible ? "非表示にする" : "表示する"}
                    onclick={() => (el.visible = !el.visible)}
                  >
                    <i>{el.visible ? "visibility" : "visibility_off"}</i>
                  </button>
                  <button
                    type="button"
                    class="circle transparent small layer-icon-btn"
                    title={el.locked ? "ロック解除" : "ロック"}
                    aria-label={el.locked ? "ロック解除" : "ロック"}
                    onclick={() => (el.locked = !el.locked)}
                  >
                    <i>{el.locked ? "lock" : "lock_open"}</i>
                  </button>
                </div>
              {/each}
            </div>
          {/if}
        {/if}

        <hr />

        <!-- 停留所連動画像スロット管理 -->
        <details>
          <summary class="small-text bold">連動画像枠</summary>
          <div class="small-space"></div>
          <div class="row compact-row">
            <div class="field border small max no-margin">
              <input
                id="new-layer-slot-name-input"
                name="newLayerSlotName"
                type="text"
                bind:value={editor.newLayerSlotName}
                aria-label="新規スロット名"
                placeholder="新規スロット名"
              />
            </div>
            <button
              type="button"
              class="border small no-margin"
              onclick={() => editor.addLayerSlot()}
            >
              <i>add</i>
            </button>
          </div>
          <div class="small-space"></div>
          {#each Object.entries(preset.layerSlots) as [slotKey, slot] (slotKey)}
            <div class="row compact-row">
              <span class="small-text truncate max">{slot.name}</span>
              <button
                type="button"
                class="border small no-margin"
                onclick={() =>
                  editor.fareStage.openDialog({
                    slotKey,
                    direction: editor.previewDirection,
                  })}
              >
                <span>ステージ</span>
              </button>
              <button
                type="button"
                class="circle transparent small"
                aria-label="スロット削除"
                onclick={() => editor.removeLayerSlot(slotKey)}
              >
                <i>delete</i>
              </button>
            </div>
          {/each}
        </details>
      </div>
    </aside>

    <!-- 中央ペイン：16:9 インタラクティブ Canvas + プレビュー検証バー -->
    <section
      class={[
        "canvas-column",
        editor.lcdMobilePane !== "canvas" && "mobile-hidden",
      ]}
    >
      <!-- プレビュー検証バー -->
      <article class="border round surface-container-low small-padding">
        <div class="row wrap preview-bar-row">
          {#if !editor.isSingleDirectionRoute}
            <div class="dir-switch-group">
              {#each ["outbound", "inbound"] as DirectionId[] as dir (dir)}
                <button
                  type="button"
                  class={editor.previewDirection === dir
                    ? "primary small no-margin"
                    : "border small no-margin"}
                  onclick={() => {
                    editor.previewDirection = dir;
                    editor.previewTripId = "";
                    editor.previewActionIdx = 0;
                  }}
                >
                  {preset.directions[dir].label}
                </button>
              {/each}
            </div>
          {/if}

          {#if previewPatternOptions.length > 0}
            <FieldDropdown
              value={editor.previewPattern?.id ?? ""}
              options={previewPatternOptions}
              ariaLabel="プレビュー運行パターン"
              onchange={(val) => {
                editor.previewPatternId = val;
                editor.previewTripId = "";
                editor.previewActionIdx = 0;
              }}
            />
          {/if}

          <div class="preview-dropdown-wrap">
            <FieldDropdown
              value={editor.previewTrip?.id ?? ""}
              options={previewTripOptions}
              ariaLabel="プレビュー運行便"
              onchange={(val) => {
                editor.previewTripId = val;
                editor.previewActionIdx = 0;
              }}
            />
          </div>

          <div class="step-controls">
            <button
              type="button"
              class="circle border small no-margin"
              disabled={editor.previewActionIdx <= 0}
              aria-label="前のステップへ"
              onclick={() => editor.stepPreviewAction(-1)}
            >
              <i>skip_previous</i>
            </button>
            <span class="small-text bold truncate preview-step-label mono-num">
              {currentPreviewStep
                ? `${editor.previewActionIdx + 1}/${editor.previewActions.length} ${currentPreviewStep.label}`
                : "未設定"}
            </span>
            <button
              type="button"
              class="circle border small no-margin"
              disabled={editor.previewActionIdx >=
                editor.previewActions.length - 1}
              aria-label="次のステップへ"
              onclick={() => editor.stepPreviewAction(1)}
            >
              <i>skip_next</i>
            </button>
            <button
              type="button"
              class="circle primary small no-margin"
              disabled={!currentPreviewStep}
              aria-label="このステップの音声を試聴"
              title="このステップの音声を試聴"
              onclick={() => editor.playPreviewActionAudio()}
            >
              <i>play_arrow</i>
            </button>
          </div>
        </div>
      </article>

      <!-- 16:9 Canvas 本体 -->
      <article
        class="border round surface-container-high no-padding canvas-card"
      >
        <EditorLcdCanvas
          slide={editor.currentSlide}
          variables={editor.previewVariables}
          layerSlots={preset.layerSlots}
          {imageUrls}
          activeLayerIndices={editor.previewResolvedState.layerIndices}
          direction={editor.previewDirection}
          selectedElementId={editor.selectedElementId}
          snapEnabled={editor.preview.layoutPrefs.snapEnabled}
          showMarginGuide={editor.preview.layoutPrefs.showMarginGuide ||
            editor.preview.isMarginFieldFocused}
          margins={editor.preview.layoutPrefs.margins}
          onselectelement={(id) => (editor.selectedElementId = id)}
          onupdatebounds={(id, rect) => editor.updateElementBounds(id, rect)}
        />
      </article>

      <!-- 解決済み動的変数の確認バー -->
      <div
        class="var-preview-strip surface-container-low border round small-padding"
      >
        <span class="chip tiny border no-margin">
          <span class="truncate">
            現在: {editor.previewVariables.stop_name || "-"}
          </span>
        </span>
        <span class="chip tiny border no-margin">
          <span class="truncate">
            前: {editor.previewVariables.prev_stop || "-"}
          </span>
        </span>
        <span class="chip tiny border no-margin">
          <span class="truncate">
            次: {editor.previewVariables.next_stop || "-"}
          </span>
        </span>
        <span class="chip tiny border no-margin">
          <span class="truncate">
            行先: {editor.previewVariables.destination || "-"}
          </span>
        </span>
        <span class="chip tiny border no-margin">
          <span class="truncate">
            クレジット: {editor.previewVariables.credit || "-"}
          </span>
        </span>
        {#if editor.previewVariables.audio_credit}
          <span class="chip tiny primary no-margin">
            <span class="truncate">
              音声: {editor.previewVariables.audio_credit}
            </span>
          </span>
        {/if}
      </div>
    </section>

    <!-- 右ペイン：スライド設定 & 選択中要素インスペクタ -->
    <EditorLcdInspector {editor} />
  </div>
</div>

<style>
  .add-element-bar {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.35rem;
  }

  .add-element-bar button {
    gap: 0.2rem;
    padding-inline: 0.35rem;
    white-space: nowrap;
  }

  .canvas-card {
    inline-size: 100%;
    max-inline-size: calc((100vh - 18rem) * 16 / 9);
    margin-inline: auto;
    overflow: hidden;
  }

  .canvas-column {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    min-width: 0;
  }

  .compact-row {
    align-items: center;
    gap: 0.35rem;
  }

  .dir-switch-group {
    display: inline-flex;
    gap: 0.25rem;
  }

  .group-item,
  .layer-row {
    display: flex;
    align-items: center;
    gap: 0.15rem;
    padding: 0.12rem 0.25rem;
    border-left: 3px solid transparent;
  }

  .group-item.selected,
  .layer-row.selected {
    background-color: color-mix(in srgb, var(--primary) 16%, transparent);
    border-left-color: var(--primary);
  }

  .group-item.selected .item-name-text,
  .layer-row.selected .item-name-text {
    font-weight: 700;
  }

  .group-list,
  .layer-stack {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }

  .group-no-badge {
    flex-shrink: 0;
    font-size: 0.85rem;
    opacity: 0.82;
  }

  .hidden-layer .item-name-btn {
    opacity: 0.55;
  }

  .item-name-btn {
    flex: 1 1 auto;
    justify-content: flex-start;
    gap: 0.45rem;
    min-width: 0;
    block-size: auto;
    min-block-size: 2.3rem;
    margin: 0;
    padding: 0.32rem 0.45rem;
    font-size: 0.95rem;
    line-height: 1.35;
  }

  .item-name-text {
    font-size: 0.95rem;
    font-weight: 500;
  }

  .layer-action-bar {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.3rem;
  }

  .layer-action-bar button {
    gap: 0.15rem;
    padding-inline: 0.25rem;
    white-space: nowrap;
  }

  .layer-icon-btn {
    flex-shrink: 0;
    inline-size: 1.9rem;
    block-size: 1.9rem;
    margin: 0;
    padding: 0;
  }

  .layer-type-icon {
    flex-shrink: 0;
    opacity: 0.82;
  }

  .lcd-studio-shell {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }

  .lcd-three-pane {
    display: grid;
    grid-template-columns: clamp(20rem, 24vw, 32rem) minmax(0, 1fr) clamp(
        19.5rem,
        23vw,
        30rem
      );
    align-items: start;
    gap: 0.75rem;
  }

  .mobile-pane-tabs {
    display: none;
    gap: 0.35rem;
  }

  .muted-text {
    opacity: 0.78;
  }

  .pane-column {
    min-width: 0;
    max-block-size: calc(100vh - 12.5rem);
    padding: 0.85rem;
    overflow: hidden;
  }

  .pane-scroll {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    max-block-size: calc(100vh - 14.5rem);
    padding: 0.1rem 0.25rem 0.25rem 0.1rem;
    overflow-y: auto;
  }

  .preview-bar-row {
    align-items: center;
    gap: 0.45rem;
  }

  .preview-dropdown-wrap {
    max-inline-size: min(100%, 16rem);
    min-width: 0;
  }

  .preview-step-label {
    max-inline-size: 13rem;
  }

  .slide-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .step-controls {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
    margin-inline-start: auto;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .var-preview-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
  }

  .var-preview-strip .chip {
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 1120px) {
    .canvas-card {
      max-inline-size: none;
    }

    .lcd-three-pane {
      grid-template-columns: minmax(0, 1fr);
    }

    .mobile-hidden {
      display: none;
    }

    .mobile-pane-tabs {
      display: flex;
    }

    .pane-column,
    .pane-scroll {
      max-block-size: none;
    }
  }
</style>
