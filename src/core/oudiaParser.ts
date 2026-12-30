/** OuDiaSecond (.oud2 / 1.18) 形式のダイヤデータ解析パーサー */

// --- 型インポート ---

import type {
  BusTrip,
  DirectionId,
  ServicePattern,
  StopSchedule,
} from "./types.ts";

// --- 定数 ---

/** 受理する FileType 接頭辞（OuDiaSecond 系のみ） */
const SUPPORTED_OUDIA_SECOND_PREFIX = "OuDiaSecond.";

/** KitenJikoku 未指定時の既定起点時刻（HH:MM 形式） */
const DEFAULT_KITEN_JIKOKU = "04:00";

/** 旧 OuDia（.oud）形式が指定された際の非対応エラーメッセージ */
export const LEGACY_OUDIA_UNSUPPORTED_MESSAGE =
  "旧 OuDia（.oud）形式は新規読み込みに対応していません。OuDiaSecond（.oud2 / UTF-8）形式で保存し直してから読み込んでください。";

/** 1 日の分数 */
const MINUTES_PER_DAY = 24 * 60;

/** 備考（Bikou / note）内の明示行き先表記パターン */
const DESTINATION_REMARK_PATTERN = /行先表記[:：]([^\r\n\\;,/]+)/;

/** 明示運用番号キーの厳密パターン（Operation0B / Operation19A 等の前後作業キーを除外） */
const EXPLICIT_OPERATION_NUMBER_KEY_PATTERN = /^OperationNumber\d*$/;

// --- 型・インターフェース定義 ---

/** 駅ごとの路線外発着ターミナル情報 */
interface ParsedEkiInfo {
  /** 駅名（Ekimei） */
  name: string;
  /** 配下 OuterTerminal. ブロックの駅名配列（出現順インデックス） */
  outerTerminals: string[];
}

/** 階層ブロックの内部表現 */
interface OuDiaBlock {
  name: string;
  props: Map<string, string[]>;
  children: OuDiaBlock[];
}

/** OuDiaSecond パース結果 */
export interface ParsedOuDiaResult {
  /** FileType から抽出したバージョン文字列（例: "1.18"） */
  fileTypeVersion?: string;
  /** KitenJikoku を HH:MM へ正規化した営業日起点時刻（例: "04:00"） */
  kitenJikoku?: string;
  /** 路線名（Rosenmei、未設定時は空文字） */
  routeName: string;
  /** 列車種別ごとの表示色マップ（種別インデックス文字列 -> #rrggbb） */
  trainTypeColors?: Record<string, string>;
  /** 下り方向（outbound）のマスター停留所名配列（進行順） */
  outboundStopNames: string[];
  /** 上り方向（inbound）のマスター停留所名配列（上り進行順＝Eki. の逆順） */
  inboundStopNames: string[];
  /** Dia. ブロックから抽出された運行パターン一覧 */
  servicePatterns: ServicePattern[];
  /** 全ダイヤ・全方向の運行便配列 */
  trips: BusTrip[];
}

// --- 公開関数 ---

/**
 * OuDiaSecond (.oud2) バイト列を UTF-8（BOM あり／なし）で厳密デコードする UTF-8 として不正な場合に限り旧
 * Shift_JIS `.oud` ヘッダを確認し、明快な非対応メッセージで拒否する
 *
 * @param bytes 入力ファイルの生バイト列
 * @returns BOM を除去した UTF-8 テキスト
 * @throws 旧 OuDia 形式または UTF-8 以外のバイト列である場合
 */
export function decodeTimetableBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true })
      .decode(bytes)
      .replace(/^\uFEFF/, "");
  } catch {
    try {
      const sjisHead = new TextDecoder("shift_jis")
        .decode(bytes.subarray(0, Math.min(bytes.length, 1024)))
        .replace(/^\uFEFF/, "");
      if (isLegacyOuDiaHeader(sjisHead)) {
        throw new Error(LEGACY_OUDIA_UNSUPPORTED_MESSAGE);
      }
    } catch (innerErr) {
      if (
        innerErr instanceof Error &&
        innerErr.message === LEGACY_OUDIA_UNSUPPORTED_MESSAGE
      ) {
        throw innerErr;
      }
    }
    throw new Error(
      "ダイヤファイルは UTF-8（BOM あり／なし）の OuDiaSecond（.oud2）または OptDia（.optd）形式のみ読み込めます。",
    );
  }
}

/**
 * テキストまたはファイル名が旧 OuDia（.oud）形式かどうかを判定する
 *
 * @param text デコード済みテキスト
 * @param fileName ファイル名（任意）
 */
export function isLegacyOuDiaFormat(
  text: string,
  fileName: string = "",
): boolean {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith(".oud") && !lowerName.endsWith(".oud2")) {
    return true;
  }
  return isLegacyOuDiaHeader(text.slice(0, 1024));
}

/**
 * テキストまたはファイル名が OuDiaSecond（.oud2）形式かどうかを判定する
 *
 * @param text デコード済みテキスト
 * @param fileName ファイル名（任意）
 */
export function isOuDiaFormat(text: string, fileName: string = ""): boolean {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith(".oud2")) {
    return true;
  }
  const head = text.replace(/^\uFEFF/, "").slice(0, 1024);
  return /(?:^|\r?\n)FileType=OuDiaSecond\./i.test(head);
}

/**
 * Win32 COLORREF 文字列（`00BBGGRR` または `BBGGRR`）を `#rrggbb` 形式へ変換する
 *
 * @param raw Win32 色文字列
 * @returns 小文字 6 桁 HEX 色文字列（不正値は undefined）
 */
export function convertWin32ColorToHex(raw: string): string | undefined {
  const cleaned = raw.trim().replace(/^0x/i, "");
  let bbggrr: string;
  if (/^[0-9a-fA-F]{8}$/.test(cleaned)) {
    bbggrr = cleaned.slice(2);
  } else if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    bbggrr = cleaned;
  } else {
    return undefined;
  }
  const b = bbggrr.slice(0, 2);
  const g = bbggrr.slice(2, 4);
  const r = bbggrr.slice(4, 6);
  return `#${r}${g}${b}`.toLowerCase();
}

/**
 * 備考（Bikou / note）文字列から `行先表記:<名称>` の明示行き先を抽出する
 *
 * @param remarks 備考文字列
 * @returns 抽出した行き先表示名（該当なしは空文字）
 */
export function extractDestinationFromRemarks(remarks: string): string {
  if (!remarks) return "";
  const match = DESTINATION_REMARK_PATTERN.exec(remarks);
  return match?.[1]?.trim() ?? "";
}

/**
 * OuDiaSecond の時刻表記（`HMM` / `HHMM` / `HMMSS` / `HHMMSS` / `H:MM` / `HH:MM`）を
 * `HH:MM` 形式へ正規化する
 *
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
    const hStr = parts[0]!.trim();
    const mStr = parts[1]!.trim();
    if (!/^\d+$/.test(hStr) || !/^\d+$/.test(mStr)) return null;
    hours = Number.parseInt(hStr, 10);
    minutes = Number.parseInt(mStr, 10);
  } else {
    if (!/^\d+$/.test(trimmed)) return null;
    let hmDigits: string;
    if (trimmed.length === 3 || trimmed.length === 4) {
      hmDigits = trimmed;
    } else if (trimmed.length === 5 || trimmed.length === 6) {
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
    hours > 99 ||
    minutes < 0 ||
    minutes >= 60
  ) {
    return null;
  }

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * 運行パターン名（DiaName / 運転日）から初期曜日自動選択ルールを推定する
 *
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
 * OuDiaSecond（`.oud2`）テキストを検証・解析し、v2 ダイヤ構造へ変換する
 *
 * @param text デコード済み OuDiaSecond テキスト（BOM あり／なし）
 * @returns 路線名・上下マスター停留所・運行パターン・全運行便
 * @throws 旧 OuDia 形式・非対応 FileType・EkiJikoku 駅数不一致の場合
 */
export function parseOuDiaText(text: string): ParsedOuDiaResult {
  const cleanText = text.replace(/^\uFEFF/, "");
  const fileTypeVersion = validateOuDiaSecondHeader(cleanText);

  const tree = parseOuDiaTree(cleanText);
  const rosen = tree.children.find((c) => c.name === "Rosen");
  if (!rosen) {
    return {
      fileTypeVersion,
      kitenJikoku: DEFAULT_KITEN_JIKOKU,
      routeName: "",
      outboundStopNames: [],
      inboundStopNames: [],
      servicePatterns: [],
      trips: [],
    };
  }

  const routeName = unescapeOuDiaValue(getFirstProp(rosen, "Rosenmei"));
  const rawKiten = getFirstProp(rosen, "KitenJikoku");
  const kitenJikoku = normalizeOuDiaClock(rawKiten) ?? DEFAULT_KITEN_JIKOKU;
  const kitenMinutes = parseClockToMinutes(kitenJikoku) ?? 240;

  // Ressyasyubetsu. のみから種別表示色を抽出（DispProp. 等と混同しない）
  const trainTypeColors = extractTrainTypeColors(rosen);

  // Eki. ブロック群（下り進行順）を抽出し、各駅の OuterTerminal. を階層分離して収集
  const outboundEkis: ParsedEkiInfo[] = rosen.children
    .filter((c) => c.name === "Eki")
    .map((ekiBlock) => ({
      name: unescapeOuDiaValue(getFirstProp(ekiBlock, "Ekimei")),
      outerTerminals: ekiBlock.children
        .filter((child) => child.name === "OuterTerminal")
        .map((outer) =>
          unescapeOuDiaValue(getFirstProp(outer, "OuterTerminalEkimei")),
        ),
    }));

  const inboundEkis = [...outboundEkis].reverse();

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
        ...parseDirectionRessyas({
          dirBlock: kudari,
          direction: "outbound",
          patternId,
          ekis: outboundEkis,
          kitenMinutes,
        }),
      );
    }

    const nobori = dia.children.find((c) => c.name === "Nobori");
    if (nobori) {
      trips.push(
        ...parseDirectionRessyas({
          dirBlock: nobori,
          direction: "inbound",
          patternId,
          ekis: inboundEkis,
          kitenMinutes,
        }),
      );
    }
  });

  const hasOutboundTrips = trips.some((t) => t.direction === "outbound");
  const hasInboundTrips = trips.some((t) => t.direction === "inbound");
  const outboundStopNames =
    hasOutboundTrips || !hasInboundTrips ? outboundEkis.map((e) => e.name) : [];
  const inboundStopNames =
    hasInboundTrips || !hasOutboundTrips ? inboundEkis.map((e) => e.name) : [];

  return {
    fileTypeVersion,
    kitenJikoku,
    routeName,
    ...(Object.keys(trainTypeColors).length > 0 ? { trainTypeColors } : {}),
    outboundStopNames,
    inboundStopNames,
    servicePatterns,
    trips,
  };
}

/**
 * OuDiaSecond（`.oud2`）バイト列を UTF-8 検証付きで解析する
 *
 * @param bytes ファイル生バイト列（UTF-8 BOM あり／なし）
 * @returns 解析結果
 */
export function parseOuDiaBytes(bytes: Uint8Array): ParsedOuDiaResult {
  const text = decodeTimetableBytes(bytes);
  return parseOuDiaText(text);
}

// --- 内部補助関数 ---

function isLegacyOuDiaHeader(head: string): boolean {
  return /(?:^|\r?\n)FileType=OuDia\./i.test(head);
}

function validateOuDiaSecondHeader(text: string): string {
  const match = /(?:^|\r?\n)FileType=([^\r\n]+)/i.exec(text.slice(0, 1024));
  if (!match) {
    throw new Error("OuDiaSecond（.oud2）の FileType ヘッダが見つかりません。");
  }
  const fileType = match[1]!.trim();
  if (/^OuDia\./i.test(fileType)) {
    throw new Error(LEGACY_OUDIA_UNSUPPORTED_MESSAGE);
  }
  if (!fileType.startsWith(SUPPORTED_OUDIA_SECOND_PREFIX)) {
    throw new Error(
      `未対応の OuDia FileType です（検出: ${fileType} / 対応: OuDiaSecond.*）。`,
    );
  }
  return fileType.slice(SUPPORTED_OUDIA_SECOND_PREFIX.length).trim();
}

function unescapeOuDiaValue(raw: string): string {
  return raw.replace(/\\n/g, " ").replace(/\\\\/g, "\\").trim();
}

function parseClockToMinutes(clock: string | null): number | null {
  if (!clock) return null;
  const parts = clock.split(":");
  if (parts.length !== 2) return null;
  const h = Number.parseInt(parts[0]!, 10);
  const m = Number.parseInt(parts[1]!, 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

function toServiceDayMinutes(
  clock: string | null,
  kitenMinutes: number,
): number | null {
  const rawMin = parseClockToMinutes(clock);
  if (rawMin === null) return null;
  const normalized =
    ((rawMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return normalized < kitenMinutes
    ? normalized + MINUTES_PER_DAY - kitenMinutes
    : normalized - kitenMinutes;
}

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
      stack[stack.length - 1]!.children.push(child);
      stack.push(child);
      continue;
    }

    if (eqIdx > 0) {
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1);
      const current = stack[stack.length - 1]!;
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

function getFirstProp(block: OuDiaBlock, key: string): string {
  return block.props.get(key)?.[0] ?? "";
}

function extractTrainTypeColors(rosen: OuDiaBlock): Record<string, string> {
  const colors: Record<string, string> = {};
  const types = rosen.children.filter((c) => c.name === "Ressyasyubetsu");
  types.forEach((typeBlock, idx) => {
    const rawColor =
      getFirstProp(typeBlock, "DiagramSenColor") ||
      getFirstProp(typeBlock, "JikokuhyouMojiColor");
    const hex = convertWin32ColorToHex(rawColor);
    if (hex) {
      colors[String(idx)] = hex;
    }
  });
  return colors;
}

function extractOperationNumber(ressya: OuDiaBlock): string {
  const preferredKeys = [
    "OperationNumber0",
    "OperationNumber",
    "OperationNumber1",
    "Unyoubangou",
  ];
  for (const key of preferredKeys) {
    const val = getFirstProp(ressya, key)
      .trim()
      .replace(/^"+|"+$/g, "")
      .trim();
    if (val) return val;
  }
  for (const [key, values] of ressya.props.entries()) {
    if (!EXPLICIT_OPERATION_NUMBER_KEY_PATTERN.test(key)) continue;
    const val = (values[0] ?? "")
      .trim()
      .replace(/^"+|"+$/g, "")
      .trim();
    if (val) return val;
  }
  return "";
}

function resolveOuterTerminalName(
  ressya: OuDiaBlock,
  propKey: "OuterSihatsu" | "OuterShuchaku",
  terminalStopIndex: number | undefined,
  ekis: ParsedEkiInfo[],
): string {
  const raw = getFirstProp(ressya, propKey).trim();
  if (!raw || terminalStopIndex === undefined) return "";
  const indexStr = raw.split("$")[0]?.trim() ?? "";
  if (!/^\d+$/.test(indexStr)) return "";
  const terminalIdx = Number.parseInt(indexStr, 10);
  const eki = ekis[terminalStopIndex];
  return eki?.outerTerminals[terminalIdx]?.trim() ?? "";
}

function parseEkiJikoku(
  ekiJikokuRaw: string,
  ekis: ParsedEkiInfo[],
  tripLabel: string,
): StopSchedule[] {
  if (!ekiJikokuRaw.trim() || ekis.length === 0) {
    return [];
  }

  const tokens = ekiJikokuRaw.split(",");
  if (tokens.length !== ekis.length) {
    throw new Error(
      `EkiJikoku の駅数（${tokens.length}）が Eki. 定義数（${ekis.length}）と一致しません（便: ${tripLabel}）。`,
    );
  }

  const stops: StopSchedule[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!.trim();
    if (!token) continue;

    const semiIdx = token.indexOf(";");
    const handling = semiIdx >= 0 ? token.slice(0, semiIdx).trim() : token;
    // 駅扱い "1"（停車）のみを採用（"" / "2"=通過 / "3"=経由なし 等は非停車）
    if (handling !== "1") continue;

    const rawTimePart = semiIdx >= 0 ? token.slice(semiIdx + 1).trim() : "";
    // 着発 "/" 分割および時刻正規化の前に "$0" 等の番線指定を必ず除去する
    const timePart = rawTimePart.replace(/\$[^/]*/g, "").trim();

    let arrival: string | null = null;
    let departure: string | null = null;

    if (timePart) {
      const slashIdx = timePart.indexOf("/");
      if (slashIdx >= 0) {
        arrival = normalizeOuDiaClock(timePart.slice(0, slashIdx));
        departure = normalizeOuDiaClock(timePart.slice(slashIdx + 1));
      } else {
        departure = normalizeOuDiaClock(timePart);
      }
    }

    stops.push({
      name: ekis[i]!.name,
      arrival,
      departure,
      masterIndex: i,
    });
  }

  return stops;
}

function validateServiceDayOrder(
  stops: StopSchedule[],
  kitenMinutes: number,
  tripLabel: string,
): void {
  let prevMin: number | null = null;
  for (const st of stops) {
    for (const rawClock of [st.arrival, st.departure]) {
      if (!rawClock) continue;
      const curMin = toServiceDayMinutes(rawClock, kitenMinutes);
      if (curMin === null) continue;
      if (prevMin !== null && curMin < prevMin) {
        // 深夜折り返し等で極端に逆転した場合のみ異常と判定する（20時間超の戻りは許容外）
        if (prevMin - curMin > 120) {
          throw new Error(
            `便 ${tripLabel} の停車時刻順序が起点時刻基準で不整合です（${rawClock}）。`,
          );
        }
      }
      prevMin = curMin;
    }
  }
}

function parseDirectionRessyas(params: {
  dirBlock: OuDiaBlock;
  direction: DirectionId;
  patternId: string;
  ekis: ParsedEkiInfo[];
  kitenMinutes: number;
}): BusTrip[] {
  const { dirBlock, direction, patternId, ekis, kitenMinutes } = params;
  const trips: BusTrip[] = [];
  let seq = 0;

  for (const child of dirBlock.children) {
    if (child.name !== "Ressya") continue;

    const rawTripNo = unescapeOuDiaValue(getFirstProp(child, "Ressyabangou"));
    const tripLabel = rawTripNo || `${direction}_${seq + 1}`;
    const ekiJikoku = getFirstProp(child, "EkiJikoku");
    const stops = parseEkiJikoku(ekiJikoku, ekis, tripLabel);
    if (stops.length === 0) continue;

    validateServiceDayOrder(stops, kitenMinutes, tripLabel);

    seq += 1;
    const tripNumber =
      rawTripNo || `${direction === "outbound" ? "D" : "U"}${seq}`;
    const operationNumber = extractOperationNumber(child);
    const remarks = unescapeOuDiaValue(getFirstProp(child, "Bikou"));
    const remarkDestination = extractDestinationFromRemarks(remarks);
    const explicitDestination = unescapeOuDiaValue(
      getFirstProp(child, "Ikisaki") || getFirstProp(child, "Destination"),
    );
    const outerDestination = resolveOuterTerminalName(
      child,
      "OuterShuchaku",
      stops[stops.length - 1]?.masterIndex,
      ekis,
    );
    const destination =
      remarkDestination ||
      explicitDestination ||
      outerDestination ||
      stops[stops.length - 1]?.name ||
      "";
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
