/** OptDia 路線区間解決・単調進行カーソル付き停留所インデックス・列車一覧抽出ヘルパー */

// --- 型インポート ---

import type { DirectionId } from "./types.ts";

// --- 型・インターフェース定義 ---

/** OptDia `lines[].station_entries[]` の生要素 */
export interface RawOptDiaStationEntry {
  /** 駅エントリ ID */
  station_entry_id?: unknown;
  /** 駅 ID */
  station_id?: unknown;
  /** 駅番号 */
  station_number?: unknown;
}

/** OptDia `lines[]` の生要素 */
export interface RawOptDiaLine {
  /** ライン ID */
  line_id?: unknown;
  /** 路線カラー（`#rrggbb`） */
  line_color?: unknown;
  /** 時計回りを上り扱いとする環状フラグ */
  clockwise_is_inbound?: unknown;
  /** 駅エントリ配列 */
  station_entries?: unknown;
}

/** OptDia `routes[].line_segments[]` の生要素 */
export interface RawOptDiaLineSegment {
  /** セグメント ID */
  segment_id?: unknown;
  /** ライン ID */
  line_id?: unknown;
  /** 起点駅エントリ ID */
  start_station_entry?: unknown;
  /** 終点駅エントリ ID */
  end_station_entry?: unknown;
  /** 起点駅 ID（`start_station_entry` 欠落時フォールバック） */
  start_station?: unknown;
  /** 終点駅 ID（`end_station_entry` 欠落時フォールバック） */
  end_station?: unknown;
}

/** OptDia `trains_by_diagram` 配下の列車エントリ生要素 */
export interface RawOptDiaDiagramTrainEntry {
  /** 列車 ID */
  train_id?: unknown;
  /** 運用参照配列 */
  operations?: unknown;
  /** 明示行き先表記 */
  destination?: unknown;
  /** 継続する後続列車参照配列 */
  subsequent_trains?: unknown;
}

/** 進行順セグメント展開後の停留所 1 件分エントリ */
export interface ForwardSegmentEntry {
  /** 所属セグメント ID */
  segmentId: string;
  /** 駅エントリ ID */
  entryId: string;
  /** 駅 ID */
  stationId: string;
  /** 駅番号（未設定時は undefined） */
  stationNumber?: string;
}

/** 単調進行マッチング用の 3 系統インデックスマップ */
export interface StopIndexMaps {
  /** `${segmentId}::${entryId}` → マスター候補インデックス昇順配列 */
  bySegEntry: Map<string, number[]>;
  /** `${entryId}` → マスター候補インデックス昇順配列 */
  byEntry: Map<string, number[]>;
  /** `${stationId}` → マスター候補インデックス昇順配列 */
  byStation: Map<string, number[]>;
}

// --- 公開関数 ---

/**
 * 値が配列以外のプレーンオブジェクトかどうかを判定する
 * @param value 判定対象の値
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 文字列値を前後空白除去して返す（非文字列は空文字）
 * @param value 判定対象の値
 */
export function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 路線の `line_segments` を下り進行順の停留所エントリ配列へ展開する
 * `start_station_entry` / `end_station_entry` 欠落時は `start_station` / `end_station` へフォールバックし、
 * `station_entry_id` または `station_id` で照合する
 * @param segments 路線セグメント生配列
 * @param lineById ライン ID 引き当てマップ
 * @returns 下り進行順の停留所エントリ配列
 */
export function buildForwardSegmentEntries(
  segments: RawOptDiaLineSegment[],
  lineById: Map<string, RawOptDiaLine>,
): ForwardSegmentEntry[] {
  const result: ForwardSegmentEntry[] = [];

  for (const seg of segments) {
    const segmentId = asTrimmedString(seg.segment_id);
    const lineId = asTrimmedString(seg.line_id);
    const line = lineById.get(lineId);
    if (!line || !Array.isArray(line.station_entries)) continue;

    const entries = line.station_entries.filter(
      isRecord,
    ) as RawOptDiaStationEntry[];
    if (entries.length === 0) continue;

    const rawStartIdx = findStationBoundaryIndex(
      entries,
      asTrimmedString(seg.start_station_entry),
      asTrimmedString(seg.start_station),
      0,
    );
    const rawEndIdx = findStationBoundaryIndex(
      entries,
      asTrimmedString(seg.end_station_entry),
      asTrimmedString(seg.end_station),
      entries.length - 1,
    );
    if (rawStartIdx < 0 || rawEndIdx < 0) continue;

    const slice =
      rawStartIdx <= rawEndIdx
        ? entries.slice(rawStartIdx, rawEndIdx + 1)
        : entries.slice(rawEndIdx, rawStartIdx + 1).reverse();

    let isSegBoundary = result.length > 0;
    for (const entry of slice) {
      const entryId = asTrimmedString(entry.station_entry_id);
      const stationId = asTrimmedString(entry.station_id);
      if (!entryId && !stationId) continue;
      if (isSegBoundary) {
        isSegBoundary = false;
        const prev = result[result.length - 1];
        if (prev && prev.stationId === stationId && prev.entryId === entryId) {
          continue;
        }
      }
      const stationNumber = asTrimmedString(entry.station_number) || undefined;
      result.push({ segmentId, entryId, stationId, stationNumber });
    }
  }

  return result;
}

/**
 * 停留所エントリ配列から 3 系統（`segmentId::entryId` / `entryId` / `stationId`）の候補配列マップを構築する
 * @param entries 対象方向順の停留所エントリ配列
 * @returns 3 系統インデックスマップ
 */
export function buildStopIndexMaps(
  entries: ForwardSegmentEntry[],
): StopIndexMaps {
  const bySegEntry = new Map<string, number[]>();
  const byEntry = new Map<string, number[]>();
  const byStation = new Map<string, number[]>();

  entries.forEach((entry, idx) => {
    if (entry.segmentId && entry.entryId) {
      pushIndexCandidate(
        bySegEntry,
        `${entry.segmentId}::${entry.entryId}`,
        idx,
      );
    }
    pushIndexCandidate(byEntry, entry.entryId, idx);
    pushIndexCandidate(byStation, entry.stationId, idx);
  });

  return { bySegEntry, byEntry, byStation };
}

/**
 * 単調進行カーソル以降で一致する最小のマスター停留所インデックスを 3 段優先順で解決する
 * 環状線の同一停留所再訪およびセグメント分割による `segment_id` 不整合を吸収する
 * @param maps 方向別の 3 系統インデックスマップ
 * @param segmentId 列車停留所のセグメント ID
 * @param entryId 列車停留所の駅エントリ ID
 * @param stationId 列車停留所の駅 ID
 * @param cursor 現在の単調進行カーソル（次候補の最小インデックス）
 * @returns 解決されたマスター停留所インデックス（一致なしは undefined）
 */
export function resolveNextStopMasterIndex(
  maps: StopIndexMaps,
  segmentId: string,
  entryId: string,
  stationId: string,
  cursor: number,
): number | undefined {
  const candidateLists: (number[] | undefined)[] = [
    segmentId && entryId
      ? maps.bySegEntry.get(`${segmentId}::${entryId}`)
      : undefined,
    entryId ? maps.byEntry.get(entryId) : undefined,
    stationId ? maps.byStation.get(stationId) : undefined,
  ];
  for (const list of candidateLists) {
    if (!list || list.length === 0) continue;
    const nextIdx = list.find((idx) => idx >= cursor);
    if (nextIdx !== undefined) return nextIdx;
  }
  for (const list of candidateLists) {
    if (list && list.length > 0) return list[list.length - 1];
  }
  return undefined;
}

/**
 * 列車辞書配列から `train_id` → `train_number` の引き当てマップを収集する
 * @param dicts `outbound_trains` / `inbound_trains` 辞書オブジェクト配列
 * @param target 追記先マップ（省略時は新規作成）
 * @returns 列車番号マップ
 */
export function collectTrainNumberMap(
  dicts: unknown[],
  target: Map<string, string> = new Map<string, string>(),
): Map<string, string> {
  for (const dict of dicts) {
    if (!isRecord(dict)) continue;
    for (const [trainId, rawTrain] of Object.entries(dict)) {
      if (!isRecord(rawTrain)) continue;
      const num = asTrimmedString(rawTrain.train_number);
      if (num) target.set(trainId, num);
    }
  }
  return target;
}

/**
 * `trains_by_diagram` の指定方向列車リストを配列・`Record` 双方から安全に抽出する
 * `Record` 形式の場合は `outbound_train_order` / `inbound_train_order` の順序を優先し、
 * 順序配列外の残キー（または順序未指定時）は `Object.keys` 順で末尾へ補完する
 * @param diagEntry ダイヤ別エントリオブジェクト
 * @param direction 対象方向
 * @returns 列車エントリ配列
 */
export function extractDiagramTrainEntries(
  diagEntry: Record<string, unknown>,
  direction: DirectionId,
): RawOptDiaDiagramTrainEntry[] {
  const listKey =
    direction === "outbound" ? "outbound_trains" : "inbound_trains";
  const rawList = diagEntry[listKey];
  if (Array.isArray(rawList)) {
    return rawList.filter(isRecord) as RawOptDiaDiagramTrainEntry[];
  }
  if (!isRecord(rawList)) return [];

  const orderKey =
    direction === "outbound" ? "outbound_train_order" : "inbound_train_order";
  const rawOrder = Array.isArray(diagEntry[orderKey])
    ? (diagEntry[orderKey] as unknown[])
        .map((v) => asTrimmedString(v))
        .filter((id) => id.length > 0)
    : [];

  const ordered: RawOptDiaDiagramTrainEntry[] = [];
  const seen = new Set<string>();
  const appendEntry = (key: string): void => {
    if (seen.has(key) || !isRecord(rawList[key])) return;
    seen.add(key);
    const entry = rawList[key] as Record<string, unknown>;
    ordered.push(
      asTrimmedString(entry.train_id)
        ? (entry as RawOptDiaDiagramTrainEntry)
        : ({ ...entry, train_id: key } as RawOptDiaDiagramTrainEntry),
    );
  };

  for (const key of rawOrder) appendEntry(key);
  for (const key of Object.keys(rawList)) appendEntry(key);
  return ordered;
}

// --- 内部補助関数 ---

function findStationBoundaryIndex(
  entries: RawOptDiaStationEntry[],
  entryId: string,
  stationId: string,
  fallbackIdx: number,
): number {
  const refs = [entryId, stationId].filter((ref) => ref.length > 0);
  if (refs.length === 0) return fallbackIdx;
  for (const ref of refs) {
    const byEntryId = entries.findIndex(
      (entry) => asTrimmedString(entry.station_entry_id) === ref,
    );
    if (byEntryId >= 0) return byEntryId;
    const byStationId = entries.findIndex(
      (entry) => asTrimmedString(entry.station_id) === ref,
    );
    if (byStationId >= 0) return byStationId;
  }
  return -1;
}

function pushIndexCandidate(
  map: Map<string, number[]>,
  key: string,
  index: number,
): void {
  if (!key) return;
  const list = map.get(key);
  if (list) list.push(index);
  else map.set(key, [index]);
}
