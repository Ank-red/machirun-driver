/** エディタのメディア変換登録およびスライド要素境界・レイヤースロット操作 */
import { ArchiveService } from "../core/archive.ts";
import { createShortId } from "./preset.ts";
import type { AssetCredit, LcdSlide, RoutePreset } from "./types.ts";

/** エディタで選択可能なショートカットキー選択肢 */
export const EDITOR_SHORTCUT_KEY_OPTIONS = [
  { value: "Space", label: "Space" },
  { value: "Enter", label: "Enter" },
  { value: "ArrowUp", label: "↑ (上矢印)" },
  { value: "ArrowDown", label: "↓ (下矢印)" },
  { value: "Digit1", label: "1" },
  { value: "Digit2", label: "2" },
  { value: "Digit3", label: "3" },
  { value: "Digit4", label: "4" },
  { value: "Digit5", label: "5" },
  { value: "Digit6", label: "6" },
  { value: "Digit7", label: "7" },
  { value: "Digit8", label: "8" },
  { value: "Digit9", label: "9" },
];

/** メディアファイル変換・登録時に必要な最小依存コールバック */
export interface MediaRegisterDeps {
  getPreset: () => RoutePreset;
  getImageBlobs: () => Record<string, Uint8Array>;
  setImageBlobs: (val: Record<string, Uint8Array>) => void;
  getImageUrls: () => Record<string, string>;
  setImageUrls: (val: Record<string, string>) => void;
  getAudioBlobs: () => Record<string, Uint8Array>;
  setAudioBlobs: (val: Record<string, Uint8Array>) => void;
  getAudioUrls: () => Record<string, string>;
  setAudioUrls: (val: Record<string, string>) => void;
  isDisposed?: () => boolean;
  onNotice?: (message: string) => void;
}

/** 画像または音声ファイルを AVIF / Opus へ変換してプリセット・バイナリ・URL マップへ登録する */
export async function convertAndRegisterMedia(
  deps: MediaRegisterDeps,
  file: File,
  kind: "image" | "audio",
): Promise<string | null> {
  try {
    if (kind === "image") {
      const res = await ArchiveService.convertImageToAvif(file);
      if (deps.isDisposed?.()) {
        URL.revokeObjectURL(res.objectUrl);
        return null;
      }
      deps.getPreset().images[res.hashId] = res.asset;
      deps.setImageBlobs({
        ...deps.getImageBlobs(),
        [res.asset.fileName]: res.binary,
      });
      deps.setImageUrls({
        ...deps.getImageUrls(),
        [res.hashId]: res.objectUrl,
      });
      return res.hashId;
    }
    const res = await ArchiveService.convertAudioToOpus(file);
    if (deps.isDisposed?.()) {
      URL.revokeObjectURL(res.objectUrl);
      return null;
    }
    deps.getPreset().audios[res.hashId] = res.asset;
    deps.setAudioBlobs({
      ...deps.getAudioBlobs(),
      [res.asset.fileName]: res.binary,
    });
    deps.setAudioUrls({
      ...deps.getAudioUrls(),
      [res.hashId]: res.objectUrl,
    });
    return res.hashId;
  } catch (err) {
    if (deps.isDisposed?.()) return null;
    console.error(`${kind} conversion failed:`, err);
    const label = kind === "image" ? "画像" : "音声";
    deps.onNotice?.(
      `${label}の変換に失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/** 音声ファイルをオプション（差し替えID・クレジット）付きで 48kHz Opus 変換して登録する */
export async function registerAudioFileWithOptions(
  deps: MediaRegisterDeps,
  file: File,
  options?: { existingHashId?: string; credit?: AssetCredit },
): Promise<string | null> {
  try {
    const res = await ArchiveService.convertAudioToOpus(
      file,
      options?.existingHashId,
      options?.credit,
    );
    if (deps.isDisposed?.()) {
      URL.revokeObjectURL(res.objectUrl);
      return null;
    }
    const preset = deps.getPreset();
    const prevAsset = preset.audios[res.hashId];
    const nextBlobs = { ...deps.getAudioBlobs() };
    const nextUrls = { ...deps.getAudioUrls() };
    if (prevAsset && prevAsset.fileName !== res.asset.fileName) {
      delete nextBlobs[prevAsset.fileName];
    }
    const prevUrl = nextUrls[res.hashId];
    if (prevUrl !== undefined && prevUrl !== res.objectUrl) {
      URL.revokeObjectURL(prevUrl);
    }
    preset.audios[res.hashId] = res.asset;
    nextBlobs[res.asset.fileName] = res.binary;
    nextUrls[res.hashId] = res.objectUrl;
    deps.setAudioBlobs(nextBlobs);
    deps.setAudioUrls(nextUrls);
    return res.hashId;
  } catch (err) {
    if (deps.isDisposed?.()) return null;
    console.error("audio conversion failed:", err);
    deps.onNotice?.(
      `音声の変換に失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/** 新規画像レイヤースロットをプリセットへ追加する */
export function addLayerSlotToPreset(
  preset: RoutePreset,
  rawName: string,
): void {
  const label =
    rawName.trim() || `画像枠 ${Object.keys(preset.layerSlots).length + 1}`;
  const key = createShortId("layer");
  preset.layerSlots[key] = {
    name: label,
    linkedToCsvStop: true,
    defaultItemId: "",
    items: {},
  };
}

/** スライド内要素の位置・サイズをスキーマ正規化上限（-2560..2560 / -1440..1440 / 3840×2160）と一致させて更新する */
export function updateElementBoundsInSlide(
  slide: LcdSlide | undefined,
  elementId: string,
  rect: { x: number; y: number; width: number; height: number },
): void {
  const el = slide?.elements.find((e) => e.id === elementId);
  if (!el || el.locked) return;
  if (Number.isFinite(rect.x)) {
    el.x = Math.min(2560, Math.max(-2560, Math.round(rect.x)));
  }
  if (Number.isFinite(rect.y)) {
    el.y = Math.min(1440, Math.max(-1440, Math.round(rect.y)));
  }
  const isLine = el.type === "shape" && el.shapeKind === "line";
  const minSize = isLine ? 0 : 8;
  if (Number.isFinite(rect.width)) {
    el.width = Math.min(3840, Math.max(minSize, Math.round(rect.width)));
  }
  if (Number.isFinite(rect.height)) {
    el.height = Math.min(2160, Math.max(minSize, Math.round(rect.height)));
  }
  if (isLine && el.width === 0 && el.height === 0) {
    el.width = 8;
  }
}
