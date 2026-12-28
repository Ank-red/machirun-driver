<script lang="ts">
  // --- Imports ---

  import { onDestroy } from "svelte";
  import { computeSnappedBounds } from "../core/lcdLayoutAssist.ts";
  import type {
    LcdAlignMargins,
    LcdSnapGuideLine,
  } from "../core/lcdLayoutAssist.ts";
  import {
    isLcdElementRenderable,
    LcdImageCache,
    renderLcdSlideToContext,
  } from "../core/lcdRenderer";
  import { LCD_VIRTUAL_HEIGHT, LCD_VIRTUAL_WIDTH } from "../core/preset";
  import type {
    DirectionId,
    LayerOperationValue,
    LayerSlot,
    LcdElement,
    LcdSlide,
    LcdVariableMap,
  } from "../core/types";

  // --- Props ---

  let {
    slide,
    variables,
    layerSlots = {},
    imageUrls = {},
    activeLayerIndices = {},
    direction = "outbound",
    selectedElementId = "",
    interactive = true,
    snapEnabled = true,
    showMarginGuide = false,
    margins = { top: 24, right: 24, bottom: 24, left: 24 },
    onselectelement,
    onupdatebounds,
  }: {
    slide?: LcdSlide;
    variables: LcdVariableMap;
    layerSlots?: Record<string, LayerSlot>;
    imageUrls?: Record<string, string>;
    activeLayerIndices?: Record<string, LayerOperationValue>;
    direction?: DirectionId;
    selectedElementId?: string;
    interactive?: boolean;
    snapEnabled?: boolean;
    showMarginGuide?: boolean;
    margins?: LcdAlignMargins;
    onselectelement?: (id: string) => void;
    onupdatebounds?: (
      id: string,
      rect: { x: number; y: number; width: number; height: number },
    ) => void;
  } = $props();

  // --- Local Canvas & Interaction State ---

  type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

  interface DragSession {
    mode: "move" | ResizeHandle;
    elementId: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    originW: number;
    originH: number;
  }

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let stageEl = $state<HTMLDivElement | null>(null);
  let imageCacheRev = $state(1);
  let dragSession = $state<DragSession | null>(null);
  let activeSnapGuides = $state<LcdSnapGuideLine[]>([]);

  const imageCache = new LcdImageCache(() => {
    imageCacheRev = imageCache.getRevision();
  });

  const resizeHandles: ResizeHandle[] = [
    "nw",
    "n",
    "ne",
    "e",
    "se",
    "s",
    "sw",
    "w",
  ];

  // --- Derived ---

  let selectedElement = $derived<LcdElement | null>(
    slide?.elements.find((e) => e.id === selectedElementId) ?? null,
  );

  let selectedRectPct = $derived(
    selectedElement
      ? {
          left: (selectedElement.x / LCD_VIRTUAL_WIDTH) * 100,
          top: (selectedElement.y / LCD_VIRTUAL_HEIGHT) * 100,
          width: (selectedElement.width / LCD_VIRTUAL_WIDTH) * 100,
          height: (selectedElement.height / LCD_VIRTUAL_HEIGHT) * 100,
        }
      : null,
  );

  let marginRectPct = $derived.by(() => {
    const hasAny =
      margins.top > 0 ||
      margins.right > 0 ||
      margins.bottom > 0 ||
      margins.left > 0;
    if (!hasAny) return null;
    const w = Math.max(0, LCD_VIRTUAL_WIDTH - margins.left - margins.right);
    const h = Math.max(0, LCD_VIRTUAL_HEIGHT - margins.top - margins.bottom);
    const isUniform =
      margins.top === margins.right &&
      margins.right === margins.bottom &&
      margins.bottom === margins.left;
    return {
      left: (margins.left / LCD_VIRTUAL_WIDTH) * 100,
      top: (margins.top / LCD_VIRTUAL_HEIGHT) * 100,
      width: (w / LCD_VIRTUAL_WIDTH) * 100,
      height: (h / LCD_VIRTUAL_HEIGHT) * 100,
      label: isUniform
        ? `端マージン ${margins.left}px`
        : `端マージン 上${margins.top} 右${margins.right} 下${margins.bottom} 左${margins.left}`,
    };
  });

  // --- Effects ---

  $effect(() => {
    imageCache.syncUrls(imageUrls);
  });

  $effect(() => {
    // リアクティブ依存を明示的に購読して 100% WYSIWYG 再描画
    void imageCacheRev;
    if (!canvasEl) return;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;

    const slideSnap = slide ? $state.snapshot(slide) : undefined;
    const varsSnap = $state.snapshot(variables);
    const slotsSnap = $state.snapshot(layerSlots);
    const layersSnap = $state.snapshot(activeLayerIndices);

    renderLcdSlideToContext(ctx, slideSnap, {
      variables: varsSnap,
      layerSlots: slotsSnap,
      activeLayerIndices: layersSnap,
      direction,
      getImage: (hashId) => imageCache.get(hashId),
    });
  });

  onDestroy(() => {
    imageCache.dispose();
  });

  // --- Pointer Interaction ---

  function toVirtualPoint(
    clientX: number,
    clientY: number,
  ): {
    vx: number;
    vy: number;
  } {
    if (!stageEl) return { vx: 0, vy: 0 };
    const rect = stageEl.getBoundingClientRect();
    const scaleX = LCD_VIRTUAL_WIDTH / Math.max(1, rect.width);
    const scaleY = LCD_VIRTUAL_HEIGHT / Math.max(1, rect.height);
    return {
      vx: (clientX - rect.left) * scaleX,
      vy: (clientY - rect.top) * scaleY,
    };
  }

  function hitTestElement(vx: number, vy: number): LcdElement | null {
    if (!slide) return null;
    for (let i = slide.elements.length - 1; i >= 0; i--) {
      const el = slide.elements[i];
      if (!isLcdElementRenderable(el, variables)) continue;
      if (
        vx >= el.x &&
        vx <= el.x + Math.max(16, el.width) &&
        vy >= el.y &&
        vy <= el.y + Math.max(16, el.height)
      ) {
        return el;
      }
    }
    return null;
  }

  function handleCanvasPointerDown(e: PointerEvent): void {
    if (!interactive) return;
    const { vx, vy } = toVirtualPoint(e.clientX, e.clientY);
    const hit = hitTestElement(vx, vy);
    if (!hit) {
      onselectelement?.("");
      return;
    }
    onselectelement?.(hit.id);
    if (hit.locked) return;

    dragSession = {
      mode: "move",
      elementId: hit.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: hit.x,
      originY: hit.y,
      originW: hit.width,
      originH: hit.height,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function handleResizePointerDown(
    e: PointerEvent,
    handle: ResizeHandle,
  ): void {
    if (!interactive || !selectedElement || selectedElement.locked) return;
    e.stopPropagation();
    dragSession = {
      mode: handle,
      elementId: selectedElement.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: selectedElement.x,
      originY: selectedElement.y,
      originW: selectedElement.width,
      originH: selectedElement.height,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: PointerEvent): void {
    if (!dragSession || !stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    const dx =
      ((e.clientX - dragSession.startClientX) * LCD_VIRTUAL_WIDTH) /
      Math.max(1, rect.width);
    const dy =
      ((e.clientY - dragSession.startClientY) * LCD_VIRTUAL_HEIGHT) /
      Math.max(1, rect.height);

    let nextX = dragSession.originX;
    let nextY = dragSession.originY;
    let nextW = dragSession.originW;
    let nextH = dragSession.originH;

    if (dragSession.mode === "move") {
      nextX = dragSession.originX + dx;
      nextY = dragSession.originY + dy;
    } else {
      const m = dragSession.mode;
      if (m.includes("e")) nextW = Math.max(16, dragSession.originW + dx);
      if (m.includes("s")) nextH = Math.max(16, dragSession.originH + dy);
      if (m.includes("w")) {
        const clampedDx = Math.min(dx, dragSession.originW - 16);
        nextX = dragSession.originX + clampedDx;
        nextW = dragSession.originW - clampedDx;
      }
      if (m.includes("n")) {
        const clampedDy = Math.min(dy, dragSession.originH - 16);
        nextY = dragSession.originY + clampedDy;
        nextH = dragSession.originH - clampedDy;
      }
    }

    const snapped = computeSnappedBounds({
      mode: dragSession.mode,
      rawRect: {
        x: nextX,
        y: nextY,
        width: nextW,
        height: nextH,
      },
      elementId: dragSession.elementId,
      elements: slide?.elements ?? [],
      margins,
      snapEnabled: snapEnabled && !e.altKey,
    });
    activeSnapGuides = snapped.guides;
    onupdatebounds?.(dragSession.elementId, snapped.rect);
  }

  function handlePointerUp(): void {
    dragSession = null;
    activeSnapGuides = [];
  }
</script>

<svelte:window
  onpointermove={handlePointerMove}
  onpointerup={handlePointerUp}
/>

<!-- 16:9 インタラクティブ LCD Canvas プレビュー -->
<div bind:this={stageEl} class="lcd-canvas-stage">
  <canvas
    bind:this={canvasEl}
    width={LCD_VIRTUAL_WIDTH}
    height={LCD_VIRTUAL_HEIGHT}
    class={["lcd-canvas", interactive && "interactive"]}
    onpointerdown={handleCanvasPointerDown}
  ></canvas>

  {#if interactive && showMarginGuide && marginRectPct}
    <div
      class="margin-guide-box"
      style:left={`${marginRectPct.left}%`}
      style:top={`${marginRectPct.top}%`}
      style:width={`${marginRectPct.width}%`}
      style:height={`${marginRectPct.height}%`}
      aria-hidden="true"
    >
      <span class="guide-badge margin-badge mono-num">
        {marginRectPct.label}
      </span>
    </div>
  {/if}

  {#if interactive && activeSnapGuides.length > 0}
    {#each activeSnapGuides as guide, gIdx (`${guide.axis}-${guide.position}-${gIdx}`)}
      {#if guide.axis === "x"}
        <div
          class={`snap-line snap-line-x snap-kind-${guide.kind}`}
          style:left={`${(guide.position / LCD_VIRTUAL_WIDTH) * 100}%`}
          aria-hidden="true"
        >
          <span class="guide-badge snap-badge mono-num">
            X:{guide.position}
            {guide.label}
          </span>
        </div>
      {:else}
        <div
          class={`snap-line snap-line-y snap-kind-${guide.kind}`}
          style:top={`${(guide.position / LCD_VIRTUAL_HEIGHT) * 100}%`}
          aria-hidden="true"
        >
          <span class="guide-badge snap-badge mono-num">
            Y:{guide.position}
            {guide.label}
          </span>
        </div>
      {/if}
    {/each}
  {/if}

  {#if interactive && selectedElement && selectedElement.visible && selectedRectPct}
    <div
      class={["selection-box", selectedElement.locked && "locked"]}
      style:left={`${selectedRectPct.left}%`}
      style:top={`${selectedRectPct.top}%`}
      style:width={`${selectedRectPct.width}%`}
      style:height={`${selectedRectPct.height}%`}
    >
      {#if dragSession}
        <span class="drag-coords-hud mono-num" aria-hidden="true">
          {selectedElement.x}, {selectedElement.y} ({selectedElement.width}×{selectedElement.height})
        </span>
      {/if}
      {#if !selectedElement.locked}
        {#each resizeHandles as handle (handle)}
          <div
            class={`resize-handle handle-${handle}`}
            role="presentation"
            onpointerdown={(e) => handleResizePointerDown(e, handle)}
          ></div>
        {/each}
      {/if}
    </div>
  {/if}
</div>

<style>
  .handle-e {
    cursor: ew-resize;
    right: -5px;
    top: calc(50% - 5px);
  }

  .handle-n {
    cursor: ns-resize;
    left: calc(50% - 5px);
    top: -5px;
  }

  .handle-ne {
    cursor: nesw-resize;
    right: -5px;
    top: -5px;
  }

  .handle-nw {
    cursor: nwse-resize;
    left: -5px;
    top: -5px;
  }

  .handle-s {
    bottom: -5px;
    cursor: ns-resize;
    left: calc(50% - 5px);
  }

  .handle-se {
    bottom: -5px;
    cursor: nwse-resize;
    right: -5px;
  }

  .handle-sw {
    bottom: -5px;
    cursor: nesw-resize;
    left: -5px;
  }

  .handle-w {
    cursor: ew-resize;
    left: -5px;
    top: calc(50% - 5px);
  }

  .lcd-canvas {
    display: block;
    height: 100%;
    touch-action: none;
    width: 100%;
  }

  .lcd-canvas.interactive {
    cursor: pointer;
  }

  .lcd-canvas-stage {
    aspect-ratio: 16 / 9;
    background-color: #000;
    overflow: hidden;
    position: relative;
    user-select: none;
    width: 100%;
  }

  .resize-handle {
    background-color: #ffffff;
    border: 2px solid #22c55e;
    border-radius: 2px;
    height: 10px;
    pointer-events: auto;
    position: absolute;
    touch-action: none;
    width: 10px;
  }

  .selection-box {
    border: 2px solid #22c55e;
    box-sizing: border-box;
    pointer-events: none;
    position: absolute;
  }

  .selection-box.locked {
    border-color: #f59e0b;
    border-style: dashed;
  }

  .margin-guide-box {
    border: 1.5px dashed rgb(56 189 248 / 82%);
    box-shadow: 0 0 0 9999px rgb(14 165 233 / 7%);
    box-sizing: border-box;
    pointer-events: none;
    position: absolute;
  }

  .guide-badge {
    border-radius: 4px;
    color: #fff;
    font-size: 0.68rem;
    font-weight: 700;
    line-height: 1.2;
    padding: 0.12rem 0.35rem;
    pointer-events: none;
    position: absolute;
    white-space: nowrap;
  }

  .margin-badge {
    background-color: rgb(2 132 199 / 90%);
    left: 4px;
    top: 4px;
  }

  .snap-line {
    pointer-events: none;
    position: absolute;
  }

  .snap-line-x {
    border-left: 1.5px solid #f43f5e;
    bottom: 0;
    top: 0;
    width: 0;
  }

  .snap-line-y {
    border-top: 1.5px solid #f43f5e;
    height: 0;
    left: 0;
    right: 0;
  }

  .snap-kind-screen.snap-line-x {
    border-left-color: #f59e0b;
  }

  .snap-kind-screen.snap-line-y {
    border-top-color: #f59e0b;
  }

  .snap-kind-margin.snap-line-x {
    border-left-color: #38bdf8;
  }

  .snap-kind-margin.snap-line-y {
    border-top-color: #38bdf8;
  }

  .snap-badge {
    background-color: rgb(225 29 72 / 92%);
  }

  .snap-kind-screen .snap-badge {
    background-color: rgb(217 119 6 / 92%);
  }

  .snap-kind-margin .snap-badge {
    background-color: rgb(2 132 199 / 92%);
  }

  .snap-line-x .snap-badge {
    left: 4px;
    top: 6px;
  }

  .snap-line-y .snap-badge {
    left: 6px;
    top: 4px;
  }

  .drag-coords-hud {
    background-color: rgb(15 23 42 / 88%);
    border: 1px solid rgb(34 197 94 / 75%);
    border-radius: 4px;
    color: #f8fafc;
    font-size: 0.7rem;
    font-weight: 700;
    left: 0;
    line-height: 1.2;
    padding: 0.14rem 0.38rem;
    pointer-events: none;
    position: absolute;
    top: -1.45rem;
    white-space: nowrap;
  }
</style>
