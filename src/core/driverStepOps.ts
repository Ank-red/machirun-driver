/** 車載器のステップ適用・割り込み解決・プリセット循環・クランプ計算ヘルパー */
import { PresetService } from "./preset.ts";
import type {
  ActionStep,
  DirectionId,
  LoadedPresetItem,
  RoutePreset,
} from "./types.ts";

/** 割り込みショートカット実行結果 */
export interface InterruptResolution {
  urls: string[];
  fileNames: string[];
  nextLcdGroupNo: string | null;
  anyExplicitMute: boolean;
}

/**
 * ショートカットキーに対応する全割り込みアクションを評価して音声・LCD 切替指示を返す
 */
export function resolveInterruptExecution(params: {
  preset: RoutePreset;
  audioUrls: Record<string, string>;
  currentMasterStopIdx: number;
  selectedDirection: DirectionId;
  keyCode: string;
}): InterruptResolution | null {
  const {
    preset,
    audioUrls,
    currentMasterStopIdx,
    selectedDirection,
    keyCode,
  } = params;
  const matched = (preset.interrupts ?? []).filter(
    (intr) =>
      intr.shortcutKey === keyCode &&
      (!intr.direction ||
        intr.direction === "both" ||
        intr.direction === selectedDirection),
  );
  if (matched.length === 0) return null;

  const urls: string[] = [];
  const fileNames: string[] = [];
  let nextLcdGroupNo: string | null = null;
  let anyExplicitMute = false;

  for (const intr of matched) {
    if (intr.lcdGroupNo !== undefined) {
      nextLcdGroupNo = String(intr.lcdGroupNo);
    }
    const resolved = PresetService.resolveStepAudios(
      preset,
      audioUrls,
      currentMasterStopIdx,
      intr.playAudioSlots,
      intr.playAudioId,
      selectedDirection,
    );
    urls.push(...resolved.urls);
    fileNames.push(...resolved.fileNames);
    if (
      PresetService.hasExplicitMuteTarget(
        preset,
        currentMasterStopIdx,
        intr.playAudioSlots,
        intr.playAudioId,
      )
    ) {
      anyExplicitMute = true;
    }
  }

  return { urls, fileNames, nextLcdGroupNo, anyExplicitMute };
}

/**
 * 初期リセット時の運行方向・LCD グループ・レイヤー初期値を算出する
 */
export function resolveDriverResetState(
  preset: RoutePreset,
  activePatternId: string,
): {
  direction: DirectionId;
  masterStopIdx: number;
  lcdGroupNo: string;
  layerIndices: Record<string, number | null>;
} {
  const outTrips = preset.trips.filter(
    (t) => t.patternId === activePatternId && t.direction === "outbound",
  );
  const inTrips = preset.trips.filter(
    (t) => t.patternId === activePatternId && t.direction === "inbound",
  );
  const direction: DirectionId =
    outTrips.length === 0 && inTrips.length > 0 ? "inbound" : "outbound";
  const tripsForDir = direction === "inbound" ? inTrips : outTrips;
  return {
    direction,
    masterStopIdx: tripsForDir[0]?.stops[0]?.masterIndex ?? 0,
    lcdGroupNo:
      PresetService.getSortedGroupEntries(preset.lcdGroups)[0]?.[0] ?? "1",
    layerIndices: PresetService.createInitialLayerIndices(preset),
  };
}

/**
 * 次に循環切替すべきプリセットを返す
 */
export function resolveNextCyclePreset(
  loadedPresets: LoadedPresetItem[],
  activePresetId: string,
): LoadedPresetItem | null {
  if (loadedPresets.length <= 1) return null;
  const currentIdx = loadedPresets.findIndex((p) => p.id === activePresetId);
  return (
    loadedPresets[
      currentIdx >= 0 ? (currentIdx + 1) % loadedPresets.length : 0
    ] ?? null
  );
}

/**
 * 運行ステップインデックス適用後の状態遷移を算出する
 */
export function resolveStepTransition(params: {
  preset: RoutePreset;
  effectiveActions: ActionStep[];
  tripStopCount: number;
  currentActionIdx: number;
  targetIdx: number;
  activeLcdGroupNo: string;
}): {
  actionIdx: number;
  stopIdx: number;
  masterStopIdx: number;
  lcdGroupNo: string;
  resetSlide: boolean;
  layerIndices: Record<string, number | null>;
  step: ActionStep | undefined;
} {
  const {
    preset,
    effectiveActions,
    tripStopCount,
    currentActionIdx,
    targetIdx,
    activeLcdGroupNo,
  } = params;

  if (effectiveActions.length === 0) {
    return {
      actionIdx: -1,
      stopIdx: 0,
      masterStopIdx: 0,
      lcdGroupNo: activeLcdGroupNo,
      resetSlide: false,
      layerIndices: PresetService.createInitialLayerIndices(preset),
      step: undefined,
    };
  }

  if (targetIdx < 0) {
    const initial = PresetService.resolveStateUpTo(
      preset,
      -1,
      Infinity,
      effectiveActions,
    );
    return {
      actionIdx: -1,
      stopIdx: initial.stopIndex,
      masterStopIdx: initial.masterStopIndex,
      lcdGroupNo: initial.lcdGroupNo,
      resetSlide: true,
      layerIndices: initial.layerIndices,
      step: undefined,
    };
  }

  const wasStandby = currentActionIdx < 0;
  const clampedIdx = Math.max(
    0,
    Math.min(targetIdx, effectiveActions.length - 1),
  );
  const maxStopIdx = Math.max(0, Math.max(1, tripStopCount) - 1);
  const resolved = PresetService.resolveStateUpTo(
    preset,
    clampedIdx,
    maxStopIdx,
    effectiveActions,
  );
  const step = effectiveActions[clampedIdx];
  const groupChanged = activeLcdGroupNo !== resolved.lcdGroupNo;

  return {
    actionIdx: clampedIdx,
    stopIdx: resolved.stopIndex,
    masterStopIdx: resolved.masterStopIndex,
    lcdGroupNo: resolved.lcdGroupNo,
    resetSlide: wasStandby || groupChanged || step?.setLcdGroupNo !== undefined,
    layerIndices: resolved.layerIndices,
    step,
  };
}
