/** ダイヤファイル自動判別取込・営業日パターン選択・次便継続検索サービス */
import {
  isOptDiaProjectBytes,
  parseOptDiaProjectBytes,
} from "./optdiaParser.ts";
import type {
  OptDiaRouteOption,
  ParsedOptDiaProject,
} from "./optdiaParser.ts";
import {
  decodeTimetableBytes,
  inferAutoMatchDays,
  isOuDiaFormat,
  normalizeOuDiaClock,
  parseOuDiaText,
} from "./oudiaParser.ts";
import type { ParsedOuDiaResult } from "./oudiaParser.ts";
import type {
  BusTrip,
  DirectionId,
  ServicePattern,
  StopSchedule,
} from "./types.ts";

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

/** ダイヤファイル取り込み結果（OuDia / OuDiaSecond / OptDia プロジェクト / OptDia CSV 共通） */
export interface ImportedTimetableData {
  /** 判定された元ファイル形式 */
  format: "oudia" | "optdia_project" | "optdia_csv";
  /** 路線名候補（OuDia の Rosenmei / OptDia の route_name 等、無い場合は空文字） */
  routeName: string;
  /** 路線カラー候補（OptDia の line_color 等、未指定時は undefined） */
  routeColor?: string;
  /** 取り込み対象となった方向（OuDia / OptDia プロジェクトは両方向、CSV は指定単一方向） */
  directions: DirectionId[];
  /** 方向別のマスター停留所名配列 */
  stopNamesByDirection: Partial<Record<DirectionId, string[]>>;
  /** 生成された運行パターン一覧 */
  servicePatterns: ServicePattern[];
  /** パースされた運行便配列 */
  trips: BusTrip[];
}

/** 1 日の分数 */
const MINUTES_PER_DAY = 24 * 60;

/** 営業日の境界時刻（午前 4 時 = 240 分） */
const SERVICE_DAY_BOUNDARY_MINUTES = 4 * 60;

/** OptDia CSVのヘッダーメタ情報行キー一覧 */
const META_KEYS = [
  "列車番号",
  "運転日",
  "運用番号",
  "両数",
  "種別・愛称",
  "号数",
  "行き先",
];

/** OptDia CSVのフッター行キー一覧 */
const FOOTER_KEYS = ["連続する列車", "備考"];

/** OptDia / OuDia CSV で非停車・通過・非経由を示すトークン一覧 */
const NON_STOPPING_TOKENS = new Set([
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

/**
 * 運行ダイヤ（OuDia / OuDiaSecond / OptDia CSV）の解析・営業日パターン解決・連続次便検索を行うサービスクラス
 */
export class TimetableService {
  /**
   * セル文字列が非停車（空欄・通過記号・経由なし記号等）かどうかを判定する
   * @param raw セルの生文字列
   * @returns 非停車として扱う場合は true
   */
  static isNonStoppingToken(raw: string): boolean {
    const trimmed = raw.trim();
    if (!trimmed) return true;
    const compact = trimmed.replace(/[\s\u3000]+/g, "");
    return !compact || NON_STOPPING_TOKENS.has(compact);
  }

  /**
   * OptDia 形式の CSV テキストを指定方向・運行パターン付き v2 ダイヤ構造へパースする
   * @param csvText OptDia 形式の CSV テキスト
   * @param direction インポート対象方向（既定: "outbound"）
   * @param existingPatterns 既存の運行パターン一覧（同名パターンを再利用）
   * @returns 停留所名一覧・更新後運行パターン一覧・便データ配列
   */
  static importOptDiaCsv(
    csvText: string,
    direction: DirectionId = "outbound",
    existingPatterns: ServicePattern[] = [],
  ): {
    stopNames: string[];
    servicePatterns: ServicePattern[];
    trips: BusTrip[];
  } {
    if (!csvText.trim()) {
      return {
        stopNames: [],
        servicePatterns: existingPatterns.map((p) => ({
          ...p,
          autoMatchDays: [...p.autoMatchDays],
        })),
        trips: [],
      };
    }

    const lines = csvText
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(","));

    const metaMap = new Map<string, string[]>();
    const footerMap = new Map<string, string[]>();
    const stopRows: {
      name: string;
      type: string;
      times: string[];
      masterIndex: number;
    }[] = [];
    const stopNames: string[] = [];
    let lastMasterStopName: string | null = null;
    let currentMasterIndex = -1;

    for (const cols of lines) {
      const key = cols[0]?.replace(/^\uFEFF/, "").trim();
      const type = cols[1]?.trim() || "";
      const values = cols.slice(2);

      if (!key) continue;

      if (META_KEYS.includes(key)) {
        metaMap.set(key, values);
      } else if (FOOTER_KEYS.includes(key)) {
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

    const trainNumbers = metaMap.get("列車番号") || [];
    const operationDays = metaMap.get("運転日") || [];
    const operationNumbers = metaMap.get("運用番号") || [];
    const destinations = metaMap.get("行き先") || [];
    const nextTrainNumbers = footerMap.get("連続する列車") || [];
    const remarksList = footerMap.get("備考") || [];

    // 運転日文字列を収集して ServicePattern を解決・生成
    const patterns: ServicePattern[] = existingPatterns.map((p) => ({
      ...p,
      autoMatchDays: [...p.autoMatchDays],
    }));

    const dayNames = new Set<string>();
    for (let colIdx = 0; colIdx < trainNumbers.length; colIdx++) {
      if (!trainNumbers[colIdx]?.trim()) continue;
      const dayLabel = operationDays[colIdx]?.trim() || "毎日";
      dayNames.add(dayLabel);
    }

    const patternIdByName = new Map<string, string>();
    for (const p of patterns) {
      patternIdByName.set(p.name, p.id);
    }

    let nextPatSeq = patterns.length + 1;
    for (const dayName of dayNames) {
      if (patternIdByName.has(dayName)) continue;
      const newId = `pat_${nextPatSeq++}`;
      patterns.push({
        id: newId,
        name: dayName,
        autoMatchDays: inferAutoMatchDays(dayName, dayNames.size),
      });
      patternIdByName.set(dayName, newId);
    }

    const trips: BusTrip[] = [];
    for (let colIdx = 0; colIdx < trainNumbers.length; colIdx++) {
      const tripNumber = trainNumbers[colIdx]?.trim() || "";
      if (!tripNumber) continue;

      const stops: StopSchedule[] = [];
      for (const row of stopRows) {
        const rawTime = row.times[colIdx]?.trim() || "";
        if (TimetableService.isNonStoppingToken(rawTime)) continue;
        const time = normalizeOuDiaClock(rawTime) ?? rawTime;

        const prevStop = stops[stops.length - 1];
        if (
          prevStop &&
          prevStop.masterIndex === row.masterIndex &&
          prevStop.name === row.name &&
          row.type === "発" &&
          !prevStop.departure
        ) {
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

      if (stops.length === 0) continue;

      const dayLabel = operationDays[colIdx]?.trim() || "毎日";
      const patternId =
        patternIdByName.get(dayLabel) ?? patterns[0]?.id ?? "pat_1";
      const explicitDest = destinations[colIdx]?.trim() || "";
      const destination = explicitDest || stops[stops.length - 1]?.name || "";
      const nextTripNumber = nextTrainNumbers[colIdx]?.trim() || undefined;
      const remarks = remarksList[colIdx]?.trim() || undefined;

      trips.push({
        id: `${patternId}_${direction}_${colIdx + 1}`,
        patternId,
        direction,
        tripNumber,
        operationNumber: operationNumbers[colIdx]?.trim() || "",
        destination,
        nextTripNumber,
        remarks,
        stops,
      });
    }

    return {
      stopNames,
      servicePatterns: patterns,
      trips,
    };
  }

  /**
   * バイト列が OptDia プロジェクト形式（`.optd` gzip または未圧縮 JSON）であれば
   * スキーマバージョン検証のうえ全路線候補を返す。他形式の場合は null を返す。
   */
  static inspectOptDiaProject(
    bytes: Uint8Array,
    fileName: string = "",
  ): ParsedOptDiaProject | null {
    if (!isOptDiaProjectBytes(bytes, fileName)) {
      return null;
    }
    return parseOptDiaProjectBytes(bytes);
  }

  /**
   * OptDia プロジェクト内の選択済み 1 路線を統一取り込みデータへ変換する
   */
  static toImportedTimetableFromOptDiaRoute(
    route: OptDiaRouteOption,
  ): ImportedTimetableData {
    return {
      format: "optdia_project",
      routeName: route.routeName,
      routeColor: route.routeColor,
      directions: ["outbound", "inbound"],
      stopNamesByDirection: {
        outbound: route.outboundStopNames,
        inbound: route.inboundStopNames,
      },
      servicePatterns: route.servicePatterns,
      trips: route.trips,
    };
  }

  /**
   * 任意形式のダイヤファイル生バイト列（`.optd` / `.oud` / `.oud2` / OptDia `.csv`）を
   * 自動判別のうえ統一構造へパースする
   * @param bytes ファイルのバイト列
   * @param fileName ファイル名（形式判別に使用）
   * @param options CSV 取り込み時の対象方向・既存パターン、OptDia の対象路線 ID
   * @returns 統一取り込みデータ
   */
  static importTimetableBytes(
    bytes: Uint8Array,
    fileName: string = "",
    options: {
      targetDirection?: DirectionId;
      existingPatterns?: ServicePattern[];
      routeId?: string;
    } = {},
  ): ImportedTimetableData {
    const optdia = TimetableService.inspectOptDiaProject(bytes, fileName);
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
      return TimetableService.toImportedTimetableFromOptDiaRoute(selectedRoute);
    }

    const text = decodeTimetableBytes(bytes);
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

    const direction = options.targetDirection ?? "outbound";
    const parsedCsv = TimetableService.importOptDiaCsv(
      text,
      direction,
      options.existingPatterns ?? [],
    );
    return {
      format: "optdia_csv",
      routeName: "",
      directions: [direction],
      stopNamesByDirection: {
        [direction]: parsedCsv.stopNames,
      },
      servicePatterns: parsedCsv.servicePatterns,
      trips: parsedCsv.trips,
    };
  }

  /**
   * CSVテキストから路線全体のマスター停留所名リスト（連続重複除外）を抽出する
   * @param csvText OptDia形式のCSVテキスト
   * @returns 停留所名の配列（出現順）
   */
  static extractMasterStops(csvText: string): string[] {
    if (!csvText.trim()) return [];

    const lines = csvText
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(","));

    const stopNames: string[] = [];

    for (const cols of lines) {
      const key = cols[0]?.replace(/^\uFEFF/, "").trim();
      if (!key || META_KEYS.includes(key) || FOOTER_KEYS.includes(key)) {
        continue;
      }

      const lastStop = stopNames[stopNames.length - 1];
      if (lastStop !== key) {
        stopNames.push(key);
      }
    }

    return stopNames;
  }

  /**
   * 営業日ルール（午前4時未満は前日扱い）に基づき、指定日時に自動選択すべき運行パターンIDを返す
   * @param patterns 運行パターン一覧
   * @param now 判定基準日時（省略時は現在時刻）
   * @returns 選択された運行パターンID（パターンが空の場合は空文字）
   */
  static resolveAutoServicePatternId(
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
    return matched?.id ?? patterns[0].id;
  }

  /**
   * ダイヤの時刻文字列（`H:MM` / `HH:MM` / `HH:MM:SS` / `HMM` / `HHMM` / `HHMMSS`）を
   * 0 時からの分数（0〜1439）へ変換する。24 時以降の表記は翌日として丸める。
   */
  static parseClockMinutes(raw: string | null | undefined): number | null {
    const trimmed = raw?.trim() ?? "";
    if (!trimmed) return null;

    let hours: number;
    let minutes: number;
    if (trimmed.includes(":")) {
      const parts = trimmed.split(":");
      if (parts.length < 2) return null;
      const hStr = parts[0].trim();
      const mStr = parts[1].trim();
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

    if (hours < 0 || hours >= 48 || minutes < 0 || minutes >= 60) {
      return null;
    }
    return (
      (((hours * 60 + minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
      MINUTES_PER_DAY
    );
  }

  /**
   * 時刻文字列を営業日（午前 4:00 = 0 分、翌日 03:59 = 1439 分）基準の分数へ変換する
   * 深夜 00:00〜03:59 や 24:00〜27:59 の折り返し時刻比較で日付またぎ逆転を防ぐ
   */
  static parseServiceDayMinutes(raw: string | null | undefined): number | null {
    const clock = TimetableService.parseClockMinutes(raw);
    if (clock === null) return null;
    return clock < SERVICE_DAY_BOUNDARY_MINUTES
      ? clock + MINUTES_PER_DAY - SERVICE_DAY_BOUNDARY_MINUTES
      : clock - SERVICE_DAY_BOUNDARY_MINUTES;
  }

  /**
   * 終点到達時に同一運行パターン内（逆方向を含む）から次に担当する連続便を自動検索する
   * 優先順位:
   * 1. 現在便に `nextTripNumber`（連続する列車）が明示されている場合、その便番号に合致する便
   * 2. 現在便の `operationNumber`（運用番号）が空でなく、同じ運用番号を持ち、
   *    始発発車時刻が現在便の終着時刻以降で最も早い便
   * @param trips プリセット内の全運行便配列
   * @param currentTrip 現在運行完了した便
   * @returns 該当する次便（見つからない場合は null）
   */
  static findNextContinuousTrip(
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

    // 1. nextTripNumber（連続する列車）の明示指定を最優先
    const explicitNext = currentTrip.nextTripNumber?.trim();
    if (explicitNext) {
      const matched = samePatternOthers.filter(
        (t) => t.tripNumber.trim() === explicitNext,
      );
      if (matched.length > 0) {
        // 逆方向折り返し便があれば優先
        return (
          matched.find((t) => t.direction !== currentTrip.direction) ??
          matched[0]
        );
      }
    }

    // 2. 運用番号一致 かつ 始発時刻 >= 現在便終着時刻 の中で最も早い便
    const opNum = currentTrip.operationNumber.trim();
    if (!opNum) return null;

    const lastStop = currentTrip.stops[currentTrip.stops.length - 1];
    const currentEndMin = TimetableService.parseServiceDayMinutes(
      lastStop?.arrival ?? lastStop?.departure,
    );
    if (currentEndMin === null) return null;

    let bestTrip: BusTrip | null = null;
    let bestStartMin = Number.POSITIVE_INFINITY;

    for (const candidate of samePatternOthers) {
      if (candidate.operationNumber.trim() !== opNum) continue;
      const firstStop = candidate.stops[0];
      const startMin = TimetableService.parseServiceDayMinutes(
        firstStop?.departure ?? firstStop?.arrival,
      );
      if (startMin === null || startMin < currentEndMin) continue;

      if (
        startMin < bestStartMin ||
        (startMin === bestStartMin &&
          bestTrip &&
          candidate.direction !== currentTrip.direction &&
          bestTrip.direction === currentTrip.direction)
      ) {
        bestStartMin = startMin;
        bestTrip = candidate;
      }
    }

    return bestTrip;
  }

  /**
   * 現在時刻と停留所の予定時刻（発車優先、無ければ到着）の差を算出する。
   * VR オーバーレイ（`vr_overlay.rs`）と同一基準で日付またぎも処理する。
   */
  static computeScheduleDiff(
    now: Date,
    arrival: string | null | undefined,
    departure: string | null | undefined,
  ): ScheduleDiffInfo {
    const scheduled =
      TimetableService.parseClockMinutes(departure) ??
      TimetableService.parseClockMinutes(arrival);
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
  }
}
