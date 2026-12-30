/** 1280×720 仮想 LCD キャンバスの描画キー生成および OffscreenCanvas ラスタライザ */
import {
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
  PresetService,
} from "./preset.ts";
import type {
  DirectionId,
  LayerOperationValue,
  LayerSlot,
  LcdElement,
  LcdImageElement,
  LcdShapeElement,
  LcdSlide,
  LcdTextElement,
  LcdVariableKey,
  LcdVariableMap,
} from "./types.ts";

/** 1280×720 RGBA 1フレームのバイト長 (3,686,400 bytes) */
export const LCD_FRAME_BYTE_LEN = LCD_VIRTUAL_WIDTH * LCD_VIRTUAL_HEIGHT * 4;

/** Canvas 2D コンテキスト共通型（HTMLCanvasElement / OffscreenCanvas 両対応） */
export type LcdCanvas2DContext =
  CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** 描画可能なキャッシュ済み画像ソース型 */
export type LcdDrawableImage = ImageBitmap | HTMLImageElement;

/** スライド描画に必要なコンテキスト入力 */
export interface LcdRenderContext {
  /** 解決済みの動的変数マップ */
  variables: LcdVariableMap;
  /** レイヤースロット定義マップ */
  layerSlots: Record<string, LayerSlot>;
  /** 各レイヤースロットの現在インデックス */
  activeLayerIndices: Record<string, LayerOperationValue>;
  /** 現在の運行方向 */
  direction: DirectionId;
  /** HashId → デコード済み画像ソースの解決関数 */
  getImage: (hashId: string) => LcdDrawableImage | null;
}

/** 待機画面・未選択時用の不透明黒 RGBA フレーム（1280×720）を生成する */
export function createBlackLcdFrameBytes(): Uint8Array {
  const buf = new Uint8Array(LCD_FRAME_BYTE_LEN);
  for (let i = 3; i < buf.length; i += 4) {
    buf[i] = 255;
  }
  return buf;
}

/**
 * ウィンドウ背面化・最小化時でも動作するオフスクリーン描画サーフェスを生成する (`requestAnimationFrame`
 * を使用せず、`OffscreenCanvas` 優先・非対応環境では DOM 非接続 `<canvas>` にフォールバック)
 */
function createOffscreenLcdSurface(): {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: LcdCanvas2DContext | null;
} {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(LCD_VIRTUAL_WIDTH, LCD_VIRTUAL_HEIGHT);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    return { canvas, ctx };
  }
  const canvas = document.createElement("canvas");
  canvas.width = LCD_VIRTUAL_WIDTH;
  canvas.height = LCD_VIRTUAL_HEIGHT;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return { canvas, ctx };
}

/** 画像要素が現在表示すべき画像ハッシュIDを解決する */
function resolveImageElementHash(
  element: LcdImageElement,
  layerSlots: Record<string, LayerSlot>,
  activeLayerIndices: Record<string, LayerOperationValue>,
  direction: DirectionId,
): string {
  if (element.sourceMode === "static") {
    return element.imageId ?? "";
  }
  const slotKey = element.layerSlotKey ?? "";
  if (!slotKey) return "";
  const slot = layerSlots[slotKey];
  const activeIdx =
    typeof element.slotFixedIndex === "number"
      ? element.slotFixedIndex
      : activeLayerIndices[slotKey];
  return PresetService.resolveLayerImageHash(slot, activeIdx, direction);
}

/** 要素が現在描画対象かどうか（visible / opacity / hideWhenEmptyVar）を判定する */
export function isLcdElementRenderable(
  element: LcdElement,
  variables: LcdVariableMap,
): boolean {
  if (!element.visible) return false;
  const opacity =
    typeof element.opacity === "number" && Number.isFinite(element.opacity)
      ? element.opacity
      : 1;
  if (opacity <= 0) return false;
  if (element.type === "shape" && element.shapeKind === "line") {
    if (element.width <= 0 && element.height <= 0) return false;
  } else if (element.width <= 0 || element.height <= 0) {
    return false;
  }
  if (PresetService.isLcdVariableEmpty(variables, element.hideWhenEmptyVar)) {
    return false;
  }
  return true;
}

/**
 * スライド内で参照されている動的変数キー集合を収集する （未使用変数 — 特に `{current_time}` 等 —
 * の変化による不要なフレーム再送出を抑制する）
 */
function collectSlideReferencedVariables(
  slide: LcdSlide | undefined,
): Set<LcdVariableKey> {
  const keys = new Set<LcdVariableKey>();
  if (!slide) return keys;

  const extractFromStr = (str?: string): void => {
    if (!str || !str.includes("{")) return;
    const regex = /\{([a-z0-9_]+)\}/g;
    for (const match of str.matchAll(regex)) {
      keys.add(match[1] as LcdVariableKey);
    }
  };

  extractFromStr(slide.backgroundColor);

  for (const el of slide.elements) {
    if (!el.visible) continue;
    if (el.hideWhenEmptyVar) {
      const normalized = el.hideWhenEmptyVar.trim().replace(/^\{|\}$/g, "");
      if (normalized) keys.add(normalized as LcdVariableKey);
    }
    if (el.type === "shape") {
      extractFromStr(el.fillColor);
      extractFromStr(el.strokeColor);
    } else if (el.type === "text") {
      extractFromStr(el.template);
      extractFromStr(el.color);
      extractFromStr(el.strokeColor);
    }
  }
  return keys;
}

/** イベント駆動フレーム同期用の決定論的「描画状態キー」を算出する （スライド定義＋実際に使用される解決済み変数＋解決済み画像ハッシュ＋画像リビジョン） */
export function computeLcdRenderStateKey(params: {
  isStandby: boolean;
  slide: LcdSlide | undefined;
  variables: LcdVariableMap;
  layerSlots: Record<string, LayerSlot>;
  activeLayerIndices: Record<string, LayerOperationValue>;
  direction: DirectionId;
  imageCacheRevision: number;
}): string {
  if (params.isStandby || !params.slide) {
    return "__STANDBY_BLACK__";
  }

  const refVars = collectSlideReferencedVariables(params.slide);
  const resolvedSubset: Record<string, string> = {};
  for (const key of Array.from(refVars).sort()) {
    if (Object.prototype.hasOwnProperty.call(params.variables, key)) {
      resolvedSubset[key] = params.variables[key];
    }
  }

  const resolvedImages: string[] = [];
  for (const el of params.slide.elements) {
    if (el.type === "image" && isLcdElementRenderable(el, params.variables)) {
      resolvedImages.push(
        `${el.id}:${resolveImageElementHash(
          el,
          params.layerSlots,
          params.activeLayerIndices,
          params.direction,
        )}`,
      );
    }
  }

  return JSON.stringify({
    s: params.slide,
    v: resolvedSubset,
    i: resolvedImages,
    r: params.imageCacheRevision,
  });
}

/** 角丸長方形パスを描画する */
function traceRoundedRect(
  ctx: LcdCanvas2DContext,
  rect: { x: number; y: number; w: number; h: number },
  radius: number,
): void {
  const { x, y, w, h } = rect;
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  if (r <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 図形要素（rect / ellipse / line）を描画する */
function drawShapeElement(
  ctx: LcdCanvas2DContext,
  el: LcdShapeElement,
  vars: LcdVariableMap,
): void {
  const fill = PresetService.resolveColorVariable(el.fillColor, vars);
  const stroke = PresetService.resolveColorVariable(el.strokeColor, vars);
  const strokeWidth = Math.max(0, el.strokeWidth);

  if (el.shapeKind === "line") {
    const lineColor = stroke !== "transparent" ? stroke : fill;
    if (lineColor === "transparent") return;
    ctx.beginPath();
    ctx.moveTo(el.x, el.y);
    ctx.lineTo(el.x + el.width, el.y + el.height);
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = Math.max(1, strokeWidth || 4);
    ctx.lineCap = "round";
    ctx.stroke();
    return;
  }

  if (el.shapeKind === "ellipse") {
    ctx.beginPath();
    ctx.ellipse(
      el.x + el.width / 2,
      el.y + el.height / 2,
      Math.max(0, el.width / 2),
      Math.max(0, el.height / 2),
      0,
      0,
      Math.PI * 2,
    );
  } else {
    traceRoundedRect(
      ctx,
      { x: el.x, y: el.y, w: el.width, h: el.height },
      el.borderRadius ?? 0,
    );
  }

  if (fill !== "transparent") {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke !== "transparent" && strokeWidth > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
  }
}

/** 画像要素（contain / cover / fill）を描画する */
function drawImageElement(
  ctx: LcdCanvas2DContext,
  el: LcdImageElement,
  renderCtx: LcdRenderContext,
): void {
  const hashId = resolveImageElementHash(
    el,
    renderCtx.layerSlots,
    renderCtx.activeLayerIndices,
    renderCtx.direction,
  );
  if (!hashId) return;
  const img = renderCtx.getImage(hashId);
  if (!img) return;

  const naturalW = "naturalWidth" in img ? img.naturalWidth : img.width;
  const naturalH = "naturalHeight" in img ? img.naturalHeight : img.height;
  if (naturalW <= 0 || naturalH <= 0) return;

  if (el.fit === "fill") {
    ctx.drawImage(img, el.x, el.y, el.width, el.height);
    return;
  }

  const boxRatio = el.width / el.height;
  const imgRatio = naturalW / naturalH;

  if (el.fit === "contain") {
    let drawW = el.width;
    let drawH = el.height;
    if (imgRatio > boxRatio) {
      drawH = el.width / imgRatio;
    } else {
      drawW = el.height * imgRatio;
    }
    const drawX = el.x + (el.width - drawW) / 2;
    const drawY = el.y + (el.height - drawH) / 2;
    ctx.drawImage(img, drawX, drawY, drawW, drawH);
    return;
  }

  // cover: 枠内へクリップしてアスペクト比維持で全面カバー描画
  ctx.save();
  ctx.beginPath();
  ctx.rect(el.x, el.y, el.width, el.height);
  ctx.clip();
  let drawW = el.width;
  let drawH = el.height;
  if (imgRatio > boxRatio) {
    drawW = el.height * imgRatio;
  } else {
    drawH = el.width / imgRatio;
  }
  const drawX = el.x + (el.width - drawW) / 2;
  const drawY = el.y + (el.height - drawH) / 2;
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
  ctx.restore();
}

/** テキストを枠幅に合わせて三点リーダー省略する */
function truncateTextToWidth(
  ctx: LcdCanvas2DContext,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = "…";
  const chars = Array.from(text);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = `${chars.slice(0, mid).join("")}${ellipsis}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low > 0 ? `${chars.slice(0, low).join("")}${ellipsis}` : ellipsis;
}

/** テキストを枠幅に合わせて文字単位で折り返す */
function wrapTextToLines(
  ctx: LcdCanvas2DContext,
  text: string,
  maxWidth: number,
): string[] {
  const result: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    if (!paragraph) {
      result.push("");
      continue;
    }
    let current = "";
    for (const ch of Array.from(paragraph)) {
      const next = current + ch;
      if (current.length > 0 && ctx.measureText(next).width > maxWidth) {
        result.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

/** テキスト要素（変数展開・shrink 横縮小 / truncate / wrap・縁取り対応）を描画する */
function drawTextElement(
  ctx: LcdCanvas2DContext,
  el: LcdTextElement,
  vars: LcdVariableMap,
): void {
  const resolved = PresetService.expandLcdTemplate(el.template, vars);
  if (!resolved) return;

  const fillColor = PresetService.resolveColorVariable(el.color, vars);
  const strokeColor = PresetService.resolveColorVariable(el.strokeColor, vars);
  const strokeWidth =
    typeof el.strokeWidth === "number" && Number.isFinite(el.strokeWidth)
      ? Math.max(0, el.strokeWidth)
      : 0;
  const fontSize =
    typeof el.fontSize === "number" && Number.isFinite(el.fontSize)
      ? Math.min(300, Math.max(8, el.fontSize))
      : 48;

  ctx.font = `${el.fontWeight} ${fontSize}px "Noto Sans JP Variable", "Noto Sans JP", "Yu Gothic UI", sans-serif`;
  ctx.textAlign = el.align;
  ctx.textBaseline = "middle";

  const lines =
    el.overflow === "wrap"
      ? wrapTextToLines(ctx, resolved, el.width)
      : resolved
          .split(/\r?\n/)
          .map((line) =>
            el.overflow === "truncate"
              ? truncateTextToWidth(ctx, line, el.width)
              : line,
          );

  const lineHeight = Math.max(10, Math.round(fontSize * 1.25));
  const maxLines = Math.max(1, Math.floor(el.height / lineHeight));
  const visibleLines =
    el.overflow === "wrap" ? lines.slice(0, maxLines) : lines;

  const totalTextHeight = visibleLines.length * lineHeight;
  let startY: number;
  if (el.verticalAlign === "top") {
    startY = el.y + lineHeight / 2;
  } else if (el.verticalAlign === "bottom") {
    startY = el.y + el.height - totalTextHeight + lineHeight / 2;
  } else {
    startY = el.y + (el.height - totalTextHeight) / 2 + lineHeight / 2;
  }

  let anchorX = el.x;
  if (el.align === "center") {
    anchorX = el.x + el.width / 2;
  } else if (el.align === "right") {
    anchorX = el.x + el.width;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(el.x, el.y, el.width, el.height);
  ctx.clip();

  visibleLines.forEach((line, idx) => {
    const y = startY + idx * lineHeight;
    const measuredW = ctx.measureText(line).width;
    const scaleX =
      el.overflow === "shrink" && measuredW > el.width && measuredW > 0
        ? el.width / measuredW
        : 1;

    ctx.save();
    ctx.translate(anchorX, y);
    if (scaleX < 1) {
      ctx.scale(scaleX, 1);
    }
    if (strokeColor !== "transparent" && strokeWidth > 0) {
      ctx.lineJoin = "round";
      ctx.lineWidth = strokeWidth * 2;
      ctx.strokeStyle = strokeColor;
      ctx.strokeText(line, 0, 0);
    }
    if (fillColor !== "transparent") {
      ctx.fillStyle = fillColor;
      ctx.fillText(line, 0, 0);
    }
    ctx.restore();
  });

  ctx.restore();
}

/**
 * 1280×720 の純粋 Canvas 2D コンテキストへ LCD スライドを 100% WYSIWYG 描画する （エディタのプレビュー Canvas
 * と RTMP 配信用 OffscreenCanvas の双方から同一ロジックを呼び出す）
 */
export function renderLcdSlideToContext(
  ctx: LcdCanvas2DContext,
  slide: LcdSlide | undefined,
  renderCtx: LcdRenderContext,
): void {
  // 不透明黒でクリアした上でスライド背景色を塗りつぶす
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, LCD_VIRTUAL_WIDTH, LCD_VIRTUAL_HEIGHT);

  if (!slide) {
    ctx.restore();
    return;
  }

  const bgColor = PresetService.resolveColorVariable(
    slide.backgroundColor || "#000000",
    renderCtx.variables,
  );
  if (bgColor !== "transparent" && bgColor !== "#000000") {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, LCD_VIRTUAL_WIDTH, LCD_VIRTUAL_HEIGHT);
  }

  for (const el of slide.elements) {
    if (!isLcdElementRenderable(el, renderCtx.variables)) continue;
    const opacity =
      typeof el.opacity === "number" && Number.isFinite(el.opacity)
        ? Math.max(0, Math.min(1, el.opacity))
        : 1;
    ctx.save();
    ctx.globalAlpha = opacity;
    if (el.type === "shape") {
      drawShapeElement(ctx, el, renderCtx.variables);
    } else if (el.type === "image") {
      drawImageElement(ctx, el, renderCtx);
    } else if (el.type === "text") {
      drawTextElement(ctx, el, renderCtx.variables);
    }
    ctx.restore();
  }

  ctx.restore();
}

/** 画像 Object URL マップを非同期デコードしてキャッシュし、 Canvas 2D 描画エンジンへ即座に供給するマネージャクラス */
export class LcdImageCache {
  private readonly loaded = new Map<string, LcdDrawableImage>();
  private readonly urlByHash = new Map<string, string>();
  private readonly loading = new Set<string>();
  private revision = 1;
  private onUpdated?: () => void;

  constructor(onUpdated?: () => void) {
    this.onUpdated = onUpdated;
  }

  /** 画像の読み込み完了ごとに増加するリビジョン番号 */
  getRevision(): number {
    return this.revision;
  }

  /** 指定ハッシュIDのキャッシュ済み画像を返す（未ロード時は null） */
  get(hashId: string): LcdDrawableImage | null {
    return this.loaded.get(hashId) ?? null;
  }

  /** 現在の画像 URL マップと同期し、未読込・変更分を非同期ロードする */
  syncUrls(imageUrls: Record<string, string>): void {
    const currentKeys = new Set(Object.keys(imageUrls));

    // 削除された画像の解放
    for (const [hashId, img] of this.loaded.entries()) {
      const prevUrl = this.urlByHash.get(hashId);
      if (!currentKeys.has(hashId) || prevUrl !== imageUrls[hashId]) {
        if ("close" in img && typeof img.close === "function") {
          img.close();
        }
        this.loaded.delete(hashId);
        this.urlByHash.delete(hashId);
        this.loading.delete(hashId);
      }
    }

    for (const [hashId, url] of Object.entries(imageUrls)) {
      if (!url) continue;
      if (this.loaded.has(hashId) && this.urlByHash.get(hashId) === url) {
        continue;
      }
      if (this.loading.has(hashId)) continue;
      this.urlByHash.set(hashId, url);
      this.loading.add(hashId);
      void this.loadSingle(hashId, url);
    }
  }

  private async loadSingle(hashId: string, url: string): Promise<void> {
    try {
      let decoded: LcdDrawableImage;
      if (
        typeof fetch === "function" &&
        typeof createImageBitmap === "function"
      ) {
        const res = await fetch(url);
        const blob = await res.blob();
        decoded = await createImageBitmap(blob);
      } else if (typeof Image !== "undefined") {
        decoded = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = (e) => reject(e);
          img.src = url;
        });
      } else {
        return;
      }

      if (this.urlByHash.get(hashId) !== url) {
        if ("close" in decoded && typeof decoded.close === "function") {
          decoded.close();
        }
        return;
      }

      this.loaded.set(hashId, decoded);
      this.revision += 1;
      this.onUpdated?.();
    } catch {
      // デコード失敗時は無視して次回リトライ可能にする
    } finally {
      this.loading.delete(hashId);
    }
  }

  /** 全キャッシュ済みリソースを解放する */
  dispose(): void {
    for (const img of this.loaded.values()) {
      if ("close" in img && typeof img.close === "function") {
        img.close();
      }
    }
    this.loaded.clear();
    this.urlByHash.clear();
    this.loading.clear();
  }
}

/**
 * RTMP 配信用のオフスクリーン Canvas レンダラ（`requestAnimationFrame` 非依存） 状態変化イベント時のみ
 * 1280×720 RGBA バイト列（3,686,400 bytes）を生成する
 */
export class OffscreenLcdRasterizer {
  private ctx: LcdCanvas2DContext | null = null;
  private initialized = false;

  private ensureContext(): LcdCanvas2DContext | null {
    if (!this.initialized) {
      this.initialized = true;
      const surface = createOffscreenLcdSurface();
      this.ctx = surface.ctx;
    }
    return this.ctx;
  }

  /**
   * 現在のスライドを描画し、Rust Raw IPC (`push_lcd_frame`) へそのまま送れる 1280×720 RGBA
   * バイト列（3,686,400 bytes）を返す
   */
  rasterize(
    slide: LcdSlide | undefined,
    renderCtx: LcdRenderContext,
  ): Uint8Array {
    if (!slide) {
      return createBlackLcdFrameBytes();
    }
    const ctx = this.ensureContext();
    if (!ctx) {
      return createBlackLcdFrameBytes();
    }
    renderLcdSlideToContext(ctx, slide, renderCtx);
    const imgData = ctx.getImageData(
      0,
      0,
      LCD_VIRTUAL_WIDTH,
      LCD_VIRTUAL_HEIGHT,
    );
    return new Uint8Array(
      imgData.data.buffer,
      imgData.data.byteOffset,
      LCD_FRAME_BYTE_LEN,
    );
  }
}
