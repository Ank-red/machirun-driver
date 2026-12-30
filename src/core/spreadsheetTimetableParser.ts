/** ODS (.ods) / Excel (.xlsx) スプレッドシートからのダイヤ自動判別・変換パーサー */

import {
  extractDestinationFromRemarks,
  inferAutoMatchDays,
  normalizeOuDiaClock,
} from "./oudiaParser.ts";
import {
  formatExcelSerialTime,
  parseSpreadsheetWorkbookBytes,
} from "./spreadsheetWorkbook.ts";
import type {
  SpreadsheetFormat,
  SpreadsheetSheet,
} from "./spreadsheetWorkbook.ts";
import type { ImportedTimetableData } from "./timetable.ts";
import type {
  BusTrip,
  DirectionId,
  ServicePattern,
  StopSchedule,
} from "./types.ts";

/** メタデータ行の正規化キー種別 */
type MetaFieldKey =
  | "tripNumber"
  | "operationDay"
  | "operationNumber"
  | "carCount"
  | "trainType"
  | "namedNumber"
  | "destination"
  | "direction"
  | "routeName"
  | "nextTripNumber"
  | "remarks";

/** メタデータラベルと正規化キーの対応表（長い語から先にマッチさせる） */
const META_HEADER_RULES: readonly { prefix: string; key: MetaFieldKey }[] = [
  { prefix: "連続する列車", key: "nextTripNumber" },
  { prefix: "次便番号", key: "nextTripNumber" },
  { prefix: "次便", key: "nextTripNumber" },
  { prefix: "列車番号", key: "tripNumber" },
  { prefix: "便番号", key: "tripNumber" },
  { prefix: "列番", key: "tripNumber" },
  { prefix: "便名", key: "tripNumber" },
  { prefix: "運転日", key: "operationDay" },
  { prefix: "運行日", key: "operationDay" },
  { prefix: "運行パターン", key: "operationDay" },
  { prefix: "ダイヤ", key: "operationDay" },
  { prefix: "運用番号", key: "operationNumber" },
  { prefix: "運番", key: "operationNumber" },
  { prefix: "運用", key: "operationNumber" },
  { prefix: "種別・愛称", key: "trainType" },
  { prefix: "列車種別", key: "trainType" },
  { prefix: "種別", key: "trainType" },
  { prefix: "両数", key: "carCount" },
  { prefix: "号数", key: "namedNumber" },
  { prefix: "行き先", key: "destination" },
  { prefix: "行先", key: "destination" },
  { prefix: "方向", key: "direction" },
  { prefix: "路線名", key: "routeName" },
  { prefix: "備考", key: "remarks" },
];

/** 非停車・通過を表すセル記号集合 */
const NON_STOPPING_TOKENS = new Set([
  "レ",
  "ﾚ",
  "↓",
  "↑",
  "通過",
  "||",
  "| |",
  "｜",
  "|",
  "‖",
  "‥",
  "…",
  "・・",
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

interface ParsedStationRow {
  name: string;
  rowType: "arrival" | "departure" | "both";
  values: string[];
  masterIndex: number;
}

interface ParsedSheetTable {
  sheetName: string;
  routeNameHint: string;
  directionHint: DirectionId | null;
  patternNameHint: string;
  stopNames: string[];
  stationRows: ParsedStationRow[];
  metaByKey: Map<MetaFieldKey, string[]>;
  columnCount: number;
}

function toHalfWidthTimeChars(raw: string): string {
  return raw.replace(/[０-９：？]/g, (ch) => {
    if (ch === "：") return ":";
    if (ch === "？") return "?";
    return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
  });
}

function matchMetaHeader(rawLabel: string): MetaFieldKey | null {
  const cleaned = rawLabel.replace(/^[\uFEFF\s\u3000]+|[\s\u3000]+$/g, "");
  if (!cleaned) return null;
  for (const rule of META_HEADER_RULES) {
    if (
      cleaned === rule.prefix ||
      cleaned.startsWith(`${rule.prefix} `) ||
      cleaned.startsWith(`${rule.prefix}(`) ||
      cleaned.startsWith(`${rule.prefix}（`)
    ) {
      return rule.key;
    }
  }
  return null;
}

function parseSingleSpreadsheetClock(raw: string): {
  time: string | null;
  nonStopping: boolean;
} {
  const half = toHalfWidthTimeChars(raw).trim();
  if (!half) return { time: null, nonStopping: true };
  const compact = half.replace(/[\s\u3000]+/g, "");
  if (!compact || NON_STOPPING_TOKENS.has(compact)) {
    return { time: null, nonStopping: true };
  }
  // OptDia CSV 出力の通過時刻 (`|12:30` / `12:30?`) は非停車扱いとする
  if (
    compact.startsWith("|") ||
    compact.startsWith("｜") ||
    compact.endsWith("?")
  ) {
    return { time: null, nonStopping: true };
  }

  // Excel で一般数値書式になっている小数シリアル値 (0.0 <= val < 2.0) の救済
  if (/^\d*\.\d+$/.test(compact)) {
    const num = Number(compact);
    if (Number.isFinite(num) && num >= 0 && num < 2.5) {
      return {
        time: normalizeOuDiaClock(formatExcelSerialTime(num)),
        nonStopping: false,
      };
    }
  }

  const normalized = normalizeOuDiaClock(compact);
  if (!normalized) return { time: null, nonStopping: false };
  const [hStr, mStr] = normalized.split(":");
  const h = Number.parseInt(hStr ?? "0", 10);
  const m = Number.parseInt(mStr ?? "0", 10);
  const wrappedH = ((h % 24) + 24) % 24;
  return {
    time: `${String(wrappedH).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
    nonStopping: false,
  };
}

/** 1 セルから着・発または単一時刻を抽出する（`12:00/12:02` や改行区切りにも対応） */
function parseCellStopTimes(raw: string): {
  arrival: string | null;
  departure: string | null;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const compact = trimmed.replace(/[\s\u3000]+/g, "");
  if (NON_STOPPING_TOKENS.has(compact)) return null;

  const splitMatch = /^([^/\n\r]+)[/\n\r]+([^/\n\r]+)$/.exec(trimmed);
  if (splitMatch) {
    const first = parseSingleSpreadsheetClock(splitMatch[1] ?? "");
    const second = parseSingleSpreadsheetClock(splitMatch[2] ?? "");
    if (first.time || second.time) {
      return { arrival: first.time, departure: second.time };
    }
  }

  const single = parseSingleSpreadsheetClock(trimmed);
  if (!single.time) return null;
  return { arrival: null, departure: single.time };
}

function parseStationLabelAndType(rawHeader: string): {
  name: string;
  typeHint: "arrival" | "departure" | null;
} {
  const trimmed = rawHeader.trim();
  const suffixMatch = /^(.*?)\s*(?:\[(着|発)\]|（(着|発)）|\((着|発)\))$/.exec(
    trimmed,
  );
  if (suffixMatch) {
    const baseName = (suffixMatch[1] ?? "").trim();
    const kind = suffixMatch[2] ?? suffixMatch[3] ?? suffixMatch[4];
    if (baseName) {
      return {
        name: baseName,
        typeHint: kind === "着" ? "arrival" : "departure",
      };
    }
  }
  return { name: trimmed, typeHint: null };
}

function parseDirectionToken(raw: string): DirectionId | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  if (/上り|復路|内回り|\binbound\b/.test(text)) return "inbound";
  if (/下り|往路|外回り|\boutbound\b/.test(text)) return "outbound";
  return null;
}

function extractPatternHintFromSheetName(sheetName: string): string {
  const stripped = sheetName
    .replace(/^(?:sheet|シート)\s*\d+$/i, "")
    .replace(/(?:下り|上り|往路|復路|内回り|外回り|outbound|inbound)/gi, "")
    .replace(/^[\s_\-・/()（）【】[\]]+|[\s_\-・/()（）【】[\]]+$/g, "")
    .trim();
  return stripped;
}

function stripLeadingTitleRows(rows: string[][]): {
  bodyRows: string[][];
  titleHint: string;
} {
  let idx = 0;
  let titleHint = "";
  while (idx < rows.length) {
    const row = rows[idx] ?? [];
    const nonEmpty = row.map((c) => c.trim()).filter((c) => c.length > 0);
    if (nonEmpty.length === 0) {
      idx += 1;
      continue;
    }
    if (
      nonEmpty.length === 1 &&
      idx === 0 &&
      matchMetaHeader(nonEmpty[0] ?? "") === null
    ) {
      const nextRow = rows[idx + 1] ?? [];
      const nextNonEmpty = nextRow.filter((c) => c.trim().length > 0);
      if (nextNonEmpty.length >= 2) {
        titleHint = (nonEmpty[0] ?? "")
          .replace(/時刻表|ダイヤ(?:グラム)?/g, "")
          .trim();
        idx += 1;
        continue;
      }
    }
    break;
  }
  return { bodyRows: rows.slice(idx), titleHint };
}

function isHorizontalTimetableLayout(rows: string[][]): boolean {
  if (rows.length < 2) return false;
  const headerRow = rows[0] ?? [];
  if (headerRow.length < 3) return false;

  // 縦持ち特徴：2行目以降の1列目に「運転日」「行き先」等のメタ行や時刻以外の駅名が縦に並ぶ
  let verticalMetaCount = 0;
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const firstCell = rows[r]?.[0] ?? "";
    if (matchMetaHeader(firstCell) !== null) verticalMetaCount += 1;
  }
  if (verticalMetaCount >= 2) return false;

  // 横持ち特徴：1行目に複数のメタ列名または駅名が横に並び、2行目以降に時刻が横に2つ以上並ぶ
  let sampleTimeRowCount = 0;
  const checkRows = Math.min(rows.length, 8);
  for (let r = 1; r < checkRows; r++) {
    const row = rows[r] ?? [];
    let timesInRow = 0;
    for (let c = 1; c < row.length; c++) {
      if (parseCellStopTimes(row[c] ?? "") !== null) timesInRow += 1;
    }
    if (timesInRow >= 2) sampleTimeRowCount += 1;
  }
  const firstColMeta = matchMetaHeader(headerRow[0] ?? "");
  if (firstColMeta !== null && sampleTimeRowCount >= 1) return true;

  // 1行目に時刻が1つも無く、2行目以降に時刻が横に並ぶ場合も横持ちと判定する
  const headerHasTime = headerRow
    .slice(1)
    .some((cell) => parseCellStopTimes(cell) !== null);
  return !headerHasTime && sampleTimeRowCount >= 1;
}

function transposeRows(rows: string[][]): string[][] {
  let maxCols = 0;
  for (const r of rows) {
    if (r.length > maxCols) maxCols = r.length;
  }
  const out: string[][] = [];
  for (let c = 0; c < maxCols; c++) {
    out.push(rows.map((r) => r[c] ?? ""));
  }
  return out;
}

function detectDistinctionColumn(rows: string[][]): boolean {
  let hasStationDistinction = false;
  for (const row of rows) {
    const first = row[0]?.trim() ?? "";
    const second = row[1]?.trim() ?? "";
    if (!first) continue;
    if (matchMetaHeader(first) !== null) {
      if (second !== "") return false;
      continue;
    }
    if (second === "着" || second === "発") {
      hasStationDistinction = true;
    } else if (second !== "") {
      return false;
    }
  }
  return hasStationDistinction;
}

interface VerticalTableAccumulator {
  hasDistinctionCol: boolean;
  startCol: number;
  metaByKey: Map<MetaFieldKey, string[]>;
  stationRows: ParsedStationRow[];
  stopNames: string[];
  lastStopName: string | null;
  masterIndex: number;
  columnCount: number;
}

function resolveStationRowType(
  typeHint: "arrival" | "departure" | null,
  hasDistinctionCol: boolean,
  distinction: string,
): "arrival" | "departure" | "both" {
  if (typeHint) return typeHint;
  if (hasDistinctionCol && (distinction === "着" || distinction === "発")) {
    return distinction === "着" ? "arrival" : "departure";
  }
  return "both";
}

function consumeVerticalTableRow(
  acc: VerticalTableAccumulator,
  row: readonly string[],
): void {
  const rawFirst = row[0]?.trim() ?? "";
  if (!rawFirst) return;
  const distinction = acc.hasDistinctionCol ? (row[1]?.trim() ?? "") : "";
  if (
    acc.hasDistinctionCol &&
    distinction !== "" &&
    distinction !== "着" &&
    distinction !== "発"
  ) {
    return;
  }

  const values = row.slice(acc.startCol).map((c) => c.trim());
  if (values.length > acc.columnCount) acc.columnCount = values.length;

  const metaKey = matchMetaHeader(rawFirst);
  if (metaKey) {
    acc.metaByKey.set(metaKey, values);
    return;
  }

  const { name, typeHint } = parseStationLabelAndType(rawFirst);
  if (!name) return;
  if (acc.lastStopName !== name) {
    acc.masterIndex += 1;
    acc.lastStopName = name;
    acc.stopNames.push(name);
  }

  acc.stationRows.push({
    name,
    rowType: resolveStationRowType(
      typeHint,
      acc.hasDistinctionCol,
      distinction,
    ),
    values,
    masterIndex: acc.masterIndex,
  });
}

function parseVerticalSheetTable(
  sheet: SpreadsheetSheet,
): ParsedSheetTable | null {
  const { bodyRows, titleHint } = stripLeadingTitleRows(sheet.rows);
  if (bodyRows.length === 0) return null;

  const workingRows = isHorizontalTimetableLayout(bodyRows)
    ? transposeRows(bodyRows)
    : bodyRows;
  const hasDistinctionCol = detectDistinctionColumn(workingRows);

  const acc: VerticalTableAccumulator = {
    hasDistinctionCol,
    startCol: hasDistinctionCol ? 2 : 1,
    metaByKey: new Map<MetaFieldKey, string[]>(),
    stationRows: [],
    stopNames: [],
    lastStopName: null,
    masterIndex: -1,
    columnCount: 0,
  };

  for (const row of workingRows) {
    consumeVerticalTableRow(acc, row);
  }

  if (acc.stopNames.length === 0 || acc.columnCount === 0) return null;

  const routeFromMeta =
    acc.metaByKey
      .get("routeName")
      ?.find((v) => v.length > 0)
      ?.trim() ?? "";
  return {
    sheetName: sheet.name,
    routeNameHint: routeFromMeta || titleHint,
    directionHint: parseDirectionToken(sheet.name),
    patternNameHint: extractPatternHintFromSheetName(sheet.name),
    stopNames: acc.stopNames,
    stationRows: acc.stationRows,
    metaByKey: acc.metaByKey,
    columnCount: acc.columnCount,
  };
}

function buildStopsForColumn(
  stationRows: readonly ParsedStationRow[],
  colIdx: number,
): StopSchedule[] {
  const stops: StopSchedule[] = [];
  for (const row of stationRows) {
    const rawVal = row.values[colIdx] ?? "";
    const parsed = parseCellStopTimes(rawVal);
    if (!parsed) continue;

    const prev = stops[stops.length - 1];
    if (
      prev &&
      prev.masterIndex === row.masterIndex &&
      prev.name === row.name &&
      row.rowType === "departure" &&
      !prev.departure
    ) {
      prev.departure = parsed.departure ?? parsed.arrival;
      continue;
    }

    if (row.rowType === "arrival") {
      stops.push({
        name: row.name,
        arrival: parsed.departure ?? parsed.arrival,
        departure: null,
        masterIndex: row.masterIndex,
      });
    } else if (row.rowType === "departure") {
      stops.push({
        name: row.name,
        arrival: parsed.arrival,
        departure: parsed.departure,
        masterIndex: row.masterIndex,
      });
    } else {
      stops.push({
        name: row.name,
        arrival: parsed.arrival,
        departure: parsed.departure,
        masterIndex: row.masterIndex,
      });
    }
  }
  return stops;
}

function areReverseStopLists(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length < 2 || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[b.length - 1 - i]) return false;
  }
  return true;
}

function resolveSheetDirections(tables: ParsedSheetTable[]): DirectionId[] {
  const baseOutboundStops =
    tables.find((t) => t.directionHint === "outbound")?.stopNames ??
    tables[0]?.stopNames ??
    [];

  return tables.map((table, idx) => {
    if (table.directionHint) return table.directionHint;
    if (idx > 0 && areReverseStopLists(baseOutboundStops, table.stopNames)) {
      return "inbound";
    }
    return "outbound";
  });
}

function mergeDirectionStopList(
  existing: string[],
  incoming: readonly string[],
): { merged: string[]; indexRemap: number[] } {
  if (existing.length === 0) {
    return {
      merged: [...incoming],
      indexRemap: incoming.map((_, i) => i),
    };
  }
  const merged = [...existing];
  const indexRemap: number[] = [];
  let searchFrom = 0;
  for (const name of incoming) {
    let found = -1;
    for (let i = searchFrom; i < merged.length; i++) {
      if (merged[i] === name) {
        found = i;
        break;
      }
    }
    if (found < 0) {
      // 同一名が複数出現する環状線・折り返し路線で始発側へ巻き戻らないよう、後方フォールバックは重複の無い停留所名のみ許可する
      const firstIdx = merged.indexOf(name);
      if (firstIdx >= 0 && firstIdx === merged.lastIndexOf(name)) {
        found = firstIdx;
      }
    }
    if (found >= 0) {
      indexRemap.push(found);
      searchFrom = found + 1;
    } else {
      merged.push(name);
      indexRemap.push(merged.length - 1);
      searchFrom = merged.length;
    }
  }
  return { merged, indexRemap };
}

function deriveRouteNameFromFileName(fileName: string): string {
  const base = fileName
    .replace(/^.*[\\/]/, "")
    .replace(/\.(?:xlsx|ods)$/i, "")
    .replace(/(?:_|-|\s)*(?:時刻表|ダイヤ(?:グラム)?)$/i, "")
    .trim();
  return base;
}

function normalizeNextTripToken(raw: string): string | undefined {
  const first =
    raw
      .trim()
      .split(/[\s,/]+/)[0]
      ?.trim() ?? "";
  return first && first !== "(番号なし)" ? first : undefined;
}

function resolveOrRegisterPatternId(
  rawDay: string,
  patternNameHint: string,
  patternIdByName: Map<string, string>,
  patternOrder: string[],
): string {
  const normalizedDay =
    rawDay === "(毎日)" ? "毎日" : rawDay || patternNameHint || "毎日";
  const existing = patternIdByName.get(normalizedDay);
  if (existing) return existing;
  const created = `pat_${patternIdByName.size + 1}`;
  patternIdByName.set(normalizedDay, created);
  patternOrder.push(normalizedDay);
  return created;
}

function resolveTripDestination(
  explicitDest: string,
  remarks: string,
  stops: readonly StopSchedule[],
): string {
  if (explicitDest) return explicitDest;
  const remarkDest = extractDestinationFromRemarks(remarks);
  if (remarkDest) return remarkDest;
  return stops[stops.length - 1]?.name ?? "";
}

function readMetaCell(
  meta: Map<MetaFieldKey, string[]>,
  key: MetaFieldKey,
  col: number,
): string {
  return meta.get(key)?.[col]?.trim() ?? "";
}

function buildTripForSheetColumn(params: {
  table: ParsedSheetTable;
  col: number;
  direction: DirectionId;
  seq: number;
  stops: StopSchedule[];
  patternIdByName: Map<string, string>;
  patternOrder: string[];
}): BusTrip {
  const { table, col, direction, seq, stops, patternIdByName, patternOrder } =
    params;
  const meta = table.metaByKey;
  const rawTripNo = readMetaCell(meta, "tripNumber", col);
  const defaultPrefix = direction === "outbound" ? "D" : "U";
  const tripNumber = rawTripNo || `${defaultPrefix}${seq}`;
  const rawDay = readMetaCell(meta, "operationDay", col);
  const patternId = resolveOrRegisterPatternId(
    rawDay,
    table.patternNameHint,
    patternIdByName,
    patternOrder,
  );
  const remarks = readMetaCell(meta, "remarks", col);
  const explicitDest = readMetaCell(meta, "destination", col);

  return {
    id: `${patternId}_${direction}_${seq}`,
    patternId,
    direction,
    tripNumber,
    operationNumber: readMetaCell(meta, "operationNumber", col),
    destination: resolveTripDestination(explicitDest, remarks, stops),
    nextTripNumber: normalizeNextTripToken(
      readMetaCell(meta, "nextTripNumber", col),
    ),
    remarks: remarks || undefined,
    stops,
  };
}

function collectTripsFromSheet(params: {
  table: ParsedSheetTable;
  defaultDirection: DirectionId;
  stopNamesByDirection: Record<DirectionId, string[]>;
  patternIdByName: Map<string, string>;
  patternOrder: string[];
  tripsOut: BusTrip[];
  seqByDir: Record<DirectionId, number>;
}): void {
  const {
    table,
    defaultDirection,
    stopNamesByDirection,
    patternIdByName,
    patternOrder,
    tripsOut,
    seqByDir,
  } = params;
  const dirColMeta = table.metaByKey.get("direction");
  const remapByDir: Partial<Record<DirectionId, number[]>> = {};

  const ensureDirStops = (dir: DirectionId): number[] => {
    const cached = remapByDir[dir];
    if (cached) return cached;
    const { merged, indexRemap } = mergeDirectionStopList(
      stopNamesByDirection[dir],
      table.stopNames,
    );
    stopNamesByDirection[dir] = merged;
    remapByDir[dir] = indexRemap;
    return indexRemap;
  };

  for (let col = 0; col < table.columnCount; col++) {
    const stops = buildStopsForColumn(table.stationRows, col);
    if (stops.length === 0) continue;

    const direction =
      parseDirectionToken(dirColMeta?.[col] ?? "") ?? defaultDirection;
    const indexRemap = ensureDirStops(direction);
    for (const st of stops) {
      st.masterIndex = indexRemap[st.masterIndex] ?? st.masterIndex;
    }

    seqByDir[direction] += 1;
    tripsOut.push(
      buildTripForSheetColumn({
        table,
        col,
        direction,
        seq: seqByDir[direction],
        stops,
        patternIdByName,
        patternOrder,
      }),
    );
  }
}

/** バイト列が `.ods` または `.xlsx` ダイヤファイルであれば統一構造へ変換して返す。 対象外形式の場合は `null` を返す。 */
export function parseSpreadsheetTimetableBytes(
  bytes: Uint8Array,
  fileName: string = "",
): (ImportedTimetableData & { spreadsheetFormat: SpreadsheetFormat }) | null {
  const wb = parseSpreadsheetWorkbookBytes(bytes, fileName);
  if (!wb) return null;

  const parsedTables: ParsedSheetTable[] = [];
  for (const sheet of wb.sheets) {
    const parsed = parseVerticalSheetTable(sheet);
    if (parsed) parsedTables.push(parsed);
  }

  if (parsedTables.length === 0) {
    return {
      format: wb.format,
      spreadsheetFormat: wb.format,
      routeName: deriveRouteNameFromFileName(fileName),
      directions: ["outbound", "inbound"],
      stopNamesByDirection: { outbound: [], inbound: [] },
      servicePatterns: [],
      trips: [],
    };
  }

  const sheetDirections = resolveSheetDirections(parsedTables);
  const stopNamesByDirection: Record<DirectionId, string[]> = {
    outbound: [],
    inbound: [],
  };
  const patternIdByName = new Map<string, string>();
  const patternOrder: string[] = [];
  const trips: BusTrip[] = [];
  const seqByDir: Record<DirectionId, number> = { outbound: 0, inbound: 0 };

  parsedTables.forEach((table, idx) => {
    collectTripsFromSheet({
      table,
      defaultDirection: sheetDirections[idx] ?? "outbound",
      stopNamesByDirection,
      patternIdByName,
      patternOrder,
      tripsOut: trips,
      seqByDir,
    });
  });

  // 便が1本も無いが停留所一覧のみ定義されたシートへの対応
  if (
    stopNamesByDirection.outbound.length === 0 &&
    stopNamesByDirection.inbound.length === 0
  ) {
    parsedTables.forEach((table, idx) => {
      const dir = sheetDirections[idx] ?? "outbound";
      const { merged } = mergeDirectionStopList(
        stopNamesByDirection[dir],
        table.stopNames,
      );
      stopNamesByDirection[dir] = merged;
    });
  }

  const servicePatterns: ServicePattern[] =
    patternOrder.length > 0
      ? patternOrder.map((name) => ({
          id: patternIdByName.get(name) ?? "pat_1",
          name,
          autoMatchDays: inferAutoMatchDays(name, patternOrder.length),
        }))
      : [
          {
            id: "pat_1",
            name: "毎日",
            autoMatchDays: [0, 1, 2, 3, 4, 5, 6],
          },
        ];

  const routeName =
    parsedTables.find((t) => t.routeNameHint.length > 0)?.routeNameHint ||
    deriveRouteNameFromFileName(fileName);

  return {
    format: wb.format,
    spreadsheetFormat: wb.format,
    routeName,
    directions: ["outbound", "inbound"],
    stopNamesByDirection,
    servicePatterns,
    trips,
  };
}
