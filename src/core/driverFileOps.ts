/** 車載器のファイル読込・URL 解放・新規プリセット生成・UI ショートカット判定ヘルパー */
import { ArchiveService } from "./archive.ts";
import { PresetService } from "./preset.ts";
import type { LoadedPresetItem } from "./types.ts";

/**
 * 入力欄・ドロップダウン・別ダイアログが開いているためショートカットをブロックすべきか判定する
 */
export function isShortcutBlockedByUi(): boolean {
  if (typeof document === "undefined") return false;
  if (
    document.querySelector(
      "[data-field-dropdown-panel], [data-titlebar-dropdown-open], dialog.active:not(.driver-console-dialog)",
    )
  ) {
    return true;
  }
  const active = document.activeElement;
  if (active instanceof HTMLElement) {
    const tag = active.tagName.toLowerCase();
    if (
      tag === "input" ||
      tag === "textarea" ||
      tag === "select" ||
      active.isContentEditable
    ) {
      return true;
    }
  }
  return false;
}

/**
 * プリセットが保持する画像・音声 Object URL をすべて解放する
 */
export function revokePresetObjectUrls(
  item: Pick<LoadedPresetItem, "imageUrls" | "audioUrls">,
): void {
  for (const url of Object.values(item.imageUrls)) {
    URL.revokeObjectURL(url);
  }
  for (const url of Object.values(item.audioUrls)) {
    URL.revokeObjectURL(url);
  }
}

/**
 * 空の新規プリセットアイテムを生成する
 */
export function createEmptyLoadedPresetItem(): LoadedPresetItem {
  const presetData = PresetService.createDefault();
  return {
    id: crypto.randomUUID().slice(0, 8),
    fileName: "新規プリセット.mchrn",
    filePath: undefined,
    savedSnapshot: ArchiveService.createSnapshot(presetData, ""),
    preset: presetData,
    timetableCsv: "",
    imageBlobs: {},
    imageUrls: {},
    audioBlobs: {},
    audioUrls: {},
  };
}

/**
 * 生ファイル配列を解析してプリセット一覧へ反映する
 */
export function mergeRawFilesIntoPresets(params: {
  rawFiles: { path: string; fileName: string; data: Uint8Array | number[] }[];
  loadedPresets: LoadedPresetItem[];
  activePresetId: string;
  activeItem: LoadedPresetItem | null;
  replaceActive: boolean;
}): {
  nextPresets: LoadedPresetItem[];
  nextActivePresetId: string;
  loadedCount: number;
  failedDetails: string[];
} {
  const nextPresets = [...params.loadedPresets];
  let nextActivePresetId = params.activePresetId;
  let loadedCount = 0;
  const failedDetails: string[] = [];

  for (const raw of params.rawFiles) {
    try {
      const bytes =
        raw.data instanceof Uint8Array ? raw.data : new Uint8Array(raw.data);
      const loaded = ArchiveService.importFromBytes(bytes);
      const savedSnapshot = ArchiveService.createSnapshot(
        loaded.preset,
        loaded.timetableCsv,
      );

      if (params.replaceActive && params.activeItem) {
        revokePresetObjectUrls(params.activeItem);
        params.activeItem.fileName = raw.fileName;
        params.activeItem.filePath = raw.path || undefined;
        params.activeItem.preset = loaded.preset;
        params.activeItem.timetableCsv = loaded.timetableCsv;
        params.activeItem.imageBlobs = loaded.imageBlobs;
        params.activeItem.imageUrls = loaded.imageUrls;
        params.activeItem.audioBlobs = loaded.audioBlobs;
        params.activeItem.audioUrls = loaded.audioUrls;
        params.activeItem.savedSnapshot = savedSnapshot;
      } else {
        const existingIdx = nextPresets.findIndex(
          (p) => p.filePath && p.filePath === raw.path,
        );
        const id =
          existingIdx >= 0
            ? nextPresets[existingIdx].id
            : crypto.randomUUID().slice(0, 8);
        const newItem: LoadedPresetItem = {
          id,
          fileName: raw.fileName,
          filePath: raw.path || undefined,
          savedSnapshot,
          ...loaded,
        };
        if (existingIdx >= 0) {
          revokePresetObjectUrls(nextPresets[existingIdx]);
          nextPresets[existingIdx] = newItem;
        } else {
          nextPresets.push(newItem);
        }
        if (!nextActivePresetId) nextActivePresetId = id;
      }
      loadedCount += 1;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.error(`プリセット読込失敗 (${raw.fileName}):`, err);
      failedDetails.push(`${raw.fileName}: ${reason}`);
    }
  }

  return { nextPresets, nextActivePresetId, loadedCount, failedDetails };
}
