/** OuDia / OuDiaSecond (.oud / .oud2) 形式のダイヤデータ解析パーサー */
import type {
  BusTrip,
  DirectionId,
  ServicePattern,
  StopSchedule,
} from "./types.ts";

/** OuDia / OuDiaSecond パース結果 */
export interface ParsedOuDiaResult {
  /** 路線名（Rosenmei、未設定時は空文字） */
  routeName: string;
  /** 下り方向（outbound）のマスター停留所名配列（進行順） */
  outboundStopNames: string[];
  /** 上り方向（inbound）のマスター停留所名配列（上り進行順＝Eki. の逆順） */
  inboundStopNames: string[];
  /** Dia. ブロックから抽出された運行パターン一覧 */
  servicePatterns: ServicePattern[];
  /** 全ダイヤ・全方向の運行便配列 */
  trips: BusTrip[];
}

/** 階層ブロックの内部表現 */
interface OuDiaBlock {
  name: string;
  props: Map<string, string[]>;
  children: OuDiaBlock[];
}

/**
 * バイト列の文字コードを自動判別してテキストへデコードする
 * UTF-8（BOM あり／なし）を厳密モードで試行し、失敗時は Shift_JIS (CP932) へ自動フォールバックする
 * @param bytes 入力ファイルの生バイト列
 * @returns デコード済みテキスト文字列（先頭 BOM 除去済み）
 */
export function decodeTimetableBytes(bytes: Uint8Array): string {
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return utf8.replace(/^\uFEFF/, "");
  } catch {
    return new TextDecoder("shift_jis").decode(bytes).replace(/^\uFEFF/, "");
  }
}

/**
 * テキストが OuDia (.oud) または OuDiaSecond (.oud2) 形式かどうかを判定する
 * @param text デコード済みテキスト
 * @param fileName ファイル名（任意）
 * @returns OuDia / OuDiaSecond 形式とみなす場合は true
 */
export function isOuDiaFormat(text: string, fileName: string = ""): boolean {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith(".oud") || lowerName.endsWith(".oud2")) {
    return true;
  }
  const head = text.slice(0, 1024);
  return (
    /(?:^|\r?\n)FileType=OuDia/i.test(head) || /(?:^|\r?\n)Rosen\./.test(head)
  );
}

/**
 * OuDia の値文字列のエスケープ（`\n`, `\\`）を復元する
 */
function unescapeOuDiaValue(raw: string): string {
  return raw.replace(/\\n/g, " ").replace(/\\\\/g, "\\").trim();
}

/**
 * OuDia / OuDiaSecond の時刻表記（`HMM` / `HHMM` / `HMMSS` / `HHMMSS` / `H:MM` / `HH:MM`）を
 * `HH:MM` 形式へ正規化する
 * @param raw 元の時刻文字列
 * @returns `HH:MM` 形式（空欄または不正時は null）
 */
export function normalizeOuDiaClock(raw: string): string | null {
  const trimmed = raw.trim();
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
    let hmDigits: string;
    if (trimmed.length === 3 || trimmed.length === 4) {
      hmDigits = trimmed;
    } else if (trimmed.length === 5 || trimmed.length === 6) {
      // 秒付き（HMMSS / HHMMSS）は末尾2桁の秒を省いて HH:MM へ正規化
      hmDigits = trimmed.slice(0, trimmed.length - 2);
    } else {
      return null;
    }
    const split = hmDigits.length - 2;
    hours = Number.parseInt(hmDigits.slice(0, split), 10);
    minutes = Number.parseInt(hmDigits.slice(split), 10);
  }

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    hours < 0 ||
    hours >= 48 ||
    minutes < 0 ||
    minutes >= 60
  ) {
    return null;
  }

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * 運行パターン名（DiaName / 運転日）から初期曜日自動選択ルールを推定する
 * @param patternName パターン名
 * @param totalPatternCount ダイヤ全体のパターン数（単一ダイヤで特段キーワードが無い場合は毎日扱い）
 * @returns 曜日配列 (0=日〜6=土)
 */
export function inferAutoMatchDays(
  patternName: string,
  totalPatternCount: number = 2,
): number[] {
  const normalized = patternName.trim();
  if (!normalized) {
    return totalPatternCount <= 1 ? [0, 1, 2, 3, 4, 5, 6] : [];
  }
  if (/毎日|全日|共通|通年/.test(normalized)) {
    return [0, 1, 2, 3, 4, 5, 6];
  }
  if (/臨時|特発|イベント/.test(normalized)) {
    return [];
  }
  const hasWeekday = /平日/.test(normalized);
  const withoutWeekday = normalized.replace(/平日/g, "");
  const hasHoliday = /土|休|日|祝/.test(withoutWeekday);
  if (hasWeekday && hasHoliday) {
    return [0, 1, 2, 3, 4, 5, 6];
  }
  if (hasHoliday) {
    return [0, 6];
  }
  if (hasWeekday) {
    return [1, 2, 3, 4, 5];
  }
  return totalPatternCount <= 1 ? [0, 1, 2, 3, 4, 5, 6] : [];
}

/**
 * OuDia テキストを `ブロック名.` 〜 `.` の階層ツリーへ解析する
 */
function parseOuDiaTree(text: string): OuDiaBlock {
  const root: OuDiaBlock = {
    name: "ROOT",
    props: new Map(),
    children: [],
  };
  const stack: OuDiaBlock[] = [root];

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line) continue;

    if (line === ".") {
      if (stack.length > 1) {
        stack.pop();
      }
      continue;
    }

    const eqIdx = line.indexOf("=");
    if (eqIdx < 0 && line.endsWith(".")) {
      const blockName = line.slice(0, -1).trim();
      if (!blockName) continue;
      const child: OuDiaBlock = {
        name: blockName,
        props: new Map(),
        children: [],
      };
      stack[stack.length - 1].children.push(child);
      stack.push(child);
      continue;
    }

    if (eqIdx > 0) {
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1);
      const current = stack[stack.length - 1];
      const existing = current.props.get(key);
      if (existing) {
        existing.push(val);
      } else {
        current.props.set(key, [val]);
      }
    }
  }

  return root;
}

/**
 * ブロックから指定キーの最初の値を取得する
 */
function getFirstProp(block: OuDiaBlock, key: string): string {
  return block.props.get(key)?.[0] ?? "";
}

/**
 * Ressya ブロックから運用番号を抽出する（OuDiaSecond の OperationNumber0 等に対応）
 */
function extractOperationNumber(ressya: OuDiaBlock): string {
  const candidates = [
    "OperationNumber0",
    "OperationNumber",
    "OperationNumber1",
    "Unyoubangou",
  ];
  for (const key of candidates) {
    const val = getFirstProp(ressya, key).trim();
    if (val) {
      return val.replace(/^"+|"+$/g, "").trim();
    }
  }
  for (const [key, values] of ressya.props.entries()) {
    if (key.startsWith("OperationNumber")) {
      const val = (values[0] ?? "")
        .trim()
        .replace(/^"+|"+$/g, "")
        .trim();
      if (val) return val;
    }
  }
  return "";
}

/**
 * `EkiJikoku` のカンマ区切り文字列から停車リストを抽出する
 * - 駅扱い `"1"`（停車）のみを採用し、空欄・`"2"`（通過）・`"3"`（経由なし）等を除外
 * - `stopNames` は既に進行順（下りは Eki. 順、上りは Eki. の逆順）で渡されるため、
 *   配列インデックス `i` がそのまま当該方向の `masterIndex` となる
 */
function parseEkiJikoku(
  ekiJikokuRaw: string,
  stopNames: string[],
): StopSchedule[] {
  if (!ekiJikokuRaw.trim() || stopNames.length === 0) {
    return [];
  }

  const tokens = ekiJikokuRaw.split(",");
  const stops: StopSchedule[] = [];

  for (let i = 0; i < tokens.length && i < stopNames.length; i++) {
    const token = tokens[i].trim();
    if (!token) continue;

    const semiIdx = token.indexOf(";");
    const handling = semiIdx >= 0 ? token.slice(0, semiIdx).trim() : token;
    // 駅扱い "1"（停車）のみを採用（"" / "2"=通過 / "3"=経由なし 等は非停車）
    if (handling !== "1") continue;

    const timePart = semiIdx >= 0 ? token.slice(semiIdx + 1).trim() : "";
    let arrival: string | null = null;
    let departure: string | null = null;

    if (timePart) {
      const slashIdx = timePart.indexOf("/");
      if (slashIdx >= 0) {
        arrival = normalizeOuDiaClock(timePart.slice(0, slashIdx));
        departure = normalizeOuDiaClock(timePart.slice(slashIdx + 1));
      } else {
        // '/' が無い単一時刻（OuDia 標準は発時刻、終着駅のみ着時刻として補完可能）
        departure = normalizeOuDiaClock(timePart);
      }
    }

    stops.push({
      name: stopNames[i],
      arrival,
      departure,
      masterIndex: i,
    });
  }

  return stops;
}

/**
 * `Kudari.` または `Nobori.` ブロック配下の `Ressya.` 群を BusTrip 配列へ変換する
 */
function parseDirectionRessyas(
  dirBlock: OuDiaBlock,
  direction: DirectionId,
  patternId: string,
  stopNames: string[],
): BusTrip[] {
  const trips: BusTrip[] = [];
  let seq = 0;

  for (const child of dirBlock.children) {
    if (child.name !== "Ressya") continue;

    const ekiJikoku = getFirstProp(child, "EkiJikoku");
    const stops = parseEkiJikoku(ekiJikoku, stopNames);
    if (stops.length === 0) continue;

    seq += 1;
    const rawTripNo = unescapeOuDiaValue(getFirstProp(child, "Ressyabangou"));
    const tripNumber =
      rawTripNo || `${direction === "outbound" ? "D" : "U"}${seq}`;
    const operationNumber = extractOperationNumber(child);
    const explicitDestination = unescapeOuDiaValue(
      getFirstProp(child, "Ikisaki") || getFirstProp(child, "Destination"),
    );
    const destination =
      explicitDestination || stops[stops.length - 1]?.name || "";
    const remarks = unescapeOuDiaValue(getFirstProp(child, "Bikou"));
    const nextTripNumber =
      unescapeOuDiaValue(
        getFirstProp(child, "NextRessyabangou") ||
          getFirstProp(child, "NextTripNumber"),
      ) || undefined;

    trips.push({
      id: `${patternId}_${direction}_${seq}`,
      patternId,
      direction,
      tripNumber,
      operationNumber,
      destination,
      nextTripNumber,
      remarks: remarks || undefined,
      stops,
    });
  }

  return trips;
}

/**
 * OuDia (`.oud`) / OuDiaSecond (`.oud2`) テキストを解析し、v2 ダイヤ構造へ変換する
 * @param text デコード済み OuDia / OuDiaSecond テキスト
 * @returns 路線名・上下マスター停留所・運行パターン・全運行便
 */
export function parseOuDiaText(text: string): ParsedOuDiaResult {
  const tree = parseOuDiaTree(text.replace(/^\uFEFF/, ""));
  const rosen = tree.children.find((c) => c.name === "Rosen");
  if (!rosen) {
    return {
      routeName: "",
      outboundStopNames: [],
      inboundStopNames: [],
      servicePatterns: [],
      trips: [],
    };
  }

  const routeName = unescapeOuDiaValue(getFirstProp(rosen, "Rosenmei"));

  // Eki. ブロック群が下り（outbound）の進行順マスター停留所配列
  const outboundStopNames = rosen.children
    .filter((c) => c.name === "Eki")
    .map((eki) => unescapeOuDiaValue(getFirstProp(eki, "Ekimei")))
    .filter((name) => name.length > 0);

  // 上り（inbound）の EkiJikoku は上り進行順（＝ Eki. 配列の逆順）で並ぶため反転して対応付ける
  const inboundStopNames = [...outboundStopNames].reverse();

  const diaBlocks = rosen.children.filter((c) => c.name === "Dia");
  const servicePatterns: ServicePattern[] = [];
  const trips: BusTrip[] = [];

  diaBlocks.forEach((dia, idx) => {
    const rawName = unescapeOuDiaValue(getFirstProp(dia, "DiaName"));
    const name = rawName || `ダイヤ ${idx + 1}`;
    const patternId = `dia_${idx + 1}`;

    servicePatterns.push({
      id: patternId,
      name,
      autoMatchDays: inferAutoMatchDays(name, diaBlocks.length),
    });

    const kudari = dia.children.find((c) => c.name === "Kudari");
    if (kudari) {
      trips.push(
        ...parseDirectionRessyas(
          kudari,
          "outbound",
          patternId,
          outboundStopNames,
        ),
      );
    }

    const nobori = dia.children.find((c) => c.name === "Nobori");
    if (nobori) {
      trips.push(
        ...parseDirectionRessyas(
          nobori,
          "inbound",
          patternId,
          inboundStopNames,
        ),
      );
    }
  });

  return {
    routeName,
    outboundStopNames,
    inboundStopNames,
    servicePatterns,
    trips,
  };
}

/**
 * OuDia (`.oud`) / OuDiaSecond (`.oud2`) バイト列を文字コード自動判別して解析する
 * @param bytes ファイル生バイト列（UTF-8 / Shift_JIS 両対応）
 * @returns 解析結果
 */
export function parseOuDiaBytes(bytes: Uint8Array): ParsedOuDiaResult {
  const text = decodeTimetableBytes(bytes);
  return parseOuDiaText(text);
}
