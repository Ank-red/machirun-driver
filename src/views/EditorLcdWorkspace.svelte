<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import { LCD_VARIABLE_DEFINITIONS } from "../core/preset";
  import type { DirectionId, RoutePreset } from "../core/types";
  import type {
    EditorState,
    LcdMobilePane,
  } from "../states/editorState.svelte";
  import EditorLcdCanvas from "./EditorLcdCanvas.svelte";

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

  const hideVarOptions = [
    { value: "", label: "（常に表示）" },
    ...LCD_VARIABLE_DEFINITIONS.filter((v) => !v.isColor).map((v) => ({
      value: v.token,
      label: `${v.token} — ${v.label}`,
    })),
  ];

  const mobileTabs: { id: LcdMobilePane; label: string; icon: string }[] = [
    { id: "layers", label: "レイヤー", icon: "layers" },
    { id: "canvas", label: "キャンバス", icon: "tv" },
    { id: "inspector", label: "プロパティ", icon: "tune" },
  ];

  let previewTripOptions = $derived([
    ...(editor.previewTrips.length === 0
      ? [{ value: "", label: "（全マスター停留所）" }]
      : editor.previewTrips.map((t) => ({
          value: t.id,
          label: `${t.tripNumber}便 ${t.destination}行`,
        }))),
  ]);

  let previewPatternOptions = $derived(
    preset.servicePatterns.map((p) => ({ value: p.id, label: p.name })),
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
      class="pane-column surface-container-low border small-round"
      class:mobile-hidden={editor.lcdMobilePane !== "layers"}
    >
      <div class="pane-scroll">
        <!-- LCD グループ -->
        <div class="row compact-row">
          <span class="small-text bold max truncate">LCD グループ</span>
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
              class="group-item small-round"
              class:selected={editor.selectedLcdGroupNo === groupNo}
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
                <span class="bold group-no-badge">#{groupNo}</span>
                <span class="truncate item-name-text">{grp.name}</span>
              </button>
            </div>
          {/each}
        </div>

        {#if editor.currentLcdGroup}
          <div class="row compact-row">
            <div class="field border small max no-margin">
              <input
                type="text"
                bind:value={editor.currentLcdGroup.name}
                aria-label="選択中グループ名"
              />
            </div>
            <label class="checkbox">
              <input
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
                  ? "chip tiny primary no-margin"
                  : "chip tiny border no-margin"}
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
          <span class="small-text bold max">キャンバス要素</span>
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
          {@const reversedElements = [
            ...editor.currentSlide.elements,
          ].reverse()}
          {#if reversedElements.length === 0}
            <p class="small-text muted-text">要素がありません。</p>
          {:else}
            <div class="layer-stack">
              {#each reversedElements as el (el.id)}
                <div
                  class="layer-row small-round"
                  class:selected={editor.selectedElementId === el.id}
                  class:hidden-layer={!el.visible}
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
          <summary class="small-text bold">画像スロット枠管理</summary>
          <div class="small-space"></div>
          <div class="row compact-row">
            <div class="field border small max no-margin">
              <input
                type="text"
                bind:value={editor.newLayerSlotName}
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
      class="canvas-column"
      class:mobile-hidden={editor.lcdMobilePane !== "canvas"}
    >
      <!-- プレビュー検証バー -->
      <article class="border round surface-container-low small-padding">
        <div class="row wrap preview-bar-row">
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

          <FieldDropdown
            value={editor.previewTrip?.id ?? ""}
            options={previewTripOptions}
            ariaLabel="プレビュー運行便"
            onchange={(val) => {
              editor.previewTripId = val;
              editor.previewActionIdx = 0;
            }}
          />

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
            <span class="small-text bold truncate preview-step-label">
              {currentPreviewStep
                ? `${editor.previewActionIdx + 1}/${editor.previewActions.length} ${currentPreviewStep.label}`
                : "ステップ未設定"}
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
          onselectelement={(id) => (editor.selectedElementId = id)}
          onupdatebounds={(id, rect) => editor.updateElementBounds(id, rect)}
        />
      </article>

      <!-- 解決済み動的変数の確認バー -->
      <div
        class="var-preview-strip surface-container-low border round small-padding"
      >
        <span class="small-text bold">解決値:</span>
        <span class="chip tiny border no-margin">
          stop: {editor.previewVariables.stop_name || "（空）"}
        </span>
        <span class="chip tiny border no-margin">
          prev: {editor.previewVariables.prev_stop || "（空）"}
        </span>
        <span class="chip tiny border no-margin">
          next: {editor.previewVariables.next_stop || "（空）"}
        </span>
        <span class="chip tiny border no-margin">
          dest: {editor.previewVariables.destination || "（空）"}
        </span>
      </div>
    </section>

    <!-- 右ペイン：スライド設定 & 選択中要素インスペクタ -->
    <aside
      class="pane-column surface-container-low border small-round"
      class:mobile-hidden={editor.lcdMobilePane !== "inspector"}
    >
      <div class="pane-scroll">
        {#if editor.currentSlide}
          <span class="small-text bold">スライド基本設定</span>
          <div class="prop-grid-2">
            <div class="field label border small no-margin">
              <input
                id="lcd-slide-bg"
                type="text"
                bind:value={editor.currentSlide.backgroundColor}
              />
              <label for="lcd-slide-bg">背景色</label>
            </div>
            <div class="field label border small no-margin">
              <input
                id="lcd-slide-sec"
                type="number"
                min="1"
                max="300"
                value={editor.currentSlide.durationSec}
                oninput={(e) =>
                  editor.updateCurrentSlideDuration(
                    e.currentTarget.value,
                    false,
                  )}
                onchange={(e) => {
                  editor.updateCurrentSlideDuration(
                    e.currentTarget.value,
                    true,
                  );
                  if (editor.currentSlide) {
                    e.currentTarget.value = String(
                      editor.currentSlide.durationSec,
                    );
                  }
                }}
              />
              <label for="lcd-slide-sec">表示秒数</label>
            </div>
          </div>
          <hr />
        {/if}

        {#if !editor.selectedElement}
          <p class="small-text muted-text">
            キャンバス上または左ペインから要素を選択するとプロパティを編集できます。
          </p>
        {:else}
          {@const el = editor.selectedElement}
          <div class="row">
            <span class="small-text bold max">要素プロパティ</span>
            <button
              type="button"
              class="circle transparent small"
              title="要素を複製"
              aria-label="要素を複製"
              onclick={() => editor.duplicateSelectedElement()}
            >
              <i>content_copy</i>
            </button>
            <button
              type="button"
              class="circle transparent small"
              title="要素を削除"
              aria-label="要素を削除"
              onclick={() => editor.removeElement(el.id)}
            >
              <i>delete</i>
            </button>
          </div>

          <div class="field label border small no-margin">
            <input id="el-name" type="text" bind:value={el.name} />
            <label for="el-name">要素名</label>
          </div>

          <div class="prop-grid-2">
            <div class="field label border small no-margin">
              <input id="el-x" type="number" bind:value={el.x} />
              <label for="el-x">X</label>
            </div>
            <div class="field label border small no-margin">
              <input id="el-y" type="number" bind:value={el.y} />
              <label for="el-y">Y</label>
            </div>
            <div class="field label border small no-margin">
              <input id="el-w" type="number" min="1" bind:value={el.width} />
              <label for="el-w">幅 (W)</label>
            </div>
            <div class="field label border small no-margin">
              <input id="el-h" type="number" min="1" bind:value={el.height} />
              <label for="el-h">高さ (H)</label>
            </div>
          </div>

          <div class="field label border small no-margin">
            <input
              id="el-opacity"
              type="number"
              min="0"
              max="1"
              step="0.05"
              bind:value={el.opacity}
            />
            <label for="el-opacity">不透明度 (0〜1)</label>
          </div>

          <FieldDropdown
            value={el.hideWhenEmptyVar ?? ""}
            options={hideVarOptions}
            label="空変数時に要素を自動非表示"
            full={true}
            onchange={(val) => {
              el.hideWhenEmptyVar = val || undefined;
            }}
          />

          <hr />

          {#if el.type === "shape"}
            <FieldDropdown
              bind:value={el.shapeKind}
              label="図形種別"
              full={true}
              options={[
                { value: "rect", label: "長方形 (角丸対応)" },
                { value: "ellipse", label: "楕円" },
                { value: "line", label: "線分" },
              ]}
            />

            {#if el.shapeKind === "rect"}
              <div class="field label border small no-margin">
                <input
                  id="shape-radius"
                  type="number"
                  min="0"
                  bind:value={el.borderRadius}
                />
                <label for="shape-radius">角丸半径 (px)</label>
              </div>
            {/if}

            <div class="field label border small no-margin">
              <input id="shape-fill" type="text" bind:value={el.fillColor} />
              <label for="shape-fill">塗りつぶし色</label>
            </div>
            <div class="chip-wrap">
              <button
                type="button"
                class="chip tiny border no-margin"
                onclick={() => (el.fillColor = "{route_color}")}
              >
                &#123;route_color&#125;
              </button>
              <button
                type="button"
                class="chip tiny border no-margin"
                onclick={() => (el.fillColor = "{custom_color}")}
              >
                &#123;custom_color&#125;
              </button>
              <button
                type="button"
                class="chip tiny border no-margin"
                onclick={() => (el.fillColor = "transparent")}
              >
                透明
              </button>
            </div>

            <div class="prop-grid-2">
              <div class="field label border small no-margin">
                <input
                  id="shape-stroke"
                  type="text"
                  bind:value={el.strokeColor}
                />
                <label for="shape-stroke">枠線色</label>
              </div>
              <div class="field label border small no-margin">
                <input
                  id="shape-sw"
                  type="number"
                  min="0"
                  bind:value={el.strokeWidth}
                />
                <label for="shape-sw">枠線太さ</label>
              </div>
            </div>
          {:else if el.type === "text"}
            <div class="field textarea label border small no-margin">
              <textarea id="text-template" rows="2" bind:value={el.template}
              ></textarea>
              <label for="text-template">テキストテンプレート</label>
            </div>

            <div class="small-text bold">変数ワンクリック挿入</div>
            <div class="chip-wrap">
              {#each LCD_VARIABLE_DEFINITIONS.filter((v) => !v.isColor) as v (v.key)}
                <button
                  type="button"
                  class="chip tiny border no-margin"
                  title={v.label}
                  onclick={() => editor.insertVariableIntoSelectedText(v.token)}
                >
                  {v.token}
                </button>
              {/each}
            </div>

            <div class="prop-grid-2">
              <div class="field label border small no-margin">
                <input
                  id="text-size"
                  type="number"
                  min="8"
                  max="300"
                  bind:value={el.fontSize}
                />
                <label for="text-size">文字サイズ</label>
              </div>
              <FieldDropdown
                bind:value={el.fontWeight}
                label="太さ"
                full={true}
                options={[
                  { value: 400, label: "通常 (400)" },
                  { value: 700, label: "太字 (700)" },
                  { value: 900, label: "極太 (900)" },
                ]}
              />
            </div>

            <div class="prop-grid-2">
              <div class="field label border small no-margin">
                <input id="text-color" type="text" bind:value={el.color} />
                <label for="text-color">文字色</label>
              </div>
              <div class="field label border small no-margin">
                <input
                  id="text-stroke-w"
                  type="number"
                  min="0"
                  bind:value={el.strokeWidth}
                />
                <label for="text-stroke-w">縁取り太さ</label>
              </div>
            </div>

            <div class="field label border small no-margin">
              <input
                id="text-stroke-c"
                type="text"
                bind:value={el.strokeColor}
              />
              <label for="text-stroke-c">縁取り色</label>
            </div>

            <div class="prop-grid-2">
              <FieldDropdown
                bind:value={el.align}
                label="横揃え"
                full={true}
                options={[
                  { value: "left", label: "左揃え" },
                  { value: "center", label: "中央揃え" },
                  { value: "right", label: "右揃え" },
                ]}
              />
              <FieldDropdown
                bind:value={el.verticalAlign}
                label="縦揃え"
                full={true}
                options={[
                  { value: "top", label: "上" },
                  { value: "middle", label: "中央" },
                  { value: "bottom", label: "下" },
                ]}
              />
            </div>

            <FieldDropdown
              bind:value={el.overflow}
              label="長文の収め方"
              full={true}
              options={[
                { value: "shrink", label: "横幅自動縮小 (バスLCD標準)" },
                { value: "truncate", label: "三点リーダー省略" },
                { value: "wrap", label: "折り返し" },
              ]}
            />
          {:else if el.type === "image"}
            <FieldDropdown
              bind:value={el.sourceMode}
              label="画像ソース種別"
              full={true}
              options={[
                { value: "static", label: "固定画像" },
                { value: "slot", label: "停留所連動スロット" },
              ]}
            />

            {#if el.sourceMode === "static"}
              <FieldDropdown
                value={el.imageId ?? ""}
                options={editor.imageOptions}
                label="表示画像"
                full={true}
                onchange={(val) => {
                  el.imageId = val;
                  editor.pruneUnusedImages();
                }}
              />
            {:else}
              <FieldDropdown
                value={el.layerSlotKey ?? ""}
                options={editor.layerSlotOptions}
                label="連動画像スロット"
                full={true}
                onchange={(val) => {
                  el.layerSlotKey = val;
                }}
              />
            {/if}

            <FieldFileButton
              label="画像をアップロード (AVIF自動変換)"
              icon="add_photo_alternate"
              accept="image/*"
              disabled={editor.isConverting}
              variant="border small"
              onselect={(files) =>
                void editor.replaceSelectedImageElementFile(files)}
            />

            <FieldDropdown
              bind:value={el.fit}
              label="フィット方式"
              full={true}
              options={[
                { value: "contain", label: "枠内に収める (contain)" },
                { value: "cover", label: "枠いっぱいに切り抜く (cover)" },
                { value: "fill", label: "縦横引き伸ばし (fill)" },
              ]}
            />
          {/if}
        {/if}
      </div>
    </aside>
  </div>
</div>

<style>
  .add-element-bar {
    display: grid;
    gap: 0.35rem;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .add-element-bar button {
    gap: 0.2rem;
    padding-inline: 0.35rem;
    white-space: nowrap;
  }

  .canvas-card {
    inline-size: 100%;
    margin-inline: auto;
    max-inline-size: calc((100vh - 18rem) * 16 / 9);
    overflow: hidden;
  }

  .canvas-column {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    min-width: 0;
  }

  .chip-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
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
    align-items: center;
    border-left: 3px solid transparent;
    display: flex;
    gap: 0.15rem;
    padding: 0.12rem 0.25rem;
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
    block-size: auto;
    flex: 1 1 auto;
    font-size: 0.92rem;
    gap: 0.45rem;
    justify-content: flex-start;
    line-height: 1.35;
    margin: 0;
    min-block-size: 2.25rem;
    min-width: 0;
    padding: 0.3rem 0.45rem;
  }

  .item-name-text {
    font-size: 0.92rem;
    font-weight: 500;
  }

  .layer-action-bar {
    display: grid;
    gap: 0.3rem;
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .layer-action-bar button {
    gap: 0.15rem;
    padding-inline: 0.25rem;
    white-space: nowrap;
  }

  .layer-icon-btn {
    block-size: 1.9rem;
    flex-shrink: 0;
    inline-size: 1.9rem;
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
    align-items: start;
    display: grid;
    gap: 0.75rem;
    grid-template-columns: clamp(20rem, 24vw, 32rem) minmax(0, 1fr) clamp(
        19.5rem,
        23vw,
        30rem
      );
  }

  .mobile-pane-tabs {
    display: none;
    gap: 0.35rem;
  }

  .muted-text {
    opacity: 0.78;
  }

  .pane-column {
    max-block-size: calc(100vh - 12.5rem);
    min-width: 0;
    overflow: hidden;
    padding: 0.85rem;
  }

  .pane-scroll {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    max-block-size: calc(100vh - 14.5rem);
    overflow-y: auto;
    padding: 0.1rem 0.25rem 0.25rem 0.1rem;
  }

  .preview-bar-row {
    align-items: center;
    gap: 0.45rem;
  }

  .preview-step-label {
    max-inline-size: 13rem;
  }

  .prop-grid-2 {
    display: grid;
    gap: 0.45rem;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .slide-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .step-controls {
    align-items: center;
    display: inline-flex;
    gap: 0.35rem;
    margin-inline-start: auto;
    min-width: 0;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .var-preview-strip {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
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
