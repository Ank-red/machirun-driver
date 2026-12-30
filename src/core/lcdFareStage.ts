/** 運賃表ステージ透過画像の自動生成レイアウトおよび停留所ごとのステージ移行管理ロジック */

import { resolveLayerImageHash } from "./presetActions.ts";
import {
  createShortId,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
  normalizeHexColor,
} from "./presetDefaults.ts";
import type {
  DirectionId,
  LayerSlot,
  LcdImageElement,
  LcdSlide,
  RoutePreset,
} from "./types.ts";

/** 運賃表ステージ数の最小・最大値 */
export const MIN_FARE_STAGE_COUNT = 1;
/** 運賃表ステージ数の上限 */
export const MAX_FARE_STAGE_COUNT = 12;

/** 運賃区分（大人・子供・まめ等）1行の定義 */
export interface FareCategorySpec {
  /** 識別用 ID */
  id: string;
  /** 表示ラベル（例: `大人`, `子供`, `まめ`） */
  label: string;
  /** 初乗り運賃（ステージ 1 の金額） */
  baseFare: number;
  /** 1 ステージ進むごとの標準加算額 */
  stepFare: number;
  /** 各ステージ（長さ `stageCount`）の個別運賃配列 */
  stageFares: number[];
}

/** 運賃表ステージ画像の描画スタイル種別 */
export type FareTableStyleMode = "text-only" | "boxed";

/** 運賃表自動生成ビルダーの設定モデル */
export interface FareTableBuilderConfig {
  /** 生成するステージ総数（1〜12） */
  stageCount: number;
  /** 1 段あたりの横並び列数（2〜4） */
  columns: number;
  /** 描画スタイル（透過文字のみ / 整理券番号・枠付き） */
  styleMode: FareTableStyleMode;
  /** 金額末尾の単位表記（例: `円`） */
  unitSuffix: string;
  /** 文字色（6桁 HEX） */
  textColor: string;
  /** 上部ヘッダー帯を避ける上端オフセット（px） */
  topOffsetPx: number;
  /** 画面左右・下端からの余白（px） */
  marginPx: number;
  /** 運賃区分一覧（1〜4区分） */
  categories: FareCategorySpec[];
}

/** 1 ステージ画像内の個別整理券セルの計算済みレイアウト */
export interface FareStageCellLayout {
  /** 整理券番号（1 始まり） */
  ticketNo: number;
  /** 列インデックス（0 始まり） */
  col: number;
  /** 行インデックス（0 始まり） */
  row: number;
  /** セル左上 X 座標（仮想 px） */
  x: number;
  /** セル左上 Y 座標（仮想 px） */
  y: number;
  /** セル幅（仮想 px） */
  width: number;
  /** セル高さ（仮想 px） */
  height: number;
  /** セル内に縦並びで描画する区分ラベルと金額文字列のペア */
  entries: { label: string; fareText: string; amount: number }[];
}

/** 停留所ごとの連動画像（ステージ）割り当て・引き継ぎ表示行 */
export interface StopStageAssignmentRow {
  /** マスター停留所インデックス（0 始まり） */
  stopIndex: number;
  /** マスター停留所 ID */
  stopId: string;
  /** 停留所名 */
  stopName: string;
  /** この停留所に明示設定されたステージ画像 ID（引き継ぎ中は空文字） */
  explicitImageId: string;
  /** 前の停留所からの引き継ぎ解決後に実効表示される画像 ID */
  effectiveImageId: string;
  /** 実効表示される画像の元ファイル名（未表示時は `"未表示"`） */
  effectiveLabel: string;
  /** この停留所でステージ移行（明示指定）が行われているか */
  isTransition: boolean;
}

function clampInt(
  val: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (
    val === null ||
    val === undefined ||
    typeof val === "boolean" ||
    (typeof val === "string" && val.trim().length === 0)
  ) {
    return fallback;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function buildLinearFares(
  baseFare: number,
  stepFare: number,
  count: number,
): number[] {
  const base = clampInt(baseFare, 0, 999_999, 240);
  const step = clampInt(stepFare, 0, 99_999, 40);
  return Array.from({ length: count }, (_, idx) => base + step * idx);
}

/** 既定の運賃表自動生成設定（6ステージ・3列・大人240/+40・子供120/+20・まめ60/+10）を生成する */
export function createDefaultFareTableConfig(): FareTableBuilderConfig {
  const stageCount = 6;
  return {
    stageCount,
    columns: 3,
    styleMode: "text-only",
    unitSuffix: "円",
    textColor: "#ffffff",
    topOffsetPx: 192,
    marginPx: 48,
    categories: [
      {
        id: "cat_adult",
        label: "大人",
        baseFare: 240,
        stepFare: 40,
        stageFares: buildLinearFares(240, 40, stageCount),
      },
      {
        id: "cat_child",
        label: "子供",
        baseFare: 120,
        stepFare: 20,
        stageFares: buildLinearFares(120, 20, stageCount),
      },
      {
        id: "cat_mame",
        label: "まめ",
        baseFare: 60,
        stepFare: 10,
        stageFares: buildLinearFares(60, 10, stageCount),
      },
    ],
  };
}

/** 各運賃区分の「初乗り運賃＋加算額」から全ステージの金額配列を一括再計算する */
export function recalculateStageFaresFromStep(
  config: FareTableBuilderConfig,
): FareTableBuilderConfig {
  const count = clampInt(
    config.stageCount,
    MIN_FARE_STAGE_COUNT,
    MAX_FARE_STAGE_COUNT,
    6,
  );
  return {
    ...config,
    stageCount: count,
    categories: config.categories.map((cat) => ({
      ...cat,
      stageFares: buildLinearFares(cat.baseFare, cat.stepFare, count),
    })),
  };
}

/** 既存の個別編集金額を保持したままステージ総数を変更する */
export function resizeFareTableStages(
  config: FareTableBuilderConfig,
  rawNextCount: number,
): FareTableBuilderConfig {
  const nextCount = clampInt(
    rawNextCount,
    MIN_FARE_STAGE_COUNT,
    MAX_FARE_STAGE_COUNT,
    config.stageCount,
  );
  return {
    ...config,
    stageCount: nextCount,
    categories: config.categories.map((cat) => {
      const safeBase = clampInt(cat.baseFare, 0, 999_999, 0);
      const safeStep = clampInt(cat.stepFare, 0, 99_999, 0);
      const nextFares: number[] = [];
      for (let i = 0; i < nextCount; i++) {
        const existing = cat.stageFares[i];
        if (typeof existing === "number" && Number.isFinite(existing)) {
          nextFares.push(Math.max(0, Math.round(existing)));
        } else if (i > 0) {
          const prev = nextFares[i - 1] ?? safeBase;
          nextFares.push(Math.max(0, prev + safeStep));
        } else {
          nextFares.push(safeBase);
        }
      }
      return {
        ...cat,
        baseFare: safeBase,
        stepFare: safeStep,
        stageFares: nextFares,
      };
    }),
  };
}

/**
 * 指定ステージ番号（`1`〜`stageCount`）における各整理券セルの座標と表示運賃を算出する
 *
 * ステージ `S` では整理券 `1`〜`S` 番が表示され、整理券 `1` 番が最高額（`stageFares[S - 1]`）、 整理券 `S`
 * 番が初乗り額（`stageFares[0]`）となる整理券式運賃表の法則に従う。
 */
export function buildFareStageCells(
  config: FareTableBuilderConfig,
  stageNumber: number,
): FareStageCellLayout[] {
  const totalStages = clampInt(
    config.stageCount,
    MIN_FARE_STAGE_COUNT,
    MAX_FARE_STAGE_COUNT,
    6,
  );
  const clampedStage = clampInt(stageNumber, 1, totalStages, 1);
  const cols = clampInt(config.columns, 2, 4, 3);
  const totalRows = Math.max(1, Math.ceil(totalStages / cols));
  const margin = clampInt(config.marginPx, 0, 160, 48);
  const topOffset = clampInt(config.topOffsetPx, 0, 480, 192);

  const areaX = margin + 40;
  const areaY = topOffset + Math.round(margin * 0.75);
  const areaW = Math.max(320, LCD_VIRTUAL_WIDTH - (margin + 40) * 2);
  const areaH = Math.max(180, LCD_VIRTUAL_HEIGHT - areaY - margin);

  const gapX = cols >= 4 ? 24 : 44;
  const gapY = totalRows >= 3 ? 20 : 36;
  const cellW = Math.floor((areaW - gapX * (cols - 1)) / cols);
  const cellH = Math.floor((areaH - gapY * (totalRows - 1)) / totalRows);
  const suffix = config.unitSuffix;
  const activeCategories =
    config.categories.length > 0
      ? config.categories
      : createDefaultFareTableConfig().categories.slice(0, 1);

  const cells: FareStageCellLayout[] = [];
  for (let ticketNo = 1; ticketNo <= clampedStage; ticketNo++) {
    const cellIdx = ticketNo - 1;
    const col = cellIdx % cols;
    const row = Math.floor(cellIdx / cols);
    const fareStageIdx = clampedStage - ticketNo;

    const entries = activeCategories.map((cat) => {
      const fallback = cat.baseFare + cat.stepFare * fareStageIdx;
      const rawAmount = cat.stageFares[fareStageIdx];
      const amount =
        typeof rawAmount === "number" && Number.isFinite(rawAmount)
          ? Math.max(0, Math.round(rawAmount))
          : Math.max(0, Math.round(fallback));
      return {
        label: cat.label.trim(),
        amount,
        fareText: `${amount}${suffix}`,
      };
    });

    cells.push({
      ticketNo,
      col,
      row,
      x: areaX + col * (cellW + gapX),
      y: areaY + row * (cellH + gapY),
      width: cellW,
      height: cellH,
      entries,
    });
  }

  return cells;
}

type Canvas2DLike =
  CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function drawRoundedRectPath(
  ctx: Canvas2DLike,
  rect: { x: number; y: number; w: number; h: number },
  r: number,
): void {
  const { x, y, w, h } = rect;
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * 1280×720 透過 Canvas 2D コンテキストへ指定ステージの運賃表を描画する
 *
 * @param ctx 描画対象の 2D コンテキスト（解像度 1280×720）
 * @param config 運賃表ビルダー設定
 * @param stageNumber 描画するステージ番号（1〜`stageCount`）
 */
export function renderFareStageOnCanvas(
  ctx: Canvas2DLike,
  config: FareTableBuilderConfig,
  stageNumber: number,
): void {
  ctx.clearRect(0, 0, LCD_VIRTUAL_WIDTH, LCD_VIRTUAL_HEIGHT);
  const cells = buildFareStageCells(config, stageNumber);
  const textColor = normalizeHexColor(config.textColor, "#ffffff");
  const fontFamily = '"Noto Sans JP Variable", "Noto Sans JP", sans-serif';

  for (const cell of cells) {
    const rowCount = Math.max(1, cell.entries.length);
    let innerX = cell.x;
    let innerY = cell.y;
    let innerW = cell.width;
    let innerH = cell.height;

    if (config.styleMode === "boxed") {
      drawRoundedRectPath(
        ctx,
        { x: cell.x, y: cell.y, w: cell.width, h: cell.height },
        14,
      );
      ctx.fillStyle = "rgba(255, 255, 255, 0.07)";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
      ctx.stroke();

      const badgeW = Math.min(54, Math.max(38, Math.round(cell.height * 0.28)));
      drawRoundedRectPath(
        ctx,
        {
          x: cell.x + 12,
          y: cell.y + 12,
          w: badgeW,
          h: cell.height - 24,
        },
        10,
      );
      ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
      ctx.fill();

      const badgeFontPx = Math.min(36, Math.max(22, Math.round(badgeW * 0.62)));
      ctx.font = `900 ${badgeFontPx}px ${fontFamily}`;
      ctx.fillStyle = textColor;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        String(cell.ticketNo),
        cell.x + 12 + badgeW / 2,
        cell.y + cell.height / 2,
        badgeW - 6,
      );

      innerX = cell.x + badgeW + 24;
      innerY = cell.y + 12;
      innerW = Math.max(80, cell.width - badgeW - 38);
      innerH = Math.max(48, cell.height - 24);
    } else {
      const padX = Math.round(cell.width * 0.08);
      const padY = Math.round(cell.height * 0.08);
      innerX = cell.x + padX;
      innerY = cell.y + padY;
      innerW = Math.max(80, cell.width - padX * 2);
      innerH = Math.max(48, cell.height - padY * 2);
    }

    const lineStep = innerH / rowCount;
    const fontPx = Math.min(
      44,
      Math.max(20, Math.floor(Math.min(lineStep * 0.74, innerW * 0.18))),
    );
    ctx.font = `700 ${fontPx}px ${fontFamily}`;
    ctx.fillStyle = textColor;
    ctx.textBaseline = "middle";

    const labelMaxW = Math.floor(innerW * 0.42);
    const amountMaxW = Math.floor(innerW * 0.54);

    cell.entries.forEach((entry, idx) => {
      const centerY = innerY + lineStep * (idx + 0.5);
      if (entry.label.length > 0) {
        ctx.textAlign = "left";
        ctx.fillText(entry.label, innerX, centerY, labelMaxW);
        ctx.textAlign = "right";
        ctx.fillText(entry.fareText, innerX + innerW, centerY, amountMaxW);
      } else {
        ctx.textAlign = "center";
        ctx.fillText(entry.fareText, innerX + innerW / 2, centerY, innerW);
      }
    });
  }
}

function getOrInitDirectionSlotMap(
  slot: LayerSlot,
  direction: DirectionId,
): Record<string, string> {
  if (!slot.directionItems) {
    slot.directionItems = {};
  }
  let dirMap = slot.directionItems[direction];
  if (!dirMap) {
    dirMap = direction === "outbound" ? { ...slot.items } : {};
    slot.directionItems[direction] = dirMap;
  }
  return dirMap;
}

function syncOutboundLegacySlotItems(
  slot: LayerSlot,
  direction: DirectionId,
  dirMap: Record<string, string>,
): void {
  if (direction === "outbound") {
    slot.items = { ...dirMap };
  }
}

/** 指定方向・連動画像枠における全停留所のステージ割り当て・引き継ぎ一覧を構築する */
export function buildStopStageAssignments(params: {
  preset: RoutePreset;
  slotKey: string;
  direction: DirectionId;
}): StopStageAssignmentRow[] {
  const { preset, slotKey, direction } = params;
  const slot = preset.layerSlots[slotKey];
  const stops = preset.directions[direction]?.stops ?? [];
  const rawMap =
    slot?.directionItems?.[direction] ??
    (direction === "outbound" ? slot?.items : undefined) ??
    {};

  return stops.map((stop, stopIndex) => {
    const explicitImageId = rawMap[String(stopIndex)] ?? "";
    const effectiveImageId = resolveLayerImageHash(slot, stopIndex, direction);
    const effectiveLabel = effectiveImageId
      ? (preset.images[effectiveImageId]?.originalName ?? effectiveImageId)
      : "未表示";
    return {
      stopIndex,
      stopId: stop.id,
      stopName: stop.name,
      explicitImageId,
      effectiveImageId,
      effectiveLabel,
      isTransition: explicitImageId.length > 0,
    };
  });
}

/** 指定した停留所インデックスのステージ画像切替を設定（空文字で引き継ぎへ解除）する */
export function setStopStageImage(params: {
  preset: RoutePreset;
  slotKey: string;
  direction: DirectionId;
  stopIndex: number;
  imageId: string;
}): void {
  const { preset, slotKey, direction, stopIndex, imageId } = params;
  const slot = preset.layerSlots[slotKey];
  if (!slot || stopIndex < 0) return;
  slot.linkedToCsvStop = true;
  const dirMap = getOrInitDirectionSlotMap(slot, direction);
  const key = String(stopIndex);
  if (imageId.trim().length > 0) {
    dirMap[key] = imageId.trim();
  } else {
    delete dirMap[key];
  }
  syncOutboundLegacySlotItems(slot, direction, dirMap);
}

/** 指定方向・連動画像枠の停留所ステージ設定をすべてクリアする */
export function clearDirectionStageAssignments(params: {
  preset: RoutePreset;
  slotKey: string;
  direction: DirectionId;
}): void {
  const { preset, slotKey, direction } = params;
  const slot = preset.layerSlots[slotKey];
  if (!slot) return;
  if (!slot.directionItems) slot.directionItems = {};
  slot.directionItems[direction] = {};
  syncOutboundLegacySlotItems(slot, direction, {});
}

/** ステージ画像 ID 配列を、対象方向の全停留所へ均等間隔で一括割り当てする */
export function distributeStageImagesEvenly(params: {
  preset: RoutePreset;
  slotKey: string;
  direction: DirectionId;
  imageIds: readonly string[];
}): number {
  const { preset, slotKey, direction, imageIds } = params;
  const slot = preset.layerSlots[slotKey];
  const stopCount = preset.directions[direction]?.stops.length ?? 0;
  const validIds = imageIds.filter((id) => id.trim().length > 0);
  if (!slot || stopCount === 0 || validIds.length === 0) return 0;

  slot.linkedToCsvStop = true;
  const nextMap: Record<string, string> = {};
  const assignCount = Math.min(stopCount, validIds.length);
  let lastAssignedIdx = -1;

  for (let s = 0; s < assignCount; s++) {
    const idealIdx = Math.floor((s * stopCount) / assignCount);
    const targetIdx = Math.min(
      stopCount - (assignCount - s),
      Math.max(lastAssignedIdx + 1, idealIdx),
    );
    const imgId = validIds[s];
    if (imgId) {
      nextMap[String(targetIdx)] = imgId;
      lastAssignedIdx = targetIdx;
    }
  }

  if (!slot.directionItems) slot.directionItems = {};
  slot.directionItems[direction] = nextMap;
  syncOutboundLegacySlotItems(slot, direction, nextMap);
  return Object.keys(nextMap).length;
}

/** ステージ画像 ID 配列を、始発停留所から 1 停留所ずつ順番に割り当てる */
export function distributeStageImagesStepwise(params: {
  preset: RoutePreset;
  slotKey: string;
  direction: DirectionId;
  imageIds: readonly string[];
}): number {
  const { preset, slotKey, direction, imageIds } = params;
  const slot = preset.layerSlots[slotKey];
  const stopCount = preset.directions[direction]?.stops.length ?? 0;
  const validIds = imageIds.filter((id) => id.trim().length > 0);
  if (!slot || stopCount === 0 || validIds.length === 0) return 0;

  slot.linkedToCsvStop = true;
  const nextMap: Record<string, string> = {};
  const assignCount = Math.min(stopCount, validIds.length);
  for (let i = 0; i < assignCount; i++) {
    const imgId = validIds[i];
    if (imgId) {
      nextMap[String(i)] = imgId;
    }
  }

  if (!slot.directionItems) slot.directionItems = {};
  slot.directionItems[direction] = nextMap;
  syncOutboundLegacySlotItems(slot, direction, nextMap);
  return Object.keys(nextMap).length;
}

/**
 * 反対方向に設定済みのステージ移行境界を読み取り、対象方向へ逆順区間で対称にステージ移行を設定する
 *
 * 例: 下り（6停留所）の切替停留所が `#1(idx 0)=Stage1, #3(idx 2)=Stage2, #5(idx 4)=Stage3`
 * の場合、 上り（逆順6停留所）では `#1(idx 0)=Stage1, #3(idx 2)=Stage2, #5(idx 4)=Stage3`
 * の対称区間境界へ配置する。
 */
export function mirrorStageTransitionsFromOppositeDirection(params: {
  preset: RoutePreset;
  slotKey: string;
  targetDirection: DirectionId;
}): number {
  const { preset, slotKey, targetDirection } = params;
  const slot = preset.layerSlots[slotKey];
  if (!slot) return 0;

  const sourceDirection: DirectionId =
    targetDirection === "outbound" ? "inbound" : "outbound";
  const srcStopCount = preset.directions[sourceDirection]?.stops.length ?? 0;
  const dstStopCount = preset.directions[targetDirection]?.stops.length ?? 0;
  if (srcStopCount === 0 || dstStopCount === 0) return 0;

  const srcRawMap =
    slot.directionItems?.[sourceDirection] ??
    (sourceDirection === "outbound" ? slot.items : undefined) ??
    {};

  const transitions = Object.entries(srcRawMap)
    .filter(
      ([k, v]) => /^\d+$/.test(k) && Boolean(v) && Number(k) < srcStopCount,
    )
    .map(([k, v]) => ({ idx: Number(k), imageId: v }))
    .sort((a, b) => a.idx - b.idx);

  if (transitions.length === 0) return 0;

  const stageImages = transitions.map((t) => t.imageId);
  const count = Math.min(dstStopCount, transitions.length);
  const nextMap: Record<string, string> = {};
  let lastIdx = -1;

  for (let j = 0; j < count; j++) {
    let targetIdx = 0;
    if (j > 0) {
      const mirroredBoundary = transitions[transitions.length - j]!.idx;
      const scaled = Math.round(
        ((srcStopCount - mirroredBoundary) * dstStopCount) / srcStopCount,
      );
      targetIdx = Math.min(
        dstStopCount - (count - j),
        Math.max(lastIdx + 1, scaled),
      );
    }
    const imgId = stageImages[j];
    if (imgId) {
      nextMap[String(targetIdx)] = imgId;
      lastIdx = targetIdx;
    }
  }

  slot.linkedToCsvStop = true;
  if (!slot.directionItems) slot.directionItems = {};
  slot.directionItems[targetDirection] = nextMap;
  syncOutboundLegacySlotItems(slot, targetDirection, nextMap);
  return Object.keys(nextMap).length;
}

/** スライド上に指定連動画像枠を表示する全画面画像要素が無ければ自動追加し、要素 ID を返す */
export function ensureSlotImageElementOnSlide(
  slide: LcdSlide,
  slotKey: string,
  slotName: string,
): string {
  const existing = slide.elements.find(
    (el): el is LcdImageElement =>
      el.type === "image" &&
      el.sourceMode === "slot" &&
      el.layerSlotKey === slotKey,
  );
  if (existing) {
    return existing.id;
  }
  const created: LcdImageElement = {
    id: createShortId("el_slot"),
    name: slotName || "運賃表レイヤー",
    type: "image",
    x: 0,
    y: 0,
    width: LCD_VIRTUAL_WIDTH,
    height: LCD_VIRTUAL_HEIGHT,
    opacity: 1,
    visible: true,
    locked: false,
    sourceMode: "slot",
    imageId: "",
    layerSlotKey: slotKey,
    slotFixedIndex: null,
    fit: "contain",
  };
  slide.elements.push(created);
  return created.id;
}
