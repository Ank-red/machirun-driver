/** LCD Studio のマージン整列・スマートスナップ・安全な数式座標評価ロジック */

import { readStorageJson, writeStorageJson } from "./platform.ts";
import { LCD_VIRTUAL_HEIGHT, LCD_VIRTUAL_WIDTH } from "./presetDefaults.ts";
import type { LcdElement } from "./types.ts";

/** LCD 配置補助設定の localStorage キー */
const LCD_LAYOUT_PREFS_STORAGE_KEY = "machirun_driver_lcd_layout_prefs";

/** スナップ吸着の既定距離閾値（仮想キャンバス px） */
const DEFAULT_LCD_SNAP_THRESHOLD_PX = 8;

/** マージンの許容最大値（仮想キャンバス px） */
const MAX_LCD_MARGIN_PX = 350;

/** 最小要素サイズ（リサイズ時） */
const MIN_RESIZE_SIZE_PX = 16;

/** 最小要素サイズ（インスペクタ・整列時） */
const MIN_ELEMENT_SIZE_PX = 8;

/** 画面端からの上下左右マージン（仮想 px） */
export interface LcdAlignMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** 永続化される LCD 配置補助設定 */
export interface LcdLayoutAssistPrefs {
  /** ドラッグ・リサイズ時のスナップ有効フラグ */
  snapEnabled: boolean;
  /** キャンバス上のセーフマージン枠ガイド常時表示フラグ */
  showMarginGuide: boolean;
  /** 上下左右マージンを同一値で連動編集するか */
  uniformMargin: boolean;
  /** 画面端マージン設定 */
  margins: LcdAlignMargins;
}

/** 要素整列アクション種別 */
export type LcdElementAlignAction =
  | "left"
  | "center-x"
  | "right"
  | "top"
  | "center-y"
  | "bottom"
  | "fit-width"
  | "fit-height";

/** ドラッグ・リサイズモード種別 */
export type LcdDragMode =
  "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** 要素矩形 */
export interface LcdRectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** キャンバス上に視覚描画するスナップガイド線情報 */
export interface LcdSnapGuideLine {
  /** 吸着軸 (`x` = 垂直ガイド線, `y` = 水平ガイド線) */
  axis: "x" | "y";
  /** 仮想キャンバス座標 (`0..1280` または `0..720`) */
  position: number;
  /** 吸着対象種別（色分け用） */
  kind: "screen" | "margin" | "element";
  /** 視覚バッジ用ラベル（例: `画面中央`, `左マージン`, `行き先表示 中心`） */
  label: string;
}

/** 数式評価時の参照コンテキスト */
export interface LcdExpressionContext {
  /** `%` 表記の基準長（X・幅なら 1280、Y・高さなら 720） */
  percentBase?: number;
  /** 現在選択中要素の矩形 */
  rect?: LcdRectBounds;
  /** 現在の画面端マージン */
  margins?: LcdAlignMargins;
}

interface SnapCandidate {
  position: number;
  kind: "screen" | "margin" | "element";
  label: string;
}

type ExprToken =
  | { kind: "num"; value: number; isPercent: boolean }
  | { kind: "ident"; name: string }
  | { kind: "op"; op: "+" | "-" | "*" | "/" | "%" }
  | { kind: "lparen" }
  | { kind: "rparen" };

/** マージン値を `0..MAX_LCD_MARGIN_PX` の整数へ正規化する */
export function normalizeLcdMarginValue(
  raw: unknown,
  fallback: number = 48,
): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(MAX_LCD_MARGIN_PX, Math.max(0, Math.round(num)));
}

/** 既定の配置補助設定を生成する */
function createDefaultLcdLayoutAssistPrefs(): LcdLayoutAssistPrefs {
  return {
    snapEnabled: true,
    showMarginGuide: false,
    uniformMargin: true,
    margins: { top: 48, right: 48, bottom: 48, left: 48 },
  };
}

/** LocalStorage から LCD 配置補助設定を読み込む */
export function loadLcdLayoutAssistPrefs(): LcdLayoutAssistPrefs {
  const defaults = createDefaultLcdLayoutAssistPrefs();
  const raw = readStorageJson(LCD_LAYOUT_PREFS_STORAGE_KEY);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return defaults;
  }
  const obj = raw as Record<string, unknown>;
  const rawMarginsVal = obj["margins"];
  const rawMargins =
    typeof rawMarginsVal === "object" && rawMarginsVal !== null
      ? (rawMarginsVal as Record<string, unknown>)
      : {};
  const rawSnap = obj["snapEnabled"];
  const rawGuide = obj["showMarginGuide"];
  const rawUniform = obj["uniformMargin"];
  return {
    snapEnabled: typeof rawSnap === "boolean" ? rawSnap : defaults.snapEnabled,
    showMarginGuide:
      typeof rawGuide === "boolean" ? rawGuide : defaults.showMarginGuide,
    uniformMargin:
      typeof rawUniform === "boolean" ? rawUniform : defaults.uniformMargin,
    margins: {
      top: normalizeLcdMarginValue(rawMargins["top"], defaults.margins.top),
      right: normalizeLcdMarginValue(
        rawMargins["right"],
        defaults.margins.right,
      ),
      bottom: normalizeLcdMarginValue(
        rawMargins["bottom"],
        defaults.margins.bottom,
      ),
      left: normalizeLcdMarginValue(rawMargins["left"], defaults.margins.left),
    },
  };
}

/** LCD 配置補助設定を localStorage へ保存する */
export function saveLcdLayoutAssistPrefs(prefs: LcdLayoutAssistPrefs): void {
  writeStorageJson(LCD_LAYOUT_PREFS_STORAGE_KEY, {
    snapEnabled: Boolean(prefs.snapEnabled),
    showMarginGuide: Boolean(prefs.showMarginGuide),
    uniformMargin: Boolean(prefs.uniformMargin),
    margins: {
      top: normalizeLcdMarginValue(prefs.margins.top),
      right: normalizeLcdMarginValue(prefs.margins.right),
      bottom: normalizeLcdMarginValue(prefs.margins.bottom),
      left: normalizeLcdMarginValue(prefs.margins.left),
    },
  });
}

// --- 数式パーサー（eval / Function 不使用） ---

function normalizeExpressionChars(raw: string): string {
  return raw
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[＋]/g, "+")
    .replace(/[－−ー―]/g, "-")
    .replace(/[＊×]/g, "*")
    .replace(/[／÷]/g, "/")
    .replace(/[％]/g, "%")
    .replace(/[（]/g, "(")
    .replace(/[）]/g, ")")
    .replace(/[．]/g, ".");
}

/** 入力文字列が単なる数値リテラルではなく計算式・変数・`%` を含むかどうか判定する */
export function isCompoundLayoutExpression(rawInput: string): boolean {
  const normalized = normalizeExpressionChars(rawInput).trim();
  if (!normalized) return false;
  return !/^[+-]?\d+(?:\.\d+)?$/.test(normalized);
}

function tokenizeExpression(src: string): ExprToken[] | null {
  const tokens: ExprToken[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i] ?? "";
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i += 1;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/") {
      tokens.push({ kind: "op", op: ch });
      i += 1;
      continue;
    }
    if (ch === "%") {
      const prev = tokens[tokens.length - 1];
      if (prev && prev.kind === "num" && !prev.isPercent) {
        prev.isPercent = true;
      } else {
        tokens.push({ kind: "op", op: "%" });
      }
      i += 1;
      continue;
    }
    const numMatch = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(src.slice(i));
    if (numMatch) {
      const val = Number(numMatch[0]);
      if (!Number.isFinite(val)) return null;
      tokens.push({ kind: "num", value: val, isPercent: false });
      i += numMatch[0].length;
      continue;
    }
    const idMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (idMatch) {
      tokens.push({ kind: "ident", name: idMatch[0] });
      i += idMatch[0].length;
      continue;
    }
    return null;
  }

  return tokens;
}

const STATIC_EXPR_VARS: Record<string, number> = {
  W: LCD_VIRTUAL_WIDTH,
  sw: LCD_VIRTUAL_WIDTH,
  SW: LCD_VIRTUAL_WIDTH,
  H: LCD_VIRTUAL_HEIGHT,
  sh: LCD_VIRTUAL_HEIGHT,
  SH: LCD_VIRTUAL_HEIGHT,
};

function resolveExpressionVariable(
  name: string,
  ctx: LcdExpressionContext,
): number | null {
  const staticVal = STATIC_EXPR_VARS[name];
  if (staticVal !== undefined) {
    return staticVal;
  }
  const rectVars: Record<string, number | undefined> = {
    x: ctx.rect?.x,
    X: ctx.rect?.x,
    y: ctx.rect?.y,
    Y: ctx.rect?.y,
    w: ctx.rect?.width,
    h: ctx.rect?.height,
    ml: ctx.margins?.left,
    ML: ctx.margins?.left,
    mr: ctx.margins?.right,
    MR: ctx.margins?.right,
    mt: ctx.margins?.top,
    MT: ctx.margins?.top,
    mb: ctx.margins?.bottom,
    MB: ctx.margins?.bottom,
  };
  if (name in rectVars) {
    return rectVars[name] ?? 0;
  }
  return null;
}

/**
 * 座標・サイズ・マージン用の四則演算式を安全に評価する（不正時は `null`）
 *
 * 利用可能な変数:
 *
 * - `W` / `sw`: 画面幅 (1280)
 * - `H` / `sh`: 画面高さ (720)
 * - `x`, `y`, `w`, `h`: 要素の現在位置・サイズ
 * - `ml`, `mr`, `mt`, `mb`: 左・右・上・下マージン
 * - `50%` 等のパーセント表記（`percentBase` に対する比率）
 */
export function evaluateLayoutExpression(
  rawInput: string,
  context: LcdExpressionContext = {},
): number | null {
  const normalized = normalizeExpressionChars(rawInput).trim();
  if (!normalized || normalized.length > 256) return null;

  const tokens = tokenizeExpression(normalized);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;
  const percentBase = context.percentBase ?? LCD_VIRTUAL_WIDTH;

  const parsePrimary = (): number | null => {
    const tok = tokens[pos];
    if (!tok) return null;
    if (tok.kind === "op" && (tok.op === "+" || tok.op === "-")) {
      pos += 1;
      const inner = parsePrimary();
      if (inner === null) return null;
      return tok.op === "-" ? -inner : inner;
    }
    if (tok.kind === "num") {
      pos += 1;
      return tok.isPercent ? (tok.value / 100) * percentBase : tok.value;
    }
    if (tok.kind === "ident") {
      pos += 1;
      return resolveExpressionVariable(tok.name, context);
    }
    if (tok.kind === "lparen") {
      pos += 1;
      const val = parseAddSub();
      if (val === null || tokens[pos]?.kind !== "rparen") return null;
      pos += 1;
      return val;
    }
    return null;
  };

  const parseMulDiv = (): number | null => {
    let left = parsePrimary();
    if (left === null) return null;
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (
        !tok ||
        tok.kind !== "op" ||
        (tok.op !== "*" && tok.op !== "/" && tok.op !== "%")
      ) {
        break;
      }
      pos += 1;
      const right = parsePrimary();
      if (right === null) return null;
      if (tok.op === "*") {
        left *= right;
      } else {
        if (right === 0) return null;
        left = tok.op === "/" ? left / right : left % right;
      }
    }
    return left;
  };

  const parseAddSub = (): number | null => {
    let left = parseMulDiv();
    if (left === null) return null;
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (!tok || tok.kind !== "op" || (tok.op !== "+" && tok.op !== "-")) {
        break;
      }
      pos += 1;
      const right = parseMulDiv();
      if (right === null) return null;
      left = tok.op === "+" ? left + right : left - right;
    }
    return left;
  };

  const result = parseAddSub();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

// --- マージン基準の要素整列 ---

/** 画面端マージンを基準として、要素の整列後の矩形を計算する */
export function computeAlignedElementBounds(
  rect: LcdRectBounds,
  action: LcdElementAlignAction,
  margins: LcdAlignMargins,
  options?: { isLine?: boolean },
): LcdRectBounds {
  const next = { ...rect };
  const isLine = options?.isLine === true;
  const minSpan = isLine ? 0 : MIN_ELEMENT_SIZE_PX;
  const safeLeft = margins.left;
  const safeRight = LCD_VIRTUAL_WIDTH - margins.right;
  const safeTop = margins.top;
  const safeBottom = LCD_VIRTUAL_HEIGHT - margins.bottom;

  switch (action) {
    case "left":
      next.x = safeLeft;
      break;
    case "center-x":
      next.x = Math.round((safeLeft + safeRight - next.width) / 2);
      break;
    case "right":
      next.x = safeRight - next.width;
      break;
    case "top":
      next.y = safeTop;
      break;
    case "center-y":
      next.y = Math.round((safeTop + safeBottom - next.height) / 2);
      break;
    case "bottom":
      next.y = safeBottom - next.height;
      break;
    case "fit-width":
      next.x = safeLeft;
      next.width = Math.max(MIN_ELEMENT_SIZE_PX, safeRight - safeLeft);
      break;
    case "fit-height":
      next.y = safeTop;
      next.height = Math.max(MIN_ELEMENT_SIZE_PX, safeBottom - safeTop);
      break;
  }

  let width = Math.max(minSpan, Math.round(next.width));
  const height = Math.max(minSpan, Math.round(next.height));
  if (isLine && width === 0 && height === 0) {
    width = MIN_ELEMENT_SIZE_PX;
  }
  return {
    x: Math.round(next.x),
    y: Math.round(next.y),
    width,
    height,
  };
}

// --- 視覚スマートスナップ ---

function buildAxisCandidates(params: {
  axis: "x" | "y";
  elements: readonly LcdElement[];
  excludeId: string;
  margins: LcdAlignMargins;
}): SnapCandidate[] {
  const { axis, elements, excludeId, margins } = params;
  const size = axis === "x" ? LCD_VIRTUAL_WIDTH : LCD_VIRTUAL_HEIGHT;
  const startMargin = axis === "x" ? margins.left : margins.top;
  const endMargin = axis === "x" ? margins.right : margins.bottom;

  const list: SnapCandidate[] = [
    {
      position: 0,
      kind: "screen",
      label: axis === "x" ? "画面左端" : "画面上端",
    },
    {
      position: size / 2,
      kind: "screen",
      label: "画面中央",
    },
    {
      position: size,
      kind: "screen",
      label: axis === "x" ? "画面右端" : "画面下端",
    },
  ];

  if (startMargin > 0) {
    list.push({
      position: startMargin,
      kind: "margin",
      label:
        axis === "x"
          ? `左マージン (${startMargin})`
          : `上マージン (${startMargin})`,
    });
  }
  if (endMargin > 0) {
    list.push({
      position: size - endMargin,
      kind: "margin",
      label:
        axis === "x"
          ? `右マージン (${size - endMargin})`
          : `下マージン (${size - endMargin})`,
    });
  }

  for (const el of elements) {
    if (el.id === excludeId || !el.visible) continue;
    const start = axis === "x" ? el.x : el.y;
    const span = axis === "x" ? el.width : el.height;
    const shortName =
      el.name.length > 10 ? `${el.name.slice(0, 10)}…` : el.name;
    list.push(
      {
        position: start,
        kind: "element",
        label: `${shortName} (${axis === "x" ? "左" : "上"})`,
      },
      {
        position: Math.round(start + span / 2),
        kind: "element",
        label: `${shortName} (中心)`,
      },
      {
        position: start + span,
        kind: "element",
        label: `${shortName} (${axis === "x" ? "右" : "下"})`,
      },
    );
  }

  return list;
}

function findBestAnchorSnap(
  basePos: number,
  anchors: readonly number[],
  candidates: readonly SnapCandidate[],
  thresholdPx: number,
): { snappedPos: number; candidate: SnapCandidate } | null {
  let bestDist = thresholdPx + 0.001;
  let bestPos = basePos;
  let bestCand: SnapCandidate | null = null;

  for (const anchor of anchors) {
    const currentLine = basePos + anchor;
    for (const cand of candidates) {
      const dist = Math.abs(currentLine - cand.position);
      if (dist < bestDist) {
        bestDist = dist;
        bestPos = Math.round(cand.position - anchor);
        bestCand = cand;
      }
    }
  }

  return bestCand ? { snappedPos: bestPos, candidate: bestCand } : null;
}

function snapResizeEdge(
  edgePos: number,
  candidates: readonly SnapCandidate[],
  thresholdPx: number,
): { snappedEdge: number; candidate: SnapCandidate } | null {
  let bestDist = thresholdPx + 0.001;
  let bestCand: SnapCandidate | null = null;
  for (const cand of candidates) {
    const dist = Math.abs(edgePos - cand.position);
    if (dist < bestDist) {
      bestDist = dist;
      bestCand = cand;
    }
  }
  return bestCand
    ? { snappedEdge: Math.round(bestCand.position), candidate: bestCand }
    : null;
}

interface ResizeSnapAxisParams {
  mode: LcdDragMode;
  rect: LcdRectBounds;
  candidates: readonly SnapCandidate[];
  thresholdPx: number;
  minSpanPx: number;
  guides: LcdSnapGuideLine[];
}

function applyHorizontalResizeSnap(params: ResizeSnapAxisParams): {
  x: number;
  width: number;
} {
  const { mode, rect, candidates, thresholdPx, minSpanPx, guides } = params;
  let { x, width } = rect;
  const fixedRight = rect.x + rect.width;
  if (mode.includes("w")) {
    const hit = snapResizeEdge(x, candidates, thresholdPx);
    if (hit && fixedRight - hit.snappedEdge >= minSpanPx) {
      x = hit.snappedEdge;
      width = fixedRight - hit.snappedEdge;
      guides.push({
        axis: "x",
        position: hit.candidate.position,
        kind: hit.candidate.kind,
        label: hit.candidate.label,
      });
    }
  } else if (mode.includes("e")) {
    const hit = snapResizeEdge(x + width, candidates, thresholdPx);
    if (hit && hit.snappedEdge - x >= minSpanPx) {
      width = hit.snappedEdge - x;
      guides.push({
        axis: "x",
        position: hit.candidate.position,
        kind: hit.candidate.kind,
        label: hit.candidate.label,
      });
    }
  }
  return { x, width };
}

function applyVerticalResizeSnap(params: ResizeSnapAxisParams): {
  y: number;
  height: number;
} {
  const { mode, rect, candidates, thresholdPx, minSpanPx, guides } = params;
  let { y, height } = rect;
  const fixedBottom = rect.y + rect.height;
  if (mode.includes("n")) {
    const hit = snapResizeEdge(y, candidates, thresholdPx);
    if (hit && fixedBottom - hit.snappedEdge >= minSpanPx) {
      y = hit.snappedEdge;
      height = fixedBottom - hit.snappedEdge;
      guides.push({
        axis: "y",
        position: hit.candidate.position,
        kind: hit.candidate.kind,
        label: hit.candidate.label,
      });
    }
  } else if (mode.includes("s")) {
    const hit = snapResizeEdge(y + height, candidates, thresholdPx);
    if (hit && hit.snappedEdge - y >= minSpanPx) {
      height = hit.snappedEdge - y;
      guides.push({
        axis: "y",
        position: hit.candidate.position,
        kind: hit.candidate.kind,
        label: hit.candidate.label,
      });
    }
  }
  return { y, height };
}

function clampResizedSpan(
  rawWidth: number,
  rawHeight: number,
  isLine: boolean,
): { width: number; height: number } {
  const minSpan = isLine ? 0 : MIN_RESIZE_SIZE_PX;
  let width = Math.max(minSpan, Math.round(rawWidth));
  const height = Math.max(minSpan, Math.round(rawHeight));
  if (isLine && width === 0 && height === 0) {
    width = MIN_ELEMENT_SIZE_PX;
  }
  return { width, height };
}

/** ドラッグ移動またはリサイズ中の候補矩形に対して、他要素の中心・角・辺および 画面中心・画面端・指定マージンへのスナップ吸着と視覚ガイド線を計算する */
export function computeSnappedBounds(params: {
  mode: LcdDragMode;
  rawRect: LcdRectBounds;
  elementId: string;
  elements: readonly LcdElement[];
  margins: LcdAlignMargins;
  snapEnabled: boolean;
  thresholdPx?: number;
}): {
  rect: LcdRectBounds;
  guides: LcdSnapGuideLine[];
} {
  const {
    mode,
    rawRect,
    elementId,
    elements,
    margins,
    snapEnabled,
    thresholdPx = DEFAULT_LCD_SNAP_THRESHOLD_PX,
  } = params;
  const targetEl = elements.find((e) => e.id === elementId);
  const isLine = targetEl?.type === "shape" && targetEl.shapeKind === "line";
  const minSpanPx = isLine ? 0 : MIN_RESIZE_SIZE_PX;

  if (!snapEnabled || thresholdPx <= 0) {
    const span =
      mode === "move"
        ? {
            width: Math.round(rawRect.width),
            height: Math.round(rawRect.height),
          }
        : clampResizedSpan(rawRect.width, rawRect.height, isLine);
    return {
      rect: {
        x: Math.round(rawRect.x),
        y: Math.round(rawRect.y),
        ...span,
      },
      guides: [],
    };
  }

  const xCandidates = buildAxisCandidates({
    axis: "x",
    elements,
    excludeId: elementId,
    margins,
  });
  const yCandidates = buildAxisCandidates({
    axis: "y",
    elements,
    excludeId: elementId,
    margins,
  });
  const guides: LcdSnapGuideLine[] = [];

  if (mode === "move") {
    const w = Math.round(rawRect.width);
    const h = Math.round(rawRect.height);
    const xHit = findBestAnchorSnap(
      rawRect.x,
      [0, w / 2, w],
      xCandidates,
      thresholdPx,
    );
    const yHit = findBestAnchorSnap(
      rawRect.y,
      [0, h / 2, h],
      yCandidates,
      thresholdPx,
    );
    if (xHit) {
      guides.push({
        axis: "x",
        position: xHit.candidate.position,
        kind: xHit.candidate.kind,
        label: xHit.candidate.label,
      });
    }
    if (yHit) {
      guides.push({
        axis: "y",
        position: yHit.candidate.position,
        kind: yHit.candidate.kind,
        label: yHit.candidate.label,
      });
    }
    return {
      rect: {
        x: xHit ? xHit.snappedPos : Math.round(rawRect.x),
        y: yHit ? yHit.snappedPos : Math.round(rawRect.y),
        width: w,
        height: h,
      },
      guides,
    };
  }

  const hRes = applyHorizontalResizeSnap({
    mode,
    rect: rawRect,
    candidates: xCandidates,
    thresholdPx,
    minSpanPx,
    guides,
  });
  const vRes = applyVerticalResizeSnap({
    mode,
    rect: rawRect,
    candidates: yCandidates,
    thresholdPx,
    minSpanPx,
    guides,
  });
  return {
    rect: {
      x: Math.round(hRes.x),
      y: Math.round(vRes.y),
      ...clampResizedSpan(hRes.width, vRes.height, isLine),
    },
    guides,
  };
}
