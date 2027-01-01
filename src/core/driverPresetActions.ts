import type { GeoBounds, WorldBounds3D } from "@ankred/toolkit-machirun";
import type { CloudMapBundle } from "@ankred/toolkit-machirun/cloud";
/** DriverState のプリセット読込・保存・画面切替・テレメトリ 3D 境界算出・状態クランプ群 */
import { geoToWorld } from "@ankred/toolkit-machirun/geo";
import { invoke } from "@tauri-apps/api/core";
import { ArchiveService } from "./archive.ts";
import {
  createEmptyLoadedPresetItem,
  mergeRawFilesIntoPresets,
  revokePresetObjectUrls,
} from "./driverFiles.ts";
import { resolveDriverResetState } from "./driverStepEngine.ts";
import { resolveSingleRegisteredDirection } from "./editorRouteModel.ts";
import { IS_TAURI } from "./platform.ts";
import { PresetService } from "./preset.ts";
import type {
  ActionStep,
  BusTrip,
  DirectionId,
  LayerOperationValue,
  LoadedPresetItem,
  RoutePreset,
} from "./types.ts";

const TELEMETRY_BOUNDS_MARGIN_M = 50;
const TELEMETRY_MIN_Y_M = -60;
const TELEMETRY_MAX_Y_M = 450;

/** プリセット・OSC・状態整理アクションが参照・更新する DriverState ホスト境界 */
export interface DriverPresetHost {
  currentView: "driver" | "editor";
  loadedPresets: LoadedPresetItem[];
  activePresetId: string;
  isLoadingPresets: boolean;
  isSavingPreset?: boolean;
  isReloading: boolean;
  patternSelectionMode: "auto" | "manual";
  selectedDirection: DirectionId;
  selectedTripIdx: number;
  currentActionIdx: number;
  currentStopIdx: number;
  currentMasterStopIdx: number;
  activeLcdGroupNo: string;
  activeLcdSlideIdx: number;
  activeLayerIndices: Record<string, LayerOperationValue>;
  readonly activeItem: LoadedPresetItem | null;
  readonly preset: RoutePreset;
  readonly activePatternId: string;
  readonly activeTrips: BusTrip[];
  readonly currentTrip: BusTrip | null;
  readonly effectiveActions: ActionStep[];
  readonly isDirty: boolean;
  readonly hasAnyDirtyPreset: boolean;
  stopBroadcastAudio(): void;
  showNotice(message: string, tone?: "info" | "error"): void;
}

/** `CloudMapBundle` の境界定義と座標変換からテレメトリ越境防止用の 3D 境界を算出する */
export function buildDriverTelemetryValidBounds(
  bundle: CloudMapBundle,
): WorldBounds3D | null {
  const manifest = bundle.manifest as {
    readonly worldBounds?: unknown;
    readonly bounds?: unknown;
  };
  const geoBounds =
    extractUsableGeoBounds(manifest.worldBounds) ??
    extractUsableGeoBounds(manifest.bounds);
  if (!geoBounds) return null;
  const sw = geoToWorld(
    { lon: geoBounds.minLon, lat: geoBounds.minLat },
    bundle.coordinateTransform,
  );
  const ne = geoToWorld(
    { lon: geoBounds.maxLon, lat: geoBounds.maxLat },
    bundle.coordinateTransform,
  );
  return {
    minX: Math.min(sw.x, ne.x) - TELEMETRY_BOUNDS_MARGIN_M,
    maxX: Math.max(sw.x, ne.x) + TELEMETRY_BOUNDS_MARGIN_M,
    minZ: Math.min(sw.z, ne.z) - TELEMETRY_BOUNDS_MARGIN_M,
    maxZ: Math.max(sw.z, ne.z) + TELEMETRY_BOUNDS_MARGIN_M,
    minY: TELEMETRY_MIN_Y_M,
    maxY: TELEMETRY_MAX_Y_M,
  };
}

function extractUsableGeoBounds(raw: unknown): GeoBounds | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const minLon = obj["minLon"];
  const minLat = obj["minLat"];
  const maxLon = obj["maxLon"];
  const maxLat = obj["maxLat"];
  if (
    typeof minLon !== "number" ||
    typeof minLat !== "number" ||
    typeof maxLon !== "number" ||
    typeof maxLat !== "number" ||
    !Number.isFinite(minLon) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLon) ||
    !Number.isFinite(maxLat) ||
    minLon >= maxLon ||
    minLat >= maxLat
  ) {
    return null;
  }
  return {
    minLon,
    minLat,
    maxLon,
    maxLat,
  };
}

/** 運行状態を初期位置へ戻す */
export function resetDriverOperationState(host: DriverPresetHost): void {
  host.stopBroadcastAudio();
  host.patternSelectionMode = "auto";
  const init = resolveDriverResetState(host.preset, host.activePatternId);
  host.selectedDirection = init.direction;
  host.selectedTripIdx = 0;
  host.currentActionIdx = -1;
  host.currentStopIdx = 0;
  host.currentMasterStopIdx = init.masterStopIdx;
  host.activeLcdGroupNo = init.lcdGroupNo;
  host.activeLcdSlideIdx = 0;
  host.activeLayerIndices = init.layerIndices;
}

/** スライド番号を現在の LCD グループ範囲内へ丸める */
export function clampDriverLcdSlideIndex(host: DriverPresetHost): void {
  const count =
    host.preset.lcdGroups[host.activeLcdGroupNo]?.slides.length ?? 0;
  if (count === 0) host.activeLcdSlideIdx = 0;
  else if (host.activeLcdSlideIdx < 0) host.activeLcdSlideIdx = 0;
  else if (host.activeLcdSlideIdx >= count) host.activeLcdSlideIdx = count - 1;
}

/** 便・停留所・LCD・アクション番号を現在の有効範囲内へ丸める */
export function clampDriverOperationState(host: DriverPresetHost): void {
  const singleDir = resolveSingleRegisteredDirection(host.preset);
  if (singleDir !== null && host.selectedDirection !== singleDir) {
    host.selectedDirection = singleDir;
    host.selectedTripIdx = 0;
    host.currentActionIdx = -1;
    host.currentStopIdx = 0;
    host.currentMasterStopIdx = 0;
  }
  if (host.activeTrips.length === 0) host.selectedTripIdx = 0;
  else if (host.selectedTripIdx >= host.activeTrips.length) {
    host.selectedTripIdx = host.activeTrips.length - 1;
  }
  const totalStops = host.currentTrip?.stops.length ?? 0;
  if (totalStops === 0) {
    host.currentStopIdx = 0;
    host.currentMasterStopIdx = 0;
  } else if (host.currentStopIdx >= totalStops) {
    host.currentStopIdx = totalStops - 1;
    host.currentMasterStopIdx =
      host.currentTrip?.stops[host.currentStopIdx]?.masterIndex ?? 0;
  }
  const keys = PresetService.getSortedGroupEntries(host.preset.lcdGroups).map(
    ([no]) => no,
  );
  if (keys.length > 0 && !(host.activeLcdGroupNo in host.preset.lcdGroups)) {
    host.activeLcdGroupNo = keys[0]!;
    host.activeLcdSlideIdx = 0;
  }
  clampDriverLcdSlideIndex(host);
  if (host.effectiveActions.length === 0) {
    host.currentActionIdx = -1;
  } else if (host.currentActionIdx >= 0) {
    if (host.currentActionIdx >= host.effectiveActions.length) {
      host.currentActionIdx = host.effectiveActions.length - 1;
    }
    const maxStopIdx = Math.max(0, totalStops - 1);
    const resolved = PresetService.resolveStateUpTo(
      host.preset,
      host.currentActionIdx,
      maxStopIdx,
      host.effectiveActions,
    );
    host.currentStopIdx = resolved.stopIndex;
    host.currentMasterStopIdx = resolved.masterStopIndex;
    if (resolved.lcdGroupNo in host.preset.lcdGroups) {
      host.activeLcdGroupNo = resolved.lcdGroupNo;
    }
    host.activeLayerIndices = resolved.layerIndices;
    clampDriverLcdSlideIndex(host);
  }
}

/** 読み込んだ生ファイル列をプリセット一覧へ統合する */
export function registerDriverRawFiles(
  host: DriverPresetHost,
  rawFiles: { path: string; fileName: string; data: Uint8Array | number[] }[],
  replaceActive: boolean = false,
): void {
  if (rawFiles.length === 0) return;
  const res = mergeRawFilesIntoPresets({
    rawFiles,
    loadedPresets: host.loadedPresets,
    activePresetId: host.activePresetId,
    activeItem: host.activeItem,
    replaceActive,
  });
  host.loadedPresets = res.nextPresets;
  host.activePresetId = res.nextActivePresetId;
  if (res.loadedCount > 0) {
    ArchiveService.saveRecentPaths(host.loadedPresets.map((p) => p.filePath));
    resetDriverOperationState(host);
  }
  if (res.failedDetails.length > 0) {
    host.showNotice(
      `プリセットの読み込みに失敗しました (${res.failedDetails.join(" / ")})`,
      "error",
    );
  }
}

/** 新規空プリセットを作成しエディタへ遷移する */
export async function createNewDriverPreset(
  host: DriverPresetHost,
): Promise<void> {
  if (
    host.isDirty &&
    !(await ArchiveService.confirmDiscardChanges(
      "現在のプリセットに未保存の変更があります。新規プリセットを作成しますか？",
      "新規作成",
    ))
  ) {
    return;
  }
  const newItem = createEmptyLoadedPresetItem();
  host.loadedPresets = [...host.loadedPresets, newItem];
  host.activePresetId = newItem.id;
  host.currentView = "editor";
  resetDriverOperationState(host);
}

/** ネイティブダイアログからプリセットを開く */
export async function openDriverNativeFiles(
  host: DriverPresetHost,
  replaceActive: boolean = false,
): Promise<void> {
  if (
    replaceActive &&
    host.isDirty &&
    !(await ArchiveService.confirmDiscardChanges())
  ) {
    return;
  }
  host.isLoadingPresets = true;
  try {
    registerDriverRawFiles(
      host,
      await ArchiveService.openFilesNative(),
      replaceActive,
    );
  } catch (err) {
    host.showNotice(
      `ファイルの読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      "error",
    );
  } finally {
    host.isLoadingPresets = false;
  }
}

/** ブラウザ入力ファイルからプリセットを開く */
export async function openDriverBrowserFiles(
  host: DriverPresetHost,
  files: ArrayLike<File>,
  replaceActive: boolean = false,
): Promise<void> {
  if (files.length === 0) return;
  if (
    replaceActive &&
    host.isDirty &&
    !(await ArchiveService.confirmDiscardChanges())
  ) {
    return;
  }
  host.isLoadingPresets = true;
  try {
    const rawFiles = await Promise.all(
      Array.from(files).map(async (f) => ({
        path: "",
        fileName: f.name,
        data: new Uint8Array(await f.arrayBuffer()),
      })),
    );
    registerDriverRawFiles(host, rawFiles, replaceActive);
  } catch (err) {
    host.showNotice(
      `ファイルの読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      "error",
    );
  } finally {
    host.isLoadingPresets = false;
  }
}

/** アクティブプリセットを `.mchrn` として保存する */
export async function saveDriverActivePreset(
  host: DriverPresetHost,
  presetSnapshot: RoutePreset,
  forceSaveAs: boolean = false,
): Promise<void> {
  const targetItem = host.activeItem;
  if (!targetItem || host.isSavingPreset) return;
  host.isSavingPreset = true;
  try {
    const savedPath = await ArchiveService.saveMchrn(
      {
        preset: presetSnapshot,
        timetableCsv: "",
        imageBlobs: targetItem.imageBlobs,
        audioBlobs: targetItem.audioBlobs,
      },
      forceSaveAs ? undefined : targetItem.filePath,
    );
    if (!savedPath) return;
    if (IS_TAURI) targetItem.filePath = savedPath;
    for (const group of Object.values(targetItem.preset.lcdGroups ?? {})) {
      for (const slide of group.slides ?? []) {
        slide.durationSec = PresetService.normalizeSlideDurationSec(
          slide.durationSec,
        );
        slide.elements = (slide.elements ?? []).map(
          (el, idx) => PresetService.normalizeElement(el, idx) ?? el,
        );
      }
    }
    targetItem.timetableCsv = "";
    targetItem.fileName = savedPath.split(/[/\\]/).pop() ?? targetItem.fileName;
    targetItem.savedSnapshot = ArchiveService.createSnapshot(
      targetItem.preset,
      targetItem.timetableCsv,
    );
    ArchiveService.saveRecentPaths(host.loadedPresets.map((p) => p.filePath));
  } finally {
    host.isSavingPreset = false;
  }
}

/** 画面を安全に切り替える（未保存確認付き） */
export async function changeDriverView(
  host: DriverPresetHost,
  nextView: "driver" | "editor",
): Promise<void> {
  if (host.currentView === "editor" && nextView !== "editor" && host.isDirty) {
    if (
      !(await ArchiveService.confirmDiscardChanges(
        "編集中のプリセットに保存されていない変更があります。このまま別画面へ切り替えますか？",
        "切り替える",
      ))
    ) {
      host.currentView = "editor";
      return;
    }
  }
  host.currentView = nextView;
}

/** アクティブプリセットを安全に切り替える（未保存確認付き） */
export async function changeDriverPreset(
  host: DriverPresetHost,
  nextId: string,
): Promise<void> {
  if (host.isDirty && host.activeItem && nextId !== host.activeItem.id) {
    if (
      !(await ArchiveService.confirmDiscardChanges(
        "現在のプリセットに保存されていない変更があります。別のプリセットへ切り替えますか？",
        "切り替える",
      ))
    ) {
      host.activePresetId = host.activeItem.id;
      return;
    }
  }
  host.activePresetId = nextId;
  resetDriverOperationState(host);
}

/** アクティブプリセットを OS のゴミ箱へ移動（未保存新規・Web 環境は破棄）し、一覧から除去する */
export async function trashDriverActivePreset(
  host: DriverPresetHost,
  options?: {
    readonly isTauri?: boolean;
    readonly trashFileFn?: (filePath: string) => Promise<void>;
  },
): Promise<boolean> {
  const target = host.activeItem;
  if (!target) return false;

  const isTauriEnv = options?.isTauri ?? IS_TAURI;
  const trashFileFn =
    options?.trashFileFn ?? ((p: string) => ArchiveService.trashMchrnFile(p));
  const hasDiskFile = isTauriEnv && Boolean(target.filePath);
  const displayName =
    target.preset.meta.routeName.trim() ||
    target.preset.meta.name.trim() ||
    target.fileName;
  const dirtyNote = host.isDirty
    ? "\n※保存されていない編集内容もあわせて失われます。"
    : "";

  const confirmed = await ArchiveService.requestConfirm(
    hasDiskFile
      ? {
          title: "プリセットをゴミ箱へ移動",
          message: `「${displayName}」（${target.fileName}）を OS のゴミ箱へ移動しますか？${dirtyNote}`,
          confirmLabel: "ゴミ箱へ移動",
          icon: "delete",
          tone: "danger",
        }
      : {
          title: "プリセットを破棄",
          message: `「${displayName}」を閉じて破棄しますか？${dirtyNote}`,
          confirmLabel: "破棄する",
          icon: "delete",
          tone: "danger",
        },
  );
  if (!confirmed) return false;

  if (hasDiskFile && target.filePath) {
    try {
      await trashFileFn(target.filePath);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      host.showNotice(`ゴミ箱への移動に失敗しました: ${reason}`, "error");
      return false;
    }
  }

  const removedIdx = host.loadedPresets.findIndex((p) => p.id === target.id);
  const nextPresets = host.loadedPresets.filter((p) => p.id !== target.id);
  revokePresetObjectUrls(target);

  const fallbackIdx =
    removedIdx >= 0
      ? Math.min(removedIdx, Math.max(0, nextPresets.length - 1))
      : 0;
  host.loadedPresets = nextPresets;
  host.activePresetId = nextPresets[fallbackIdx]?.id ?? "";
  ArchiveService.saveRecentPaths(nextPresets.map((p) => p.filePath));
  resetDriverOperationState(host);

  host.showNotice(
    hasDiskFile
      ? `「${displayName}」をゴミ箱へ移動しました`
      : `「${displayName}」を破棄しました`,
  );
  return true;
}

/** 直近使用プリセット履歴を復元する */
export function restoreDriverRecentPresets(host: DriverPresetHost): void {
  const recentPaths = ArchiveService.loadRecentPaths();
  if (recentPaths.length === 0) return;
  host.isLoadingPresets = true;
  void ArchiveService.readFilesByPaths(recentPaths)
    .then(({ loaded, missing }) => {
      registerDriverRawFiles(host, loaded, false);
      if (missing.length > 0) {
        const names = missing
          .map((p) => p.split(/[/\\]/).pop() ?? p)
          .join(", ");
        host.showNotice(
          `移動または削除されたファイルをスキップしました: ${names}`,
        );
        ArchiveService.saveRecentPaths(
          host.loadedPresets.map((p) => p.filePath),
        );
      }
    })
    .finally(() => {
      host.isLoadingPresets = false;
    });
}

/** アプリ全体を再読み込みする（未保存確認・バックグラウンド停止付き） */
export async function reloadDriverApp(host: DriverPresetHost): Promise<void> {
  if (host.hasAnyDirtyPreset) {
    if (
      !(await ArchiveService.confirmDiscardChanges(
        "保存されていない変更があります。破棄して画面を再読み込みしますか？",
      ))
    ) {
      return;
    }
  }
  host.isReloading = true;
  host.stopBroadcastAudio();
  if (IS_TAURI) {
    await ArchiveService.syncUnsavedState(false);
    await invoke("stop_all_background_outputs").catch(() => {});
  }
  window.location.reload();
}
