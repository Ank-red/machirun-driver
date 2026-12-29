/** 路線プリセット（v2）の既定定数・ID 生成・クローン・初期 LCD 要素ファクトリ */
import type {
  LcdElement,
  LcdImageElement,
  LcdShapeElement,
  LcdTextElement,
  LcdVariableKey,
  RoutePreset,
  StandardPhaseId,
} from "./types.ts";

/** 路線カラーの既定値 */
export const DEFAULT_ROUTE_COLOR = "#40804b";

/** カスタムテーマ／アクセントカラーの既定値 */
export const DEFAULT_CUSTOM_COLOR = "#40804b";

/** LCD 仮想解像度（幅） */
export const LCD_VIRTUAL_WIDTH = 1280;

/** LCD 仮想解像度（高さ） */
export const LCD_VIRTUAL_HEIGHT = 720;

/** スライド表示秒数の既定値（秒） */
const DEFAULT_SLIDE_DURATION_SEC = 8;

/** 日本語＋数値自然順ソート用の Collator */
export const NATURAL_NAME_COLLATOR = new Intl.Collator("ja", {
  numeric: true,
  sensitivity: "base",
});

/** エディタ挿入チップ・変数一覧表示用の動的変数メタ定義 */
export const LCD_VARIABLE_DEFINITIONS: readonly {
  key: LcdVariableKey;
  token: `{${LcdVariableKey}}`;
  label: string;
  isColor?: boolean;
}[] = [
  { key: "stop_name", token: "{stop_name}", label: "現在/次停留所名" },
  { key: "prev_stop", token: "{prev_stop}", label: "1つ前の停車停留所" },
  { key: "next_stop", token: "{next_stop}", label: "1つ先の停車停留所" },
  {
    key: "after_next_stop",
    token: "{after_next_stop}",
    label: "2つ先の停車停留所",
  },
  {
    key: "prev_master_stop",
    token: "{prev_master_stop}",
    label: "前の路線停留所(通過含)",
  },
  {
    key: "next_master_stop",
    token: "{next_master_stop}",
    label: "次の路線停留所(通過含)",
  },
  { key: "destination", token: "{destination}", label: "行き先" },
  { key: "route_name", token: "{route_name}", label: "路線名" },
  { key: "direction_name", token: "{direction_name}", label: "方向名" },
  { key: "pattern_name", token: "{pattern_name}", label: "運行パターン名" },
  { key: "trip_number", token: "{trip_number}", label: "便番号" },
  { key: "operation_number", token: "{operation_number}", label: "運用番号" },
  { key: "stop_number", token: "{stop_number}", label: "現在停留所番号" },
  { key: "total_stops", token: "{total_stops}", label: "総停車数" },
  { key: "arrival_time", token: "{arrival_time}", label: "予定着時刻" },
  { key: "departure_time", token: "{departure_time}", label: "予定発時刻" },
  { key: "current_time", token: "{current_time}", label: "現在時刻" },
  { key: "credit", token: "{credit}", label: "クレジット表記(全体)" },
  {
    key: "audio_credit",
    token: "{audio_credit}",
    label: "再生中音声クレジット",
  },
  {
    key: "route_color",
    token: "{route_color}",
    label: "路線カラー",
    isColor: true,
  },
  {
    key: "custom_color",
    token: "{custom_color}",
    label: "カスタムカラー",
    isColor: true,
  },
];

/** 短い一意 ID を生成する */
export function createShortId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

/**
 * Svelte 5 `$state` Proxy を含むオブジェクトでも `DataCloneError` を起こさず安全にディープコピーする
 *
 * @param value 複製元のオブジェクト
 * @returns プレーンな複製オブジェクト
 */
export function clonePlainObject<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

/** スライド表示秒数（durationSec）の入力値を 1〜300 の整数秒へ正規化する */
export function normalizeSlideDurationSec(
  raw: unknown,
  fallback: number = DEFAULT_SLIDE_DURATION_SEC,
): number {
  if (raw === null || raw === undefined || raw === "") {
    return fallback;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(300, Math.max(1, Math.round(num)));
}

/** HEX カラー文字列（#RRGGBB / #RGB）を小文字 6 桁 HEX へ正規化する */
export function normalizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

/** 数値を安全な範囲に丸める */
function clampNumber(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** V1 の進行フェーズIDを v2 の標準フェーズIDへ変換する */
export function mapLegacyPhaseId(rawPhaseId: string): StandardPhaseId {
  const lower = rawPhaseId.toLowerCase();
  if (lower.includes("arrive") || lower.includes("open")) return "arrive_open";
  if (lower.includes("depart") || lower.includes("close")) {
    return "depart_close";
  }
  return "announce";
}

function normalizeLcdElementBase(
  obj: Record<string, unknown>,
  fallbackIdx: number,
) {
  const rawId = obj["id"];
  const rawName = obj["name"];
  const rawVisible = obj["visible"];
  const rawLocked = obj["locked"];
  const rawHideWhenEmpty = obj["hideWhenEmptyVar"];
  return {
    id:
      typeof rawId === "string" && rawId.trim().length > 0
        ? rawId
        : createShortId("el"),
    name:
      typeof rawName === "string" && rawName.trim().length > 0
        ? rawName
        : `要素 ${fallbackIdx + 1}`,
    visible: typeof rawVisible === "boolean" ? rawVisible : true,
    locked: typeof rawLocked === "boolean" ? rawLocked : false,
    x: Math.round(clampNumber(obj["x"], -2560, 2560, 0)),
    y: Math.round(clampNumber(obj["y"], -1440, 1440, 0)),
    width: Math.round(clampNumber(obj["width"], 0, 3840, 320)),
    height: Math.round(clampNumber(obj["height"], 0, 2160, 120)),
    opacity: clampNumber(obj["opacity"], 0, 1, 1),
    hideWhenEmptyVar:
      typeof rawHideWhenEmpty === "string" && rawHideWhenEmpty.trim().length > 0
        ? rawHideWhenEmpty.trim()
        : undefined,
  };
}

function normalizeShapeLcdElement(
  obj: Record<string, unknown>,
  base: ReturnType<typeof normalizeLcdElementBase>,
): LcdShapeElement {
  const rawShapeKind = obj["shapeKind"];
  const kind =
    rawShapeKind === "ellipse" || rawShapeKind === "line"
      ? rawShapeKind
      : "rect";
  const rawFill = obj["fillColor"];
  const rawStroke = obj["strokeColor"];
  return {
    ...base,
    type: "shape",
    shapeKind: kind,
    borderRadius: Math.round(clampNumber(obj["borderRadius"], 0, 720, 0)),
    fillColor: typeof rawFill === "string" ? rawFill : "{route_color}",
    strokeColor: typeof rawStroke === "string" ? rawStroke : "transparent",
    strokeWidth: Math.round(clampNumber(obj["strokeWidth"], 0, 64, 0)),
  };
}

function normalizeImageLcdElement(
  obj: Record<string, unknown>,
  base: ReturnType<typeof normalizeLcdElementBase>,
): LcdImageElement {
  const sourceMode = obj["sourceMode"] === "slot" ? "slot" : "static";
  const rawFit = obj["fit"];
  const fit = rawFit === "cover" || rawFit === "fill" ? rawFit : "contain";
  const rawImageId = obj["imageId"];
  const rawSlotKey = obj["layerSlotKey"];
  const rawFixedIdx = obj["slotFixedIndex"];
  return {
    ...base,
    type: "image",
    sourceMode,
    imageId: typeof rawImageId === "string" ? rawImageId : "",
    layerSlotKey: typeof rawSlotKey === "string" ? rawSlotKey : "",
    slotFixedIndex:
      typeof rawFixedIdx === "number" && Number.isFinite(rawFixedIdx)
        ? Math.max(0, Math.round(rawFixedIdx))
        : null,
    fit,
  };
}

function normalizeTextLcdElement(
  obj: Record<string, unknown>,
  base: ReturnType<typeof normalizeLcdElementBase>,
): LcdTextElement {
  const rawFontWeight = obj["fontWeight"];
  const fontWeight =
    rawFontWeight === 400 || rawFontWeight === 900 ? rawFontWeight : 700;
  const rawAlign = obj["align"];
  const align =
    rawAlign === "center" || rawAlign === "right" ? rawAlign : "left";
  const rawVAlign = obj["verticalAlign"];
  const verticalAlign =
    rawVAlign === "top" || rawVAlign === "bottom" ? rawVAlign : "middle";
  const rawOverflow = obj["overflow"];
  const overflow =
    rawOverflow === "truncate" || rawOverflow === "wrap"
      ? rawOverflow
      : "shrink";
  const rawTemplate = obj["template"];
  const rawColor = obj["color"];
  const rawStrokeColor = obj["strokeColor"];
  return {
    ...base,
    type: "text",
    template: typeof rawTemplate === "string" ? rawTemplate : "",
    fontSize: Math.round(clampNumber(obj["fontSize"], 8, 300, 48)),
    fontWeight,
    color: typeof rawColor === "string" ? rawColor : "#ffffff",
    strokeColor:
      typeof rawStrokeColor === "string" ? rawStrokeColor : "transparent",
    strokeWidth: Math.round(clampNumber(obj["strokeWidth"], 0, 32, 0)),
    align,
    verticalAlign,
    overflow,
  };
}

/** LcdElement 1 件を安全に正規化する */
export function normalizeLcdElement(
  raw: unknown,
  fallbackIdx: number,
): LcdElement | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const type = obj["type"];
  if (type !== "shape" && type !== "image" && type !== "text") return null;

  const base = normalizeLcdElementBase(obj, fallbackIdx);
  if (type === "shape") return normalizeShapeLcdElement(obj, base);
  if (type === "image") return normalizeImageLcdElement(obj, base);
  return normalizeTextLcdElement(obj, base);
}

function createDefaultHeaderLcdElements(): LcdElement[] {
  return [
    {
      id: "el_header_bar",
      name: "上部路線カラー帯",
      type: "shape",
      shapeKind: "rect",
      x: 0,
      y: 0,
      width: 1280,
      height: 124,
      opacity: 1,
      visible: true,
      locked: false,
      borderRadius: 0,
      fillColor: "{route_color}",
      strokeColor: "transparent",
      strokeWidth: 0,
    },
    {
      id: "el_route_name",
      name: "路線名・方向",
      type: "text",
      x: 44,
      y: 20,
      width: 760,
      height: 44,
      opacity: 1,
      visible: true,
      locked: false,
      template: "{route_name}  {direction_name}",
      fontSize: 32,
      fontWeight: 700,
      color: "#ffffff",
      strokeColor: "transparent",
      strokeWidth: 0,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
    },
    {
      id: "el_destination",
      name: "行き先表示",
      type: "text",
      x: 44,
      y: 66,
      width: 820,
      height: 44,
      opacity: 0.95,
      visible: true,
      locked: false,
      template: "{destination} ゆき",
      fontSize: 30,
      fontWeight: 700,
      color: "#ffffff",
      strokeColor: "transparent",
      strokeWidth: 0,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
      hideWhenEmptyVar: "{destination}",
    },
    {
      id: "el_clock",
      name: "現在時刻",
      type: "text",
      x: 1020,
      y: 26,
      width: 216,
      height: 72,
      opacity: 1,
      visible: true,
      locked: false,
      template: "{current_time}",
      fontSize: 48,
      fontWeight: 900,
      color: "#ffffff",
      strokeColor: "transparent",
      strokeWidth: 0,
      align: "right",
      verticalAlign: "middle",
      overflow: "shrink",
    },
  ];
}

function createDefaultStopSummaryLcdElements(): LcdElement[] {
  return [
    {
      id: "el_next_badge",
      name: "つぎは ラベル",
      type: "text",
      x: 56,
      y: 170,
      width: 220,
      height: 52,
      opacity: 0.85,
      visible: true,
      locked: false,
      template: "つぎは",
      fontSize: 36,
      fontWeight: 700,
      color: "#cbd5e1",
      strokeColor: "transparent",
      strokeWidth: 0,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
    },
    {
      id: "el_stop_name",
      name: "現在・次停留所名",
      type: "text",
      x: 56,
      y: 230,
      width: 1168,
      height: 180,
      opacity: 1,
      visible: true,
      locked: false,
      template: "{stop_name}",
      fontSize: 112,
      fontWeight: 900,
      color: "#ffffff",
      strokeColor: "transparent",
      strokeWidth: 0,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
    },
    {
      id: "el_prev_stop_box",
      name: "前停留所枠",
      type: "shape",
      shapeKind: "rect",
      x: 56,
      y: 520,
      width: 340,
      height: 112,
      opacity: 1,
      visible: true,
      locked: false,
      borderRadius: 16,
      fillColor: "#1e293b",
      strokeColor: "#475569",
      strokeWidth: 2,
      hideWhenEmptyVar: "{prev_stop}",
    },
    {
      id: "el_prev_stop_text",
      name: "前停留所名",
      type: "text",
      x: 76,
      y: 540,
      width: 300,
      height: 72,
      opacity: 0.9,
      visible: true,
      locked: false,
      template: "前: {prev_stop}",
      fontSize: 32,
      fontWeight: 700,
      color: "#e2e8f0",
      strokeColor: "transparent",
      strokeWidth: 0,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
      hideWhenEmptyVar: "{prev_stop}",
    },
    {
      id: "el_next_stop_box",
      name: "次停留所枠",
      type: "shape",
      shapeKind: "rect",
      x: 440,
      y: 520,
      width: 380,
      height: 112,
      opacity: 1,
      visible: true,
      locked: false,
      borderRadius: 16,
      fillColor: "#1e293b",
      strokeColor: "{route_color}",
      strokeWidth: 3,
      hideWhenEmptyVar: "{next_stop}",
    },
    {
      id: "el_next_stop_text",
      name: "その次停留所名",
      type: "text",
      x: 460,
      y: 540,
      width: 340,
      height: 72,
      opacity: 0.95,
      visible: true,
      locked: false,
      template: "その次: {next_stop}",
      fontSize: 32,
      fontWeight: 700,
      color: "#ffffff",
      strokeColor: "transparent",
      strokeWidth: 0,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
      hideWhenEmptyVar: "{next_stop}",
    },
  ];
}

/** 新規スライド・初期プリセット向けのクレジット表記テキスト要素を生成する */
export function createDefaultCreditLcdElement(
  id: string = "el_credit_text",
): LcdTextElement {
  return {
    id,
    name: "クレジット表記",
    type: "text",
    x: 560,
    y: 662,
    width: 664,
    height: 38,
    opacity: 0.9,
    visible: true,
    locked: false,
    template: "{credit}",
    fontSize: 24,
    fontWeight: 700,
    color: "#94a3b8",
    strokeColor: "transparent",
    strokeWidth: 0,
    align: "right",
    verticalAlign: "middle",
    overflow: "shrink",
    hideWhenEmptyVar: "{credit}",
  };
}

/** 初期スライド用のバス標準 LCD 要素セットを生成する */
export function createDefaultLcdElements(): LcdElement[] {
  return [
    ...createDefaultHeaderLcdElements(),
    ...createDefaultStopSummaryLcdElements(),
    createDefaultCreditLcdElement(),
  ];
}

/** 初期状態の空 v2 プリセットを生成する */
export function createDefaultPreset(): RoutePreset {
  return {
    schemaVersion: 2,
    meta: {
      name: "新規プリセット",
      routeName: "",
      routeColor: DEFAULT_ROUTE_COLOR,
      customColor: DEFAULT_CUSTOM_COLOR,
    },
    doorOperationEnabled: true,
    commonAudio: {
      arriveOpenAudioId: "",
      departCloseAudioId: "",
      chimeAudioId: "",
      defaultAnnounceLcdGroupNo: 1,
      defaultArriveLcdGroupNo: undefined,
      defaultDepartLcdGroupNo: 1,
    },
    directions: {
      outbound: {
        id: "outbound",
        label: "下り",
        stops: [],
        preStartSteps: [],
      },
      inbound: {
        id: "inbound",
        label: "上り",
        stops: [],
        preStartSteps: [],
      },
    },
    servicePatterns: [
      {
        id: "weekday",
        name: "平日",
        autoMatchDays: [1, 2, 3, 4, 5],
      },
      {
        id: "holiday",
        name: "土休日",
        autoMatchDays: [0, 6],
      },
    ],
    trips: [],
    images: {},
    layerSlots: {
      stop: { name: "停留所名レイヤー", linkedToCsvStop: true, items: {} },
      fare: { name: "運賃表レイヤー", linkedToCsvStop: true, items: {} },
    },
    audios: {},
    audioGroups: {},
    audioSlots: {},
    lcdGroups: {
      "1": {
        name: "通常走行ループ",
        loop: true,
        slides: [
          {
            durationSec: 8,
            backgroundColor: "#0b1220",
            elements: createDefaultLcdElements(),
          },
        ],
      },
    },
    interrupts: [],
  };
}
