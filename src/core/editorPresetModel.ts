/** エディタのプリセット編集操作（要素生成・方向別共通設定・未使用アセット整理・停留所上書き） */
import {
  createShortId,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
} from "./preset.ts";
import type {
  DirectionId,
  LcdElement,
  LcdImageElement,
  LcdShapeElement,
  LcdTextElement,
  MasterStop,
  RoutePreset,
  StandardPhaseId,
  StoredAsset,
} from "./types.ts";

/** 方向別共通音声スロットキー */
export type CommonAudioSlotKey =
  "arriveOpenAudioId" | "departCloseAudioId" | "chimeAudioId";

/** 方向別共通 LCD スロットキー */
export type CommonLcdSlotKey =
  | "defaultAnnounceLcdGroupNo"
  | "defaultArriveLcdGroupNo"
  | "defaultDepartLcdGroupNo";

/** 新規 LCD 要素の既定インスタンスを生成する */
export function createNewLcdElement(
  kind: "shape" | "text" | "image",
  defaultImageId: string,
): LcdElement {
  const id = createShortId(kind);
  if (kind === "shape") {
    const shape: LcdShapeElement = {
      id,
      name: "長方形",
      type: "shape",
      shapeKind: "rect",
      x: 120,
      y: 160,
      width: 400,
      height: 160,
      opacity: 1,
      visible: true,
      locked: false,
      borderRadius: 12,
      fillColor: "{route_color}",
      strokeColor: "transparent",
      strokeWidth: 0,
    };
    return shape;
  }
  if (kind === "text") {
    const text: LcdTextElement = {
      id,
      name: "テキスト",
      type: "text",
      x: 120,
      y: 260,
      width: 800,
      height: 120,
      opacity: 1,
      visible: true,
      locked: false,
      template: "{stop_name}",
      fontSize: 64,
      fontWeight: 700,
      color: "#ffffff",
      strokeColor: "transparent",
      strokeWidth: 0,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
    };
    return text;
  }
  const img: LcdImageElement = {
    id,
    name: "画像",
    type: "image",
    sourceMode: "static",
    imageId: defaultImageId,
    layerSlotKey: "",
    slotFixedIndex: null,
    fit: "contain",
    x: 0,
    y: 0,
    width: LCD_VIRTUAL_WIDTH,
    height: LCD_VIRTUAL_HEIGHT,
    opacity: 1,
    visible: true,
    locked: false,
  };
  return img;
}

/** 停留所フェーズ別オーバーライドをマージ更新する（空になった場合はキーを削除） */
export function applyStopPhaseOverride(
  stop: MasterStop,
  phaseId: StandardPhaseId,
  patch: {
    enabled?: boolean;
    audioTargetId?: string;
    lcdGroupNo?: number;
  },
): void {
  if (!stop.override) stop.override = {};
  if (!stop.override.phases) stop.override.phases = {};
  const prev = stop.override.phases[phaseId] ?? {};
  const next = { ...prev, ...patch };
  if (next.enabled === undefined) delete next.enabled;
  if (!next.audioTargetId) delete next.audioTargetId;
  if (next.lcdGroupNo === undefined) delete next.lcdGroupNo;

  if (Object.keys(next).length === 0) {
    delete stop.override.phases[phaseId];
  } else {
    stop.override.phases[phaseId] = next;
  }
}

/** 方向スコープ付きの共通設定値を読み込む */
export function readScopedCommonField<
  K extends CommonAudioSlotKey | CommonLcdSlotKey,
>(
  preset: RoutePreset,
  scope: "common" | DirectionId,
  slot: K,
): RoutePreset["commonAudio"][K] | undefined {
  const common = preset.commonAudio;
  if (scope === "common") return common[slot];
  return common.byDirection?.[scope]?.[slot];
}

/** 方向スコープ付きの共通設定値を書き込む（空値時は方向別オーバーライドを削除） */
export function writeScopedCommonField<
  K extends CommonAudioSlotKey | CommonLcdSlotKey,
>(
  preset: RoutePreset,
  scope: "common" | DirectionId,
  slot: K,
  value: RoutePreset["commonAudio"][K] | undefined,
): void {
  const common = preset.commonAudio;
  if (scope === "common") {
    common[slot] = value;
    return;
  }
  if (!common.byDirection) common.byDirection = {};
  let dirConfig = common.byDirection[scope];
  if (!dirConfig) {
    dirConfig = {};
    common.byDirection[scope] = dirConfig;
  }
  const shouldClear = value === undefined || value === "";
  if (shouldClear) {
    delete dirConfig[slot];
    if (Object.keys(dirConfig).length === 0) {
      delete common.byDirection[scope];
    }
  } else {
    dirConfig[slot] = value as never;
  }
}

/** 未使用アセット（画像または音声）を辞書・バイナリ・Object URL から一括削除する共通ヘルパー */
export function pruneUnusedAssets<T extends StoredAsset>(
  assets: Record<string, T>,
  usedIds: Set<string>,
  blobs: Record<string, Uint8Array>,
  urls: Record<string, string>,
): {
  removed: number;
  nextBlobs: Record<string, Uint8Array>;
  nextUrls: Record<string, string>;
} {
  let removed = 0;
  const nextBlobs = { ...blobs };
  const nextUrls = { ...urls };

  for (const [hashId, asset] of Object.entries(assets)) {
    if (usedIds.has(hashId)) continue;
    delete assets[hashId];
    if (asset.fileName in nextBlobs) delete nextBlobs[asset.fileName];
    const existingUrl = nextUrls[hashId];
    if (existingUrl !== undefined) {
      URL.revokeObjectURL(existingUrl);
      delete nextUrls[hashId];
    }
    removed += 1;
  }

  return { removed, nextBlobs, nextUrls };
}
