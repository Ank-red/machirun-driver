/** プリセットの音声解決および LCD 動的変数展開ヘルパー */
import { resolveAudioSlotTargetId } from "./presetActions.ts";
import {
  DEFAULT_CUSTOM_COLOR,
  DEFAULT_ROUTE_COLOR,
  normalizeHexColor,
} from "./presetDefaults.ts";
import { getAudioGroupItems } from "./presetGroups.ts";
import type {
  BusTrip,
  DirectionalCommonAudioOverride,
  DirectionId,
  LcdVariableKey,
  LcdVariableMap,
  RoutePreset,
  ServicePattern,
} from "./types.ts";

/** 動的変数解決の入力コンテキスト */
export interface LcdVariableContext {
  preset: RoutePreset;
  direction: DirectionId;
  pattern?: ServicePattern | null;
  trip?: BusTrip | null;
  /** 選択中便の停車配列基準インデックス */
  stopIndex: number;
  /** マスター停留所配列基準インデックス */
  masterStopIndex: number;
  /** 現在時刻（省略時は現在日時） */
  now?: Date;
  /** 分単位に整形済みの現在時刻文字列（HH:MM、指定時は毎秒の Date 再評価を回避） */
  currentTime?: string;
}

/**
 * 指定方向に対する実効的な共通音声・既定 LCD 設定を解決する（未指定項目は共通設定を継承）
 */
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

/**
 * 単体音声IDまたは音声グループID("group:番号")から再生対象のObject URL配列とファイル名配列を解決する
 */
export function resolveAudioSequence(
  preset: RoutePreset,
  audioUrls: Record<string, string>,
  targetId?: string,
  direction?: DirectionId,
): { urls: string[]; fileNames: string[] } {
  if (!targetId || targetId === "__NONE__") {
    return { urls: [], fileNames: [] };
  }

  if (targetId.startsWith("group:")) {
    const groupNo = targetId.slice(6);
    const group = preset.audioGroups?.[groupNo];
    const items = getAudioGroupItems(group);
    if (items.length === 0) {
      return { urls: [], fileNames: [] };
    }
    const urls: string[] = [];
    const fileNames: string[] = [];
    for (const item of items) {
      if (
        direction &&
        item.direction &&
        item.direction !== "both" &&
        item.direction !== direction
      ) {
        continue;
      }
      const url = audioUrls[item.audioId];
      const fName = preset.audios[item.audioId]?.fileName;
      if (url) urls.push(url);
      if (fName) fileNames.push(fName);
    }
    return { urls, fileNames };
  }

  const firstFileName = preset.audios[targetId]?.fileName ?? "";
  const url = audioUrls[targetId];
  return {
    urls: url ? [url] : [],
    fileNames: firstFileName ? [firstFileName] : [],
  };
}

/**
 * ステップまたは割り込みで指定された音声スロット配列および直接指定IDから、
 * 再生URL配列とファイル名配列を解決する
 */
export function resolveStepAudios(
  preset: RoutePreset,
  audioUrls: Record<string, string>,
  stopIndex: number,
  playAudioSlots?: string[],
  directAudioId?: string,
  direction?: DirectionId,
  prependAudioId?: string,
): { urls: string[]; fileNames: string[] } {
  const bodyUrls: string[] = [];
  const bodyFileNames: string[] = [];

  for (const slotKey of playAudioSlots ?? []) {
    const slot = preset.audioSlots?.[slotKey];
    const targetId = resolveAudioSlotTargetId(slot, stopIndex);
    if (!targetId) continue;

    const seq = resolveAudioSequence(preset, audioUrls, targetId, direction);
    bodyUrls.push(...seq.urls);
    bodyFileNames.push(...seq.fileNames);
  }

  if (directAudioId && directAudioId !== "__NONE__") {
    const seq = resolveAudioSequence(
      preset,
      audioUrls,
      directAudioId,
      direction,
    );
    bodyUrls.push(...seq.urls);
    bodyFileNames.push(...seq.fileNames);
  }

  const hasBodyAudio = bodyUrls.length > 0 || bodyFileNames.length > 0;
  if (
    hasBodyAudio &&
    directAudioId !== "__NONE__" &&
    prependAudioId &&
    prependAudioId !== "__NONE__"
  ) {
    const prependSeq = resolveAudioSequence(
      preset,
      audioUrls,
      prependAudioId,
      direction,
    );
    const isDuplicateSingleChime =
      prependSeq.fileNames.length === 1 &&
      bodyFileNames.length > 0 &&
      bodyFileNames[0] === prependSeq.fileNames[0];
    if (
      !isDuplicateSingleChime &&
      (prependSeq.urls.length > 0 || prependSeq.fileNames.length > 0)
    ) {
      return {
        urls: [...prependSeq.urls, ...bodyUrls],
        fileNames: [...prependSeq.fileNames, ...bodyFileNames],
      };
    }
  }

  return {
    urls: bodyUrls,
    fileNames: bodyFileNames,
  };
}

/**
 * 現在の運行コンテキストから LCD キャンバス用の全動的変数を解決する
 */
export function resolveLcdVariables(ctx: LcdVariableContext): LcdVariableMap {
  const { preset, direction, pattern, trip, stopIndex, masterStopIndex } = ctx;
  const dirConfig = preset.directions[direction];
  const masterStops = dirConfig?.stops ?? [];
  const tripStops = trip?.stops ?? [];

  const hasTrip = tripStops.length > 0;
  const clampedStopIdx = hasTrip
    ? Math.max(0, Math.min(stopIndex, tripStops.length - 1))
    : 0;
  const currentTripStop = hasTrip ? tripStops[clampedStopIdx] : undefined;

  const effectiveMasterIdx =
    currentTripStop !== undefined
      ? currentTripStop.masterIndex
      : Math.max(
          0,
          Math.min(masterStopIndex, Math.max(0, masterStops.length - 1)),
        );

  const stopName =
    currentTripStop?.name ?? masterStops[effectiveMasterIdx]?.name ?? "";
  const prevStop =
    hasTrip && clampedStopIdx > 0
      ? (tripStops[clampedStopIdx - 1]?.name ?? "")
      : !hasTrip && effectiveMasterIdx > 0
        ? (masterStops[effectiveMasterIdx - 1]?.name ?? "")
        : "";
  const nextStop =
    hasTrip && clampedStopIdx + 1 < tripStops.length
      ? (tripStops[clampedStopIdx + 1]?.name ?? "")
      : !hasTrip && effectiveMasterIdx + 1 < masterStops.length
        ? (masterStops[effectiveMasterIdx + 1]?.name ?? "")
        : "";
  const afterNextStop =
    hasTrip && clampedStopIdx + 2 < tripStops.length
      ? (tripStops[clampedStopIdx + 2]?.name ?? "")
      : !hasTrip && effectiveMasterIdx + 2 < masterStops.length
        ? (masterStops[effectiveMasterIdx + 2]?.name ?? "")
        : "";

  const prevMasterStop =
    effectiveMasterIdx > 0
      ? (masterStops[effectiveMasterIdx - 1]?.name ?? "")
      : "";
  const nextMasterStop =
    effectiveMasterIdx + 1 < masterStops.length
      ? (masterStops[effectiveMasterIdx + 1]?.name ?? "")
      : "";

  const totalStops = hasTrip ? tripStops.length : masterStops.length;
  const stopNumber =
    totalStops > 0
      ? String((hasTrip ? clampedStopIdx : effectiveMasterIdx) + 1)
      : "0";

  const destination =
    trip?.destination?.trim() ||
    tripStops[tripStops.length - 1]?.name ||
    masterStops[masterStops.length - 1]?.name ||
    "";

  const currentTime =
    ctx.currentTime ??
    (() => {
      const now = ctx.now ?? new Date();
      return `${String(now.getHours()).padStart(2, "0")}:${String(
        now.getMinutes(),
      ).padStart(2, "0")}`;
    })();

  return {
    route_name: preset.meta.routeName.trim() || preset.meta.name.trim(),
    route_color: normalizeHexColor(preset.meta.routeColor, DEFAULT_ROUTE_COLOR),
    custom_color: normalizeHexColor(
      preset.meta.customColor,
      DEFAULT_CUSTOM_COLOR,
    ),
    direction_name:
      dirConfig?.label?.trim() || (direction === "inbound" ? "上り" : "下り"),
    pattern_name: pattern?.name ?? "",
    trip_number: trip?.tripNumber ?? "",
    operation_number: trip?.operationNumber ?? "",
    destination,
    stop_name: stopName,
    prev_stop: prevStop,
    next_stop: nextStop,
    after_next_stop: afterNextStop,
    prev_master_stop: prevMasterStop,
    next_master_stop: nextMasterStop,
    stop_number: stopNumber,
    total_stops: String(totalStops),
    arrival_time: currentTripStop?.arrival ?? "",
    departure_time: currentTripStop?.departure ?? "",
    current_time: currentTime,
  };
}

/**
 * テンプレート文字列内の `{variable}` を動的変数マップで一括展開する
 */
export function expandLcdTemplate(
  template: string,
  vars: LcdVariableMap,
): string {
  if (!template || !template.includes("{")) return template;
  return template.replace(/\{([a-z0-9_]+)\}/g, (match, rawKey: string) => {
    if (Object.hasOwn(vars, rawKey)) {
      return vars[rawKey as LcdVariableKey];
    }
    return match;
  });
}

/**
 * 色指定文字列内の `{route_color}` / `{custom_color}` を HEX 色へ解決する
 */
export function resolveColorVariable(
  rawColor: string,
  vars: LcdVariableMap,
): string {
  const trimmed = rawColor.trim();
  if (!trimmed || trimmed.toLowerCase() === "transparent") {
    return "transparent";
  }
  return expandLcdTemplate(trimmed, vars);
}

/**
 * `hideWhenEmptyVar` で指定された動的変数が空文字かどうかを判定する
 */
export function isLcdVariableEmpty(
  vars: LcdVariableMap,
  varExpr: string | undefined,
): boolean {
  if (!varExpr || !varExpr.trim()) return false;
  const key = varExpr.trim().replace(/^\{|\}$/g, "");
  if (!Object.hasOwn(vars, key)) return false;
  return vars[key as LcdVariableKey].trim().length === 0;
}
