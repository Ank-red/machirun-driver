import type { BusTrip, StopSchedule } from "./types";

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

/** 1 日の分数 */
const MINUTES_PER_DAY = 24 * 60;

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
 * 運行ダイヤ(OptDia形式CSV)の解析および当日運行便の抽出を行うサービスクラス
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
   * OptDia形式のCSV文字列をパースし、便ごとの運行ダイヤ配列を返す
   * @param csvText OptDia形式のCSVテキスト
   * @returns パースされた便データの配列
   */
  static parseOptDiaCsv(csvText: string): BusTrip[] {
    if (!csvText.trim()) return [];

    const lines = csvText
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(","));

    const rowMap = new Map<string, string[]>();
    const stopRows: {
      name: string;
      type: string;
      times: string[];
      masterIndex: number;
    }[] = [];
    let lastMasterStopName: string | null = null;
    let currentMasterIndex = -1;

    for (const cols of lines) {
      const key = cols[0]?.replace(/^\uFEFF/, "").trim();
      const type = cols[1]?.trim() || "";
      const values = cols.slice(2);

      if (!key || FOOTER_KEYS.includes(key)) continue;

      if (META_KEYS.includes(key)) {
        rowMap.set(key, values);
      } else {
        if (lastMasterStopName !== key) {
          currentMasterIndex += 1;
          lastMasterStopName = key;
        }
        stopRows.push({
          name: key,
          type,
          times: values,
          masterIndex: currentMasterIndex,
        });
      }
    }

    const trainNumbers = rowMap.get("列車番号") || [];
    const operationDays = rowMap.get("運転日") || [];
    const operationNumbers = rowMap.get("運用番号") || [];
    const destinations = rowMap.get("行き先") || [];

    return trainNumbers
      .map((trainNum, colIdx) => {
        const stops: StopSchedule[] = [];

        for (const row of stopRows) {
          const time = row.times[colIdx]?.trim() || "";
          if (TimetableService.isNonStoppingToken(time)) continue;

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

        return {
          trainNumber: trainNum.trim(),
          operationDay: operationDays[colIdx]?.trim() || "",
          operationNumber: operationNumbers[colIdx]?.trim() || "",
          destination: destinations[colIdx]?.trim() || "",
          stops,
        };
      })
      .filter((trip) => trip.trainNumber && trip.stops.length > 0);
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
   * 便番号（百の位）の規則に基づき、指定日時に運行する便のみを抽出する
   * - 午前4時未満は前日営業日として扱う
   * - 300/400番台: 当日が土休日の場合のみ運行
   * - 500/600番台: 翌日が土休日の場合のみ運行
   * - その他(100/200番台等): 毎日運行
   * @param trips 全便データの配列
   * @param now 判定基準日時（省略時は現在時刻）
   * @returns 当日運行する便データの配列
   */
  static getTodayTrips(trips: BusTrip[], now: Date = new Date()): BusTrip[] {
    const serviceDate = new Date(now);
    if (serviceDate.getHours() < 4) {
      serviceDate.setDate(serviceDate.getDate() - 1);
    }

    const nextDate = new Date(serviceDate);
    nextDate.setDate(serviceDate.getDate() + 1);

    const isTodayHoliday =
      serviceDate.getDay() === 0 || serviceDate.getDay() === 6;
    const isTomorrowHoliday =
      nextDate.getDay() === 0 || nextDate.getDay() === 6;

    return trips.filter((trip) => {
      const num = Number(trip.trainNumber);
      const hundreds = Math.floor(num / 100);

      if (hundreds === 3 || hundreds === 4) return isTodayHoliday;
      if (hundreds === 5 || hundreds === 6) return isTomorrowHoliday;
      return true;
    });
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
