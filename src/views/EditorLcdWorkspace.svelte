<script lang="ts">
  // --- Imports ---

  import type { SegmentedItem } from "aquarim";
  import {
    Accordion,
    Button,
    Checkbox,
    Chip,
    FileTrigger,
    Icon,
    IconButton,
    SegmentedButton,
    Select,
    TectLayout,
    TextInput,
  } from "aquarim/svelte";
  import { IS_TAURI } from "../core/platform.ts";
  import type { DirectionId, RoutePreset } from "../core/types.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";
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

  let previewDirectionItems = $derived<readonly SegmentedItem<DirectionId>[]>(
    (["outbound", "inbound"] as const).map((dir) => ({
      value: dir,
      label:
        preset.directions[dir].label.trim() ||
        (dir === "inbound" ? "上り" : "下り"),
    })),
  );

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

<!-- ワークスペース②：LCD Studio（TectLayout 自律ドロワー退避 3 ペイン） -->
<div class="lcd-studio-frame">
  <TectLayout
    startMin={256}
    startWidth={288}
    startLabel="グループ・レイヤー"
    startIcon="layers"
    mainMin={400}
    endMin={272}
    endWidth={312}
    endLabel="プロパティ"
    endIcon="tune"
    resizable
  >
    {#snippet start()}
      <div class="aq-stack aq-gap-3 aq-p-3">
        <!-- 他の .mchrn から LCD のみ読込 -->
        {#if IS_TAURI}
          <Button
            variant="outlined"
            size="sm"
            icon="download"
            full
            disabled={editor.isConverting}
            onclick={() => void editor.importLcdFromNativeDialog()}
          >
            他の .mchrn から LCD を読込
          </Button>
        {:else}
          <FileTrigger
            buttonLabel="他の .mchrn から LCD を読込"
            icon="download"
            accept=".mchrn,.zip"
            variant="outlined"
            disabled={editor.isConverting}
            onFiles={(files) => void editor.importLcdFromBrowserFiles(files)}
          />
        {/if}

        <hr class="pane-divider" />

        <!-- LCD グループ -->
        <div class="aq-cluster pane-section-head">
          <strong class="pane-section-title">グループ</strong>
          <div class="aq-cluster aq-gap-1">
            <IconButton
              icon="add"
              size="sm"
              ariaLabel="LCD グループを追加"
              onclick={() => editor.addLcdGroup()}
            />
            <IconButton
              icon="arrow_upward"
              size="sm"
              ariaLabel="選択中グループを上へ"
              disabled={selectedGroupIndex <= 0}
              onclick={() => editor.moveLcdGroup(editor.selectedLcdGroupNo, -1)}
            />
            <IconButton
              icon="arrow_downward"
              size="sm"
              ariaLabel="選択中グループを下へ"
              disabled={selectedGroupIndex < 0 ||
                selectedGroupIndex >= editor.sortedLcdGroups.length - 1}
              onclick={() => editor.moveLcdGroup(editor.selectedLcdGroupNo, 1)}
            />
            <IconButton
              icon="delete"
              size="sm"
              ariaLabel="選択中グループを削除"
              disabled={editor.sortedLcdGroups.length <= 1 ||
                selectedGroupIndex < 0}
              onclick={() => editor.removeLcdGroup(editor.selectedLcdGroupNo)}
            />
          </div>
        </div>

        <div class="aq-stack aq-gap-1">
          {#each editor.sortedLcdGroups as [groupNo, grp] (groupNo)}
            <button
              type="button"
              class={[
                "selectable-item",
                editor.selectedLcdGroupNo === groupNo && "is-selected",
              ]}
              title={`#${groupNo} ${grp.name}`}
              onclick={() => {
                editor.selectedLcdGroupNo = groupNo;
                editor.selectedSlideIndex = 0;
                editor.selectedElementId = "";
              }}
            >
              <span class="mono-num group-no-badge">#{groupNo}</span>
              <span class="aq-truncate item-name-text">{grp.name}</span>
            </button>
          {/each}
        </div>

        {#if editor.currentLcdGroup}
          <div class="aq-cluster group-edit-row">
            <div class="group-name-grow">
              <TextInput
                bind:value={editor.currentLcdGroup.name}
                ariaLabel="選択中グループ名"
              />
            </div>
            <Checkbox
              bind:checked={editor.currentLcdGroup.loop}
              label="ループ"
            />
          </div>

          <hr class="pane-divider" />

          <!-- スライド切替 -->
          <div class="aq-cluster pane-section-head">
            <strong class="pane-section-title">スライド</strong>
            <div class="aq-cluster aq-gap-1">
              <IconButton
                icon="add"
                size="sm"
                ariaLabel="スライド追加"
                onclick={() => editor.addSlide()}
              />
              <IconButton
                icon="content_copy"
                size="sm"
                ariaLabel="スライド複製"
                onclick={() => editor.duplicateCurrentSlide()}
              />
              <IconButton
                icon="delete"
                size="sm"
                ariaLabel="スライド削除"
                disabled={editor.currentLcdGroup.slides.length <= 1}
                onclick={() => editor.removeCurrentSlide()}
              />
            </div>
          </div>

          <div class="aq-cluster aq-gap-1">
            {#each editor.currentLcdGroup.slides as _, sIdx (sIdx)}
              <Chip
                label={`#${sIdx + 1}`}
                selected={sIdx === editor.selectedSlideIndex}
                onclick={() => {
                  editor.selectedSlideIndex = sIdx;
                  editor.selectedElementId = "";
                }}
              />
            {/each}
          </div>
        {/if}

        <hr class="pane-divider" />

        <!-- 要素レイヤースタック -->
        <strong class="pane-section-title">レイヤー追加・操作</strong>

        <div class="add-element-grid">
          <Button
            variant="outlined"
            size="sm"
            icon="title"
            onclick={() => editor.addElement("text")}
          >
            文字
          </Button>
          <Button
            variant="outlined"
            size="sm"
            icon="shapes"
            onclick={() => editor.addElement("shape")}
          >
            図形
          </Button>
          <Button
            variant="outlined"
            size="sm"
            icon="image"
            onclick={() => editor.addElement("image")}
          >
            画像
          </Button>
        </div>

        <div class="aq-stack aq-gap-1">
          <Button
            variant="outlined"
            size="sm"
            icon="copyright"
            full
            onclick={() => editor.addCreditTextElement()}
          >
            クレジット表記を追加
          </Button>
          <Button
            variant="outlined"
            size="sm"
            icon="table_chart"
            full
            onclick={() =>
              editor.fareStage.openDialog({
                slotKey: "fare",
                direction: editor.previewDirection,
              })}
          >
            運賃表・ステージ設定
          </Button>
        </div>

        <div
          class="layer-order-grid"
          role="group"
          aria-label="選択中レイヤー操作"
        >
          <Button
            variant="outlined"
            size="sm"
            icon="arrow_upward"
            title="選択中の要素を前面へ移動"
            disabled={selectedElementIndex < 0 ||
              selectedElementIndex >= elementCount - 1}
            onclick={() => editor.moveElementOrder(editor.selectedElementId, 1)}
          >
            前面
          </Button>
          <Button
            variant="outlined"
            size="sm"
            icon="arrow_downward"
            title="選択中の要素を背面へ移動"
            disabled={selectedElementIndex <= 0}
            onclick={() =>
              editor.moveElementOrder(editor.selectedElementId, -1)}
          >
            背面
          </Button>
          <Button
            variant="outlined"
            size="sm"
            icon="content_copy"
            title="選択中の要素を複製"
            disabled={selectedElementIndex < 0}
            onclick={() => editor.duplicateSelectedElement()}
          >
            複製
          </Button>
          <Button
            variant="outlined"
            size="sm"
            icon="delete"
            title="選択中の要素を削除"
            disabled={selectedElementIndex < 0}
            onclick={() => editor.removeElement(editor.selectedElementId)}
          >
            削除
          </Button>
        </div>

        {#if editor.currentSlide}
          {#if reversedElements.length === 0}
            <p class="aq-muted empty-layer-note">要素がありません。</p>
          {:else}
            <div class="aq-stack aq-gap-1">
              {#each reversedElements as el (el.id)}
                <div
                  class={[
                    "layer-row",
                    editor.selectedElementId === el.id && "is-selected",
                    !el.visible && "is-hidden",
                  ]}
                >
                  <button
                    type="button"
                    class="layer-select-btn"
                    title={el.name}
                    onclick={() => (editor.selectedElementId = el.id)}
                  >
                    <Icon
                      name={el.type === "text"
                        ? "title"
                        : el.type === "image"
                          ? "image"
                          : "shapes"}
                      size="1rem"
                    />
                    <span class="aq-truncate item-name-text">{el.name}</span>
                  </button>
                  <IconButton
                    icon={el.visible ? "visibility" : "visibility_off"}
                    size="sm"
                    ariaLabel={el.visible ? "非表示にする" : "表示する"}
                    onclick={() => (el.visible = !el.visible)}
                  />
                  <IconButton
                    icon={el.locked ? "lock" : "lock_open"}
                    size="sm"
                    ariaLabel={el.locked ? "ロック解除" : "ロック"}
                    onclick={() => (el.locked = !el.locked)}
                  />
                </div>
              {/each}
            </div>
          {/if}
        {/if}

        <hr class="pane-divider" />

        <!-- 停留所連動画像スロット管理 -->
        <Accordion title="連動画像枠" icon="layers">
          <div class="aq-stack aq-gap-2">
            <div class="aq-cluster group-edit-row">
              <div class="group-name-grow">
                <TextInput
                  bind:value={editor.newLayerSlotName}
                  ariaLabel="新規スロット名"
                  placeholder="新規スロット名"
                  onEnter={() => editor.addLayerSlot()}
                />
              </div>
              <IconButton
                variant="outlined"
                size="sm"
                icon="add"
                ariaLabel="連動画像枠を追加"
                onclick={() => editor.addLayerSlot()}
              />
            </div>

            {#each Object.entries(preset.layerSlots) as [slotKey, slot] (slotKey)}
              <div class="aq-cluster slot-row">
                <span class="aq-truncate slot-name">{slot.name}</span>
                <Button
                  variant="outlined"
                  size="sm"
                  onclick={() =>
                    editor.fareStage.openDialog({
                      slotKey,
                      direction: editor.previewDirection,
                    })}
                >
                  ステージ
                </Button>
                <IconButton
                  icon="delete"
                  size="sm"
                  ariaLabel="スロット削除"
                  onclick={() => editor.removeLayerSlot(slotKey)}
                />
              </div>
            {/each}
          </div>
        </Accordion>
      </div>
    {/snippet}

    <!-- 中央ペイン：プレビュー検証バー + 16:9 インタラクティブ Canvas + 変数確認ストリップ -->
    <div class="aq-stack aq-gap-3 aq-p-3 canvas-workspace">
      <div class="aq-cluster preview-toolbar">
        {#if !editor.isSingleDirectionRoute}
          <SegmentedButton
            value={editor.previewDirection}
            options={previewDirectionItems}
            size="sm"
            ariaLabel="プレビュー方向"
            onchange={(dir) => {
              editor.previewDirection = dir as DirectionId;
              editor.previewTripId = "";
              editor.previewActionIdx = 0;
            }}
          />
        {/if}

        {#if previewPatternOptions.length > 0}
          <div class="preview-pattern-wrap">
            <Select
              value={editor.previewPattern?.id ?? ""}
              options={previewPatternOptions}
              ariaLabel="プレビュー運行パターン"
              onchange={(val) => {
                editor.previewPatternId = String(val);
                editor.previewTripId = "";
                editor.previewActionIdx = 0;
              }}
            />
          </div>
        {/if}

        <div class="preview-trip-wrap">
          <Select
            value={editor.previewTrip?.id ?? ""}
            options={previewTripOptions}
            searchable={previewTripOptions.length >= 8}
            ariaLabel="プレビュー運行便"
            onchange={(val) => {
              editor.previewTripId = String(val);
              editor.previewActionIdx = 0;
            }}
          />
        </div>

        <div class="aq-cluster aq-gap-1 step-controls">
          <IconButton
            variant="outlined"
            size="sm"
            icon="skip_previous"
            ariaLabel="前のステップへ"
            disabled={editor.previewActionIdx <= 0}
            onclick={() => editor.stepPreviewAction(-1)}
          />
          <span class="aq-truncate mono-num preview-step-label">
            {currentPreviewStep
              ? `${editor.previewActionIdx + 1}/${editor.previewActions.length} ${currentPreviewStep.label}`
              : "未設定"}
          </span>
          <IconButton
            variant="outlined"
            size="sm"
            icon="skip_next"
            ariaLabel="次のステップへ"
            disabled={editor.previewActionIdx >=
              editor.previewActions.length - 1}
            onclick={() => editor.stepPreviewAction(1)}
          />
          <IconButton
            variant="filled"
            size="sm"
            icon="play_arrow"
            ariaLabel="このステップの音声を試聴"
            disabled={!currentPreviewStep}
            onclick={() => editor.playPreviewActionAudio()}
          />
        </div>
      </div>

      <!-- 16:9 Canvas 本体 -->
      <div class="canvas-card">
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
      </div>

      <!-- 解決済み動的変数の確認バー -->
      <div class="aq-cluster aq-gap-1 var-preview-strip">
        <Chip label={`現在: ${editor.previewVariables.stop_name || "-"}`} />
        <Chip label={`前: ${editor.previewVariables.prev_stop || "-"}`} />
        <Chip label={`次: ${editor.previewVariables.next_stop || "-"}`} />
        <Chip label={`行先: ${editor.previewVariables.destination || "-"}`} />
        <Chip label={`クレジット: ${editor.previewVariables.credit || "-"}`} />
        {#if editor.previewVariables.audio_credit}
          <Chip
            label={`音声: ${editor.previewVariables.audio_credit}`}
            tone="primary"
          />
        {/if}
      </div>
    </div>

    {#snippet end()}
      <EditorLcdInspector {editor} />
    {/snippet}
  </TectLayout>
</div>

<style>
  .add-element-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.35rem;
  }

  .canvas-card {
    inline-size: 100%;
    max-inline-size: calc((100dvh - 18.5rem) * 16 / 9);
    margin-inline: auto;
    overflow: hidden;
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
    box-shadow: var(--aq-shadow-1);
  }

  .canvas-workspace {
    min-inline-size: 0;
  }

  .empty-layer-note {
    margin: 0;
    font-size: 0.84rem;
  }

  .group-edit-row,
  .slot-row {
    align-items: center;
  }

  .group-name-grow {
    flex: 1 1 8rem;
    min-inline-size: 0;
  }

  .group-no-badge {
    flex-shrink: 0;
    font-size: 0.82rem;
    font-weight: 700;
    color: var(--on-surface-variant);
  }

  .item-name-text {
    font-size: 0.88rem;
    font-weight: 500;
  }

  .layer-order-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.35rem;
  }

  .layer-row,
  .selectable-item {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    inline-size: 100%;
    padding: 0.2rem 0.4rem;
    text-align: start;
    color: var(--on-surface);
    background: transparent;
    border: 0;
    border-inline-start: 3px solid transparent;
    border-radius: var(--aq-radius-xs);
  }

  .selectable-item {
    min-block-size: 2.2rem;
    cursor: pointer;
  }

  .layer-row.is-selected,
  .selectable-item.is-selected {
    background-color: color-mix(in oklab, var(--primary) 15%, transparent);
    border-inline-start-color: var(--primary);
  }

  .layer-row.is-selected .item-name-text,
  .selectable-item.is-selected .item-name-text {
    font-weight: 700;
  }

  .layer-row.is-hidden .layer-select-btn {
    opacity: 0.55;
  }

  .layer-select-btn {
    display: inline-flex;
    flex: 1 1 auto;
    align-items: center;
    gap: 0.4rem;
    min-inline-size: 0;
    min-block-size: 2rem;
    padding: 0.2rem 0.25rem;
    text-align: start;
    color: inherit;
    background: transparent;
    border: 0;
    cursor: pointer;
  }

  .lcd-studio-frame {
    display: flex;
    flex-direction: column;
    inline-size: 100%;
    block-size: calc(100dvh - 8.5rem);
    min-block-size: 34rem;
    overflow: hidden;
    background-color: var(--surface);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-lg);
  }

  .pane-divider {
    inline-size: 100%;
    margin: 0;
    border: 0;
    border-block-start: 1px solid var(--outline-variant);
  }

  .pane-section-head {
    justify-content: space-between;
    align-items: center;
  }

  .pane-section-title {
    font-size: 0.84rem;
  }

  .preview-pattern-wrap {
    min-inline-size: 0;
    max-inline-size: 12rem;
  }

  .preview-step-label {
    max-inline-size: 13rem;
    padding-inline: 0.25rem;
    font-size: 0.82rem;
    font-weight: 700;
  }

  .preview-toolbar {
    align-items: center;
    padding: var(--aq-space-2) var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .preview-trip-wrap {
    min-inline-size: 0;
    max-inline-size: min(100%, 16rem);
  }

  .slot-name {
    flex: 1 1 auto;
    font-size: 0.84rem;
  }

  .step-controls {
    margin-inline-start: auto;
  }

  .var-preview-strip {
    padding: var(--aq-space-2) var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  @media (max-width: 900px) {
    .canvas-card {
      max-inline-size: none;
    }

    .lcd-studio-frame {
      block-size: calc(100dvh - 10rem);
      min-block-size: 28rem;
    }
  }
</style>
