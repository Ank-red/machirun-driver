/** エディタ Workspace 2（LCD Studio）の純粋データ操作・他ファイルからの LCD 構成インポート関数 */
import { ArchiveService } from "./archive.ts";
import { pruneUnusedAssets } from "./editorPresetModel.ts";
import {
  clonePlainObject,
  createDefaultLcdElements,
  createShortId,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
  PresetService,
} from "./preset.ts";
import { DEFAULT_SLIDE_BACKGROUND_COLOR } from "./presetDefaults.ts";
import type {
  CommonAudioConfig,
  ImageAsset,
  LayerSlot,
  LcdElement,
  LcdGroup,
  LcdSlide,
  LoadedArchive,
  RoutePreset,
} from "./types.ts";

/** 他の `.mchrn` から LCD 構成のみを取り込む際の入出力パラメータ */
export interface ImportLcdOnlyParams {
  /** 取り込み先（現在編集中）の路線プリセット */
  targetPreset: RoutePreset;
  /** 取り込み先の画像バイナリ辞書 */
  targetImageBlobs: Record<string, Uint8Array>;
  /** 取り込み先の画像 Object URL 辞書 */
  targetImageUrls: Record<string, string>;
  /** 取り込み元 `.mchrn` / `.zip` ファイルのバイト列 */
  sourceBytes: Uint8Array;
}

/** 他の `.mchrn` からの LCD 構成取り込み結果 */
export interface ImportLcdOnlyResult {
  /** 取り込んだ LCD グループ数 */
  importedGroupCount: number;
  /** 取り込んだスライド総数 */
  importedSlideCount: number;
  /** 新規追加された画像アセット数 */
  importedImageCount: number;
  /** 新規追加された連動画像枠（LayerSlot）数 */
  addedSlotCount: number;
  /** 取り込み元プリセット名（通知表示用） */
  sourcePresetName: string;
  /** 更新後の画像バイナリ辞書 */
  nextImageBlobs: Record<string, Uint8Array>;
  /** 更新後の画像 Object URL 辞書 */
  nextImageUrls: Record<string, string>;
}

interface LcdImageImportContext {
  source: LoadedArchive;
  targetImages: Record<string, ImageAsset>;
  workingBlobs: Record<string, Uint8Array>;
  workingUrls: Record<string, string>;
  adoptedUrls: Set<string>;
  idRemap: Map<string, string>;
  importedImageCount: number;
}

function areEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function revokeUnadoptedSourceUrls(
  source: LoadedArchive,
  adoptedUrls: ReadonlySet<string>,
): void {
  for (const url of Object.values(source.audioUrls)) {
    URL.revokeObjectURL(url);
  }
  for (const url of Object.values(source.imageUrls)) {
    if (!adoptedUrls.has(url)) {
      URL.revokeObjectURL(url);
    }
  }
}

function allocateUniqueImageIdentity(params: {
  targetImages: Record<string, ImageAsset>;
  workingBlobs: Record<string, Uint8Array>;
  preferredId: string;
  preferredFileName: string;
}): { dstId: string; dstFileName: string } {
  const { targetImages, workingBlobs, preferredId, preferredFileName } = params;
  let dstId = preferredId;
  while (!dstId || dstId in targetImages) {
    dstId = ArchiveService.generateAssetId();
  }
  let dstFileName =
    dstId === preferredId && !(preferredFileName in workingBlobs)
      ? preferredFileName
      : `${dstId}.avif`;
  while (dstFileName in workingBlobs) {
    dstId = ArchiveService.generateAssetId();
    dstFileName = `${dstId}.avif`;
  }
  return { dstId, dstFileName };
}

function copySourceImageIfNeeded(
  ctx: LcdImageImportContext,
  srcImageId: string,
): string {
  if (!srcImageId) return "";
  const cached = ctx.idRemap.get(srcImageId);
  if (cached !== undefined) return cached;

  const srcAsset = ctx.source.preset.images[srcImageId];
  if (!srcAsset) return "";
  const srcBlob = ctx.source.imageBlobs[srcAsset.fileName];
  if (!srcBlob) return "";

  const existingAsset = ctx.targetImages[srcImageId];
  if (existingAsset) {
    const existingBlob = ctx.workingBlobs[existingAsset.fileName];
    if (existingBlob && areEqualBytes(existingBlob, srcBlob)) {
      ctx.idRemap.set(srcImageId, srcImageId);
      return srcImageId;
    }
  }

  const { dstId, dstFileName } = allocateUniqueImageIdentity({
    targetImages: ctx.targetImages,
    workingBlobs: ctx.workingBlobs,
    preferredId: srcImageId,
    preferredFileName: srcAsset.fileName,
  });

  ctx.targetImages[dstId] = {
    ...clonePlainObject(srcAsset),
    fileName: dstFileName,
  };
  ctx.workingBlobs[dstFileName] = srcBlob;
  const srcUrl = ctx.source.imageUrls[srcImageId];
  if (srcUrl) {
    ctx.workingUrls[dstId] = srcUrl;
    ctx.adoptedUrls.add(srcUrl);
  }
  ctx.importedImageCount += 1;
  ctx.idRemap.set(srcImageId, dstId);
  return dstId;
}

function cloneImportedLcdGroups(
  sourceGroups: readonly [string, LcdGroup][],
  imageCtx: LcdImageImportContext,
): {
  nextLcdGroups: Record<string, LcdGroup>;
  referencedSlots: Map<string, Set<number>>;
  importedSlideCount: number;
} {
  const nextLcdGroups: Record<string, LcdGroup> = {};
  const referencedSlots = new Map<string, Set<number>>();
  let importedSlideCount = 0;

  for (const [groupNo, srcGroup] of sourceGroups) {
    const clonedGroup = clonePlainObject(srcGroup);
    for (const slide of clonedGroup.slides) {
      slide.durationSec = PresetService.normalizeSlideDurationSec(
        slide.durationSec,
      );
      importedSlideCount += 1;
      for (const el of slide.elements) {
        if (el.type !== "image") continue;
        if (el.sourceMode === "static") {
          el.imageId = copySourceImageIfNeeded(imageCtx, el.imageId ?? "");
          continue;
        }
        el.imageId = "";
        if (!el.layerSlotKey) continue;
        let fixedSet = referencedSlots.get(el.layerSlotKey);
        if (!fixedSet) {
          fixedSet = new Set<number>();
          referencedSlots.set(el.layerSlotKey, fixedSet);
        }
        if (
          typeof el.slotFixedIndex === "number" &&
          Number.isFinite(el.slotFixedIndex)
        ) {
          fixedSet.add(el.slotFixedIndex);
        }
      }
    }
    nextLcdGroups[groupNo] = clonedGroup;
  }

  return { nextLcdGroups, referencedSlots, importedSlideCount };
}

function buildImportedSlotDefinition(params: {
  slotKey: string;
  srcSlot: LayerSlot | undefined;
  fixedIndices: ReadonlySet<number>;
  imageCtx: LcdImageImportContext;
}): LayerSlot {
  const { slotKey, srcSlot, fixedIndices, imageCtx } = params;
  if (!srcSlot) {
    return { name: slotKey, linkedToCsvStop: true, items: {} };
  }
  const items: Record<string, string> = {};
  const defaultItemId = srcSlot.defaultItemId
    ? copySourceImageIfNeeded(imageCtx, srcSlot.defaultItemId)
    : "";

  if (srcSlot.linkedToCsvStop === false) {
    for (const [key, srcImgId] of Object.entries(srcSlot.items)) {
      const dstId = copySourceImageIfNeeded(imageCtx, srcImgId);
      if (dstId) items[key] = dstId;
    }
  } else {
    for (const fixedIdx of fixedIndices) {
      const key = String(fixedIdx);
      const srcImgId = srcSlot.items[key];
      if (!srcImgId) continue;
      const dstId = copySourceImageIfNeeded(imageCtx, srcImgId);
      if (dstId) items[key] = dstId;
    }
  }

  return {
    name: srcSlot.name || slotKey,
    linkedToCsvStop: srcSlot.linkedToCsvStop ?? true,
    ...(defaultItemId ? { defaultItemId } : {}),
    items,
  };
}

function mergeReferencedLayerSlots(params: {
  targetSlots: Record<string, LayerSlot>;
  sourceSlots: Record<string, LayerSlot>;
  referencedSlots: ReadonlyMap<string, ReadonlySet<number>>;
  imageCtx: LcdImageImportContext;
}): number {
  const { targetSlots, sourceSlots, referencedSlots, imageCtx } = params;
  let addedSlotCount = 0;

  for (const [slotKey, fixedIndices] of referencedSlots.entries()) {
    const srcSlot = sourceSlots[slotKey];
    const dstSlot = targetSlots[slotKey];
    if (!dstSlot) {
      targetSlots[slotKey] = buildImportedSlotDefinition({
        slotKey,
        srcSlot,
        fixedIndices,
        imageCtx,
      });
      addedSlotCount += 1;
      continue;
    }
    if (!dstSlot.defaultItemId && srcSlot?.defaultItemId) {
      const dstDefault = copySourceImageIfNeeded(
        imageCtx,
        srcSlot.defaultItemId,
      );
      if (dstDefault) dstSlot.defaultItemId = dstDefault;
    }
    for (const fixedIdx of fixedIndices) {
      const key = String(fixedIdx);
      const srcFixedId = srcSlot?.items[key];
      if (!dstSlot.items[key] && srcFixedId) {
        const dstFixed = copySourceImageIfNeeded(imageCtx, srcFixedId);
        if (dstFixed) dstSlot.items[key] = dstFixed;
      }
    }
  }

  return addedSlotCount;
}

function sanitizeStopLcdGroupRefs(
  stop: RoutePreset["directions"]["outbound"]["stops"][number],
  sanitizeGroupNo: (val: number | undefined) => number | undefined,
): void {
  const phases = stop.override?.phases;
  if (phases) {
    for (const [phaseKey, ph] of Object.entries(phases)) {
      if (!ph) continue;
      const nextNo = sanitizeGroupNo(ph.lcdGroupNo);
      if (nextNo === undefined) delete ph.lcdGroupNo;
      else ph.lcdGroupNo = nextNo;
      if (Object.keys(ph).length === 0) {
        delete phases[phaseKey as keyof typeof phases];
      }
    }
  }
  for (const ex of stop.override?.afterSteps ?? []) {
    ex.setLcdGroupNo = sanitizeGroupNo(ex.setLcdGroupNo);
  }
}

function sanitizeDirectionLcdGroupRefs(
  targetPreset: RoutePreset,
  sanitizeGroupNo: (val: number | undefined) => number | undefined,
): void {
  for (const dir of Object.values(targetPreset.directions)) {
    for (const step of dir.preStartSteps ?? []) {
      step.setLcdGroupNo = sanitizeGroupNo(step.setLcdGroupNo);
    }
    for (const stop of dir.stops) {
      sanitizeStopLcdGroupRefs(stop, sanitizeGroupNo);
    }
  }
}

function sanitizePresetLcdGroupReferences(params: {
  targetPreset: RoutePreset;
  sourceCommon: CommonAudioConfig;
  validGroupNos: ReadonlySet<number>;
  fallbackGroupNo: number | undefined;
}): void {
  const { targetPreset, sourceCommon, validGroupNos, fallbackGroupNo } = params;
  const sanitize = (val: number | undefined): number | undefined =>
    val !== undefined && validGroupNos.has(val) ? val : undefined;

  targetPreset.commonAudio.defaultAnnounceLcdGroupNo =
    sanitize(targetPreset.commonAudio.defaultAnnounceLcdGroupNo) ??
    sanitize(sourceCommon.defaultAnnounceLcdGroupNo) ??
    fallbackGroupNo;
  targetPreset.commonAudio.defaultArriveLcdGroupNo =
    sanitize(targetPreset.commonAudio.defaultArriveLcdGroupNo) ??
    sanitize(sourceCommon.defaultArriveLcdGroupNo);
  targetPreset.commonAudio.defaultDepartLcdGroupNo =
    sanitize(targetPreset.commonAudio.defaultDepartLcdGroupNo) ??
    sanitize(sourceCommon.defaultDepartLcdGroupNo) ??
    fallbackGroupNo;

  const byDir = targetPreset.commonAudio.byDirection;
  if (byDir) {
    for (const [dirKey, ov] of Object.entries(byDir)) {
      if (!ov) continue;
      const nextAnn = sanitize(ov.defaultAnnounceLcdGroupNo);
      const nextArr = sanitize(ov.defaultArriveLcdGroupNo);
      const nextDep = sanitize(ov.defaultDepartLcdGroupNo);
      if (nextAnn === undefined) delete ov.defaultAnnounceLcdGroupNo;
      else ov.defaultAnnounceLcdGroupNo = nextAnn;
      if (nextArr === undefined) delete ov.defaultArriveLcdGroupNo;
      else ov.defaultArriveLcdGroupNo = nextArr;
      if (nextDep === undefined) delete ov.defaultDepartLcdGroupNo;
      else ov.defaultDepartLcdGroupNo = nextDep;
      if (Object.keys(ov).length === 0) {
        delete byDir[dirKey as keyof typeof byDir];
      }
    }
    if (Object.keys(byDir).length === 0) {
      delete targetPreset.commonAudio.byDirection;
    }
  }

  sanitizeDirectionLcdGroupRefs(targetPreset, sanitize);

  for (const intr of targetPreset.interrupts ?? []) {
    intr.lcdGroupNo = sanitize(intr.lcdGroupNo);
  }
}

/**
 * 他の `.mchrn`（v1 / v2）アーカイブから LCD デザイン（グループ・スライド・要素・参照画像・不足スロット定義）のみを取り込み、
 * 現在の路線・停留所・時刻表・音声・既存の停留所別ステージ設定を破壊せずに反映する
 */
export function importLcdFromArchiveBytes(
  params: ImportLcdOnlyParams,
): ImportLcdOnlyResult {
  const source = ArchiveService.importFromBytes(params.sourceBytes);
  const adoptedUrls = new Set<string>();
  try {
    const sourceGroupEntries = PresetService.getSortedGroupEntries(
      source.preset.lcdGroups,
    );
    if (sourceGroupEntries.length === 0) {
      throw new Error("読み込み元のファイルに LCD グループが含まれていません");
    }

    const imageCtx: LcdImageImportContext = {
      source,
      targetImages: params.targetPreset.images,
      workingBlobs: { ...params.targetImageBlobs },
      workingUrls: { ...params.targetImageUrls },
      adoptedUrls,
      idRemap: new Map<string, string>(),
      importedImageCount: 0,
    };

    const { nextLcdGroups, referencedSlots, importedSlideCount } =
      cloneImportedLcdGroups(sourceGroupEntries, imageCtx);

    const addedSlotCount = mergeReferencedLayerSlots({
      targetSlots: params.targetPreset.layerSlots,
      sourceSlots: source.preset.layerSlots,
      referencedSlots,
      imageCtx,
    });

    params.targetPreset.lcdGroups = nextLcdGroups;

    const validGroupNos = new Set(
      Object.keys(nextLcdGroups)
        .map(Number)
        .filter((n) => Number.isFinite(n)),
    );
    const firstNo = Number(sourceGroupEntries[0]![0]);
    sanitizePresetLcdGroupReferences({
      targetPreset: params.targetPreset,
      sourceCommon: source.preset.commonAudio,
      validGroupNos,
      fallbackGroupNo: Number.isFinite(firstNo) ? firstNo : undefined,
    });

    const pruned = pruneUnusedAssets(
      params.targetPreset.images,
      PresetService.collectUsedImageIds(params.targetPreset),
      imageCtx.workingBlobs,
      imageCtx.workingUrls,
    );

    return {
      importedGroupCount: sourceGroupEntries.length,
      importedSlideCount,
      importedImageCount: imageCtx.importedImageCount,
      addedSlotCount,
      sourcePresetName: source.preset.meta.name.trim(),
      nextImageBlobs: pruned.nextBlobs,
      nextImageUrls: pruned.nextUrls,
    };
  } finally {
    revokeUnadoptedSourceUrls(source, adoptedUrls);
  }
}

/** 新規 LCD グループを追加し、割り当てた番号を返す */
export function addLcdGroupToPreset(preset: RoutePreset): string {
  const nextNo = PresetService.getNextGroupNumber(preset.lcdGroups);
  preset.lcdGroups[nextNo] = {
    name: `LCDグループ ${nextNo}`,
    loop: true,
    slides: [
      {
        durationSec: 8,
        backgroundColor: DEFAULT_SLIDE_BACKGROUND_COLOR,
        elements: createDefaultLcdElements(),
      },
    ],
  };
  return nextNo;
}

/** スライドを複製して直後へ挿入し、新しいインデックスを返す */
export function duplicateSlideInGroup(
  group: LcdGroup,
  slideIndex: number,
  slideSnapshot: LcdSlide,
): number {
  const copy = clonePlainObject(slideSnapshot);
  for (const el of copy.elements) {
    el.id = createShortId("el");
  }
  group.slides.splice(slideIndex + 1, 0, copy);
  return slideIndex + 1;
}

/** 要素を複製して同スライドの末尾へ追加し、新しい要素 ID を返す */
export function duplicateElementInSlide(
  slide: LcdSlide,
  elementSnapshot: LcdElement,
): string {
  const copy = clonePlainObject(elementSnapshot);
  copy.id = createShortId("el");
  copy.name = `${copy.name} コピー`;
  copy.x = Math.min(LCD_VIRTUAL_WIDTH - 40, copy.x + 24);
  copy.y = Math.min(LCD_VIRTUAL_HEIGHT - 40, copy.y + 24);
  slide.elements.push(copy);
  return copy.id;
}

/** スライド内の要素の重なり順を 1 段移動する */
export function moveElementOrderInSlide(
  slide: LcdSlide,
  elementId: string,
  delta: -1 | 1,
): void {
  const list = slide.elements;
  const idx = list.findIndex((e) => e.id === elementId);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= list.length) return;
  const temp = list[idx]!;
  list[idx] = list[target]!;
  list[target] = temp;
}

/** スライド表示秒数入力を正規化して反映する */
export function updateSlideDurationValue(
  slide: LcdSlide,
  rawValue: string,
  commit: boolean,
): void {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    if (commit) {
      slide.durationSec = PresetService.normalizeSlideDurationSec(
        trimmed,
        slide.durationSec || 8,
      );
    }
    return;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    if (commit) {
      slide.durationSec = PresetService.normalizeSlideDurationSec(parsed);
    }
    return;
  }
  slide.durationSec = PresetService.normalizeSlideDurationSec(parsed);
}

/** 音声グループ内のアイテム並び順を 1 段移動する */
export function moveAudioGroupItem(
  preset: RoutePreset,
  groupNo: string,
  idx: number,
  delta: -1 | 1,
): void {
  const grp = preset.audioGroups[groupNo];
  if (!grp) return;
  const items = PresetService.getAudioGroupItems(grp);
  const target = idx + delta;
  if (idx < 0 || idx >= items.length || target < 0 || target >= items.length) {
    return;
  }
  [items[idx], items[target]] = [items[target]!, items[idx]!];
  PresetService.syncAudioGroupItems(grp, items);
}
