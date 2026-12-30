/** OptDia (.optd) プロジェクト形式のダイヤデータ解析パーサー（バージョン分岐アダプタ構造） */

// --- 外部・標準モジュール import ---

import { Gunzip } from "fflate";
import {
  asTrimmedString,
  buildForwardSegmentEntries,
  buildStopIndexMaps,
  collectTrainNumberMap,
  extractDiagramTrainEntries,
  isRecord,
  resolveNextStopMasterIndex,
} from "./optdiaSegmentIndex.ts";
import type {
  ForwardSegmentEntry,
  RawOptDiaLine,
  RawOptDiaLineSegment,
} from "./optdiaSegmentIndex.ts";
// --- 型インポート ---
import {
  extractDestinationFromRemarks,
  inferAutoMatchDays,
  normalizeOuDiaClock,
} from "./oudiaParser.ts";
import type {
  BusTrip,
  DirectionId,
  ServicePattern,
  StopLocation,
  StopSchedule,
} from "./types.ts";

// --- 定数 ---

/** 現行サポート対象の OptDia プロジェクトスキーマバージョン */
export const SUPPORTED_OPTDIA_SCHEMA_VERSION = "2026.11.001";

/** Gzip 展開時の既定上限バイト数（64 MiB、gzip bomb 対策） */
const MAX_OPTDIA_DECOMPRESSED_BYTES = 64 * 1024 * 1024;

const WEEKDAY_KEYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

// --- 型・インターフェース定義 ---

/** 停留所 1 件分の付随メタ情報（読み仮名・駅番号・座標） */
export interface OptDiaStopMeta {
  /** 停留所名（`station_name`） */
  name: string;
  /** ひらがな読み仮名（`station_name_kana`、未設定時は undefined） */
  reading?: string;
  /** 駅番号（`station_number`、未設定時は undefined） */
  stationNumber?: string;
  /** 地理座標を含む停留所位置（未設定時は undefined） */
  location?: StopLocation;
}

/** 1 路線分の OptDia パース済みデータ */
export interface OptDiaRouteOption {
  /** 路線 ID (`route_id`) */
  routeId: string;
  /** 路線名 (`route_name`) */
  routeName: string;
  /** 路線カラー（`lines[].line_color`、未設定時は undefined） */
  routeColor?: string;
  /** 環状路線フラグ（`clockwise_is_inbound`、非環状時は undefined） */
  clockwise?: boolean;
  /** 事業者名（`agencies[0].agency_name`、未設定時は undefined） */
  agencyName?: string;
  /** 事業者 URL（`agencies[0].agency_url`、未設定時は undefined） */
  agencyUrl?: string;
  /** 下り方向（outbound）のマスター停留所名配列（進行順） */
  outboundStopNames: string[];
  /** 上り方向（inbound）のマスター停留所名配列（上り進行順） */
  inboundStopNames: string[];
  /** 下り方向（outbound）のマスター停留所メタ配列 */
  outboundStopsMeta?: OptDiaStopMeta[];
  /** 上り方向（inbound）のマスター停留所メタ配列 */
  inboundStopsMeta?: OptDiaStopMeta[];
  /** ダイヤ定義から抽出した運行パターン一覧 */
  servicePatterns: ServicePattern[];
  /** 当該路線の全ダイヤ・全方向の運行便配列 */
  trips: BusTrip[];
  /** 下り便数 */
  outboundTripCount: number;
  /** 上り便数 */
  inboundTripCount: number;
  /** `stops` 定義を持ちながら有効時刻停留所 0 件で除外された列車数 */
  droppedTrainCount?: number;
}

/** OptDia プロジェクト全体のパース結果 */
export interface ParsedOptDiaProject {
  /** 検証済みの `project_schema_version` */
  schemaVersion: string;
  /** プロジェクトに含まれる路線一覧 */
  routes: OptDiaRouteOption[];
}

/** スキーマバージョン別パーサーアダプタの共通契約 */
export interface OptDiaSchemaAdapter {
  /** 対象とする `metadata.project_schema_version` 文字列 */
  readonly schemaVersion: string;
  /** 検証済み JSON ルートオブジェクトを統一構造へ変換する */
  parse(root: Record<string, unknown>): ParsedOptDiaProject;
}

interface RawOptDiaAgency {
  agency_name?: unknown;
  agency_url?: unknown;
}

interface RawOptDiaStation {
  station_name?: unknown;
  station_name_kana?: unknown;
  latitude?: unknown;
  longitude?: unknown;
}

interface RawOptDiaStop {
  segment_id?: unknown;
  station_entry_id?: unknown;
  station_id?: unknown;
  arrival_time?: unknown;
  departure_time?: unknown;
  stop_type?: unknown;
}

interface RawOptDiaTrain {
  train_number?: unknown;
  note?: unknown;
  stops?: unknown;
}

interface RawOptDiaRoute {
  route_id?: unknown;
  route_name?: unknown;
  line_segments?: unknown;
  outbound_trains?: unknown;
  inbound_trains?: unknown;
  trains_by_diagram?: unknown;
}

interface RawOptDiaDiagram {
  diagram_id?: unknown;
  diagram_name?: unknown;
  operations?: unknown;
}

// --- バージョン分岐アダプタレジストリ ---

/** スキーマバージョン `2026.11.001` 向けアダプタ 将来のスキーマ改訂時は本レジストリへ 1 エントリ追加するだけで吸収する */
const adapter202611001: OptDiaSchemaAdapter = {
  schemaVersion: SUPPORTED_OPTDIA_SCHEMA_VERSION,
  parse: parseOptDiaV202611001,
};

/** 登録済み OptDia スキーマアダプタ一覧 */
export const OPTDIA_SCHEMA_ADAPTERS: Readonly<
  Record<string, OptDiaSchemaAdapter>
> = {
  [SUPPORTED_OPTDIA_SCHEMA_VERSION]: adapter202611001,
};

// --- 公開関数 ---

/** バイト列先頭が gzip マジックバイト（`0x1f 0x8b`）かどうかを判定する */
export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** バイト列およびファイル名から OptDia プロジェクト形式（`.optd` / `.optdia` gzip または未圧縮 JSON）かどうかを判定する */
export function isOptDiaProjectBytes(
  bytes: Uint8Array,
  fileName: string = "",
): boolean {
  // ZIP コンテナ（.xlsx / .ods / .mchrn）は拡張子が偽装されていても OptDia ではない
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  ) {
    return false;
  }
  if (isGzipBytes(bytes)) {
    return true;
  }

  const head = new TextDecoder("utf-8")
    .decode(bytes.subarray(0, Math.min(bytes.length, 65536)))
    .replace(/^\uFEFF/, "")
    .trimStart();
  if (head.startsWith("FileType=OuDia")) {
    return false;
  }
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith(".optd") || lowerName.endsWith(".optdia")) {
    return true;
  }
  if (!head.startsWith("{")) {
    return false;
  }
  return (
    head.includes('"project_schema_version"') ||
    (head.includes('"metadata"') && head.includes('"entities"'))
  );
}

/** Gzip バイト列を上限バイト数チェック付きでストリーミング展開する（gzip bomb 対策） */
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
 * OptDia プロジェクトのバイト列（`.optd` gzip または未圧縮 UTF-8 JSON）を検証・パースする
 * `metadata.project_schema_version` に対応するアダプタが存在しない場合は例外を送出する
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

  if (
    !isRecord(root) ||
    !isRecord(root["metadata"]) ||
    !isRecord(root["entities"])
  ) {
    throw new Error("OptDia プロジェクトの必須構造が見つかりません");
  }

  const rawSchemaVersion = root["metadata"]["project_schema_version"];
  const schemaVersion =
    typeof rawSchemaVersion === "string" ? rawSchemaVersion.trim() : "";
  const adapter = OPTDIA_SCHEMA_ADAPTERS[schemaVersion];
  if (!adapter) {
    const detected = schemaVersion || "未設定";
    const supportedList = Object.keys(OPTDIA_SCHEMA_ADAPTERS).join(", ");
    throw new Error(
      `未対応の OptDia スキーマバージョンです（検出: ${detected} / 対応: ${supportedList}）。破壊的変更による誤読込を防ぐため、対応バージョンのファイルを使用してください。`,
    );
  }

  return adapter.parse(root);
}

// --- 内部補助関数 ---

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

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

function extractFirstSubsequentTrainId(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return "";
  const first = raw[0];
  if (typeof first === "string") return first.trim();
  if (isRecord(first)) {
    return asTrimmedString(first["train_id"]);
  }
  return "";
}

function buildStopMeta(
  entry: ForwardSegmentEntry,
  stationById: Map<string, RawOptDiaStation>,
): OptDiaStopMeta {
  const st = stationById.get(entry.stationId);
  const name =
    asTrimmedString(st?.station_name) || entry.stationId || entry.entryId;
  const reading = asTrimmedString(st?.station_name_kana) || undefined;
  const lat = asFiniteNumber(st?.latitude);
  const lon = asFiniteNumber(st?.longitude);
  const location: StopLocation | undefined =
    lat !== undefined && lon !== undefined
      ? { x: 0, z: 0, lat, lon }
      : undefined;
  return {
    name,
    ...(reading ? { reading } : {}),
    ...(entry.stationNumber ? { stationNumber: entry.stationNumber } : {}),
    ...(location ? { location } : {}),
  };
}

function buildOptDiaTripStops(params: {
  rawStops: unknown[];
  indexMaps: ReturnType<typeof buildStopIndexMaps>;
  masterNames: string[];
}): StopSchedule[] {
  const { rawStops, indexMaps, masterNames } = params;
  const stops: StopSchedule[] = [];
  let cursor = 0;

  for (const rawStop of rawStops) {
    if (!isRecord(rawStop)) continue;
    const st = rawStop as RawOptDiaStop;
    const stopType =
      st.stop_type === undefined || st.stop_type === null
        ? 1
        : Number(st.stop_type);
    if (stopType !== 1) continue;

    const segmentId = asTrimmedString(st.segment_id);
    const entryId = asTrimmedString(st.station_entry_id);
    const stationId = asTrimmedString(st.station_id);
    const masterIndex = resolveNextStopMasterIndex({
      maps: indexMaps,
      segmentId,
      entryId,
      stationId,
      cursor,
    });
    if (masterIndex === undefined) continue;
    cursor = Math.max(cursor, masterIndex + 1);

    const rawArr = asTrimmedString(st.arrival_time);
    const rawDep = asTrimmedString(st.departure_time);
    const arrival = rawArr ? normalizeOuDiaClock(rawArr) : null;
    const departure = rawDep ? normalizeOuDiaClock(rawDep) : null;
    if (!arrival && !departure) continue;

    stops.push({
      name: masterNames[masterIndex] ?? (entryId || stationId),
      arrival,
      departure,
      masterIndex,
    });
  }
  return stops;
}

function collectOperationNumbers(
  rawOperations: unknown,
  operationNumberById: Map<string, string>,
): string[] {
  const opNumbers: string[] = [];
  if (!Array.isArray(rawOperations)) return opNumbers;
  for (const rawOpRef of rawOperations) {
    if (!isRecord(rawOpRef)) continue;
    const opId = asTrimmedString(rawOpRef["operation_id"]);
    const opNum = operationNumberById.get(opId);
    if (opNum && !opNumbers.includes(opNum)) {
      opNumbers.push(opNum);
    }
  }
  return opNumbers;
}

function collectDiagramDirectionTrips(params: {
  diagId: string;
  direction: DirectionId;
  diagEntry: Record<string, unknown>;
  operationNumberById: Map<string, string>;
  trainDict: Record<string, unknown>;
  indexMaps: ReturnType<typeof buildStopIndexMaps>;
  masterNames: string[];
  routeTrainNumberById: Map<string, string>;
  globalTrainNumberById: Map<string, string>;
}): { trips: BusTrip[]; droppedCount: number } {
  const {
    diagId,
    direction,
    diagEntry,
    operationNumberById,
    trainDict,
    indexMaps,
    masterNames,
    routeTrainNumberById,
    globalTrainNumberById,
  } = params;
  const items = extractDiagramTrainEntries(diagEntry, direction);
  const trips: BusTrip[] = [];
  let droppedCount = 0;

  items.forEach((item, itemIdx) => {
    const trainId = asTrimmedString(item.train_id);
    if (!trainId || !isRecord(trainDict[trainId])) return;

    const train = trainDict[trainId] as RawOptDiaTrain;
    const rawStops = Array.isArray(train.stops) ? train.stops : [];
    if (rawStops.length === 0) return;

    const stops = buildOptDiaTripStops({ rawStops, indexMaps, masterNames });
    if (stops.length === 0) {
      droppedCount += 1;
      return;
    }

    const opNumbers = collectOperationNumbers(
      item.operations,
      operationNumberById,
    );
    const remarks = asTrimmedString(train.note);
    const explicitDest = asTrimmedString(item.destination);
    const remarkDest = extractDestinationFromRemarks(remarks);
    const destination =
      explicitDest || remarkDest || stops[stops.length - 1]?.name || "";
    const tripNumber =
      asTrimmedString(train.train_number) || String(itemIdx + 1);
    const subTrainId = extractFirstSubsequentTrainId(item.subsequent_trains);
    const nextTripNumber = subTrainId
      ? (routeTrainNumberById.get(subTrainId) ??
        globalTrainNumberById.get(subTrainId))
      : undefined;

    trips.push({
      id: `${diagId}_${direction}_${trainId}`,
      patternId: diagId,
      direction,
      tripNumber,
      operationNumber: opNumbers.join("/"),
      destination,
      nextTripNumber,
      remarks: remarks || undefined,
      stops,
    });
  });

  return { trips, droppedCount };
}

function buildOperationNumberMap(rawOperations: unknown): Map<string, string> {
  const operationNumberById = new Map<string, string>();
  if (!isRecord(rawOperations)) return operationNumberById;
  for (const [opId, rawOp] of Object.entries(rawOperations)) {
    if (!isRecord(rawOp)) continue;
    const opNum = asTrimmedString(rawOp["operation_number"]);
    if (opNum) operationNumberById.set(opId, opNum);
  }
  return operationNumberById;
}

function collectRouteDiagramsAndTrips(params: {
  rawDiagrams: RawOptDiaDiagram[];
  calendarDaysByDiagram: Map<string, Set<number>>;
  trainsByDiagram: Record<string, unknown>;
  outboundTrainsDict: Record<string, unknown>;
  inboundTrainsDict: Record<string, unknown>;
  outboundIndexMaps: ReturnType<typeof buildStopIndexMaps>;
  inboundIndexMaps: ReturnType<typeof buildStopIndexMaps>;
  outboundStopNames: string[];
  inboundStopNames: string[];
  routeTrainNumberById: Map<string, string>;
  globalTrainNumberById: Map<string, string>;
}): {
  servicePatterns: ServicePattern[];
  trips: BusTrip[];
  outboundTripCount: number;
  inboundTripCount: number;
  droppedTrainCount: number;
} {
  const {
    rawDiagrams,
    calendarDaysByDiagram,
    trainsByDiagram,
    outboundTrainsDict,
    inboundTrainsDict,
    outboundIndexMaps,
    inboundIndexMaps,
    outboundStopNames,
    inboundStopNames,
    routeTrainNumberById,
    globalTrainNumberById,
  } = params;

  const servicePatterns: ServicePattern[] = [];
  const trips: BusTrip[] = [];
  let outboundTripCount = 0;
  let inboundTripCount = 0;
  let droppedTrainCount = 0;

  for (let dIdx = 0; dIdx < rawDiagrams.length; dIdx++) {
    const diag = rawDiagrams[dIdx]!;
    const diagId = asTrimmedString(diag.diagram_id) || `diag_${dIdx + 1}`;
    const diagName = asTrimmedString(diag.diagram_name) || diagId;
    const explicitDays = calendarDaysByDiagram.get(diagId);
    const autoMatchDays =
      explicitDays && explicitDays.size > 0
        ? Array.from(explicitDays).sort((a, b) => a - b)
        : inferAutoMatchDays(diagName, rawDiagrams.length);

    servicePatterns.push({ id: diagId, name: diagName, autoMatchDays });

    const diagEntry = isRecord(trainsByDiagram[diagId])
      ? trainsByDiagram[diagId]
      : null;
    if (!diagEntry) continue;

    const operationNumberById = buildOperationNumberMap(diag.operations);
    const outResult = collectDiagramDirectionTrips({
      diagId,
      direction: "outbound",
      diagEntry,
      operationNumberById,
      trainDict: outboundTrainsDict,
      indexMaps: outboundIndexMaps,
      masterNames: outboundStopNames,
      routeTrainNumberById,
      globalTrainNumberById,
    });
    trips.push(...outResult.trips);
    outboundTripCount += outResult.trips.length;
    droppedTrainCount += outResult.droppedCount;

    const inResult = collectDiagramDirectionTrips({
      diagId,
      direction: "inbound",
      diagEntry,
      operationNumberById,
      trainDict: inboundTrainsDict,
      indexMaps: inboundIndexMaps,
      masterNames: inboundStopNames,
      routeTrainNumberById,
      globalTrainNumberById,
    });
    trips.push(...inResult.trips);
    inboundTripCount += inResult.trips.length;
    droppedTrainCount += inResult.droppedCount;
  }

  return {
    servicePatterns,
    trips,
    outboundTripCount,
    inboundTripCount,
    droppedTrainCount,
  };
}

function extractRouteVisualAttributes(
  segments: readonly RawOptDiaLineSegment[],
  lineById: ReadonlyMap<string, RawOptDiaLine>,
): { routeColor?: string; clockwise?: boolean } {
  const firstLine = segments[0]
    ? lineById.get(asTrimmedString(segments[0].line_id))
    : undefined;
  const rawColor = asTrimmedString(firstLine?.line_color);
  const routeColor = /^#[0-9a-fA-F]{6}$/.test(rawColor)
    ? rawColor.toLowerCase()
    : undefined;
  const clockwise =
    typeof firstLine?.clockwise_is_inbound === "boolean"
      ? firstLine.clockwise_is_inbound
      : undefined;
  return { routeColor, clockwise };
}

function asRecordOrEmpty(raw: unknown): Record<string, unknown> {
  return isRecord(raw) ? raw : {};
}

function buildOptDiaRouteOption(params: {
  route: RawOptDiaRoute;
  lineById: Map<string, RawOptDiaLine>;
  stationById: Map<string, RawOptDiaStation>;
  rawDiagrams: RawOptDiaDiagram[];
  calendarDaysByDiagram: Map<string, Set<number>>;
  globalTrainNumberById: Map<string, string>;
  defaultAgencyName?: string;
  defaultAgencyUrl?: string;
}): OptDiaRouteOption | null {
  const {
    route,
    lineById,
    stationById,
    rawDiagrams,
    calendarDaysByDiagram,
    globalTrainNumberById,
    defaultAgencyName,
    defaultAgencyUrl,
  } = params;
  const routeId = asTrimmedString(route.route_id);
  const routeName = asTrimmedString(route.route_name) || routeId;
  if (!routeId && !routeName) return null;

  const segments: RawOptDiaLineSegment[] = Array.isArray(route.line_segments)
    ? route.line_segments.filter(isRecord)
    : [];
  const { routeColor, clockwise } = extractRouteVisualAttributes(
    segments,
    lineById,
  );

  const forwardEntries = buildForwardSegmentEntries(segments, lineById);
  const reverseEntries = [...forwardEntries].reverse();
  const outboundStopsMeta = forwardEntries.map((entry) =>
    buildStopMeta(entry, stationById),
  );
  const inboundStopsMeta = reverseEntries.map((entry) =>
    buildStopMeta(entry, stationById),
  );
  const outboundStopNames = outboundStopsMeta.map((m) => m.name);
  const inboundStopNames = inboundStopsMeta.map((m) => m.name);
  const outboundTrainsDict = asRecordOrEmpty(route.outbound_trains);
  const inboundTrainsDict = asRecordOrEmpty(route.inbound_trains);
  const routeTrainNumberById = collectTrainNumberMap([
    outboundTrainsDict,
    inboundTrainsDict,
  ]);

  const {
    servicePatterns,
    trips,
    outboundTripCount,
    inboundTripCount,
    droppedTrainCount,
  } = collectRouteDiagramsAndTrips({
    rawDiagrams,
    calendarDaysByDiagram,
    trainsByDiagram: asRecordOrEmpty(route.trains_by_diagram),
    outboundTrainsDict,
    inboundTrainsDict,
    outboundIndexMaps: buildStopIndexMaps(forwardEntries),
    inboundIndexMaps: buildStopIndexMaps(reverseEntries),
    outboundStopNames,
    inboundStopNames,
    routeTrainNumberById,
    globalTrainNumberById,
  });

  const includeOutboundStops = outboundTripCount > 0 || inboundTripCount === 0;
  const includeInboundStops = inboundTripCount > 0 || outboundTripCount === 0;

  return {
    routeId: routeId || routeName,
    routeName,
    routeColor,
    ...(clockwise !== undefined ? { clockwise } : {}),
    ...(defaultAgencyName ? { agencyName: defaultAgencyName } : {}),
    ...(defaultAgencyUrl ? { agencyUrl: defaultAgencyUrl } : {}),
    outboundStopNames: includeOutboundStops ? outboundStopNames : [],
    inboundStopNames: includeInboundStops ? inboundStopNames : [],
    outboundStopsMeta: includeOutboundStops ? outboundStopsMeta : [],
    inboundStopsMeta: includeInboundStops ? inboundStopsMeta : [],
    servicePatterns,
    trips,
    outboundTripCount,
    inboundTripCount,
    ...(droppedTrainCount > 0 ? { droppedTrainCount } : {}),
  };
}

function parseOptDiaV202611001(
  root: Record<string, unknown>,
): ParsedOptDiaProject {
  const entities = root["entities"] as Record<string, unknown>;

  const rawAgenciesVal = entities["agencies"];
  const rawAgencies: RawOptDiaAgency[] = Array.isArray(rawAgenciesVal)
    ? rawAgenciesVal.filter(isRecord)
    : [];
  const defaultAgencyName =
    asTrimmedString(rawAgencies[0]?.agency_name) || undefined;
  const defaultAgencyUrl =
    asTrimmedString(rawAgencies[0]?.agency_url) || undefined;

  const lineById = new Map<string, RawOptDiaLine>();
  const rawLinesVal = entities["lines"];
  if (Array.isArray(rawLinesVal)) {
    for (const rawLine of rawLinesVal) {
      if (!isRecord(rawLine)) continue;
      const lineId = asTrimmedString(rawLine["line_id"]);
      if (lineId) lineById.set(lineId, rawLine);
    }
  }

  const stationById = new Map<string, RawOptDiaStation>();
  const rawStationsVal = entities["stations"];
  if (isRecord(rawStationsVal)) {
    for (const [stationId, rawStation] of Object.entries(rawStationsVal)) {
      if (!isRecord(rawStation)) continue;
      stationById.set(stationId, rawStation);
    }
  }

  const rawDiagramsVal = entities["diagrams"];
  const rawDiagrams: RawOptDiaDiagram[] = Array.isArray(rawDiagramsVal)
    ? rawDiagramsVal.filter(isRecord)
    : [];
  const calendarDaysByDiagram = collectCalendarDaysByDiagram(
    entities["calendar_periods"],
  );

  const rawRoutesVal = entities["routes"];
  const rawRoutes: RawOptDiaRoute[] = Array.isArray(rawRoutesVal)
    ? rawRoutesVal.filter(isRecord)
    : [];
  const globalTrainNumberById = collectTrainNumberMap(
    rawRoutes.flatMap((route) => [route.outbound_trains, route.inbound_trains]),
  );

  const routes: OptDiaRouteOption[] = [];
  for (const route of rawRoutes) {
    const built = buildOptDiaRouteOption({
      route,
      lineById,
      stationById,
      rawDiagrams,
      calendarDaysByDiagram,
      globalTrainNumberById,
      defaultAgencyName,
      defaultAgencyUrl,
    });
    if (built) routes.push(built);
  }

  return {
    schemaVersion: SUPPORTED_OPTDIA_SCHEMA_VERSION,
    routes,
  };
}
