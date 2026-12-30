/** プリセットからのアクションステップ合成・状態畳み込み・車載器操作状態解決 */
import { getSortedGroupEntries } from "./presetGroups.ts";
import type {
  ActionStep,
  AudioSlot,
  DirectionalCommonAudioOverride,
  DirectionId,
  LayerOperationValue,
  LayerSlot,
  MasterStop,
  ResolvedActionState,
  RoutePreset,
  StandardPhaseId,
  StopExceptionStep,
  StopSchedule,
} from "./types.ts";
import type { DriverControlState } from "./typesRuntime.ts";

/** 指定方向に対する実効的な共通音声・既定 LCD 設定を解決する（未指定項目は共通設定を継承） */
export function resolveEffectiveCommonAudio(
  preset: RoutePreset,
  direction: DirectionId,
): DirectionalCommonAudioOverride {
  const base = preset.commonAudio;
  const ov = base.byDirection?.[direction];
  return {
    arriveOpenAudioId:
      ov?.arriveOpenAudioId && ov.arriveOpenAudioId.length > 0
        ? ov.arriveOpenAudioId
        : base.arriveOpenAudioId,
    departCloseAudioId:
      ov?.departCloseAudioId && ov.departCloseAudioId.length > 0
        ? ov.departCloseAudioId
        : base.departCloseAudioId,
    chimeAudioId:
      ov?.chimeAudioId && ov.chimeAudioId.length > 0
        ? ov.chimeAudioId
        : base.chimeAudioId,
    defaultAnnounceLcdGroupNo:
      ov?.defaultAnnounceLcdGroupNo ?? base.defaultAnnounceLcdGroupNo,
    defaultArriveLcdGroupNo:
      ov?.defaultArriveLcdGroupNo ?? base.defaultArriveLcdGroupNo,
    defaultDepartLcdGroupNo:
      ov?.defaultDepartLcdGroupNo ?? base.defaultDepartLcdGroupNo,
  };
}

/** 全画像レイヤースロットを初期番号 0 で埋めたマップを生成する */
export function createInitialLayerIndices(
  preset: RoutePreset,
): Record<string, number | null> {
  const indices: Record<string, number | null> = {};
  for (const key of Object.keys(preset.layerSlots)) {
    indices[key] = 0;
  }
  return indices;
}

/** 数値文字列キーを持つマップから、`numericIdx` 以下で最大のキーに対応する値を検索する共通ヘルパー */
function findInheritedNumericItem(
  itemsMap: Record<string, string>,
  numericIdx: number,
): string {
  let bestKey = -1;
  let bestVal = "";
  for (const [rawKey, candidate] of Object.entries(itemsMap)) {
    if (!candidate || !/^\d+$/.test(rawKey)) continue;
    const keyNum = Number(rawKey);
    if (
      Number.isSafeInteger(keyNum) &&
      keyNum >= 0 &&
      keyNum <= numericIdx &&
      keyNum > bestKey
    ) {
      bestKey = keyNum;
      bestVal = candidate;
    }
  }
  return bestVal;
}

/** 画像レイヤースロットと現在のインデックス（および方向）から、表示すべき画像ハッシュIDを解決する */
export function resolveLayerImageHash(
  slot: LayerSlot | undefined,
  activeIdx: LayerOperationValue | undefined,
  direction: DirectionId = "outbound",
): string {
  if (
    !slot ||
    activeIdx === null ||
    activeIdx === undefined ||
    activeIdx === "+1"
  ) {
    return "";
  }

  const itemsMap = slot.directionItems?.[direction] ?? slot.items;
  const numericIdx = Number(activeIdx);
  if (!Number.isFinite(numericIdx)) {
    return slot.defaultItemId || "";
  }

  if (slot.linkedToCsvStop === false) {
    return itemsMap[String(numericIdx)] || slot.defaultItemId || "";
  }

  if (numericIdx < 0) {
    return slot.defaultItemId || "";
  }

  return (
    findInheritedNumericItem(itemsMap, numericIdx) || slot.defaultItemId || ""
  );
}

/** 指定方向で実行すべき始発前ステップ配列を解決する 上り方向で個別の始発前ステップが未設定の場合は、下り方向の設定を共通設定として継承する */
export function resolvePreStartSteps(
  preset: RoutePreset,
  direction: DirectionId,
): StopExceptionStep[] {
  const ownSteps = preset.directions[direction]?.preStartSteps ?? [];
  if (ownSteps.length > 0) {
    return ownSteps;
  }
  if (direction === "inbound") {
    return preset.directions.outbound?.preStartSteps ?? [];
  }
  return [];
}

interface ActionTargetStop {
  name: string;
  tripStopIdx: number;
  masterIdx: number;
  masterStop: MasterStop | undefined;
}

interface StandardPhaseSpec {
  id: StandardPhaseId;
  label: string;
  first: boolean;
  middle: boolean;
  last: boolean;
  defaultLcdGroupNo?: number;
  defaultAudioId?: string;
}

function resolveActionTargetStops(
  masterStops: MasterStop[],
  tripStops?: StopSchedule[],
): ActionTargetStop[] {
  if (tripStops === undefined) {
    return masterStops.map((stop, idx) => ({
      name: stop.name,
      tripStopIdx: idx,
      masterIdx: idx,
      masterStop: stop,
    }));
  }
  if (tripStops.length === 0) {
    return [];
  }
  return tripStops.map((stop, idx) => {
    const resolvedMaster =
      typeof stop.masterIndex === "number" &&
      stop.masterIndex >= 0 &&
      stop.masterIndex < masterStops.length
        ? stop.masterIndex
        : masterStops.findIndex((m) => m.name === stop.name);
    const finalMaster = resolvedMaster >= 0 ? resolvedMaster : idx;
    return {
      name: stop.name,
      tripStopIdx: idx,
      masterIdx: finalMaster,
      masterStop: masterStops[finalMaster],
    };
  });
}

function buildStandardPhases(
  doorEnabled: boolean,
  effectiveCommon: DirectionalCommonAudioOverride,
): StandardPhaseSpec[] {
  if (!doorEnabled) {
    return [
      {
        id: "announce",
        label: "案内",
        first: true,
        middle: true,
        last: true,
        defaultLcdGroupNo: effectiveCommon.defaultAnnounceLcdGroupNo,
        defaultAudioId: undefined,
      },
    ];
  }
  return [
    {
      id: "announce",
      label: "案内",
      first: false,
      middle: true,
      last: true,
      defaultLcdGroupNo: effectiveCommon.defaultAnnounceLcdGroupNo,
      defaultAudioId: undefined,
    },
    {
      id: "arrive_open",
      label: "開け",
      first: true,
      middle: true,
      last: true,
      defaultLcdGroupNo: effectiveCommon.defaultArriveLcdGroupNo,
      defaultAudioId: effectiveCommon.arriveOpenAudioId,
    },
    {
      id: "depart_close",
      label: "閉め",
      first: true,
      middle: true,
      last: false,
      defaultLcdGroupNo: effectiveCommon.defaultDepartLcdGroupNo,
      defaultAudioId: effectiveCommon.departCloseAudioId,
    },
  ];
}

function appendExceptionSteps(
  result: ActionStep[],
  steps: StopExceptionStep[] | undefined,
  insertAfterStopIdx: number,
): void {
  for (const ex of steps ?? []) {
    result.push({
      stepNo: result.length + 1,
      label: ex.label || "特別案内",
      insertAfterStopIdx,
      playAudioId: ex.playAudioId,
      setLcdGroupNo: ex.setLcdGroupNo,
      setLayers: ex.setLayers ? { ...ex.setLayers } : undefined,
    });
  }
}

function appendStopPhaseSteps(params: {
  result: ActionStep[];
  target: ActionTargetStop;
  lastIdx: number;
  standardPhases: StandardPhaseSpec[];
  linkedLayerKeys: string[];
  effectiveChimeId?: string;
}): void {
  const {
    result,
    target,
    lastIdx,
    standardPhases,
    linkedLayerKeys,
    effectiveChimeId,
  } = params;
  const { name: stopName, tripStopIdx, masterIdx, masterStop } = target;
  const isFirst = tripStopIdx === 0;
  const isLast = tripStopIdx === lastIdx && lastIdx > 0;
  const isMiddle = !isFirst && !isLast;
  const phaseOverrides = masterStop?.override?.phases;

  const activePhases = standardPhases.filter((ph) => {
    const ov = phaseOverrides?.[ph.id];
    if (typeof ov?.enabled === "boolean") return ov.enabled;
    return (
      (isFirst && ph.first) || (isMiddle && ph.middle) || (isLast && ph.last)
    );
  });

  activePhases.forEach((ph, pIdx) => {
    const isFirstPhaseOfStop = pIdx === 0;
    const setLayers = isFirstPhaseOfStop
      ? Object.fromEntries(linkedLayerKeys.map((key) => [key, masterIdx]))
      : undefined;

    const ov = phaseOverrides?.[ph.id];
    const resolvedAudioId = resolvePhaseAudioId(ph, ov, masterStop);
    const resolvedLcdGroupNo = ov?.lcdGroupNo ?? ph.defaultLcdGroupNo;
    const prependAudioId =
      ph.id === "announce" &&
      effectiveChimeId !== undefined &&
      Boolean(resolvedAudioId) &&
      resolvedAudioId !== "__NONE__"
        ? effectiveChimeId
        : undefined;

    result.push({
      stepNo: result.length + 1,
      label: `${stopName}（${ph.label}）`,
      phaseId: ph.id,
      stopId: masterStop?.id,
      setStopIndex: isFirstPhaseOfStop ? tripStopIdx : undefined,
      masterStopIndex: isFirstPhaseOfStop ? masterIdx : undefined,
      setLcdGroupNo: resolvedLcdGroupNo,
      setLayers,
      ...(prependAudioId ? { prependAudioId } : {}),
      playAudioId: resolvedAudioId,
      playAudioSlots: [],
    });
  });

  appendExceptionSteps(result, masterStop?.override?.afterSteps, masterIdx);
}

function resolvePhaseAudioId(
  ph: { id: StandardPhaseId; defaultAudioId?: string },
  ov: { audioTargetId?: string } | undefined,
  masterStop: { announceAudioId?: string } | undefined,
): string | undefined {
  if (ov?.audioTargetId && ov.audioTargetId.length > 0) {
    return ov.audioTargetId;
  }
  if (ph.id === "announce") {
    return masterStop?.announceAudioId || undefined;
  }
  return ph.defaultAudioId || undefined;
}

/** 指定方向のマスター停留所配列・便別停車リスト・開閉サイクル設定・停留所子階層オーバーライドから、 車載器で実行する全アクションステップ配列を自動構築する */
export function buildEffectiveActions(
  preset: RoutePreset,
  direction: DirectionId = "outbound",
  tripStops?: StopSchedule[],
): ActionStep[] {
  const dirConfig = preset.directions[direction];
  const targets = resolveActionTargetStops(dirConfig?.stops ?? [], tripStops);
  if (targets.length === 0) return [];

  const result: ActionStep[] = [];
  const linkedLayerKeys = Object.entries(preset.layerSlots)
    .filter(([, slot]) => slot.linkedToCsvStop !== false)
    .map(([key]) => key);

  appendExceptionSteps(result, resolvePreStartSteps(preset, direction), -1);

  const effectiveCommon = resolveEffectiveCommonAudio(preset, direction);
  const effectiveChimeId =
    effectiveCommon.chimeAudioId && effectiveCommon.chimeAudioId !== "__NONE__"
      ? effectiveCommon.chimeAudioId
      : undefined;
  const standardPhases = buildStandardPhases(
    preset.doorOperationEnabled,
    effectiveCommon,
  );
  const lastIdx = targets.length - 1;
  for (const target of targets) {
    appendStopPhaseSteps({
      result,
      target,
      lastIdx,
      standardPhases,
      linkedLayerKeys,
      effectiveChimeId,
    });
  }
  return result;
}

/** 音声レイヤースロットと現在の停留所インデックスから、再生すべき生ターゲット文字列を返す（`__NONE__` 含む） */
function resolveRawAudioSlotValue(
  slot: AudioSlot | undefined,
  stopIndex: number,
): string {
  if (!slot) return "";
  if (!slot.linkedToCsvStop) {
    return slot.defaultItemId ?? "";
  }
  if (slot.inheritPrevious) {
    if (!Number.isFinite(stopIndex) || stopIndex < 0) {
      return slot.defaultItemId ?? "";
    }
    const inherited = findInheritedNumericItem(slot.items, stopIndex);
    return inherited || (slot.defaultItemId ?? "");
  }
  const direct = slot.items[String(stopIndex)];
  return direct || (slot.defaultItemId ?? "");
}

/** 音声レイヤースロットと現在の停留所インデックスから、再生すべき音声ID（または "group:番号"）を解決する */
export function resolveAudioSlotTargetId(
  slot: AudioSlot | undefined,
  stopIndex: number,
): string {
  const raw = resolveRawAudioSlotValue(slot, stopIndex);
  return raw && raw !== "__NONE__" ? raw : "";
}

/** ステップまたは割り込みに明示的な無音化（`"__NONE__"`）指定が含まれるか判定する */
export function hasExplicitMuteTarget(
  preset: RoutePreset,
  stopIndex: number,
  playAudioSlots?: string[],
  directAudioId?: string,
): boolean {
  if (directAudioId === "__NONE__") return true;
  for (const slotKey of playAudioSlots ?? []) {
    if (
      resolveRawAudioSlotValue(preset.audioSlots?.[slotKey], stopIndex) ===
      "__NONE__"
    ) {
      return true;
    }
  }
  return false;
}

function applyStepLayerUpdates(
  layerIndices: Record<string, number | null>,
  setLayers: Record<string, LayerOperationValue>,
): void {
  for (const [slotKey, op] of Object.entries(setLayers)) {
    if (op === "+1") {
      const current = layerIndices[slotKey];
      layerIndices[slotKey] = typeof current === "number" ? current + 1 : 0;
    } else if (typeof op === "number" || op === null) {
      layerIndices[slotKey] = op;
    }
  }
}

/** 先頭(0)から指定インデックスまでのアクションステップを順に畳み込み、 停留所インデックス・LCDグループ番号・各レイヤー番号を算出する */
export function resolveStateUpTo(
  preset: RoutePreset,
  targetIdx: number,
  maxStopIdx: number = Infinity,
  effectiveActions: ActionStep[] = [],
): ResolvedActionState {
  const defaultGroupNo = getSortedGroupEntries(preset.lcdGroups)[0]?.[0] ?? "1";
  const layerIndices = createInitialLayerIndices(preset);
  const initialMasterStopIndex =
    effectiveActions.find((step) => step.masterStopIndex !== undefined)
      ?.masterStopIndex ?? 0;

  if (targetIdx < 0 || effectiveActions.length === 0) {
    return {
      stopIndex: 0,
      masterStopIndex: initialMasterStopIndex,
      lcdGroupNo: defaultGroupNo,
      layerIndices,
    };
  }

  const clampedIdx = Math.min(targetIdx, effectiveActions.length - 1);
  let stopIndex = 0;
  let masterStopIndex = initialMasterStopIndex;
  let lcdGroupNo = defaultGroupNo;

  for (let i = 0; i <= clampedIdx; i++) {
    const step = effectiveActions[i];
    if (!step) continue;

    if (step.setStopIndex !== undefined) {
      stopIndex =
        step.setStopIndex === "+1"
          ? Math.min(maxStopIdx, stopIndex + 1)
          : Math.min(maxStopIdx, step.setStopIndex);
      masterStopIndex = step.masterStopIndex ?? stopIndex;
    } else if (step.masterStopIndex !== undefined) {
      masterStopIndex = step.masterStopIndex;
    }

    if (step.setLcdGroupNo !== undefined) {
      lcdGroupNo = String(step.setLcdGroupNo);
    }

    if (step.setLayers) {
      applyStepLayerUpdates(layerIndices, step.setLayers);
    }
  }

  return { stopIndex, masterStopIndex, lcdGroupNo, layerIndices };
}

/** 指定された停留所インデックスへ到達する最初のアクションステップインデックスを算出する */
export function findFirstActionIndexForStop(
  preset: RoutePreset,
  effectiveActions: ActionStep[],
  targetStopIdx: number,
  maxStopIdx: number = Infinity,
): number {
  if (!preset || targetStopIdx < 0 || effectiveActions.length === 0) {
    return -1;
  }

  if (targetStopIdx === 0) {
    for (let i = 0; i < effectiveActions.length; i++) {
      if (effectiveActions[i]?.setStopIndex === 0) {
        return i;
      }
    }
    const nonPreStartIdx = effectiveActions.findIndex(
      (step) => step.insertAfterStopIdx !== -1,
    );
    return nonPreStartIdx >= 0 ? nonPreStartIdx : 0;
  }

  let stopIndex = 0;
  for (let i = 0; i < effectiveActions.length; i++) {
    const step = effectiveActions[i];
    if (!step) continue;
    if (step.setStopIndex !== undefined) {
      stopIndex =
        step.setStopIndex === "+1"
          ? Math.min(maxStopIdx, stopIndex + 1)
          : Math.min(maxStopIdx, step.setStopIndex);
    }
    if (stopIndex === targetStopIdx) {
      return i;
    }
  }

  return -1;
}

/** 現在の停留所・ステップ位置から、次にスキップ可能な停留所インデックスを返す */
export function findNextStopIndex(params: {
  preset: RoutePreset;
  effectiveActions: ActionStep[];
  currentActionIdx: number;
  currentStopIdx: number;
  totalStops: number;
}): number | null {
  const {
    preset,
    effectiveActions,
    currentActionIdx,
    currentStopIdx,
    totalStops,
  } = params;
  if (effectiveActions.length === 0 || totalStops <= 1) {
    return null;
  }

  const maxStopIdx = totalStops - 1;
  const baseStopIdx = currentActionIdx < 0 ? 0 : currentStopIdx;

  for (let stopIdx = baseStopIdx + 1; stopIdx <= maxStopIdx; stopIdx++) {
    const targetActionIdx = findFirstActionIndexForStop(
      preset,
      effectiveActions,
      stopIdx,
      maxStopIdx,
    );
    if (targetActionIdx > currentActionIdx) {
      return stopIdx;
    }
  }

  return null;
}

function computeActionStopIndices(
  effectiveActions: ActionStep[],
  maxStopIdx: number,
): number[] {
  const indices: number[] = [];
  let runningStopIdx = 0;
  for (const step of effectiveActions) {
    if (step.insertAfterStopIdx === -1) {
      indices.push(-1);
      continue;
    }
    if (step.setStopIndex !== undefined) {
      runningStopIdx =
        step.setStopIndex === "+1"
          ? Math.min(maxStopIdx, runningStopIdx + 1)
          : Math.min(maxStopIdx, step.setStopIndex);
    }
    indices.push(runningStopIdx);
  }
  return indices;
}

function findCurrentStopDoorIndices(
  effectiveActions: ActionStep[],
  actionStopIndices: number[],
  currentStopIdx: number,
): { openActionIdx: number; closeActionIdx: number } {
  let openActionIdx = -1;
  let closeActionIdx = -1;
  for (let i = 0; i < effectiveActions.length; i++) {
    if (actionStopIndices[i] !== currentStopIdx) continue;
    const ph = effectiveActions[i]?.phaseId;
    if (ph === "arrive_open" && openActionIdx < 0) openActionIdx = i;
    if (ph === "depart_close" && closeActionIdx < 0) closeActionIdx = i;
  }
  return { openActionIdx, closeActionIdx };
}

function findPendingExceptionActionIndex(
  effectiveActions: ActionStep[],
  actionStopIndices: number[],
  currentActionIdx: number,
  currentStopIdx: number,
): number {
  for (let i = currentActionIdx + 1; i < effectiveActions.length; i++) {
    if ((actionStopIndices[i] ?? Number.POSITIVE_INFINITY) > currentStopIdx) {
      break;
    }
    if (!effectiveActions[i]?.phaseId) return i;
  }
  return -1;
}

function isDoorModeTerminalArrived(params: {
  currentActionIdx: number;
  openActionIdx: number;
  closeActionIdx: number;
  totalActions: number;
}): boolean {
  if (params.closeActionIdx >= 0) {
    return params.currentActionIdx >= params.closeActionIdx;
  }
  if (params.openActionIdx >= 0) {
    return params.currentActionIdx >= params.openActionIdx;
  }
  return params.currentActionIdx >= params.totalActions - 1;
}

function resolveDoorModeStatusBadge(
  currentActionIdx: number,
  currentStep: ActionStep | undefined,
  isDoorOpen: boolean,
): string {
  if (currentActionIdx < 0) return "待機中";
  if (currentStep && !currentStep.phaseId) return currentStep.label;
  if (isDoorOpen) return "開扉中";
  return "";
}

function resolveDoorEnabledNextAction(params: {
  preset: RoutePreset;
  effectiveActions: ActionStep[];
  tripStops: StopSchedule[];
  currentActionIdx: number;
  currentStopIdx: number;
  nextContinuousTripShortLabel: string;
  actionStopIndices: number[];
  openActionIdx: number;
  closeActionIdx: number;
}): {
  nextActionKind: "step" | "next_trip" | "none";
  nextTargetIdx: number;
  nextButtonLabel: string;
} {
  const pendingExceptionIdx = findPendingExceptionActionIndex(
    params.effectiveActions,
    params.actionStopIndices,
    params.currentActionIdx,
    params.currentStopIdx,
  );
  if (pendingExceptionIdx >= 0) {
    return {
      nextActionKind: "step",
      nextTargetIdx: pendingExceptionIdx,
      nextButtonLabel:
        params.effectiveActions[pendingExceptionIdx]?.label?.trim() || "次",
    };
  }

  const nextStopIdx = findNextStopIndex({
    preset: params.preset,
    effectiveActions: params.effectiveActions,
    currentActionIdx: params.currentActionIdx,
    currentStopIdx: params.currentStopIdx,
    totalStops: params.tripStops.length,
  });
  if (nextStopIdx !== null) {
    const maxStopIdx = Math.max(0, params.tripStops.length - 1);
    const targetIdx = findFirstActionIndexForStop(
      params.preset,
      params.effectiveActions,
      nextStopIdx,
      maxStopIdx,
    );
    if (targetIdx >= 0) {
      return {
        nextActionKind: "step",
        nextTargetIdx: targetIdx,
        nextButtonLabel: params.tripStops[nextStopIdx]?.name?.trim() || "次",
      };
    }
    return {
      nextActionKind: "none",
      nextTargetIdx: -1,
      nextButtonLabel: "終点",
    };
  }

  const shortNextLabel = params.nextContinuousTripShortLabel.trim();
  if (
    shortNextLabel &&
    isDoorModeTerminalArrived({
      currentActionIdx: params.currentActionIdx,
      openActionIdx: params.openActionIdx,
      closeActionIdx: params.closeActionIdx,
      totalActions: params.effectiveActions.length,
    })
  ) {
    return {
      nextActionKind: "next_trip",
      nextTargetIdx: -1,
      nextButtonLabel: `次便 ${shortNextLabel}`,
    };
  }
  return { nextActionKind: "none", nextTargetIdx: -1, nextButtonLabel: "終点" };
}

function resolveDoorEnabledControlState(params: {
  preset: RoutePreset;
  effectiveActions: ActionStep[];
  tripStops: StopSchedule[];
  currentActionIdx: number;
  currentStopIdx: number;
  nextContinuousTripShortLabel: string;
  actionStopIndices: number[];
  currentStep: ActionStep | undefined;
}): DriverControlState {
  const {
    effectiveActions,
    currentActionIdx,
    currentStopIdx,
    actionStopIndices,
    currentStep,
  } = params;
  const { openActionIdx, closeActionIdx } = findCurrentStopDoorIndices(
    effectiveActions,
    actionStopIndices,
    currentStopIdx,
  );

  const isDoorOpen =
    currentActionIdx >= 0 &&
    actionStopIndices[currentActionIdx] === currentStopIdx &&
    openActionIdx >= 0 &&
    currentActionIdx >= openActionIdx &&
    (closeActionIdx < 0 || currentActionIdx < closeActionIdx);

  const canDoorOpen = openActionIdx >= 0 && !isDoorOpen;
  const canDoorClose =
    openActionIdx >= 0
      ? closeActionIdx >= 0 && isDoorOpen
      : closeActionIdx >= 0 && currentActionIdx !== closeActionIdx;

  const nextAction = resolveDoorEnabledNextAction({
    ...params,
    openActionIdx,
    closeActionIdx,
  });

  return {
    doorOperationEnabled: true,
    isDoorOpen,
    openActionIdx,
    closeActionIdx,
    canDoorOpen,
    canDoorClose,
    nextActionKind: nextAction.nextActionKind,
    nextTargetIdx: nextAction.nextTargetIdx,
    nextButtonLabel: nextAction.nextButtonLabel,
    canPrimaryNext: nextAction.nextActionKind !== "none",
    statusBadgeLabel: resolveDoorModeStatusBadge(
      currentActionIdx,
      currentStep,
      isDoorOpen,
    ),
  };
}

function resolveDoorDisabledControlState(params: {
  effectiveActions: ActionStep[];
  tripStops: StopSchedule[];
  currentActionIdx: number;
  nextContinuousTripShortLabel: string;
  actionStopIndices: number[];
  currentStep: ActionStep | undefined;
}): DriverControlState {
  const {
    effectiveActions,
    tripStops,
    currentActionIdx,
    nextContinuousTripShortLabel,
    actionStopIndices,
    currentStep,
  } = params;
  let nextActionKind: "step" | "next_trip" | "none" = "none";
  let nextTargetIdx = -1;
  let nextButtonLabel = "終点";

  if (currentActionIdx + 1 < effectiveActions.length) {
    const targetIdx = currentActionIdx + 1;
    const nextStep = effectiveActions[targetIdx];
    const targetStopIdx = actionStopIndices[targetIdx] ?? 0;
    nextActionKind = "step";
    nextTargetIdx = targetIdx;
    if (nextStep && !nextStep.phaseId) {
      nextButtonLabel = nextStep.label?.trim() || "次";
    } else if (currentActionIdx < 0 && targetStopIdx === 0) {
      nextButtonLabel = "開始";
    } else {
      nextButtonLabel = tripStops[targetStopIdx]?.name?.trim() || "次";
    }
  } else if (nextContinuousTripShortLabel.trim()) {
    nextActionKind = "next_trip";
    nextButtonLabel = `次便 ${nextContinuousTripShortLabel.trim()}`;
  }

  let statusBadgeLabel = "";
  if (currentActionIdx < 0) statusBadgeLabel = "待機中";
  else if (currentStep && !currentStep.phaseId)
    statusBadgeLabel = currentStep.label;

  return {
    doorOperationEnabled: false,
    isDoorOpen: false,
    openActionIdx: -1,
    closeActionIdx: -1,
    canDoorOpen: false,
    canDoorClose: false,
    nextActionKind,
    nextTargetIdx,
    nextButtonLabel,
    canPrimaryNext: nextActionKind !== "none",
    statusBadgeLabel,
  };
}

/** 車載器および VR オーバーレイ向けの操作ボタン状態（ドア開け・閉めの排他制御と次停留所進行先）を算出する */
export function resolveDriverControlState(params: {
  preset: RoutePreset;
  effectiveActions: ActionStep[];
  tripStops: StopSchedule[];
  currentActionIdx: number;
  currentStopIdx: number;
  nextContinuousTripShortLabel: string;
}): DriverControlState {
  const {
    preset,
    effectiveActions,
    tripStops,
    currentActionIdx,
    currentStopIdx,
    nextContinuousTripShortLabel,
  } = params;
  const doorOperationEnabled = Boolean(preset.doorOperationEnabled);

  if (effectiveActions.length === 0 || tripStops.length === 0) {
    return {
      doorOperationEnabled,
      isDoorOpen: false,
      openActionIdx: -1,
      closeActionIdx: -1,
      canDoorOpen: false,
      canDoorClose: false,
      nextActionKind: "none",
      nextTargetIdx: -1,
      nextButtonLabel: "次",
      canPrimaryNext: false,
      statusBadgeLabel: "",
    };
  }

  const maxStopIdx = Math.max(0, tripStops.length - 1);
  const actionStopIndices = computeActionStopIndices(
    effectiveActions,
    maxStopIdx,
  );
  const currentStep =
    currentActionIdx >= 0 ? effectiveActions[currentActionIdx] : undefined;

  if (doorOperationEnabled) {
    return resolveDoorEnabledControlState({
      preset,
      effectiveActions,
      tripStops,
      currentActionIdx,
      currentStopIdx,
      nextContinuousTripShortLabel,
      actionStopIndices,
      currentStep,
    });
  }

  return resolveDoorDisabledControlState({
    effectiveActions,
    tripStops,
    currentActionIdx,
    nextContinuousTripShortLabel,
    actionStopIndices,
    currentStep,
  });
}
