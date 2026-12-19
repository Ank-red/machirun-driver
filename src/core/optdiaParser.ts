/** OptDia (.optd) プロジェクト形式のダイヤデータ解析パーサー */
import { Gunzip } from "fflate";
import { inferAutoMatchDays, normalizeOuDiaClock } from "./oudiaParser.ts";
import type {
  BusTrip,
  DirectionId,
  ServicePattern,
  StopSchedule,
} from "./types.ts";

/** 本パーサーが受理する OptDia プロジェクトスキーマバージョン（破壊的変更防止のため厳密一致） */
export const SUPPORTED_OPTDIA_SCHEMA_VERSION = "2026.11.001";

/** gzip 展開時の既定上限バイト数（64 MiB、gzip bomb 対策） */
export const MAX_OPTDIA_DECOMPRESSED_BYTES = 64 * 1024 * 1024;

/** 1 路線分の OptDia パース済みデータ */
export interface OptDiaRouteOption {
  /** 路線 ID (`route_id`) */
  routeId: string;
  /** 路線名 (`route_name`) */
  routeName: string;
  /** 路線カラー（`lines[].line_color`、未設定時は undefined） */
  routeColor?: string;
  /** 下り方向（outbound）のマスター停留所名配列（進行順） */
  outboundStopNames: string[];
  /** 上り方向（inbound）のマスター停留所名配列（上り進行順） */
  inboundStopNames: string[];
  /** ダイヤ定義から抽出した運行パターン一覧 */
  servicePatterns: ServicePattern[];
  /** 当該路線の全ダイヤ・全方向の運行便配列 */
  trips: BusTrip[];
  /** 下り便数 */
  outboundTripCount: number;
  /** 上り便数 */
  inboundTripCount: number;
}

/** OptDia プロジェクト全体のパース結果 */
export interface ParsedOptDiaProject {
  /** 検証済みの `project_schema_version` */
  schemaVersion: string;
  /** プロジェクトに含まれる路線一覧 */
  routes: OptDiaRouteOption[];
}

interface RawOptDiaStationEntry {
  station_entry_id?: unknown;
  station_id?: unknown;
}

interface RawOptDiaLine {
  line_id?: unknown;
  line_color?: unknown;
  station_entries?: unknown;
}

interface RawOptDiaStation {
  station_name?: unknown;
}

interface RawOptDiaLineSegment {
  segment_id?: unknown;
  line_id?: unknown;
  start_station_entry?: unknown;
  end_station_entry?: unknown;
}

interface RawOptDiaStop {
  segment_id?: unknown;
  station_entry_id?: unknown;
  arrival_time?: unknown;
  departure_time?: unknown;
  stop_type?: unknown;
}

interface RawOptDiaTrain {
  train_number?: unknown;
  note?: unknown;
  stops?: unknown;
}

interface RawOptDiaDiagramTrainEntry {
  train_id?: unknown;
  operations?: unknown;
  destination?: unknown;
  subsequent_trains?: unknown;
}

interface RawOptDiaRoute {
  route_id?: unknown;
  route_name?: unknown;
  line_segments?: unknown;
  outbound_trains?: unknown;
  inbound_trains?: unknown;
  trains_by_diagram?: unknown;
}

interface RawOptDiaOperation {
  operation_number?: unknown;
}

interface RawOptDiaDiagram {
  diagram_id?: unknown;
  diagram_name?: unknown;
  operations?: unknown;
}

const WEEKDAY_KEYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * バイト列先頭が gzip マジックバイト（`0x1f 0x8b`）かどうかを判定する
 */
export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * バイト列およびファイル名から OptDia プロジェクト形式（`.optd` gzip または未圧縮 JSON）かどうかを判定する
 */
export function isOptDiaProjectBytes(
  bytes: Uint8Array,
  fileName: string = "",
): boolean {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith(".optd")) {
    return true;
  }
  if (isGzipBytes(bytes)) {
    return true;
  }

  // 先頭 4 KiB のみデコードして OptDia JSON らしさを軽量判定する
  const head = new TextDecoder("utf-8")
    .decode(bytes.subarray(0, Math.min(bytes.length, 4096)))
    .replace(/^\uFEFF/, "")
    .trimStart();
  if (!head.startsWith("{")) {
    return false;
  }
  return (
    head.includes('"project_schema_version"') ||
    (head.includes('"metadata"') && head.includes('"entities"'))
  );
}

/**
 * gzip バイト列を上限バイト数チェック付きでストリーミング展開する（gzip bomb 対策）
 */
export function gunzipWithLimit(
  bytes: Uint8Array,
  maxBytes: number = MAX_OPTDIA_DECOMPRESSED_BYTES,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  const gunzip = new Gunzip((chunk) => {
    totalBytes += chunk.byteLength;
    if (totalBytes > maxBytes) {
      throw new Error(
        `OptDia ファイルの展開サイズが上限（${Math.round(maxBytes / (1024 * 1024))} MiB）を超えています`,
      );
    }
    chunks.push(chunk);
  });

  gunzip.push(bytes, true);

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * `line_segments` から下り基準の `(segment_id, station_entry_id, station_id)` 順方向配列を構築する
 */
function buildForwardSegmentEntries(
  segments: RawOptDiaLineSegment[],
  lineById: Map<string, RawOptDiaLine>,
): { key: string; stationId: string }[] {
  const result: { key: string; stationId: string }[] = [];

  for (const seg of segments) {
    const segmentId = asTrimmedString(seg.segment_id);
    const lineId = asTrimmedString(seg.line_id);
    const startEntryId = asTrimmedString(seg.start_station_entry);
    const endEntryId = asTrimmedString(seg.end_station_entry);
    const line = lineById.get(lineId);
    if (!line || !Array.isArray(line.station_entries)) continue;

    const entries = line.station_entries.filter(
      isRecord,
    ) as RawOptDiaStationEntry[];
    if (entries.length === 0) continue;

    const rawStartIdx = startEntryId
      ? entries.findIndex(
          (entry) => asTrimmedString(entry.station_entry_id) === startEntryId,
        )
      : 0;
    const rawEndIdx = endEntryId
      ? entries.findIndex(
          (entry) => asTrimmedString(entry.station_entry_id) === endEntryId,
        )
      : entries.length - 1;
    if (rawStartIdx < 0 || rawEndIdx < 0) continue;

    const slice =
      rawStartIdx <= rawEndIdx
        ? entries.slice(rawStartIdx, rawEndIdx + 1)
        : entries.slice(rawEndIdx, rawStartIdx + 1).reverse();

    for (const entry of slice) {
      const entryId = asTrimmedString(entry.station_entry_id);
      const stationId = asTrimmedString(entry.station_id);
      if (!entryId || !stationId) continue;
      result.push({
        key: `${segmentId}::${entryId}`,
        stationId,
      });
    }
  }

  return result;
}

/**
 * `calendar_periods` からダイヤ ID ごとの曜日集合（0=日..6=土）を収集する
 */
function collectCalendarDaysByDiagram(
  rawCalendarPeriods: unknown,
): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  if (!Array.isArray(rawCalendarPeriods)) return map;

  for (const period of rawCalendarPeriods) {
    if (!isRecord(period)) continue;
    WEEKDAY_KEYS.forEach((dayKey, dayIdx) => {
      const diagId = asTrimmedString(period[dayKey]);
      if (!diagId) return;
      let days = map.get(diagId);
      if (!days) {
        days = new Set<number>();
        map.set(diagId, days);
      }
      days.add(dayIdx);
    });
  }
  return map;
}

/**
 * `subsequent_trains` の先頭要素から次便の `train_id` を取り出す
 */
function extractFirstSubsequentTrainId(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return "";
  const first = raw[0];
  if (typeof first === "string") return first.trim();
  if (isRecord(first)) {
    return asTrimmedString(first.train_id);
  }
  return "";
}

/**
 * OptDia プロジェクトのバイト列（`.optd` gzip または未圧縮 UTF-8 JSON）を検証・パースする
 * `metadata.project_schema_version` が `2026.11.001` と完全一致しない場合は例外を送出する
 */
export function parseOptDiaProjectBytes(
  bytes: Uint8Array,
  maxDecompressedBytes: number = MAX_OPTDIA_DECOMPRESSED_BYTES,
): ParsedOptDiaProject {
  const jsonBytes = isGzipBytes(bytes)
    ? gunzipWithLimit(bytes, maxDecompressedBytes)
    : bytes;

  let root: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true })
      .decode(jsonBytes)
      .replace(/^\uFEFF/, "");
    root = JSON.parse(text);
  } catch (err) {
    throw new Error(
      `OptDia ファイルの解析に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isRecord(root) || !isRecord(root.metadata) || !isRecord(root.entities)) {
    throw new Error("OptDia プロジェクトの必須構造が見つかりません");
  }

  const rawSchemaVersion = root.metadata.project_schema_version;
  const schemaVersion =
    typeof rawSchemaVersion === "string" ? rawSchemaVersion.trim() : "";
  if (schemaVersion !== SUPPORTED_OPTDIA_SCHEMA_VERSION) {
    const detected = schemaVersion || "未設定";
    throw new Error(
      `未対応の OptDia スキーマバージョンです（検出: ${detected} / 対応: ${SUPPORTED_OPTDIA_SCHEMA_VERSION}）。破壊的変更による誤読込を防ぐため、対応バージョンのファイルを使用してください。`,
    );
  }

  const entities = root.entities;
  const lineById = new Map<string, RawOptDiaLine>();
  if (Array.isArray(entities.lines)) {
    for (const rawLine of entities.lines) {
      if (!isRecord(rawLine)) continue;
      const lineId = asTrimmedString(rawLine.line_id);
      if (lineId) lineById.set(lineId, rawLine as RawOptDiaLine);
    }
  }

  const stationNameById = new Map<string, string>();
  if (isRecord(entities.stations)) {
    for (const [stationId, rawStation] of Object.entries(entities.stations)) {
      if (!isRecord(rawStation)) continue;
      const station = rawStation as RawOptDiaStation;
      const name = asTrimmedString(station.station_name);
      if (name) stationNameById.set(stationId, name);
    }
  }

  const rawDiagrams: RawOptDiaDiagram[] = Array.isArray(entities.diagrams)
    ? (entities.diagrams.filter(isRecord) as RawOptDiaDiagram[])
    : [];
  const calendarDaysByDiagram = collectCalendarDaysByDiagram(
    entities.calendar_periods,
  );

  // 全路線横断で train_id -> train_number マップを構築（連続する列車の解決用）
  const rawRoutes: RawOptDiaRoute[] = Array.isArray(entities.routes)
    ? (entities.routes.filter(isRecord) as RawOptDiaRoute[])
    : [];
  const globalTrainNumberById = new Map<string, string>();
  for (const route of rawRoutes) {
    for (const dict of [route.outbound_trains, route.inbound_trains]) {
      if (!isRecord(dict)) continue;
      for (const [trainId, rawTrain] of Object.entries(dict)) {
        if (!isRecord(rawTrain)) continue;
        const num = asTrimmedString(rawTrain.train_number);
        if (num) globalTrainNumberById.set(trainId, num);
      }
    }
  }

  const routes: OptDiaRouteOption[] = [];

  for (const route of rawRoutes) {
    const routeId = asTrimmedString(route.route_id);
    const routeName = asTrimmedString(route.route_name) || routeId;
    if (!routeId && !routeName) continue;

    const segments: RawOptDiaLineSegment[] = Array.isArray(route.line_segments)
      ? (route.line_segments.filter(isRecord) as RawOptDiaLineSegment[])
      : [];
    const firstLine = segments[0]
      ? lineById.get(asTrimmedString(segments[0].line_id))
      : undefined;
    const rawColor = asTrimmedString(firstLine?.line_color);
    const routeColor = /^#[0-9a-fA-F]{6}$/.test(rawColor)
      ? rawColor.toLowerCase()
      : undefined;

    const forwardEntries = buildForwardSegmentEntries(segments, lineById);
    const reverseEntries = [...forwardEntries].reverse();

    const outboundStopNames = forwardEntries.map(
      (entry) => stationNameById.get(entry.stationId) ?? entry.stationId,
    );
    const inboundStopNames = reverseEntries.map(
      (entry) => stationNameById.get(entry.stationId) ?? entry.stationId,
    );

    const outboundIndexByKey = new Map<string, number>();
    forwardEntries.forEach((entry, idx) => {
      outboundIndexByKey.set(entry.key, idx);
    });
    const inboundIndexByKey = new Map<string, number>();
    reverseEntries.forEach((entry, idx) => {
      inboundIndexByKey.set(entry.key, idx);
    });

    const outboundTrainsDict = isRecord(route.outbound_trains)
      ? route.outbound_trains
      : {};
    const inboundTrainsDict = isRecord(route.inbound_trains)
      ? route.inbound_trains
      : {};
    const trainsByDiagram = isRecord(route.trains_by_diagram)
      ? route.trains_by_diagram
      : {};

    const servicePatterns: ServicePattern[] = [];
    const trips: BusTrip[] = [];
    let outboundTripCount = 0;
    let inboundTripCount = 0;

    for (let dIdx = 0; dIdx < rawDiagrams.length; dIdx++) {
      const diag = rawDiagrams[dIdx];
      const diagId = asTrimmedString(diag.diagram_id) || `diag_${dIdx + 1}`;
      const diagName = asTrimmedString(diag.diagram_name) || diagId;
      const explicitDays = calendarDaysByDiagram.get(diagId);
      const autoMatchDays =
        explicitDays && explicitDays.size > 0
          ? Array.from(explicitDays).sort((a, b) => a - b)
          : inferAutoMatchDays(diagName, rawDiagrams.length);

      servicePatterns.push({
        id: diagId,
        name: diagName,
        autoMatchDays,
      });

      const operationNumberById = new Map<string, string>();
      if (isRecord(diag.operations)) {
        for (const [opId, rawOp] of Object.entries(diag.operations)) {
          if (!isRecord(rawOp)) continue;
          const opNum = asTrimmedString(
            (rawOp as RawOptDiaOperation).operation_number,
          );
          if (opNum) operationNumberById.set(opId, opNum);
        }
      }

      const diagEntry = isRecord(trainsByDiagram[diagId])
        ? trainsByDiagram[diagId]
        : null;
      if (!diagEntry) continue;

      const processDirection = (direction: DirectionId): void => {
        const listKey =
          direction === "outbound" ? "outbound_trains" : "inbound_trains";
        const rawList = diagEntry[listKey];
        if (!Array.isArray(rawList)) return;

        const trainDict =
          direction === "outbound" ? outboundTrainsDict : inboundTrainsDict;
        const indexByKey =
          direction === "outbound" ? outboundIndexByKey : inboundIndexByKey;
        const masterNames =
          direction === "outbound" ? outboundStopNames : inboundStopNames;

        rawList.forEach((rawItem, itemIdx) => {
          if (!isRecord(rawItem)) return;
          const item = rawItem as RawOptDiaDiagramTrainEntry;
          const trainId = asTrimmedString(item.train_id);
          if (!trainId || !isRecord(trainDict[trainId])) return;

          const train = trainDict[trainId] as RawOptDiaTrain;
          const rawStops = Array.isArray(train.stops) ? train.stops : [];
          const stops: StopSchedule[] = [];

          for (const rawStop of rawStops) {
            if (!isRecord(rawStop)) continue;
            const st = rawStop as RawOptDiaStop;
            // stop_type === 1（停車）のみ採用し、通過・経由なし等を除外する
            if (st.stop_type !== 1) continue;

            const segId = asTrimmedString(st.segment_id);
            const entryId = asTrimmedString(st.station_entry_id);
            const masterIndex = indexByKey.get(`${segId}::${entryId}`);
            if (masterIndex === undefined) continue;

            const rawArr = asTrimmedString(st.arrival_time);
            const rawDep = asTrimmedString(st.departure_time);
            const arrival = rawArr
              ? (normalizeOuDiaClock(rawArr) ?? rawArr)
              : null;
            const departure = rawDep
              ? (normalizeOuDiaClock(rawDep) ?? rawDep)
              : null;
            if (!arrival && !departure) continue;

            stops.push({
              name: masterNames[masterIndex] ?? entryId,
              arrival,
              departure,
              masterIndex,
            });
          }

          if (stops.length === 0) return;

          const opNumbers: string[] = [];
          if (Array.isArray(item.operations)) {
            for (const rawOpRef of item.operations) {
              if (!isRecord(rawOpRef)) continue;
              const opId = asTrimmedString(rawOpRef.operation_id);
              const opNum = operationNumberById.get(opId);
              if (opNum && !opNumbers.includes(opNum)) {
                opNumbers.push(opNum);
              }
            }
          }

          const explicitDest = asTrimmedString(item.destination);
          const destination =
            explicitDest || stops[stops.length - 1]?.name || "";
          const tripNumber =
            asTrimmedString(train.train_number) || String(itemIdx + 1);
          const subTrainId = extractFirstSubsequentTrainId(
            item.subsequent_trains,
          );
          const nextTripNumber = subTrainId
            ? globalTrainNumberById.get(subTrainId)
            : undefined;
          const remarks = asTrimmedString(train.note) || undefined;

          trips.push({
            id: `${diagId}_${direction}_${trainId}`,
            patternId: diagId,
            direction,
            tripNumber,
            operationNumber: opNumbers.join("/"),
            destination,
            nextTripNumber,
            remarks,
            stops,
          });

          if (direction === "outbound") {
            outboundTripCount += 1;
          } else {
            inboundTripCount += 1;
          }
        });
      };

      processDirection("outbound");
      processDirection("inbound");
    }

    routes.push({
      routeId: routeId || routeName,
      routeName,
      routeColor,
      outboundStopNames,
      inboundStopNames,
      servicePatterns,
      trips,
      outboundTripCount,
      inboundTripCount,
    });
  }

  return {
    schemaVersion,
    routes,
  };
}
