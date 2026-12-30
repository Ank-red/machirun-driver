<script lang="ts">
  // --- Imports ---

  import {
    Button,
    Chip,
    ControlField,
    FileTrigger,
    IconButton,
    NumberInput,
    Select,
    TextArea,
    TextInput,
    Toolbar,
  } from "aquarim/svelte";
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

  const boundsFields: { key: BoundsFieldKey; label: string }[] = [
    { key: "x", label: "X" },
    { key: "y", label: "Y" },
    { key: "width", label: "幅" },
    { key: "height", label: "高さ" },
  ];

  const marginSides: { key: keyof LcdAlignMargins; label: string }[] = [
    { key: "top", label: "上" },
    { key: "bottom", label: "下" },
    { key: "left", label: "左" },
    { key: "right", label: "右" },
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
</script>

<!-- LCD Studio 右ペイン：スライド設定 & 選択中要素インスペクタ -->
<div class="aq-stack aq-gap-3 aq-p-3">
  {#if editor.currentSlide}
    <strong class="inspector-title">スライド設定</strong>
    <div class="prop-grid-2">
      <TextInput
        bind:value={editor.currentSlide.backgroundColor}
        label="背景色"
      />
      <NumberInput
        value={editor.currentSlide.durationSec}
        min={1}
        max={300}
        unit="秒"
        showSteppers={false}
        label="表示秒数"
        onchange={(v) => editor.updateCurrentSlideDuration(String(v), true)}
      />
    </div>
    <hr class="pane-divider" />
  {/if}

  {#if !el}
    <p class="aq-muted empty-hint">
      キャンバスまたはレイヤー一覧から要素を選ぶとプロパティを編集できます。
    </p>
  {:else}
    <div class="aq-cluster section-head">
      <strong class="inspector-title">要素プロパティ</strong>
      <div class="aq-cluster aq-gap-1">
        <IconButton
          icon="content_copy"
          size="sm"
          ariaLabel="要素を複製"
          onclick={() => editor.duplicateSelectedElement()}
        />
        <IconButton
          icon="delete"
          size="sm"
          ariaLabel="要素を削除"
          onclick={() => editor.removeElement(el.id)}
        />
      </div>
    </div>

    <TextInput bind:value={el.name} label="要素名" />

    <!-- 配置・端マージン整列・スナップ設定 -->
    <div class="aq-stack aq-gap-2 assist-box">
      <div class="aq-cluster section-head">
        <strong class="sub-title">配置・整列</strong>
        <div class="aq-cluster aq-gap-1">
          <Chip
            label="スナップ"
            icon="grid_guides"
            selected={layoutPrefs.snapEnabled}
            onclick={() => editor.toggleLcdSnapEnabled()}
          />
          <Chip
            label="余白枠"
            icon="crop_free"
            selected={layoutPrefs.showMarginGuide}
            onclick={() => editor.toggleLcdMarginGuide()}
          />
        </div>
      </div>

      <div class="aq-cluster aq-gap-2">
        <Toolbar ariaLabel="横方向のマージン整列">
          {#each horizontalAlignButtons as btn (btn.action)}
            <IconButton
              icon={btn.icon}
              size="sm"
              ariaLabel={btn.label}
              disabled={el.locked}
              onclick={() => editor.alignSelectedElement(btn.action)}
            />
          {/each}
        </Toolbar>

        <Toolbar ariaLabel="縦方向のマージン整列">
          {#each verticalAlignButtons as btn (btn.action)}
            <IconButton
              icon={btn.icon}
              size="sm"
              ariaLabel={btn.label}
              disabled={el.locked}
              onclick={() => editor.alignSelectedElement(btn.action)}
            />
          {/each}
        </Toolbar>
      </div>

      <div class="aq-cluster section-head">
        <span class="aq-muted margin-caption">画面端マージン (px)</span>
        <Chip
          label={layoutPrefs.uniformMargin ? "4辺共通" : "上下左右個別"}
          icon={layoutPrefs.uniformMargin ? "link" : "link_off"}
          selected={layoutPrefs.uniformMargin}
          onclick={() => editor.toggleLcdUniformMargin()}
        />
      </div>

      {#if layoutPrefs.uniformMargin}
        <ControlField label="上下左右マージン" htmlFor="lcd-margin-all">
          <div class="aq-input-box">
            <input
              id="lcd-margin-all"
              type="text"
              inputmode="decimal"
              class="aq-input mono-num"
              value={getMarginDisplayValue("all")}
              onfocus={() => handleMarginFocus("all")}
              oninput={(e) => (marginDraft = e.currentTarget.value)}
              onblur={(e) => commitMarginExpression("all", e.currentTarget)}
              onkeydown={(e) => handleMarginKeyDown(e, "all")}
            />
          </div>
        </ControlField>
      {:else}
        <div class="prop-grid-2">
          {#each marginSides as side (side.key)}
            <ControlField label={side.label} htmlFor={`lcd-margin-${side.key}`}>
              <div class="aq-input-box">
                <input
                  id={`lcd-margin-${side.key}`}
                  type="text"
                  inputmode="decimal"
                  class="aq-input mono-num"
                  value={getMarginDisplayValue(side.key)}
                  onfocus={() => handleMarginFocus(side.key)}
                  oninput={(e) => (marginDraft = e.currentTarget.value)}
                  onblur={(e) =>
                    commitMarginExpression(side.key, e.currentTarget)}
                  onkeydown={(e) => handleMarginKeyDown(e, side.key)}
                />
              </div>
            </ControlField>
          {/each}
        </div>
      {/if}

      <div class="aq-cluster aq-gap-1">
        {#each marginPresets as presetPx (presetPx)}
          <Chip
            label={`${presetPx}px`}
            selected={layoutPrefs.uniformMargin &&
              layoutPrefs.margins.left === presetPx}
            onclick={() => editor.setLcdMargin("all", presetPx)}
          />
        {/each}
      </div>
    </div>

    <!-- 座標・サイズ（計算式入力対応） -->
    <div class="prop-grid-2">
      {#each boundsFields as bf (bf.key)}
        <ControlField label={bf.label} htmlFor={`el-bounds-${bf.key}`}>
          <div class="aq-input-box">
            <input
              id={`el-bounds-${bf.key}`}
              type="text"
              inputmode="decimal"
              autocomplete="off"
              class="aq-input mono-num"
              disabled={el.locked}
              value={getBoundsDisplayValue(bf.key)}
              onfocus={() => handleBoundsFocus(bf.key)}
              oninput={(e) => (boundsDraft = e.currentTarget.value)}
              onblur={(e) => commitBoundsExpression(bf.key, e.currentTarget)}
              onkeydown={(e) => handleBoundsKeyDown(e, bf.key)}
            />
          </div>
        </ControlField>
      {/each}
    </div>

    {#if boundsFormulaPreview}
      <div
        class={[
          "formula-preview mono-num",
          !boundsFormulaPreview.valid && "is-invalid",
        ]}
        role="status"
      >
        {boundsFormulaPreview.text}
      </div>
    {:else}
      <p class="aq-muted formula-hint">
        式入力対応（例: <code class="mono-num">1280-w-24</code>,
        <code class="mono-num">W/2</code>, <code class="mono-num">50%</code>）
      </p>
    {/if}

    <NumberInput
      value={el.opacity}
      min={0}
      max={1}
      step={0.05}
      label="不透明度"
      onchange={(v) => {
        if (el) el.opacity = Number(v.toFixed(3));
      }}
    />

    <Select
      value={el.hideWhenEmptyVar ?? ""}
      options={hideVarOptions}
      label="空なら隠す"
      full
      onchange={(val) => {
        if (el) el.hideWhenEmptyVar = String(val) || undefined;
      }}
    />

    <hr class="pane-divider" />

    {#if el.type === "shape"}
      <Select
        value={el.shapeKind}
        label="図形種別"
        full
        options={[
          { value: "rect", label: "長方形 (角丸対応)" },
          { value: "ellipse", label: "楕円" },
          { value: "line", label: "線分" },
        ]}
        onchange={(val) => {
          if (el && el.type === "shape") {
            el.shapeKind = val as "rect" | "ellipse" | "line";
          }
        }}
      />

      {#if el.shapeKind === "rect"}
        <NumberInput
          value={el.borderRadius ?? 0}
          min={0}
          max={720}
          step={2}
          unit="px"
          label="角丸半径"
          onchange={(v) => {
            if (el && el.type === "shape") el.borderRadius = Math.round(v);
          }}
        />
      {/if}

      <TextInput bind:value={el.fillColor} label="塗りつぶし色" />
      <div class="aq-cluster aq-gap-1">
        <Chip
          label={"{route_color}"}
          onclick={() => {
            if (el && el.type === "shape") el.fillColor = "{route_color}";
          }}
        />
        <Chip
          label={"{custom_color}"}
          onclick={() => {
            if (el && el.type === "shape") el.fillColor = "{custom_color}";
          }}
        />
        <Chip
          label="透明"
          onclick={() => {
            if (el && el.type === "shape") el.fillColor = "transparent";
          }}
        />
      </div>

      <div class="prop-grid-2">
        <TextInput bind:value={el.strokeColor} label="枠線色" />
        <NumberInput
          value={el.strokeWidth}
          min={0}
          max={64}
          unit="px"
          showSteppers={false}
          label="枠線太さ"
          onchange={(v) => {
            if (el && el.type === "shape") el.strokeWidth = Math.round(v);
          }}
        />
      </div>
    {:else if el.type === "text"}
      <TextArea bind:value={el.template} rows={2} label="テキスト" />

      <div class="aq-stack aq-gap-1">
        <strong class="sub-title">動的変数を挿入</strong>
        <div class="aq-cluster aq-gap-1">
          {#each LCD_VARIABLE_DEFINITIONS.filter((v) => !v.isColor) as v (v.key)}
            <Chip
              label={v.token}
              onclick={() => editor.insertVariableIntoSelectedText(v.token)}
            />
          {/each}
        </div>
      </div>

      <div class="prop-grid-2">
        <NumberInput
          value={el.fontSize}
          min={8}
          max={300}
          unit="px"
          showSteppers={false}
          label="文字サイズ"
          onchange={(v) => {
            if (el && el.type === "text") el.fontSize = Math.round(v);
          }}
        />
        <Select
          value={el.fontWeight}
          label="太さ"
          full
          options={[
            { value: 400, label: "通常 (400)" },
            { value: 700, label: "太字 (700)" },
            { value: 900, label: "極太 (900)" },
          ]}
          onchange={(val) => {
            if (el && el.type === "text") {
              el.fontWeight = Number(val) as 400 | 700 | 900;
            }
          }}
        />
      </div>

      <div class="prop-grid-2">
        <TextInput bind:value={el.color} label="文字色" />
        <NumberInput
          value={el.strokeWidth}
          min={0}
          max={32}
          unit="px"
          showSteppers={false}
          label="縁取り太さ"
          onchange={(v) => {
            if (el && el.type === "text") el.strokeWidth = Math.round(v);
          }}
        />
      </div>

      <TextInput bind:value={el.strokeColor} label="縁取り色" />

      <div class="prop-grid-2">
        <Select
          value={el.align}
          label="横揃え"
          full
          options={[
            { value: "left", label: "左揃え" },
            { value: "center", label: "中央揃え" },
            { value: "right", label: "右揃え" },
          ]}
          onchange={(val) => {
            if (el && el.type === "text") {
              el.align = val as "left" | "center" | "right";
            }
          }}
        />
        <Select
          value={el.verticalAlign}
          label="縦揃え"
          full
          options={[
            { value: "top", label: "上" },
            { value: "middle", label: "中央" },
            { value: "bottom", label: "下" },
          ]}
          onchange={(val) => {
            if (el && el.type === "text") {
              el.verticalAlign = val as "top" | "middle" | "bottom";
            }
          }}
        />
      </div>

      <Select
        value={el.overflow}
        label="はみ出し"
        full
        options={[
          { value: "shrink", label: "自動縮小" },
          { value: "truncate", label: "省略 (...)" },
          { value: "wrap", label: "折り返し" },
        ]}
        onchange={(val) => {
          if (el && el.type === "text") {
            el.overflow = val as "shrink" | "truncate" | "wrap";
          }
        }}
      />
    {:else if el.type === "image"}
      <Select
        value={el.sourceMode}
        label="画像ソース種別"
        full
        options={[
          { value: "static", label: "固定画像" },
          { value: "slot", label: "連動画像枠" },
        ]}
        onchange={(val) => {
          if (el && el.type === "image") {
            el.sourceMode = val as "static" | "slot";
          }
        }}
      />

      {#if el.sourceMode === "static"}
        <Select
          value={el.imageId ?? ""}
          options={editor.imageOptions}
          searchable={editor.imageOptions.length >= 10}
          label="画像"
          full
          onchange={(val) => {
            if (el && el.type === "image") {
              el.imageId = String(val);
              editor.pruneUnusedImages();
            }
          }}
        />
      {:else}
        <Select
          value={el.layerSlotKey ?? ""}
          options={editor.layerSlotOptions}
          label="連動枠"
          full
          onchange={(val) => {
            if (el && el.type === "image") {
              el.layerSlotKey = String(val);
            }
          }}
        />
        <Button
          variant="outlined"
          size="sm"
          icon="table_chart"
          full
          onclick={() =>
            editor.fareStage.openDialog({
              slotKey: (el.type === "image" && el.layerSlotKey) || "fare",
              direction: editor.previewDirection,
            })}
        >
          ステージ移行・運賃表を設定
        </Button>
      {/if}

      <FileTrigger
        buttonLabel="画像ファイルを選択"
        icon="add_photo_alternate"
        accept="image/*"
        variant="outlined"
        disabled={editor.isConverting}
        onFiles={(files) => void editor.replaceSelectedImageElementFile(files)}
      />

      <Select
        value={el.fit}
        label="表示方法"
        full
        options={[
          { value: "contain", label: "全体を表示" },
          { value: "cover", label: "切り抜き" },
          { value: "fill", label: "引き伸ばし" },
        ]}
        onchange={(val) => {
          if (el && el.type === "image") {
            el.fit = val as "contain" | "cover" | "fill";
          }
        }}
      />
    {/if}
  {/if}
</div>

<style>
  .assist-box {
    padding: var(--aq-space-3);
    background-color: var(--surface-container);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .empty-hint {
    margin: 0;
    font-size: 0.84rem;
    line-height: 1.5;
  }

  .formula-hint {
    margin: 0;
    font-size: 0.76rem;
    line-height: 1.4;
  }

  .formula-preview {
    padding: 0.25rem 0.55rem;
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--on-primary-container);
    background-color: var(--primary-container);
    border: 1px solid var(--primary);
    border-radius: var(--aq-radius-xs);
  }

  .formula-preview.is-invalid {
    color: var(--on-error-container);
    background-color: var(--error-container);
    border-color: var(--error);
  }

  .inspector-title {
    font-size: 0.88rem;
  }

  .margin-caption {
    font-size: 0.78rem;
  }

  .pane-divider {
    inline-size: 100%;
    margin: 0;
    border: 0;
    border-block-start: 1px solid var(--outline-variant);
  }

  .prop-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--aq-space-2);
  }

  .section-head {
    justify-content: space-between;
    align-items: center;
  }

  .sub-title {
    font-size: 0.82rem;
  }
</style>
