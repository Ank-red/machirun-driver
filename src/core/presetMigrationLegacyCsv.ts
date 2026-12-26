/** 旧 v1 .mchrn アーカイブ移行専用の内部 CSV 変換ヘルパー（新規取込 UI では使用しない） */

// --- 外部・標準モジュール import ---

import { inferAutoMatchDays, normalizeOuDiaClock } from "./oudiaParser.ts";

// --- 型インポート ---

import type { BusTrip, ServicePattern, StopSchedule } from "./types.ts";

// --- 定数 ---

/** 旧 v1 CSV マイグレーション専用のヘッダー行キー一覧 */
const LEGACY_CSV_META_KEYS = [
  "列車番号",
  "運転日",
  "運用番号",
  "両数",
  "種別・愛称",
  "号数",
  "行き先",
];

/** 旧 v1 CSV マイグレーション専用のフッター行キー一覧 */
const LEGACY_CSV_FOOTER_KEYS = ["連続する列車", "備考"];

/** 旧 v1 CSV マイグレーション専用の非停車記号セット */
const LEGACY_CSV_NON_STOPPING_TOKENS = new Set([
  "レ",
  "↓",
  "通過",
  "||",
  "｜",
  "|",
  "‖",
  "‥",
  "…",
  "...",
  "..",
  "-",
  "ー",
  "−",
  "―",
  "／",
  "/",
  "＝",
  "=",
]);

// --- 公開関数 ---

interface LegacyStopRow {
  name: string;
  type: string;
  times: string[];
  masterIndex: number;
}

function parseLegacyCsvRows(csvText: string): {
  metaMap: Map<string, string[]>;
  footerMap: Map<string, string[]>;
  stopRows: LegacyStopRow[];
  stopNames: string[];
} {
  const lines = csvText
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(","));
  const metaMap = new Map<string, string[]>();
  const footerMap = new Map<string, string[]>();
  const stopRows: LegacyStopRow[] = [];
  const stopNames: string[] = [];
  let lastMasterStopName: string | null = null;
  let currentMasterIndex = -1;

  for (const cols of lines) {
    const key = cols[0]?.replace(/^\uFEFF/, "").trim();
    const type = cols[1]?.trim() || "";
    const values = cols.slice(2);
    if (!key) continue;

    if (LEGACY_CSV_META_KEYS.includes(key)) {
      metaMap.set(key, values);
    } else if (LEGACY_CSV_FOOTER_KEYS.includes(key)) {
      footerMap.set(key, values);
    } else {
      if (lastMasterStopName !== key) {
        currentMasterIndex += 1;
        lastMasterStopName = key;
        stopNames.push(key);
      }
      stopRows.push({
        name: key,
        type,
        times: values,
        masterIndex: currentMasterIndex,
      });
    }
  }
  return { metaMap, footerMap, stopRows, stopNames };
}

function buildLegacyServicePatterns(
  trainNumbers: string[],
  operationDays: string[],
): {
  patterns: ServicePattern[];
  patternIdByName: Map<string, string>;
} {
  const dayNames = new Set<string>();
  for (let colIdx = 0; colIdx < trainNumbers.length; colIdx++) {
    if (!trainNumbers[colIdx]?.trim()) continue;
    dayNames.add(operationDays[colIdx]?.trim() || "毎日");
  }
  const patterns: ServicePattern[] = [];
  const patternIdByName = new Map<string, string>();
  let nextPatSeq = 1;
  for (const dayName of dayNames) {
    const newId = `pat_${nextPatSeq++}`;
    patterns.push({
      id: newId,
      name: dayName,
      autoMatchDays: inferAutoMatchDays(dayName, dayNames.size),
    });
    patternIdByName.set(dayName, newId);
  }
  return { patterns, patternIdByName };
}

function buildLegacyTripStops(
  stopRows: LegacyStopRow[],
  colIdx: number,
): StopSchedule[] {
  const stops: StopSchedule[] = [];
  for (const row of stopRows) {
    const rawTime = row.times[colIdx]?.trim() || "";
    if (isLegacyCsvNonStoppingToken(rawTime)) continue;
    const time = normalizeOuDiaClock(rawTime);
    if (!time) continue;

    const prevStop = stops[stops.length - 1];
    const shouldMergeDeparture =
      prevStop &&
      prevStop.masterIndex === row.masterIndex &&
      prevStop.name === row.name &&
      row.type === "発" &&
      !prevStop.departure;
    if (shouldMergeDeparture) {
      prevStop.departure = time;
    } else {
      stops.push({
        name: row.name,
        arrival: row.type === "着" ? time : null,
        departure: row.type !== "着" ? time : null,
        masterIndex: row.masterIndex,
      });
    }
  }
  return stops;
}

function trimCsvColumn(values: string[], colIdx: number): string {
  return values[colIdx]?.trim() ?? "";
}

function buildLegacyCsvColumnTrip(params: {
  colIdx: number;
  trainNumbers: string[];
  operationDays: string[];
  operationNumbers: string[];
  destinations: string[];
  nextTrainNumbers: string[];
  remarksList: string[];
  stopRows: LegacyStopRow[];
  patterns: ServicePattern[];
  patternIdByName: Map<string, string>;
}): BusTrip | null {
  const {
    colIdx,
    trainNumbers,
    operationDays,
    operationNumbers,
    destinations,
    nextTrainNumbers,
    remarksList,
    stopRows,
    patterns,
    patternIdByName,
  } = params;
  const tripNumber = trimCsvColumn(trainNumbers, colIdx);
  if (!tripNumber) return null;

  const stops = buildLegacyTripStops(stopRows, colIdx);
  if (stops.length === 0) return null;

  const dayLabel = trimCsvColumn(operationDays, colIdx) || "毎日";
  const patternId = patternIdByName.get(dayLabel) ?? patterns[0]?.id ?? "pat_1";
  const explicitDest = trimCsvColumn(destinations, colIdx);
  const fallbackDest = stops[stops.length - 1]?.name ?? "";
  return {
    id: `${patternId}_outbound_${colIdx + 1}`,
    patternId,
    direction: "outbound",
    tripNumber,
    operationNumber: trimCsvColumn(operationNumbers, colIdx),
    destination: explicitDest || fallbackDest,
    nextTripNumber: trimCsvColumn(nextTrainNumbers, colIdx) || undefined,
    remarks: trimCsvColumn(remarksList, colIdx) || undefined,
    stops,
  };
}

/**
 * 旧 v1 `.mchrn` アーカイブ同梱の `timetable.csv` を移行専用に変換する内部関数
 * 新規ダイヤ取込 UI からは呼び出さない
 * @param csvText 旧 v1 同梱の CSV テキスト
 * @returns 下り方向向けの停留所名一覧・運行パターン一覧・運行便配列
 */
export function convertLegacyV1TimetableCsv(csvText: string): {
  stopNames: string[];
  servicePatterns: ServicePattern[];
  trips: BusTrip[];
} {
  if (!csvText.trim()) {
    return { stopNames: [], servicePatterns: [], trips: [] };
  }

  const { metaMap, footerMap, stopRows, stopNames } =
    parseLegacyCsvRows(csvText);
  const trainNumbers = metaMap.get("列車番号") ?? [];
  const operationDays = metaMap.get("運転日") ?? [];
  const operationNumbers = metaMap.get("運用番号") ?? [];
  const destinations = metaMap.get("行き先") ?? [];
  const nextTrainNumbers = footerMap.get("連続する列車") ?? [];
  const remarksList = footerMap.get("備考") ?? [];

  const { patterns, patternIdByName } = buildLegacyServicePatterns(
    trainNumbers,
    operationDays,
  );

  const trips: BusTrip[] = [];
  for (let colIdx = 0; colIdx < trainNumbers.length; colIdx++) {
    const trip = buildLegacyCsvColumnTrip({
      colIdx,
      trainNumbers,
      operationDays,
      operationNumbers,
      destinations,
      nextTrainNumbers,
      remarksList,
      stopRows,
      patterns,
      patternIdByName,
    });
    if (trip) trips.push(trip);
  }

  return { stopNames, servicePatterns: patterns, trips };
}

// --- 内部補助関数 ---

function isLegacyCsvNonStoppingToken(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  const compact = trimmed.replace(/[\s\u3000]+/g, "");
  return !compact || LEGACY_CSV_NON_STOPPING_TOKENS.has(compact);
}
