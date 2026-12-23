<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import { LCD_VARIABLE_DEFINITIONS } from "../core/preset.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";

  // --- Props ---

  let { editor }: { editor: EditorState } = $props();

  const hideVarOptions = [
    { value: "", label: "常に表示" },
    ...LCD_VARIABLE_DEFINITIONS.filter((v) => !v.isColor).map((v) => ({
      value: v.token,
      label: `${v.token} (${v.label})`,
    })),
  ];

  let el = $derived(editor.selectedElement);
</script>

<!-- LCD Studio 右ペイン：スライド設定 & 選択中要素インスペクタ -->
<aside
  class={[
    "pane-column surface-container-low border small-round",
    editor.lcdMobilePane !== "inspector" && "mobile-hidden",
  ]}
>
  <div class="pane-scroll">
    {#if editor.currentSlide}
      <span class="small-text bold">スライド</span>
      <div class="prop-grid-2">
        <div class="field label border small no-margin">
          <input
            id="lcd-slide-bg"
            name="slideBackgroundColor"
            type="text"
            bind:value={editor.currentSlide.backgroundColor}
          />
          <label for="lcd-slide-bg">背景色</label>
        </div>
        <div class="field label border small no-margin">
          <input
            id="lcd-slide-sec"
            name="slideDurationSec"
            type="number"
            class="mono-num"
            min="1"
            max="300"
            value={editor.currentSlide.durationSec}
            oninput={(e) =>
              editor.updateCurrentSlideDuration(e.currentTarget.value, false)}
            onchange={(e) => {
              editor.updateCurrentSlideDuration(e.currentTarget.value, true);
              if (editor.currentSlide) {
                e.currentTarget.value = String(editor.currentSlide.durationSec);
              }
            }}
          />
          <label for="lcd-slide-sec">秒数</label>
        </div>
      </div>
      <hr />
    {/if}

    {#if !el}
      <p class="small-text muted-text">レイヤーを選ぶと設定できます</p>
    {:else}
      <div class="row">
        <span class="small-text bold max">プロパティ</span>
        <button
          type="button"
          class="circle transparent small"
          title="複製"
          aria-label="複製"
          onclick={() => editor.duplicateSelectedElement()}
        >
          <i>content_copy</i>
        </button>
        <button
          type="button"
          class="circle transparent small"
          title="削除"
          aria-label="削除"
          onclick={() => editor.removeElement(el.id)}
        >
          <i>delete</i>
        </button>
      </div>

      <div class="field label border small no-margin">
        <input
          id="el-name"
          name="elementName"
          type="text"
          bind:value={el.name}
        />
        <label for="el-name">名前</label>
      </div>

      <div class="prop-grid-2">
        <div class="field label border small no-margin">
          <input
            id="el-x"
            name="elementX"
            type="number"
            class="mono-num"
            bind:value={el.x}
          />
          <label for="el-x">X</label>
        </div>
        <div class="field label border small no-margin">
          <input
            id="el-y"
            name="elementY"
            type="number"
            class="mono-num"
            bind:value={el.y}
          />
          <label for="el-y">Y</label>
        </div>
        <div class="field label border small no-margin">
          <input
            id="el-w"
            name="elementWidth"
            type="number"
            class="mono-num"
            min="1"
            bind:value={el.width}
          />
          <label for="el-w">幅</label>
        </div>
        <div class="field label border small no-margin">
          <input
            id="el-h"
            name="elementHeight"
            type="number"
            class="mono-num"
            min="1"
            bind:value={el.height}
          />
          <label for="el-h">高さ</label>
        </div>
      </div>

      <div class="field label border small no-margin">
        <input
          id="el-opacity"
          name="elementOpacity"
          type="number"
          class="mono-num"
          min="0"
          max="1"
          step="0.05"
          bind:value={el.opacity}
        />
        <label for="el-opacity">不透明度</label>
      </div>

      <FieldDropdown
        value={el.hideWhenEmptyVar ?? ""}
        options={hideVarOptions}
        label="空なら隠す"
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
              name="shapeBorderRadius"
              type="number"
              class="mono-num"
              min="0"
              bind:value={el.borderRadius}
            />
            <label for="shape-radius">角丸半径 (px)</label>
          </div>
        {/if}

        <div class="field label border small no-margin">
          <input
            id="shape-fill"
            name="shapeFillColor"
            type="text"
            bind:value={el.fillColor}
          />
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
              name="shapeStrokeColor"
              type="text"
              bind:value={el.strokeColor}
            />
            <label for="shape-stroke">枠線色</label>
          </div>
          <div class="field label border small no-margin">
            <input
              id="shape-sw"
              name="shapeStrokeWidth"
              type="number"
              class="mono-num"
              min="0"
              bind:value={el.strokeWidth}
            />
            <label for="shape-sw">枠線太さ</label>
          </div>
        </div>
      {:else if el.type === "text"}
        <div class="field textarea label border small no-margin">
          <textarea
            id="text-template"
            name="textTemplate"
            rows="2"
            bind:value={el.template}></textarea>
          <label for="text-template">テキスト</label>
        </div>

        <div class="small-text bold">変数</div>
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
              name="textFontSize"
              type="number"
              class="mono-num"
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
            <input
              id="text-color"
              name="textColor"
              type="text"
              bind:value={el.color}
            />
            <label for="text-color">文字色</label>
          </div>
          <div class="field label border small no-margin">
            <input
              id="text-stroke-w"
              name="textStrokeWidth"
              type="number"
              class="mono-num"
              min="0"
              bind:value={el.strokeWidth}
            />
            <label for="text-stroke-w">縁取り太さ</label>
          </div>
        </div>

        <div class="field label border small no-margin">
          <input
            id="text-stroke-c"
            name="textStrokeColor"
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
          label="はみ出し"
          full={true}
          options={[
            { value: "shrink", label: "自動縮小" },
            { value: "truncate", label: "省略 (...)" },
            { value: "wrap", label: "折り返し" },
          ]}
        />
      {:else if el.type === "image"}
        <FieldDropdown
          bind:value={el.sourceMode}
          label="種別"
          full={true}
          options={[
            { value: "static", label: "固定画像" },
            { value: "slot", label: "連動画像枠" },
          ]}
        />

        {#if el.sourceMode === "static"}
          <FieldDropdown
            value={el.imageId ?? ""}
            options={editor.imageOptions}
            label="画像"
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
            label="連動枠"
            full={true}
            onchange={(val) => {
              el.layerSlotKey = val;
            }}
          />
        {/if}

        <FieldFileButton
          label="画像を選択"
          icon="add_photo_alternate"
          accept="image/*"
          disabled={editor.isConverting}
          variant="border small"
          onselect={(files) =>
            void editor.replaceSelectedImageElementFile(files)}
        />

        <FieldDropdown
          bind:value={el.fit}
          label="表示方法"
          full={true}
          options={[
            { value: "contain", label: "全体を表示" },
            { value: "cover", label: "切り抜き" },
            { value: "fill", label: "引き伸ばし" },
          ]}
        />
      {/if}
    {/if}
  </div>
</aside>

<style>
  .chip-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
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

  .prop-grid-2 {
    display: grid;
    gap: 0.45rem;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  @media (max-width: 1120px) {
    .mobile-hidden {
      display: none;
    }

    .pane-column,
    .pane-scroll {
      max-block-size: none;
    }
  }
</style>
