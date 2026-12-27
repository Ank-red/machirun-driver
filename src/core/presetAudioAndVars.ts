/** プリセットの音声解決および LCD 動的変数展開ヘルパー */
import { resolveAudioSlotTargetId } from "./presetActions.ts";
import { collectUsedAudioIds, collectUsedImageIds } from "./presetCleanup.ts";
import {
  DEFAULT_CUSTOM_COLOR,
  DEFAULT_ROUTE_COLOR,
  normalizeHexColor,
} from "./presetDefaults.ts";
import { getAudioGroupItems } from "./presetGroups.ts";
import type {
  ActionStep,
  BusTrip,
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
  /** 現在再生中の放送音声ファイル名一覧（`{audio_credit}` 解決用） */
  playingAudioFileNames?: readonly string[];
  /** エディタプレビュー等のアクティブステップ（`playingAudioFileNames` 未指定時の `{audio_credit}` 解決用） */
  activeStep?: Pick<
    ActionStep,
    "playAudioSlots" | "playAudioId" | "prependAudioId"
  > | null;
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

/** ステップまたは割り込みの音声解決パラメータ */
export interface ResolveStepAudiosParams {
  preset: RoutePreset;
  audioUrls: Record<string, string>;
  stopIndex: number;
  playAudioSlots?: string[];
  directAudioId?: string;
  direction?: DirectionId;
  prependAudioId?: string;
}

/**
 * ステップまたは割り込みで指定された音声スロット配列および直接指定IDから、
 * 再生URL配列とファイル名配列を解決する
 */
export function resolveStepAudios(params: ResolveStepAudiosParams): {
  urls: string[];
  fileNames: string[];
} {
  const {
    preset,
    audioUrls,
    stopIndex,
    playAudioSlots,
    directAudioId,
    direction,
    prependAudioId,
  } = params;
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

function resolveOffsetStopName(
  list: readonly { name: string }[],
  baseIdx: number,
  offset: number,
): string {
  const target = baseIdx + offset;
  if (target < 0 || target >= list.length) return "";
  return list[target]?.name ?? "";
}

function formatCurrentClockHHMM(ctx: LcdVariableContext): string {
  if (ctx.currentTime) return ctx.currentTime;
  const now = ctx.now ?? new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(
    now.getMinutes(),
  ).padStart(2, "0")}`;
}

function resolveLcdStopCursor(
  ctx: LcdVariableContext,
  masterStops: readonly { name: string }[],
  tripStops: NonNullable<LcdVariableContext["trip"]>["stops"],
) {
  const hasTrip = tripStops.length > 0;
  const activeStops = hasTrip ? tripStops : masterStops;
  const clampedStopIdx = hasTrip
    ? Math.max(0, Math.min(ctx.stopIndex, tripStops.length - 1))
    : 0;
  const currentTripStop = hasTrip ? tripStops[clampedStopIdx] : undefined;
  const effectiveMasterIdx =
    currentTripStop !== undefined
      ? currentTripStop.masterIndex
      : Math.max(
          0,
          Math.min(ctx.masterStopIndex, Math.max(0, masterStops.length - 1)),
        );
  const activeIdx = hasTrip ? clampedStopIdx : effectiveMasterIdx;
  const stopName =
    currentTripStop?.name ?? masterStops[effectiveMasterIdx]?.name ?? "";
  return {
    activeStops,
    currentTripStop,
    effectiveMasterIdx,
    activeIdx,
    totalStops: activeStops.length,
    stopName,
  };
}

function resolveDirectionLabel(
  label: string | undefined,
  direction: LcdVariableContext["direction"],
): string {
  const trimmed = label?.trim();
  if (trimmed) return trimmed;
  return direction === "inbound" ? "上り" : "下り";
}

function resolveDestinationLabel(
  trip: LcdVariableContext["trip"],
  activeStops: readonly { name: string }[],
): string {
  return (
    trip?.destination?.trim() || activeStops[activeStops.length - 1]?.name || ""
  );
}

function appendUniqueLabel(
  labels: string[],
  seen: Set<string>,
  rawLabel: string | undefined,
): void {
  const trimmed = rawLabel?.trim();
  if (!trimmed || seen.has(trimmed)) return;
  seen.add(trimmed);
  labels.push(trimmed);
}

/**
 * プリセット全体で使用中（未参照時は登録済み）のアセットとメタ情報のクレジット表記を重複なく連結する
 */
function resolvePresetOverallCredit(preset: RoutePreset): string {
  const usedAudioIds = collectUsedAudioIds(preset);
  const usedImageIds = collectUsedImageIds(preset);
  const hasAnyUsedAsset = usedAudioIds.size > 0 || usedImageIds.size > 0;
  const labels: string[] = [];
  const seen = new Set<string>();

  const audioEntries = Object.entries(preset.audios ?? {});
  for (const [id, asset] of audioEntries) {
    if (hasAnyUsedAsset && !usedAudioIds.has(id)) continue;
    appendUniqueLabel(labels, seen, asset?.credit?.label);
  }
  for (const [id, asset] of Object.entries(preset.images ?? {})) {
    if (hasAnyUsedAsset && !usedImageIds.has(id)) continue;
    appendUniqueLabel(labels, seen, asset?.credit?.label);
  }

  const includeAutoMetaCredits =
    usedAudioIds.size === 0 && audioEntries.length === 0;
  for (const entry of preset.meta.credits ?? []) {
    if (entry.role === "voice-auto" && !includeAutoMetaCredits) continue;
    appendUniqueLabel(labels, seen, entry.label);
  }
  return labels.join(" / ");
}

/**
 * 現在再生中（またはアクティブステップで再生予定）の音声に紐づくクレジット表記を重複なく連結する
 */
function resolveActiveAudioCredit(ctx: LcdVariableContext): string {
  let fileNames: readonly string[] = [];
  if (ctx.playingAudioFileNames !== undefined) {
    fileNames = ctx.playingAudioFileNames;
  } else if (ctx.activeStep) {
    fileNames = resolveStepAudios({
      preset: ctx.preset,
      audioUrls: {},
      stopIndex: ctx.masterStopIndex,
      playAudioSlots: ctx.activeStep.playAudioSlots,
      directAudioId: ctx.activeStep.playAudioId,
      direction: ctx.direction,
      prependAudioId: ctx.activeStep.prependAudioId,
    }).fileNames;
  }
  if (fileNames.length === 0) return "";

  const creditByFileName = new Map<string, string>();
  for (const asset of Object.values(ctx.preset.audios ?? {})) {
    if (asset?.fileName && asset.credit?.label) {
      creditByFileName.set(asset.fileName, asset.credit.label);
    }
  }

  const labels: string[] = [];
  const seen = new Set<string>();
  for (const fileName of fileNames) {
    appendUniqueLabel(labels, seen, creditByFileName.get(fileName));
  }
  return labels.join(" / ");
}

/**
 * 現在の運行コンテキストから LCD キャンバス用の全動的変数を解決する
 */
export function resolveLcdVariables(ctx: LcdVariableContext): LcdVariableMap {
  const { preset, direction, pattern, trip } = ctx;
  const dirConfig = preset.directions[direction];
  const masterStops = dirConfig?.stops ?? [];
  const cursor = resolveLcdStopCursor(ctx, masterStops, trip?.stops ?? []);

  return {
    route_name: preset.meta.routeName.trim() || preset.meta.name.trim(),
    route_color: normalizeHexColor(preset.meta.routeColor, DEFAULT_ROUTE_COLOR),
    custom_color: normalizeHexColor(
      preset.meta.customColor,
      DEFAULT_CUSTOM_COLOR,
    ),
    direction_name: resolveDirectionLabel(dirConfig?.label, direction),
    pattern_name: pattern?.name ?? "",
    trip_number: trip?.tripNumber ?? "",
    operation_number: trip?.operationNumber ?? "",
    destination: resolveDestinationLabel(trip, cursor.activeStops),
    stop_name: cursor.stopName,
    prev_stop: resolveOffsetStopName(cursor.activeStops, cursor.activeIdx, -1),
    next_stop: resolveOffsetStopName(cursor.activeStops, cursor.activeIdx, 1),
    after_next_stop: resolveOffsetStopName(
      cursor.activeStops,
      cursor.activeIdx,
      2,
    ),
    prev_master_stop: resolveOffsetStopName(
      masterStops,
      cursor.effectiveMasterIdx,
      -1,
    ),
    next_master_stop: resolveOffsetStopName(
      masterStops,
      cursor.effectiveMasterIdx,
      1,
    ),
    stop_number: cursor.totalStops > 0 ? String(cursor.activeIdx + 1) : "0",
    total_stops: String(cursor.totalStops),
    arrival_time: cursor.currentTripStop?.arrival ?? "",
    departure_time: cursor.currentTripStop?.departure ?? "",
    current_time: formatCurrentClockHHMM(ctx),
    credit: resolvePresetOverallCredit(preset),
    audio_credit: resolveActiveAudioCredit(ctx),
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
