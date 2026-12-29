/** 車載器のステップ適用・割り込み解決・プリセット循環・クランプ計算ヘルパー */
import { resolveSingleRegisteredDirection } from "./editorRouteModel.ts";
import { PresetService } from "./preset.ts";
import type {
  ActionStep,
  DirectionId,
  LoadedPresetItem,
  RoutePreset,
} from "./types.ts";
import type { DriverControlState } from "./typesRuntime.ts";

/** 割り込みショートカット実行結果 */
export interface InterruptResolution {
  urls: string[];
  fileNames: string[];
  nextLcdGroupNo: string | null;
  anyExplicitMute: boolean;
}

/** 扉開閉トグルボタンの表示・操作仕様 */
export interface DoorToggleAction {
  /** 押下時に実行する操作種別 */
  readonly action: "open" | "close";
  /** ボタン表示ラベル（"扉を開ける" / "扉を閉める"） */
  readonly label: string;
  /** Material Symbols アイコン名（"door_open" / "door_front"） */
  readonly icon: string;
  /** ボタン操作可能フラグ */
  readonly enabled: boolean;
  /** 現在扉が開いているかどうか（`aria-pressed` 用） */
  readonly isOpen: boolean;
}

/** 「前の停留所へ戻る」押下時の遷移先解決結果 */
export interface PreviousStopTransition {
  /** 遷移先アクションステップインデックス（始発前待機は -1） */
  readonly targetActionIdx: number;
  /** 音声を停止→頭出しで再再生すべきかどうか */
  readonly shouldPlayAudio: boolean;
  /** 遷移先の停留所インデックス（始発前待機時は 0） */
  readonly targetStopIdx: number;
}

/**
 * 現在の扉状態から相互排他の単一扉開閉トグルボタン仕様を解決する
 *
 * 扉が開いている場合、または開扉不可かつ閉扉のみ可能な停留所では「扉を閉める」を表示し、 それ以外では「扉を開ける」を表示する。
 */
export function resolveDoorToggleAction(
  controlState: Pick<
    DriverControlState,
    "isDoorOpen" | "canDoorOpen" | "canDoorClose"
  >,
): DoorToggleAction {
  const showClose =
    controlState.isDoorOpen ||
    (!controlState.canDoorOpen && controlState.canDoorClose);
  if (showClose) {
    return {
      action: "close",
      label: "扉を閉める",
      icon: "door_front",
      enabled: controlState.canDoorClose,
      isOpen: controlState.isDoorOpen,
    };
  }
  return {
    action: "open",
    label: "扉を開ける",
    icon: "door_open",
    enabled: controlState.canDoorOpen,
    isOpen: false,
  };
}

/**
 * 「前の停留所へ戻る」操作時の遷移先ステップインデックスと音声再再生要否を算出する
 *
 * - 始発前（`currentActionIdx < 0`）またはステップ 0 件の場合は `null` を返す。
 * - `currentStopIdx > 0` の場合は直前停留所の先頭ステップへ完全に戻し、案内音声を再再生する。
 * - `currentStopIdx === 0` で先頭ステップより後へ進んでいる場合は始発停留所の先頭ステップへ
 *   戻して音声を再再生し、すでに先頭（または始発前例外）なら待機状態（`-1`）へ戻す。
 */
export function resolvePreviousStopTransition(params: {
  preset: RoutePreset;
  effectiveActions: ActionStep[];
  tripStopCount: number;
  currentActionIdx: number;
  currentStopIdx: number;
}): PreviousStopTransition | null {
  const {
    preset,
    effectiveActions,
    tripStopCount,
    currentActionIdx,
    currentStopIdx,
  } = params;
  if (effectiveActions.length === 0 || currentActionIdx < 0) {
    return null;
  }

  const maxStopIdx = Math.max(0, Math.max(1, tripStopCount) - 1);
  if (currentStopIdx > 0) {
    for (let stopIdx = currentStopIdx - 1; stopIdx >= 0; stopIdx -= 1) {
      const targetIdx = PresetService.findFirstActionIndexForStop(
        preset,
        effectiveActions,
        stopIdx,
        maxStopIdx,
      );
      if (targetIdx >= 0) {
        return {
          targetActionIdx: targetIdx,
          shouldPlayAudio: true,
          targetStopIdx: stopIdx,
        };
      }
    }
    return {
      targetActionIdx: -1,
      shouldPlayAudio: false,
      targetStopIdx: 0,
    };
  }

  const firstStopIdx = PresetService.findFirstActionIndexForStop(
    preset,
    effectiveActions,
    0,
    maxStopIdx,
  );
  if (firstStopIdx >= 0 && currentActionIdx > firstStopIdx) {
    return {
      targetActionIdx: firstStopIdx,
      shouldPlayAudio: true,
      targetStopIdx: 0,
    };
  }

  return {
    targetActionIdx: -1,
    shouldPlayAudio: false,
    targetStopIdx: 0,
  };
}

/** ショートカットキーに対応する全割り込みアクションを評価して音声・LCD 切替指示を返す */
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
    const resolved = PresetService.resolveStepAudios({
      preset,
      audioUrls,
      stopIndex: currentMasterStopIdx,
      playAudioSlots: intr.playAudioSlots,
      directAudioId: intr.playAudioId,
      direction: selectedDirection,
    });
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

/** 初期リセット時の運行方向・LCD グループ・レイヤー初期値を算出する */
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
  const singleDir = resolveSingleRegisteredDirection(preset);
  const direction: DirectionId =
    singleDir ??
    (outTrips.length === 0 && inTrips.length > 0 ? "inbound" : "outbound");
  const tripsForDir = direction === "inbound" ? inTrips : outTrips;
  return {
    direction,
    masterStopIdx: tripsForDir[0]?.stops[0]?.masterIndex ?? 0,
    lcdGroupNo:
      PresetService.getSortedGroupEntries(preset.lcdGroups)[0]?.[0] ?? "1",
    layerIndices: PresetService.createInitialLayerIndices(preset),
  };
}

/** 次に循環切替すべきプリセットを返す */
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

/** 運行ステップインデックス適用後の状態遷移を算出する */
export function resolveStepTransition(params: {
  preset: RoutePreset;
  effectiveActions: ActionStep[];
  tripStopCount: number;
  currentActionIdx: number;
  targetIdx: number;
  activeLcdGroupNo: string;
  forceResetSlide?: boolean;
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
    forceResetSlide = false,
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
    resetSlide:
      forceResetSlide ||
      wasStandby ||
      groupChanged ||
      step?.setLcdGroupNo !== undefined,
    layerIndices: resolved.layerIndices,
    step,
  };
}
