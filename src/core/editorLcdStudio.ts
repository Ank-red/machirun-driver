/** エディタ Workspace 2（LCD Studio）の純粋データ操作関数 */
import {
  clonePlainObject,
  createDefaultLcdElements,
  createShortId,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
  PresetService,
} from "./preset.ts";
import { DEFAULT_SLIDE_BACKGROUND_COLOR } from "./presetDefaults.ts";
import type { LcdElement, LcdGroup, LcdSlide, RoutePreset } from "./types.ts";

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
