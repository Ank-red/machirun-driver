/** 車載器ヘッダーバッジ・選択肢・次便ラベル・VR オーバーレイ表示モデルの純粋ビルダー */
import { IS_TAURI } from "./platform.ts";
import type {
  BusTrip,
  DirectionId,
  DriverVrPanelState,
  LoadedPresetItem,
  RoutePreset,
  ServicePattern,
} from "./types.ts";
import type { DriverControlState, MicInjectStatus } from "./typesRuntime.ts";

/** ヘッダーのステータスボタン表示情報 */
export interface HeaderBadgeModel {
  buttonClass: string;
  icon: string;
  tooltip: string;
}

/** 営業日キー（午前4時未満は前日扱い）を YYYY-M-D 形式で返す */
export function computeBusinessDateKey(now: Date): string {
  const d = new Date(now.getTime());
  if (d.getHours() < 4) {
    d.setDate(d.getDate() - 1);
  }
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** 時刻を HH:MM 形式へ整形する */
export function formatClockHHMM(now: Date): string {
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/** 運行パターンの選択肢配列を構築する */
export function buildPatternOptions(
  patterns: ServicePattern[],
  autoPatternId: string,
): { value: string; label: string }[] {
  const autoPat = patterns.find((p) => p.id === autoPatternId);
  const autoLabel = autoPat ? `自動 (${autoPat.name})` : "自動";
  return [
    { value: "__AUTO__", label: autoLabel },
    ...patterns.map((p) => ({
      value: p.id,
      label: p.name,
    })),
  ];
}

/** 方向タブの選択肢配列を構築する */
export function buildDirectionOptions(
  preset: RoutePreset,
  activePatternId: string,
): { id: DirectionId; label: string; tripCount: number }[] {
  return (["outbound", "inbound"] as const).map((dir) => ({
    id: dir,
    label:
      preset.directions[dir]?.label || (dir === "inbound" ? "上り" : "下り"),
    tripCount: preset.trips.filter(
      (t) => t.patternId === activePatternId && t.direction === dir,
    ).length,
  }));
}

/** 運行便セレクトの選択肢配列を構築する */
export function buildTripOptions(
  activeTrips: BusTrip[],
): { value: number; label: string }[] {
  return activeTrips.map((trip, idx) => {
    const dep = trip.stops[0]?.departure ?? trip.stops[0]?.arrival ?? "";
    const opStr = trip.operationNumber ? ` (${trip.operationNumber})` : "";
    const depStr = dep ? ` ${dep}` : "";
    const destStr = trip.destination ? ` ${trip.destination}` : "";
    return {
      value: idx,
      label: `${trip.tripNumber}便${destStr}${depStr}${opStr}`,
    };
  });
}

/** 読み込み済みプリセットの選択肢配列を構築する */
export function buildPresetOptions(
  loadedPresets: LoadedPresetItem[],
  isDirtyFn: (item: LoadedPresetItem) => boolean,
): { value: string; label: string }[] {
  return loadedPresets.map((p) => ({
    value: p.id,
    label: `${isDirtyFn(p) ? "● " : ""}${p.fileName}`,
  }));
}

/** グローバルキー監視ヘッダーボタン表示情報を構築する */
export function buildGlobalKeysHeaderBadge(
  globalKeysEnabled: boolean,
): HeaderBadgeModel {
  if (!IS_TAURI) {
    return {
      buttonClass: "border small",
      icon: "keyboard",
      tooltip: "画面フォーカス中のみキーボード操作が有効",
    };
  }
  if (globalKeysEnabled) {
    return {
      buttonClass: "primary small",
      icon: "keyboard",
      tooltip: "グローバルキー監視: ON",
    };
  }
  return {
    buttonClass: "border small",
    icon: "keyboard_off",
    tooltip: "グローバルキー監視: OFF",
  };
}

/** マイク割り込み放送ヘッダーボタン表示情報を構築する */
export function buildMicInjectHeaderBadge(
  status: MicInjectStatus,
): HeaderBadgeModel {
  if (status.isActive && status.isConnected) {
    const detail = status.connectedTargetName
      ? ` / ${status.connectedTargetName}`
      : "";
    return {
      buttonClass: "primary small",
      icon: "mic",
      tooltip: `マイク割り込み放送: 稼働中${detail}`,
    };
  }
  if (status.isActive) {
    return {
      buttonClass: "secondary small",
      icon: "mic",
      tooltip: "マイク割り込み放送: VRChat 起動待ち",
    };
  }
  return {
    buttonClass: "border small",
    icon: "mic_off",
    tooltip: "マイク割り込み放送: OFF",
  };
}

/** 次便継続案内用の長短ラベルを生成する */
export function formatNextContinuousTripLabels(
  preset: RoutePreset,
  next: BusTrip | null,
): { fullLabel: string; shortLabel: string } {
  if (!next) return { fullLabel: "", shortLabel: "" };
  const dirLabel =
    preset.directions[next.direction]?.label ||
    (next.direction === "inbound" ? "上り" : "下り");
  const firstDep = next.stops[0]?.departure ?? next.stops[0]?.arrival ?? "";
  const timeSuffix = firstDep ? ` ${firstDep}` : "";
  const destLabel = next.destination ? ` ${next.destination}` : "";
  return {
    fullLabel: `[${dirLabel}] ${next.tripNumber}便${destLabel}${timeSuffix}`,
    shortLabel: `${next.tripNumber}便${destLabel}`.trim(),
  };
}

/** VR オーバーレイ描画へ渡す車載器パネル状態スナップショットを構築する */
export function buildDriverVrPanelState(params: {
  presetName: string;
  stopName: string;
  stopIndex: number;
  totalStops: number;
  actionIndex: number;
  totalActions: number;
  currentStepLabel: string;
  nextStepLabel: string;
  nextSkipStopName: string;
  canAdvance: boolean;
  canRetreat: boolean;
  canSkipStop: boolean;
  canCyclePreset: boolean;
  ctrl: DriverControlState;
  isDirty: boolean;
  isStreaming: boolean;
  isMicActive: boolean;
  isMicConnected: boolean;
  loadedPresetCount: number;
  inDriverView: boolean;
  scheduledArrival: string;
  scheduledDeparture: string;
  currentTime: string;
  nextGuidanceText?: string;
  mapPngBase64?: string | null;
  mapCaption?: string | null;
}): DriverVrPanelState {
  const { ctrl } = params;
  return {
    presetName: params.presetName,
    stopName: params.stopName,
    stopIndex: params.stopIndex,
    totalStops: params.totalStops,
    actionIndex: params.actionIndex,
    totalActions: params.totalActions,
    currentStepLabel: params.currentStepLabel,
    nextStepLabel: params.nextStepLabel,
    nextSkipStopName: params.nextSkipStopName,
    canAdvance: params.canAdvance,
    canRetreat: params.canRetreat,
    canSkipStop: params.canSkipStop,
    canCyclePreset: params.canCyclePreset,
    doorOperationEnabled: ctrl.doorOperationEnabled,
    canDoorOpen: ctrl.canDoorOpen,
    canDoorClose: ctrl.canDoorClose,
    isDoorOpen: ctrl.isDoorOpen,
    primaryNextLabel: ctrl.canPrimaryNext
      ? `${ctrl.nextButtonLabel} ▶`
      : ctrl.nextButtonLabel,
    canPrimaryNext: ctrl.canPrimaryNext,
    isDirty: params.isDirty,
    isStreaming: params.isStreaming,
    isMicActive: params.isMicActive,
    isMicConnected: params.isMicConnected,
    loadedPresetCount: params.loadedPresetCount,
    inDriverView: params.inDriverView,
    scheduledArrival: params.scheduledArrival,
    scheduledDeparture: params.scheduledDeparture,
    currentTime: params.currentTime,
    ...(params.nextGuidanceText
      ? { nextGuidanceText: params.nextGuidanceText }
      : {}),
    ...(params.mapPngBase64 !== undefined
      ? { mapPngBase64: params.mapPngBase64 }
      : {}),
    ...(params.mapCaption !== undefined
      ? { mapCaption: params.mapCaption }
      : {}),
  };
}
