/** ダイヤファイル自動判別取込（.optd / .oud2 / .xlsx / .ods）・営業日パターン選択・次便継続検索サービス */

// --- 外部・標準モジュール import ---

import {
  isOptDiaProjectBytes,
  parseOptDiaProjectBytes,
} from "./optdiaParser.ts";
import type {
  OptDiaRouteOption,
  OptDiaStopMeta,
  ParsedOptDiaProject,
} from "./optdiaParser.ts";
import {
  decodeTimetableBytes,
  isLegacyOuDiaFormat,
  isOuDiaFormat,
  LEGACY_OUDIA_UNSUPPORTED_MESSAGE,
  parseOuDiaText,
} from "./oudiaParser.ts";
// --- 型インポート ---
import type { ParsedOuDiaResult } from "./oudiaParser.ts";
import { parseSpreadsheetTimetableBytes } from "./spreadsheetTimetableParser.ts";
import type { BusTrip, DirectionId, ServicePattern } from "./types.ts";

// --- 定数 ---

/** 1 日の分数 */
const MINUTES_PER_DAY = 24 * 60;

/** 営業日の境界時刻（午前 4 時 = 240 分） */
const SERVICE_DAY_BOUNDARY_MINUTES = 4 * 60;

/** 新規 CSV 読み込み廃止時の非対応エラーメッセージ */
export const LEGACY_CSV_UNSUPPORTED_MESSAGE =
  "CSV 形式の新規読み込みは廃止されました。OptDia（.optd）、OuDiaSecond（.oud2）、Excel（.xlsx）または ODS（.ods）形式を使用してください。";

// --- 型・インターフェース定義 ---

/** 予定時刻との差（遅延・早着）の色調種別 */
export type ScheduleDiffTone =
  "neutral" | "info" | "success" | "warning" | "danger";

/** 予定時刻との差（遅延・早着）の表示情報 */
export interface ScheduleDiffInfo {
  /** 表示ラベル（例: `定刻`, `あと 3 分`, `5 分遅れ`, `--`） */
  label: string;
  /** 状態に応じた色調 */
  tone: ScheduleDiffTone;
  /** 予定時刻との差分（分。遅れが正、早着が負、算出不可は null） */
  diffMinutes: number | null;
}

/** ダイヤファイル取り込み結果（OuDiaSecond / OptDia / Excel / ODS 共通） */
export interface ImportedTimetableData {
  /** 判定された元ファイル形式 */
  format: "oudia" | "optdia_project" | "xlsx" | "ods";
  /** 路線名候補（OuDiaSecond の Rosenmei / OptDia の route_name 等、無い場合は空文字） */
  routeName: string;
  /** 路線カラー候補（OptDia の line_color 等、未指定時は undefined） */
  routeColor?: string;
  /** 環状路線フラグ（OptDia の clockwise_is_inbound、未指定時は undefined） */
  clockwise?: boolean;
  /** 運行事業者名（OptDia の agency_name、未指定時は undefined） */
  agencyName?: string;
  /** 運行事業者 URL（OptDia の agency_url、未指定時は undefined） */
  agencyUrl?: string;
  /** 取り込み対象となった方向（両方向） */
  directions: DirectionId[];
  /** 方向別のマスター停留所名配列 */
  stopNamesByDirection: Partial<Record<DirectionId, string[]>>;
  /** 方向別の停留所付随メタ情報配列（読み仮名・駅番号・座標） */
  stopMetaByDirection?: Partial<Record<DirectionId, OptDiaStopMeta[]>>;
  /** 生成された運行パターン一覧 */
  servicePatterns: ServicePattern[];
  /** パースされた運行便配列 */
  trips: BusTrip[];
}

// --- 内部ヘルパー関数 ---

function inspectOptDiaProject(
  bytes: Uint8Array,
  fileName: string = "",
): ParsedOptDiaProject | null {
  if (!isOptDiaProjectBytes(bytes, fileName)) {
    return null;
  }
  return parseOptDiaProjectBytes(bytes);
}

function toImportedTimetableFromOptDiaRoute(
  route: OptDiaRouteOption,
): ImportedTimetableData {
  return {
    format: "optdia_project",
    routeName: route.routeName,
    routeColor: route.routeColor,
    clockwise: route.clockwise,
    agencyName: route.agencyName,
    agencyUrl: route.agencyUrl,
    directions: ["outbound", "inbound"],
    stopNamesByDirection: {
      outbound: route.outboundStopNames,
      inbound: route.inboundStopNames,
    },
    stopMetaByDirection: {
      outbound: route.outboundStopsMeta,
      inbound: route.inboundStopsMeta,
    },
    servicePatterns: route.servicePatterns,
    trips: route.trips,
  };
}

function parseClockMinutes(raw: string | null | undefined): number | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;

  let hours: number;
  let minutes: number;
  if (trimmed.includes(":")) {
    const parts = trimmed.split(":");
    if (parts.length < 2) return null;
    const hStr = parts[0]!.trim();
    const mStr = parts[1]!.trim();
    if (!/^\d+$/.test(hStr) || !/^\d+$/.test(mStr)) return null;
    hours = Number.parseInt(hStr, 10);
    minutes = Number.parseInt(mStr, 10);
  } else {
    if (!/^\d+$/.test(trimmed)) return null;
    let digits: string;
    if (trimmed.length === 3 || trimmed.length === 4) {
      digits = trimmed;
    } else if (trimmed.length === 5 || trimmed.length === 6) {
      digits = trimmed.slice(0, trimmed.length - 2);
    } else {
      return null;
    }
    const split = digits.length - 2;
    hours = Number.parseInt(digits.slice(0, split), 10);
    minutes = Number.parseInt(digits.slice(split), 10);
  }

  if (hours < 0 || hours > 99 || minutes < 0 || minutes >= 60) {
    return null;
  }
  return (
    (((hours * 60 + minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
    MINUTES_PER_DAY
  );
}

function parseServiceDayMinutes(raw: string | null | undefined): number | null {
  const clock = parseClockMinutes(raw);
  if (clock === null) return null;
  return clock < SERVICE_DAY_BOUNDARY_MINUTES
    ? clock + MINUTES_PER_DAY - SERVICE_DAY_BOUNDARY_MINUTES
    : clock - SERVICE_DAY_BOUNDARY_MINUTES;
}

// --- 公開サービス ---

/** 運行ダイヤ（OptDia `.optd` / OuDiaSecond `.oud2`）の解析・営業日パターン解決・連続次便検索を行うサービス */
function findNextTripByOperationNumber(
  samePatternOthers: BusTrip[],
  currentTrip: BusTrip,
): BusTrip | null {
  const opNum = currentTrip.operationNumber.trim();
  if (!opNum) return null;

  const lastStop = currentTrip.stops[currentTrip.stops.length - 1];
  const currentEndMin = parseServiceDayMinutes(
    lastStop?.arrival ?? lastStop?.departure,
  );
  if (currentEndMin === null) return null;

  let bestTrip: BusTrip | null = null;
  let bestStartMin = Number.POSITIVE_INFINITY;

  for (const candidate of samePatternOthers) {
    if (candidate.operationNumber.trim() !== opNum) continue;
    const firstStop = candidate.stops[0];
    const startMin = parseServiceDayMinutes(
      firstStop?.departure ?? firstStop?.arrival,
    );
    if (startMin === null || startMin < currentEndMin) continue;

    const prefersOppositeDirection =
      startMin === bestStartMin &&
      bestTrip !== null &&
      candidate.direction !== currentTrip.direction &&
      bestTrip.direction === currentTrip.direction;
    if (startMin < bestStartMin || prefersOppositeDirection) {
      bestStartMin = startMin;
      bestTrip = candidate;
    }
  }

  return bestTrip;
}

export const TimetableService = {
  /**
   * バイト列が OptDia プロジェクト形式（`.optd` gzip または未圧縮 JSON）であれば
   * スキーマバージョン検証のうえ全路線候補を返す。他形式の場合は null を返す。
   *
   * @param bytes ファイル生バイト列
   * @param fileName ファイル名（任意）
   */
  inspectOptDiaProject,

  /**
   * OptDia プロジェクト内の選択済み 1 路線を統一取り込みデータへ変換する
   *
   * @param route 選択された路線データ
   */
  toImportedTimetableFromOptDiaRoute,

  /**
   * ダイヤファイル生バイト列（`.optd` / `.oud2`）を自動判別のうえ統一構造へパースする 旧 `.oud` および `.csv`
   * の新規読込は明快な非対応メッセージで拒否する
   *
   * @param bytes ファイルのバイト列
   * @param fileName ファイル名（形式判別に使用）
   * @param options OptDia の対象路線 ID 指定（任意）
   * @returns 統一取り込みデータ
   */
  importTimetableBytes(
    bytes: Uint8Array,
    fileName: string = "",
    options: {
      routeId?: string;
    } = {},
  ): ImportedTimetableData {
    const lowerName = fileName.toLowerCase();
    if (lowerName.endsWith(".csv")) {
      throw new Error(LEGACY_CSV_UNSUPPORTED_MESSAGE);
    }

    const optdia = inspectOptDiaProject(bytes, fileName);
    if (optdia) {
      const selectedRoute =
        (options.routeId
          ? optdia.routes.find((r) => r.routeId === options.routeId)
          : undefined) ?? optdia.routes[0];
      if (!selectedRoute) {
        return {
          format: "optdia_project",
          routeName: "",
          directions: ["outbound", "inbound"],
          stopNamesByDirection: { outbound: [], inbound: [] },
          servicePatterns: [],
          trips: [],
        };
      }
      return toImportedTimetableFromOptDiaRoute(selectedRoute);
    }

    const spreadsheet = parseSpreadsheetTimetableBytes(bytes, fileName);
    if (spreadsheet) {
      return {
        format: spreadsheet.spreadsheetFormat,
        routeName: spreadsheet.routeName,
        directions: spreadsheet.directions,
        stopNamesByDirection: spreadsheet.stopNamesByDirection,
        servicePatterns: spreadsheet.servicePatterns,
        trips: spreadsheet.trips,
      };
    }

    const text = decodeTimetableBytes(bytes);
    if (isLegacyOuDiaFormat(text, fileName)) {
      throw new Error(LEGACY_OUDIA_UNSUPPORTED_MESSAGE);
    }
    if (isOuDiaFormat(text, fileName)) {
      const parsed: ParsedOuDiaResult = parseOuDiaText(text);
      return {
        format: "oudia",
        routeName: parsed.routeName,
        directions: ["outbound", "inbound"],
        stopNamesByDirection: {
          outbound: parsed.outboundStopNames,
          inbound: parsed.inboundStopNames,
        },
        servicePatterns: parsed.servicePatterns,
        trips: parsed.trips,
      };
    }

    throw new Error(
      `未対応のダイヤファイル形式です (${fileName || "名称不明"})。OptDia（.optd）、OuDiaSecond（.oud2）、Excel（.xlsx）または ODS（.ods）形式を使用してください。`,
    );
  },

  /**
   * 営業日ルール（午前4時未満は前日扱い）に基づき、指定日時に自動選択すべき運行パターンIDを返す
   *
   * @param patterns 運行パターン一覧
   * @param now 判定基準日時（省略時は現在時刻）
   * @returns 選択された運行パターンID（パターンが空の場合は空文字）
   */
  resolveAutoServicePatternId(
    patterns: ServicePattern[],
    now: Date = new Date(),
  ): string {
    if (patterns.length === 0) return "";
    const serviceDate = new Date(now);
    if (serviceDate.getHours() < 4) {
      serviceDate.setDate(serviceDate.getDate() - 1);
    }
    const dayOfWeek = serviceDate.getDay();
    const matched = patterns.find((p) => p.autoMatchDays.includes(dayOfWeek));
    return matched?.id ?? patterns[0]!.id;
  },

  /**
   * ダイヤの時刻文字列（`H:MM` / `HH:MM` / `HH:MM:SS` / `HMM` / `HHMM` / `HHMMSS`）を 0
   * 時からの分数（0〜1439）へ変換する。24 時以降の表記は翌日として丸める。
   */
  parseClockMinutes,

  /**
   * 時刻文字列を営業日（午前 4:00 = 0 分、翌日 03:59 = 1439 分）基準の分数へ変換する 深夜 00:00〜03:59 や
   * 24:00〜27:59 の折り返し時刻比較で日付またぎ逆転を防ぐ
   */
  parseServiceDayMinutes,

  /**
   * 終点到達時に同一運行パターン内（逆方向を含む）から次に担当する連続便を自動検索する 優先順位:
   *
   * 1. 現在便に `nextTripNumber`（連続する列車）が明示されている場合、その便番号に合致する便
   * 2. 現在便の `operationNumber`（運用番号）が空でなく、同じ運用番号を持ち、 始発発車時刻が現在便の終着時刻以降で最も早い便
   *
   * @param trips プリセット内の全運行便配列
   * @param currentTrip 現在運行完了した便
   * @returns 該当する次便（見つからない場合は null）
   */
  findNextContinuousTrip(
    trips: BusTrip[],
    currentTrip: BusTrip | null | undefined,
  ): BusTrip | null {
    if (!currentTrip) return null;

    const samePatternOthers = trips.filter(
      (t) =>
        t.patternId === currentTrip.patternId &&
        t.id !== currentTrip.id &&
        t.stops.length > 0,
    );
    if (samePatternOthers.length === 0) return null;

    const explicitNext = currentTrip.nextTripNumber?.trim();
    if (explicitNext) {
      const matched = samePatternOthers.filter(
        (t) => t.tripNumber.trim() === explicitNext,
      );
      if (matched.length > 0) {
        return (
          matched.find((t) => t.direction !== currentTrip.direction) ??
          matched[0]!
        );
      }
    }

    return findNextTripByOperationNumber(samePatternOthers, currentTrip);
  },

  /**
   * 現在時刻と停留所の予定時刻（発車優先、無ければ到着）の差を算出する。 VR
   * オーバーレイ（`vr_overlay_panel.rs`）と同一基準で日付またぎも処理する。
   */
  computeScheduleDiff(
    now: Date,
    arrival: string | null | undefined,
    departure: string | null | undefined,
  ): ScheduleDiffInfo {
    const scheduled =
      parseClockMinutes(departure) ?? parseClockMinutes(arrival);
    if (scheduled === null) {
      return { label: "--", tone: "neutral", diffMinutes: null };
    }

    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    let diff =
      (((nowMinutes - scheduled) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
      MINUTES_PER_DAY;
    if (diff >= MINUTES_PER_DAY / 2) {
      diff -= MINUTES_PER_DAY;
    }

    if (diff === 0) {
      return { label: "定刻", tone: "success", diffMinutes: 0 };
    }
    if (diff < 0) {
      return {
        label: `あと ${-diff} 分`,
        tone: "info",
        diffMinutes: diff,
      };
    }
    if (diff < 5) {
      return {
        label: `${diff} 分遅れ`,
        tone: "warning",
        diffMinutes: diff,
      };
    }
    return {
      label: `${diff} 分遅れ`,
      tone: "danger",
      diffMinutes: diff,
    };
  },
} as const;
