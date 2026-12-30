<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import {
    evaluateLayoutExpression,
    isCompoundLayoutExpression,
  } from "../core/lcdLayoutAssist.ts";
  import type {
    LcdAlignMargins,
    LcdElementAlignAction,
  } from "../core/lcdLayoutAssist.ts";
  import {
    LCD_VARIABLE_DEFINITIONS,
    LCD_VIRTUAL_HEIGHT,
    LCD_VIRTUAL_WIDTH,
  } from "../core/preset.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";

  // --- Props ---

  let { editor }: { editor: EditorState } = $props();

  type BoundsFieldKey = "x" | "y" | "width" | "height";
  type MarginSideKey = "all" | keyof LcdAlignMargins;

  const marginPresets = [0, 16, 24, 32, 48] as const;

  const horizontalAlignButtons: {
    action: LcdElementAlignAction;
    icon: string;
    label: string;
  }[] = [
    {
      action: "left",
      icon: "align_horizontal_left",
      label: "左マージンへ左揃え",
    },
    {
      action: "center-x",
      icon: "align_horizontal_center",
      label: "左右中央揃え",
    },
    {
      action: "right",
      icon: "align_horizontal_right",
      label: "右マージンへ右揃え",
    },
    {
      action: "fit-width",
      icon: "fit_page_width",
      label: "左右マージン幅に合わせる",
    },
  ];

  const verticalAlignButtons: {
    action: LcdElementAlignAction;
    icon: string;
    label: string;
  }[] = [
    { action: "top", icon: "align_vertical_top", label: "上マージンへ上揃え" },
    {
      action: "center-y",
      icon: "align_vertical_center",
      label: "上下中央揃え",
    },
    {
      action: "bottom",
      icon: "align_vertical_bottom",
      label: "下マージンへ下揃え",
    },
    {
      action: "fit-height",
      icon: "fit_page_height",
      label: "上下マージン高さに合わせる",
    },
  ];

  const hideVarOptions = [
    { value: "", label: "常に表示" },
    ...LCD_VARIABLE_DEFINITIONS.filter((v) => !v.isColor).map((v) => ({
      value: v.token,
      label: `${v.token} (${v.label})`,
    })),
  ];

  let el = $derived(editor.selectedElement);
  let layoutPrefs = $derived(editor.preview.layoutPrefs);

  let activeBoundsField = $state<BoundsFieldKey | null>(null);
  let boundsDraft = $state("");
  let boundsOriginRect = $state<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  let activeMarginField = $state<MarginSideKey | null>(null);
  let marginDraft = $state("");

  function percentBaseForField(field: BoundsFieldKey): number {
    return field === "x" || field === "width"
      ? LCD_VIRTUAL_WIDTH
      : LCD_VIRTUAL_HEIGHT;
  }

  function clampPreviewFieldValue(
    field: BoundsFieldKey,
    val: number,
    minSize: number,
  ): number {
    if (field === "width") {
      return Math.min(3840, Math.max(minSize, Math.round(val)));
    }
    if (field === "height") {
      return Math.min(2160, Math.max(minSize, Math.round(val)));
    }
    if (field === "x") {
      return Math.min(2560, Math.max(-2560, Math.round(val)));
    }
    return Math.min(1440, Math.max(-1440, Math.round(val)));
  }

  let boundsFormulaPreview = $derived.by(() => {
    if (!activeBoundsField || !isCompoundLayoutExpression(boundsDraft)) {
      return null;
    }
    const baseRect =
      boundsOriginRect ??
      (el
        ? { x: el.x, y: el.y, width: el.width, height: el.height }
        : undefined);
    const val = evaluateLayoutExpression(boundsDraft, {
      percentBase: percentBaseForField(activeBoundsField),
      rect: baseRect,
      margins: layoutPrefs.margins,
    });
    if (val === null) return { valid: false, text: "式を確認してください" };
    const isLine = el?.type === "shape" && el.shapeKind === "line";
    const rounded = clampPreviewFieldValue(
      activeBoundsField,
      val,
      isLine ? 0 : 8,
    );
    return { valid: true, text: `= ${rounded} px` };
  });

  function getBoundsDisplayValue(field: BoundsFieldKey): string {
    if (!el) return "";
    if (activeBoundsField === field) return boundsDraft;
    return String(el[field]);
  }

  function handleBoundsFocus(field: BoundsFieldKey): void {
    if (!el) return;
    activeBoundsField = field;
    boundsDraft = String(el[field]);
    boundsOriginRect = {
      x: el.x,
      y: el.y,
      width: el.width,
      height: el.height,
    };
  }

  function commitBoundsExpression(
    field: BoundsFieldKey,
    inputEl?: HTMLInputElement,
  ): void {
    if (!el || el.locked) {
      activeBoundsField = null;
      boundsOriginRect = null;
      if (el && inputEl) inputEl.value = String(el[field]);
      return;
    }
    const raw = activeBoundsField === field ? boundsDraft : String(el[field]);
    const evaluated = evaluateLayoutExpression(raw, {
      percentBase: percentBaseForField(field),
      rect: boundsOriginRect ?? {
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
      },
      margins: layoutPrefs.margins,
    });
    if (evaluated !== null) {
      const nextRect = {
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
      };
      nextRect[field] = Math.round(evaluated);
      editor.updateElementBounds(el.id, nextRect);
    }
    activeBoundsField = null;
    boundsOriginRect = null;
    if (inputEl) {
      inputEl.value = String(el[field]);
    }
  }

  function isSaveShortcutEvent(e: KeyboardEvent): boolean {
    return (
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      (e.key.toLowerCase() === "s" || e.code === "KeyS")
    );
  }

  function handleBoundsKeyDown(e: KeyboardEvent, field: BoundsFieldKey): void {
    if (e.isComposing || !el) return;
    const targetInput = e.currentTarget as HTMLInputElement;
    if (isSaveShortcutEvent(e)) {
      commitBoundsExpression(field, targetInput);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      commitBoundsExpression(field, targetInput);
      targetInput.blur();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      activeBoundsField = null;
      boundsOriginRect = null;
      targetInput.value = String(el[field]);
      targetInput.blur();
      return;
    }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !el.locked) {
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1);
      const nextRect = {
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
      };
      nextRect[field] = el[field] + step;
      editor.updateElementBounds(el.id, nextRect);
      boundsDraft = String(el[field]);
      boundsOriginRect = {
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
      };
    }
  }

  function getMarginDisplayValue(side: MarginSideKey): string {
    if (activeMarginField === side) return marginDraft;
    const key = side === "all" ? "left" : side;
    return String(layoutPrefs.margins[key]);
  }

  function handleMarginFocus(side: MarginSideKey): void {
    activeMarginField = side;
    const key = side === "all" ? "left" : side;
    marginDraft = String(layoutPrefs.margins[key]);
    editor.preview.isMarginFieldFocused = true;
  }

  function commitMarginExpression(
    side: MarginSideKey,
    inputEl?: HTMLInputElement,
  ): void {
    const base =
      side === "top" || side === "bottom"
        ? LCD_VIRTUAL_HEIGHT
        : LCD_VIRTUAL_WIDTH;
    const evaluated = evaluateLayoutExpression(marginDraft, {
      percentBase: base,
      margins: layoutPrefs.margins,
    });
    if (evaluated !== null) {
      editor.setLcdMargin(side, evaluated);
    }
    activeMarginField = null;
    editor.preview.isMarginFieldFocused = false;
    if (inputEl) {
      const key = side === "all" ? "left" : side;
      inputEl.value = String(layoutPrefs.margins[key]);
    }
  }

  function handleMarginKeyDown(e: KeyboardEvent, side: MarginSideKey): void {
    if (e.isComposing) return;
    const targetInput = e.currentTarget as HTMLInputElement;
    if (isSaveShortcutEvent(e)) {
      commitMarginExpression(side, targetInput);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      commitMarginExpression(side, targetInput);
      targetInput.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      activeMarginField = null;
      editor.preview.isMarginFieldFocused = false;
      const key = side === "all" ? "left" : side;
      targetInput.value = String(layoutPrefs.margins[key]);
      targetInput.blur();
    }
  }

  function applyClampedNumberInput(
    rawValue: string,
    opts: { min: number; max: number; integer?: boolean },
    assign: (val: number) => void,
  ): void {
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.min(opts.max, Math.max(opts.min, parsed));
    assign(opts.integer ? Math.round(clamped) : clamped);
  }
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

      <!-- 配置・端マージン整列・スナップ設定 -->
      <div class="layout-assist-box surface-container round small-padding">
        <div class="row wrap compact-assist-row">
          <span class="small-text bold max">配置・整列</span>
          <button
            type="button"
            class={layoutPrefs.snapEnabled
              ? "chip tiny primary no-margin"
              : "chip tiny border no-margin"}
            aria-pressed={layoutPrefs.snapEnabled}
            title="ドラッグ・リサイズ時に他要素の角・中心や画面マージンへ吸着します（Alt押下中は一時解除）"
            onclick={() => editor.toggleLcdSnapEnabled()}
          >
            <i>grid_guides</i>
            <span>スナップ</span>
          </button>
          <button
            type="button"
            class={layoutPrefs.showMarginGuide
              ? "chip tiny primary no-margin"
              : "chip tiny border no-margin"}
            aria-pressed={layoutPrefs.showMarginGuide}
            title="キャンバス上に端マージンの基準枠を常時表示します"
            onclick={() => editor.toggleLcdMarginGuide()}
          >
            <i>crop_free</i>
            <span>余白枠</span>
          </button>
        </div>

        <div
          class="align-toolbar-grid"
          role="toolbar"
          aria-label="要素のマージン整列"
        >
          <div class="align-btn-group" role="group" aria-label="横方向の整列">
            {#each horizontalAlignButtons as btn (btn.action)}
              <button
                type="button"
                class="border small no-margin align-icon-btn"
                disabled={el.locked}
                aria-label={btn.label}
                title={btn.label}
                onclick={() => editor.alignSelectedElement(btn.action)}
              >
                <i>{btn.icon}</i>
              </button>
            {/each}
          </div>
          <div class="align-btn-group" role="group" aria-label="縦方向の整列">
            {#each verticalAlignButtons as btn (btn.action)}
              <button
                type="button"
                class="border small no-margin align-icon-btn"
                disabled={el.locked}
                aria-label={btn.label}
                title={btn.label}
                onclick={() => editor.alignSelectedElement(btn.action)}
              >
                <i>{btn.icon}</i>
              </button>
            {/each}
          </div>
        </div>

        <div class="row wrap compact-assist-row">
          <span class="small-text muted-text max">画面端マージン (px)</span>
          <button
            type="button"
            class={layoutPrefs.uniformMargin
              ? "chip tiny primary no-margin"
              : "chip tiny border no-margin"}
            aria-pressed={layoutPrefs.uniformMargin}
            title="上下左右のマージンを同じ値で連動させるか、個別指定するか切り替えます"
            onclick={() => editor.toggleLcdUniformMargin()}
          >
            <i>{layoutPrefs.uniformMargin ? "link" : "link_off"}</i>
            <span>{layoutPrefs.uniformMargin ? "4辺共通" : "上下左右個別"}</span
            >
          </button>
        </div>

        {#if layoutPrefs.uniformMargin}
          <div class="field label border small no-margin">
            <input
              id="lcd-margin-all"
              name="lcdMarginAll"
              type="text"
              inputmode="decimal"
              class="mono-num"
              value={getMarginDisplayValue("all")}
              onfocus={() => handleMarginFocus("all")}
              oninput={(e) => (marginDraft = e.currentTarget.value)}
              onblur={(e) => commitMarginExpression("all", e.currentTarget)}
              onkeydown={(e) => handleMarginKeyDown(e, "all")}
            />
            <label for="lcd-margin-all">上下左右マージン</label>
          </div>
        {:else}
          <div class="prop-grid-4">
            <div class="field label border small no-margin">
              <input
                id="lcd-margin-top"
                name="lcdMarginTop"
                type="text"
                inputmode="decimal"
                class="mono-num"
                value={getMarginDisplayValue("top")}
                onfocus={() => handleMarginFocus("top")}
                oninput={(e) => (marginDraft = e.currentTarget.value)}
                onblur={(e) => commitMarginExpression("top", e.currentTarget)}
                onkeydown={(e) => handleMarginKeyDown(e, "top")}
              />
              <label for="lcd-margin-top">上</label>
            </div>
            <div class="field label border small no-margin">
              <input
                id="lcd-margin-bottom"
                name="lcdMarginBottom"
                type="text"
                inputmode="decimal"
                class="mono-num"
                value={getMarginDisplayValue("bottom")}
                onfocus={() => handleMarginFocus("bottom")}
                oninput={(e) => (marginDraft = e.currentTarget.value)}
                onblur={(e) =>
                  commitMarginExpression("bottom", e.currentTarget)}
                onkeydown={(e) => handleMarginKeyDown(e, "bottom")}
              />
              <label for="lcd-margin-bottom">下</label>
            </div>
            <div class="field label border small no-margin">
              <input
                id="lcd-margin-left"
                name="lcdMarginLeft"
                type="text"
                inputmode="decimal"
                class="mono-num"
                value={getMarginDisplayValue("left")}
                onfocus={() => handleMarginFocus("left")}
                oninput={(e) => (marginDraft = e.currentTarget.value)}
                onblur={(e) => commitMarginExpression("left", e.currentTarget)}
                onkeydown={(e) => handleMarginKeyDown(e, "left")}
              />
              <label for="lcd-margin-left">左</label>
            </div>
            <div class="field label border small no-margin">
              <input
                id="lcd-margin-right"
                name="lcdMarginRight"
                type="text"
                inputmode="decimal"
                class="mono-num"
                value={getMarginDisplayValue("right")}
                onfocus={() => handleMarginFocus("right")}
                oninput={(e) => (marginDraft = e.currentTarget.value)}
                onblur={(e) => commitMarginExpression("right", e.currentTarget)}
                onkeydown={(e) => handleMarginKeyDown(e, "right")}
              />
              <label for="lcd-margin-right">右</label>
            </div>
          </div>
        {/if}

        <div class="chip-wrap">
          {#each marginPresets as presetPx (presetPx)}
            <button
              type="button"
              class={layoutPrefs.uniformMargin &&
              layoutPrefs.margins.left === presetPx
                ? "chip tiny primary no-margin mono-num"
                : "chip tiny border no-margin mono-num"}
              onclick={() => editor.setLcdMargin("all", presetPx)}
            >
              {presetPx}px
            </button>
          {/each}
        </div>
      </div>

      <!-- 座標・サイズ（計算式入力対応） -->
      <div class="prop-grid-2">
        <div class="field label border small no-margin">
          <input
            id="el-x"
            name="elementX"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            class="mono-num"
            disabled={el.locked}
            value={getBoundsDisplayValue("x")}
            onfocus={() => handleBoundsFocus("x")}
            oninput={(e) => (boundsDraft = e.currentTarget.value)}
            onblur={(e) => commitBoundsExpression("x", e.currentTarget)}
            onkeydown={(e) => handleBoundsKeyDown(e, "x")}
          />
          <label for="el-x">X</label>
        </div>
        <div class="field label border small no-margin">
          <input
            id="el-y"
            name="elementY"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            class="mono-num"
            disabled={el.locked}
            value={getBoundsDisplayValue("y")}
            onfocus={() => handleBoundsFocus("y")}
            oninput={(e) => (boundsDraft = e.currentTarget.value)}
            onblur={(e) => commitBoundsExpression("y", e.currentTarget)}
            onkeydown={(e) => handleBoundsKeyDown(e, "y")}
          />
          <label for="el-y">Y</label>
        </div>
        <div class="field label border small no-margin">
          <input
            id="el-w"
            name="elementWidth"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            class="mono-num"
            disabled={el.locked}
            value={getBoundsDisplayValue("width")}
            onfocus={() => handleBoundsFocus("width")}
            oninput={(e) => (boundsDraft = e.currentTarget.value)}
            onblur={(e) => commitBoundsExpression("width", e.currentTarget)}
            onkeydown={(e) => handleBoundsKeyDown(e, "width")}
          />
          <label for="el-w">幅</label>
        </div>
        <div class="field label border small no-margin">
          <input
            id="el-h"
            name="elementHeight"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            class="mono-num"
            disabled={el.locked}
            value={getBoundsDisplayValue("height")}
            onfocus={() => handleBoundsFocus("height")}
            oninput={(e) => (boundsDraft = e.currentTarget.value)}
            onblur={(e) => commitBoundsExpression("height", e.currentTarget)}
            onkeydown={(e) => handleBoundsKeyDown(e, "height")}
          />
          <label for="el-h">高さ</label>
        </div>
      </div>

      {#if boundsFormulaPreview}
        <div
          class={[
            "formula-preview-chip small-round mono-num",
            !boundsFormulaPreview.valid && "invalid",
          ]}
          role="status"
        >
          {boundsFormulaPreview.text}
        </div>
      {:else}
        <p class="small-text muted-text formula-hint no-margin">
          式入力対応（例: <code class="mono-num">1280-w-24</code>,
          <code class="mono-num">W/2</code>, <code class="mono-num">50%</code>）
        </p>
      {/if}

      <div class="field label border small no-margin">
        <input
          id="el-opacity"
          name="elementOpacity"
          type="number"
          class="mono-num"
          min="0"
          max="1"
          step="0.05"
          value={el.opacity}
          oninput={(e) =>
            applyClampedNumberInput(
              e.currentTarget.value,
              { min: 0, max: 1 },
              (v) => {
                if (el) el.opacity = Number(v.toFixed(3));
              },
            )}
          onchange={(e) => {
            applyClampedNumberInput(
              e.currentTarget.value,
              { min: 0, max: 1 },
              (v) => {
                if (el) el.opacity = Number(v.toFixed(3));
              },
            );
            if (el) e.currentTarget.value = String(el.opacity);
          }}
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
              max="720"
              value={el.borderRadius ?? 0}
              oninput={(e) =>
                applyClampedNumberInput(
                  e.currentTarget.value,
                  { min: 0, max: 720, integer: true },
                  (v) => {
                    if (el && el.type === "shape") el.borderRadius = v;
                  },
                )}
              onchange={(e) => {
                applyClampedNumberInput(
                  e.currentTarget.value,
                  { min: 0, max: 720, integer: true },
                  (v) => {
                    if (el && el.type === "shape") el.borderRadius = v;
                  },
                );
                if (el && el.type === "shape") {
                  e.currentTarget.value = String(el.borderRadius ?? 0);
                }
              }}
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
              max="64"
              value={el.strokeWidth}
              oninput={(e) =>
                applyClampedNumberInput(
                  e.currentTarget.value,
                  { min: 0, max: 64, integer: true },
                  (v) => {
                    if (el && el.type === "shape") el.strokeWidth = v;
                  },
                )}
              onchange={(e) => {
                applyClampedNumberInput(
                  e.currentTarget.value,
                  { min: 0, max: 64, integer: true },
                  (v) => {
                    if (el && el.type === "shape") el.strokeWidth = v;
                  },
                );
                if (el && el.type === "shape") {
                  e.currentTarget.value = String(el.strokeWidth);
                }
              }}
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
              value={el.fontSize}
              oninput={(e) =>
                applyClampedNumberInput(
                  e.currentTarget.value,
                  { min: 8, max: 300, integer: true },
                  (v) => {
                    if (el && el.type === "text") el.fontSize = v;
                  },
                )}
              onchange={(e) => {
                applyClampedNumberInput(
                  e.currentTarget.value,
                  { min: 8, max: 300, integer: true },
                  (v) => {
                    if (el && el.type === "text") el.fontSize = v;
                  },
                );
                if (el && el.type === "text") {
                  e.currentTarget.value = String(el.fontSize);
                }
              }}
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
              max="32"
              value={el.strokeWidth}
              oninput={(e) =>
                applyClampedNumberInput(
                  e.currentTarget.value,
                  { min: 0, max: 32, integer: true },
                  (v) => {
                    if (el && el.type === "text") el.strokeWidth = v;
                  },
                )}
              onchange={(e) => {
                applyClampedNumberInput(
                  e.currentTarget.value,
                  { min: 0, max: 32, integer: true },
                  (v) => {
                    if (el && el.type === "text") el.strokeWidth = v;
                  },
                );
                if (el && el.type === "text") {
                  e.currentTarget.value = String(el.strokeWidth);
                }
              }}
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
          <button
            type="button"
            class="border small no-margin"
            onclick={() =>
              editor.fareStage.openDialog({
                slotKey: el.layerSlotKey || "fare",
                direction: editor.previewDirection,
              })}
          >
            <i aria-hidden="true">table_chart</i>
            <span>ステージ移行・運賃表を設定</span>
          </button>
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

  .prop-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.45rem;
  }

  .prop-grid-4 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.35rem;
  }

  .layout-assist-box {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .compact-assist-row {
    align-items: center;
    gap: 0.3rem;
  }

  .align-toolbar-grid {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .align-btn-group {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.28rem;
  }

  .align-icon-btn {
    justify-content: center;
    min-inline-size: 0;
    padding-inline: 0.2rem;
  }

  .formula-hint {
    font-size: 0.74rem;
    line-height: 1.35;
  }

  .formula-preview-chip {
    padding: 0.25rem 0.5rem;
    font-size: 0.8rem;
    font-weight: 700;
    background-color: color-mix(in srgb, var(--primary) 16%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary) 50%, transparent);
  }

  .formula-preview-chip.invalid {
    background-color: color-mix(in srgb, var(--error) 16%, transparent);
    border-color: color-mix(in srgb, var(--error) 55%, transparent);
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
