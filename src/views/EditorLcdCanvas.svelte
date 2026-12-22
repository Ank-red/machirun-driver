<script lang="ts">
  // --- Imports ---

  import { onDestroy } from "svelte";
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

    onupdatebounds?.(dragSession.elementId, {
      x: nextX,
      y: nextY,
      width: nextW,
      height: nextH,
    });
  }

  function handlePointerUp(): void {
    dragSession = null;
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

  {#if interactive && selectedElement && selectedElement.visible && selectedRectPct}
    <div
      class={["selection-box", selectedElement.locked && "locked"]}
      style:left={`${selectedRectPct.left}%`}
      style:top={`${selectedRectPct.top}%`}
      style:width={`${selectedRectPct.width}%`}
      style:height={`${selectedRectPct.height}%`}
    >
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
</style>
