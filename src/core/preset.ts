import { type ImportedTimetableData, TimetableService } from "./timetable";
import type {
  ActionStep,
  AudioDirectionFilter,
  AudioGroup,
  AudioGroupItem,
  AudioSlot,
  BusTrip,
  CommonAudioConfig,
  DirectionConfig,
  DirectionalCommonAudioOverride,
  DirectionId,
  DriverControlState,
  LayerOperationValue,
  LayerSlot,
  LcdElement,
  LcdGroup,
  LcdImageElement,
  LcdShapeElement,
  LcdSlide,
  LcdTextElement,
  LcdVariableKey,
  LcdVariableMap,
  MasterStop,
  ResolvedActionState,
  RoutePreset,
  ServicePattern,
  StandardPhaseId,
  StopBehaviorOverride,
  StopExceptionStep,
  StopPhaseOverride,
  StopSchedule,
} from "./types";

/** 路線カラーの既定値 */
export const DEFAULT_ROUTE_COLOR = "#106f10";

/** カスタムテーマ／アクセントカラーの既定値 */
export const DEFAULT_CUSTOM_COLOR = "#106f10";

/** LCD 仮想解像度（幅） */
export const LCD_VIRTUAL_WIDTH = 1280;

/** LCD 仮想解像度（高さ） */
export const LCD_VIRTUAL_HEIGHT = 720;

/** スライド表示秒数の既定値（秒） */
export const DEFAULT_SLIDE_DURATION_SEC = 8;

/** 日本語＋数値自然順ソート用の Collator */
const NATURAL_NAME_COLLATOR = new Intl.Collator("ja", {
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

/** 動的変数解決の入力コンテキスト */
export interface LcdVariableContext {
  preset: RoutePreset;
  direction: DirectionId;
  pattern?: ServicePattern | null;
  trip?: BusTrip | null;
  /** 選択中便の停車配列基準インデックス */
  stopIndex: number;
  /** マスター停留所配列基準インデックス */
  masterStopIndex: number;
  /** 現在時刻（省略時は現在日時） */
  now?: Date;
  /** 分単位に整形済みの現在時刻文字列（HH:MM、指定時は毎秒の Date 再評価を回避） */
  currentTime?: string;
}

/** 範囲外データ集計サマリー */
export interface OutOfRangeStopDataSummary {
  layerItemCount: number;
  audioItemCount: number;
  lcdOverrideCount: number;
  ghostActionCount: number;
  totalCount: number;
}

/** v1 レガシープリセット読込用の緩やかな入力型 */
interface LegacyV1Slide {
  baseImageId?: string;
  durationSec?: unknown;
  visibleLayers?: string[];
  layerOverrides?: Record<string, number>;
  backgroundColor?: string;
  elements?: unknown[];
}

interface LegacyV1Phase {
  id: string;
  label: string;
  lcdGroupNo?: number;
  playAudioSlots?: string[];
  applyAtFirstStop?: boolean;
  applyAtMiddleStops?: boolean;
  applyAtLastStop?: boolean;
}

interface LegacyRoutePresetLike {
  schemaVersion?: number;
  meta?: Partial<RoutePreset["meta"]>;
  doorOperationEnabled?: boolean;
  commonAudio?: Partial<CommonAudioConfig>;
  directions?: Partial<Record<DirectionId, Partial<DirectionConfig>>>;
  servicePatterns?: ServicePattern[];
  trips?: BusTrip[];
  images?: RoutePreset["images"];
  layerSlots?: RoutePreset["layerSlots"];
  audios?: RoutePreset["audios"];
  audioGroups?: RoutePreset["audioGroups"];
  audioSlots?: RoutePreset["audioSlots"];
  lcdGroups?: Record<
    string,
    { name?: string; loop?: boolean; slides?: LegacyV1Slide[] }
  >;
  stopLcdOverrides?: Record<string, Record<string, number>>;
  progressionPhases?: LegacyV1Phase[];
  actions?: ActionStep[];
  interrupts?: RoutePreset["interrupts"];
}

/**
 * 短い一意 ID を生成する
 */
export function createShortId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

/**
 * Svelte 5 `$state` Proxy を含むオブジェクトでも `DataCloneError` を起こさず安全にディープコピーする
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

/**
 * スライド表示秒数（durationSec）の入力値を 1〜300 の整数秒へ正規化する
 */
function normalizeSlideDuration(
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

/**
 * 数値を安全な範囲に丸める
 */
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

/**
 * v1 の進行フェーズIDを v2 の標準フェーズIDへ変換する
 */
function mapLegacyPhaseId(rawPhaseId: string): StandardPhaseId {
  const lower = rawPhaseId.toLowerCase();
  if (lower.includes("arrive") || lower.includes("open")) return "arrive_open";
  if (lower.includes("depart") || lower.includes("close")) {
    return "depart_close";
  }
  return "announce";
}

/**
 * LcdElement 1 件を安全に正規化する
 */
function normalizeLcdElement(
  raw: unknown,
  fallbackIdx: number,
): LcdElement | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type;
  if (type !== "shape" && type !== "image" && type !== "text") return null;

  const base = {
    id:
      typeof obj.id === "string" && obj.id.trim().length > 0
        ? obj.id
        : createShortId("el"),
    name:
      typeof obj.name === "string" && obj.name.trim().length > 0
        ? obj.name
        : `要素 ${fallbackIdx + 1}`,
    visible: typeof obj.visible === "boolean" ? obj.visible : true,
    locked: typeof obj.locked === "boolean" ? obj.locked : false,
    x: Math.round(clampNumber(obj.x, -2560, 2560, 0)),
    y: Math.round(clampNumber(obj.y, -1440, 1440, 0)),
    width: Math.round(clampNumber(obj.width, 0, 3840, 320)),
    height: Math.round(clampNumber(obj.height, 0, 2160, 120)),
    opacity: clampNumber(obj.opacity, 0, 1, 1),
    hideWhenEmptyVar:
      typeof obj.hideWhenEmptyVar === "string" &&
      obj.hideWhenEmptyVar.trim().length > 0
        ? obj.hideWhenEmptyVar.trim()
        : undefined,
  };

  if (type === "shape") {
    const kind =
      obj.shapeKind === "ellipse" || obj.shapeKind === "line"
        ? obj.shapeKind
        : "rect";
    const shape: LcdShapeElement = {
      ...base,
      type: "shape",
      shapeKind: kind,
      borderRadius: Math.round(clampNumber(obj.borderRadius, 0, 720, 0)),
      fillColor:
        typeof obj.fillColor === "string" ? obj.fillColor : "{route_color}",
      strokeColor:
        typeof obj.strokeColor === "string" ? obj.strokeColor : "transparent",
      strokeWidth: Math.round(clampNumber(obj.strokeWidth, 0, 64, 0)),
    };
    return shape;
  }

  if (type === "image") {
    const sourceMode = obj.sourceMode === "slot" ? "slot" : "static";
    const fit = obj.fit === "cover" || obj.fit === "fill" ? obj.fit : "contain";
    const img: LcdImageElement = {
      ...base,
      type: "image",
      sourceMode,
      imageId: typeof obj.imageId === "string" ? obj.imageId : "",
      layerSlotKey:
        typeof obj.layerSlotKey === "string" ? obj.layerSlotKey : "",
      slotFixedIndex:
        typeof obj.slotFixedIndex === "number" &&
        Number.isFinite(obj.slotFixedIndex)
          ? Math.max(0, Math.round(obj.slotFixedIndex))
          : null,
      fit,
    };
    return img;
  }

  const weight =
    obj.fontWeight === 400 || obj.fontWeight === 900 ? obj.fontWeight : 700;
  const align =
    obj.align === "center" || obj.align === "right" ? obj.align : "left";
  const verticalAlign =
    obj.verticalAlign === "top" || obj.verticalAlign === "bottom"
      ? obj.verticalAlign
      : "middle";
  const overflow =
    obj.overflow === "truncate" || obj.overflow === "wrap"
      ? obj.overflow
      : "shrink";

  const textEl: LcdTextElement = {
    ...base,
    type: "text",
    template: typeof obj.template === "string" ? obj.template : "",
    fontSize: Math.round(clampNumber(obj.fontSize, 8, 300, 48)),
    fontWeight: weight,
    color: typeof obj.color === "string" ? obj.color : "#ffffff",
    strokeColor:
      typeof obj.strokeColor === "string" ? obj.strokeColor : "transparent",
    strokeWidth: Math.round(clampNumber(obj.strokeWidth, 0, 32, 0)),
    align,
    verticalAlign,
    overflow,
  };
  return textEl;
}

/**
 * 初期スライド用のバス標準 LCD 要素セットを生成する
 */
export function createDefaultLcdElements(): LcdElement[] {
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
      opacity: 1,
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

/**
 * プリセットの生成・v1→v2 非破壊マイグレーション・動的変数解決・ステップ構築・編集操作を一元管理するサービスクラス
 */
export class PresetService {
  /**
   * スライド表示秒数（durationSec）を 1〜300 の安全な整数秒へ正規化する
   */
  static normalizeSlideDurationSec(
    raw: unknown,
    fallback: number = DEFAULT_SLIDE_DURATION_SEC,
  ): number {
    return normalizeSlideDuration(raw, fallback);
  }

  /**
   * HEX カラー文字列（#RRGGBB / #RGB）を小文字 6 桁 HEX へ正規化する
   */
  static normalizeHexColor(raw: unknown, fallback: string): string {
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

  /**
   * 初期状態の空 v2 プリセットを生成する
   */
  static createDefault(): RoutePreset {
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

  /**
   * 旧 v1 プリセットまたは部分的な v2 プリセットを、非破壊で完全な v2 メモリ構造へ自動マイグレーションする
   * @param raw 読み込まれたプリセットオブジェクト
   * @param legacyTimetableCsv 旧 v1 アーカイブ同梱の `timetable.csv` テキスト（任意）
   * @returns v2 準拠の RoutePreset
   */
  static ensureMigrated(
    raw: unknown,
    legacyTimetableCsv: string = "",
  ): RoutePreset {
    const defaults = PresetService.createDefault();
    const src = (
      typeof raw === "object" && raw !== null ? raw : {}
    ) as LegacyRoutePresetLike;
    const isV2 = src.schemaVersion === 2;

    const rawMeta = src.meta;
    const meta: RoutePreset["meta"] = {
      name:
        typeof rawMeta?.name === "string" && rawMeta.name.length > 0
          ? rawMeta.name
          : defaults.meta.name,
      routeName:
        typeof rawMeta?.routeName === "string" ? rawMeta.routeName : "",
      routeColor: PresetService.normalizeHexColor(
        rawMeta?.routeColor,
        DEFAULT_ROUTE_COLOR,
      ),
      customColor: PresetService.normalizeHexColor(
        rawMeta?.customColor,
        DEFAULT_CUSTOM_COLOR,
      ),
    };

    const images = src.images ? clonePlainObject(src.images) : {};
    const layerSlots: Record<string, LayerSlot> = src.layerSlots
      ? clonePlainObject(src.layerSlots)
      : isV2
        ? {}
        : clonePlainObject(defaults.layerSlots);
    const audios = src.audios ? clonePlainObject(src.audios) : {};
    const audioGroups: Record<string, AudioGroup> = {};
    for (const [groupNo, rawGrp] of Object.entries(src.audioGroups ?? {})) {
      if (!rawGrp) continue;
      const cloned = clonePlainObject(rawGrp);
      const grp: AudioGroup = {
        name:
          typeof cloned.name === "string" && cloned.name.length > 0
            ? cloned.name
            : `音声グループ ${groupNo}`,
        audioIds: Array.isArray(cloned.audioIds) ? cloned.audioIds : [],
        items: Array.isArray(cloned.items) ? cloned.items : undefined,
      };
      PresetService.syncAudioGroupItems(
        grp,
        PresetService.getAudioGroupItems(grp),
      );
      audioGroups[groupNo] = grp;
    }
    const audioSlots = src.audioSlots ? clonePlainObject(src.audioSlots) : {};
    const interrupts = Array.isArray(src.interrupts)
      ? clonePlainObject(src.interrupts).map((intr) => ({
          ...intr,
          direction:
            intr.direction === "outbound" || intr.direction === "inbound"
              ? intr.direction
              : ("both" as AudioDirectionFilter),
          playAudioSlots: Array.isArray(intr.playAudioSlots)
            ? intr.playAudioSlots
            : [],
        }))
      : [];

    // LCD グループ＆スライドの正規化（v1 の baseImageId / visibleLayers を全画面 image 要素へ自動変換）
    const lcdGroups: Record<string, LcdGroup> = {};
    const rawGroups = src.lcdGroups;
    if (rawGroups && Object.keys(rawGroups).length > 0) {
      for (const [groupNo, rawGrp] of Object.entries(rawGroups)) {
        const slides: LcdSlide[] = [];
        const rawSlides = Array.isArray(rawGrp?.slides) ? rawGrp.slides : [];
        for (const rawSlide of rawSlides) {
          const durationSec = normalizeSlideDuration(rawSlide?.durationSec);
          const backgroundColor =
            typeof rawSlide?.backgroundColor === "string" &&
            rawSlide.backgroundColor.trim().length > 0
              ? rawSlide.backgroundColor.trim()
              : "#000000";

          if (Array.isArray(rawSlide?.elements)) {
            const elements = rawSlide.elements
              .map((el, idx) => normalizeLcdElement(el, idx))
              .filter((el): el is LcdElement => el !== null);
            slides.push({ durationSec, backgroundColor, elements });
          } else {
            // v1 スライド構造 → 全画面 image 要素配列へ自動変換
            const elements: LcdElement[] = [];
            if (
              typeof rawSlide?.baseImageId === "string" &&
              rawSlide.baseImageId.length > 0
            ) {
              elements.push({
                id: createShortId("img_base"),
                name: "ベース画像",
                type: "image",
                sourceMode: "static",
                imageId: rawSlide.baseImageId,
                fit: "contain",
                x: 0,
                y: 0,
                width: LCD_VIRTUAL_WIDTH,
                height: LCD_VIRTUAL_HEIGHT,
                opacity: 1,
                visible: true,
                locked: false,
              });
            }
            const visibleLayers = Array.isArray(rawSlide?.visibleLayers)
              ? rawSlide.visibleLayers
              : [];
            for (const slotKey of visibleLayers) {
              const slotName = layerSlots[slotKey]?.name ?? slotKey;
              const fixedIdx = rawSlide?.layerOverrides?.[slotKey];
              elements.push({
                id: createShortId(`img_${slotKey}`),
                name: slotName,
                type: "image",
                sourceMode: "slot",
                layerSlotKey: slotKey,
                slotFixedIndex:
                  typeof fixedIdx === "number" && Number.isFinite(fixedIdx)
                    ? fixedIdx
                    : null,
                fit: "contain",
                x: 0,
                y: 0,
                width: LCD_VIRTUAL_WIDTH,
                height: LCD_VIRTUAL_HEIGHT,
                opacity: 1,
                visible: true,
                locked: false,
              });
            }
            slides.push({ durationSec, backgroundColor, elements });
          }
        }
        lcdGroups[groupNo] = {
          name:
            typeof rawGrp?.name === "string" && rawGrp.name.length > 0
              ? rawGrp.name
              : `LCDグループ ${groupNo}`,
          loop: typeof rawGrp?.loop === "boolean" ? rawGrp.loop : true,
          slides,
        };
      }
    } else {
      lcdGroups["1"] = clonePlainObject(defaults.lcdGroups["1"]);
    }

    // 共通音声設定と開閉サイクルフラグ
    const legacyPhases = Array.isArray(src.progressionPhases)
      ? src.progressionPhases
      : [];
    const doorOperationEnabled =
      typeof src.doorOperationEnabled === "boolean"
        ? src.doorOperationEnabled
        : legacyPhases.length === 1
          ? false
          : true;

    const commonAudio: CommonAudioConfig = {
      arriveOpenAudioId:
        src.commonAudio?.arriveOpenAudioId ??
        audioSlots.arrive?.defaultItemId ??
        "",
      departCloseAudioId:
        src.commonAudio?.departCloseAudioId ??
        audioSlots.depart?.defaultItemId ??
        "",
      chimeAudioId: src.commonAudio?.chimeAudioId ?? "",
      defaultAnnounceLcdGroupNo:
        src.commonAudio?.defaultAnnounceLcdGroupNo ??
        legacyPhases.find((p) => mapLegacyPhaseId(p.id) === "announce")
          ?.lcdGroupNo ??
        Number(Object.keys(lcdGroups)[0] ?? 1),
      defaultArriveLcdGroupNo:
        src.commonAudio?.defaultArriveLcdGroupNo ??
        legacyPhases.find((p) => mapLegacyPhaseId(p.id) === "arrive_open")
          ?.lcdGroupNo,
      defaultDepartLcdGroupNo:
        src.commonAudio?.defaultDepartLcdGroupNo ??
        legacyPhases.find((p) => mapLegacyPhaseId(p.id) === "depart_close")
          ?.lcdGroupNo ??
        (doorOperationEnabled
          ? Number(Object.keys(lcdGroups)[0] ?? 1)
          : undefined),
    };

    if (src.commonAudio?.byDirection) {
      const normalizedByDir: Partial<
        Record<DirectionId, DirectionalCommonAudioOverride>
      > = {};
      for (const dir of ["outbound", "inbound"] as const) {
        const rawDirOv = src.commonAudio.byDirection[dir];
        if (!rawDirOv || typeof rawDirOv !== "object") continue;
        const ov: DirectionalCommonAudioOverride = {};
        if (
          typeof rawDirOv.arriveOpenAudioId === "string" &&
          rawDirOv.arriveOpenAudioId.length > 0
        ) {
          ov.arriveOpenAudioId = rawDirOv.arriveOpenAudioId;
        }
        if (
          typeof rawDirOv.departCloseAudioId === "string" &&
          rawDirOv.departCloseAudioId.length > 0
        ) {
          ov.departCloseAudioId = rawDirOv.departCloseAudioId;
        }
        if (
          typeof rawDirOv.chimeAudioId === "string" &&
          rawDirOv.chimeAudioId.length > 0
        ) {
          ov.chimeAudioId = rawDirOv.chimeAudioId;
        }
        if (typeof rawDirOv.defaultAnnounceLcdGroupNo === "number") {
          ov.defaultAnnounceLcdGroupNo = rawDirOv.defaultAnnounceLcdGroupNo;
        }
        if (typeof rawDirOv.defaultArriveLcdGroupNo === "number") {
          ov.defaultArriveLcdGroupNo = rawDirOv.defaultArriveLcdGroupNo;
        }
        if (typeof rawDirOv.defaultDepartLcdGroupNo === "number") {
          ov.defaultDepartLcdGroupNo = rawDirOv.defaultDepartLcdGroupNo;
        }
        if (Object.keys(ov).length > 0) {
          normalizedByDir[dir] = ov;
        }
      }
      if (Object.keys(normalizedByDir).length > 0) {
        commonAudio.byDirection = normalizedByDir;
      }
    }

    // 方向・停留所・運行パターン・便の構築
    const normalizeStop = (
      s: Partial<MasterStop>,
      idx: number,
    ): MasterStop => ({
      id:
        typeof s.id === "string" && s.id.trim().length > 0
          ? s.id
          : createShortId(`stop_${idx}`),
      name: typeof s.name === "string" ? s.name : `停留所 ${idx + 1}`,
      announceAudioId:
        typeof s.announceAudioId === "string" ? s.announceAudioId : undefined,
      override: s.override ? clonePlainObject(s.override) : undefined,
    });

    const normalizeDir = (
      id: DirectionId,
      fallbackLabel: string,
      rawDir?: Partial<DirectionConfig>,
    ): DirectionConfig => ({
      id,
      label:
        typeof rawDir?.label === "string" && rawDir.label.trim().length > 0
          ? rawDir.label.trim()
          : fallbackLabel,
      stops: Array.isArray(rawDir?.stops)
        ? rawDir.stops.map((s, idx) => normalizeStop(s, idx))
        : [],
      preStartSteps: Array.isArray(rawDir?.preStartSteps)
        ? clonePlainObject(rawDir.preStartSteps)
        : [],
    });

    const directions: Record<DirectionId, DirectionConfig> = {
      outbound: normalizeDir("outbound", "下り", src.directions?.outbound),
      inbound: normalizeDir("inbound", "上り", src.directions?.inbound),
    };

    let servicePatterns: ServicePattern[] = Array.isArray(src.servicePatterns)
      ? src.servicePatterns
          .filter(
            (p): p is ServicePattern =>
              typeof p === "object" &&
              p !== null &&
              typeof p.id === "string" &&
              typeof p.name === "string",
          )
          .map((p) => ({
            id: p.id,
            name: p.name,
            autoMatchDays: Array.isArray(p.autoMatchDays)
              ? p.autoMatchDays.filter(
                  (d) => Number.isInteger(d) && d >= 0 && d <= 6,
                )
              : [],
          }))
      : [];

    let trips: BusTrip[] = Array.isArray(src.trips)
      ? clonePlainObject(src.trips).map((t, idx) => {
          const legacyRec = t as BusTrip & { trainNumber?: string };
          const stops: StopSchedule[] = Array.isArray(t.stops)
            ? t.stops.map((st, sIdx) => ({
                name: st.name ?? "",
                arrival: st.arrival ?? null,
                departure: st.departure ?? null,
                masterIndex:
                  typeof st.masterIndex === "number" && st.masterIndex >= 0
                    ? st.masterIndex
                    : sIdx,
              }))
            : [];
          return {
            id: t.id || createShortId(`trip_${idx}`),
            patternId: t.patternId || servicePatterns[0]?.id || "daily",
            direction: t.direction === "inbound" ? "inbound" : "outbound",
            tripNumber:
              t.tripNumber || legacyRec.trainNumber || String(idx + 1),
            operationNumber: t.operationNumber ?? "",
            destination: t.destination || stops[stops.length - 1]?.name || "",
            nextTripNumber: t.nextTripNumber || undefined,
            remarks: t.remarks || undefined,
            stops,
          };
        })
      : [];

    // v1 の timetable.csv がある場合は outbound 方向へ非破壊マイグレーション
    if (!isV2 && legacyTimetableCsv.trim().length > 0) {
      const importedCsv = TimetableService.importOptDiaCsv(
        legacyTimetableCsv,
        "outbound",
        [],
      );
      if (
        importedCsv.stopNames.length > 0 &&
        directions.outbound.stops.length === 0
      ) {
        directions.outbound.stops = importedCsv.stopNames.map((name, idx) => ({
          id: `outbound_stop_${idx}`,
          name,
        }));
      }
      if (
        importedCsv.servicePatterns.length > 0 &&
        servicePatterns.length === 0
      ) {
        servicePatterns = importedCsv.servicePatterns;
      }
      if (importedCsv.trips.length > 0 && trips.length === 0) {
        trips = importedCsv.trips;
      }
    }

    // v1 の audioSlots / stopLcdOverrides / actions を outbound マスター停留所へ移行
    if (!isV2) {
      const announceSlot = audioSlots.announce;
      const arriveSlot = audioSlots.arrive;
      const departSlot = audioSlots.depart;

      // 停留所別音声・LCD上書きを各 MasterStop にマッピング
      directions.outbound.stops.forEach((stop, idx) => {
        const key = String(idx);
        const announceVal = announceSlot?.items?.[key];
        if (announceVal && !stop.announceAudioId) {
          stop.announceAudioId = announceVal;
        }

        const override: StopBehaviorOverride = stop.override ?? {};
        const phases: Partial<Record<StandardPhaseId, StopPhaseOverride>> =
          override.phases ?? {};

        const arriveVal = arriveSlot?.items?.[key];
        if (arriveVal) {
          phases.arrive_open = {
            ...(phases.arrive_open ?? {}),
            audioTargetId: arriveVal,
          };
        }
        const departVal = departSlot?.items?.[key];
        if (departVal) {
          phases.depart_close = {
            ...(phases.depart_close ?? {}),
            audioTargetId: departVal,
          };
        }

        const legacyLcdMap = src.stopLcdOverrides?.[key];
        if (legacyLcdMap) {
          for (const [legacyPhaseId, groupNo] of Object.entries(legacyLcdMap)) {
            const stdId = mapLegacyPhaseId(legacyPhaseId);
            phases[stdId] = {
              ...(phases[stdId] ?? {}),
              lcdGroupNo: groupNo,
            };
          }
        }

        if (Object.keys(phases).length > 0) {
          override.phases = phases;
          stop.override = override;
        }
      });

      // v1 例外ステップ (insertAfterStopIdx) を preStartSteps / afterSteps へ移行
      if (Array.isArray(src.actions) && src.actions.length > 0) {
        for (const step of src.actions) {
          const exStep: StopExceptionStep = {
            id: createShortId("ex"),
            label: step.label || "特別案内",
            playAudioId: step.playAudioId,
            setLcdGroupNo: step.setLcdGroupNo,
            setLayers: step.setLayers
              ? clonePlainObject(step.setLayers)
              : undefined,
          };
          if (step.insertAfterStopIdx === -1) {
            directions.outbound.preStartSteps = [
              ...(directions.outbound.preStartSteps ?? []),
              exStep,
            ];
          } else if (
            typeof step.insertAfterStopIdx === "number" &&
            step.insertAfterStopIdx >= 0 &&
            step.insertAfterStopIdx < directions.outbound.stops.length
          ) {
            const targetStop =
              directions.outbound.stops[step.insertAfterStopIdx];
            const ov = targetStop.override ?? {};
            ov.afterSteps = [...(ov.afterSteps ?? []), exStep];
            targetStop.override = ov;
          }
        }
      }
    }

    if (servicePatterns.length === 0) {
      servicePatterns = clonePlainObject(defaults.servicePatterns);
    }

    return {
      schemaVersion: 2,
      meta,
      doorOperationEnabled,
      commonAudio,
      directions,
      servicePatterns,
      trips,
      images,
      layerSlots,
      audios,
      audioGroups,
      audioSlots,
      lcdGroups,
      interrupts,
    };
  }

  /**
   * ダイヤファイル取込結果（OuDia / OuDiaSecond / OptDia CSV）をプリセットへ反映する
   * 同名の既存停留所がある場合は案内音声・子階層オーバーライド設定を極力引き継ぐ
   */
  static applyImportedTimetable(
    preset: RoutePreset,
    imported: ImportedTimetableData,
  ): void {
    if (!preset.meta.routeName.trim() && imported.routeName.trim()) {
      preset.meta.routeName = imported.routeName.trim();
    }

    const rebuildStops = (
      dir: DirectionId,
      nextNames: string[],
    ): MasterStop[] => {
      const existingByName = new Map<string, MasterStop>();
      for (const st of preset.directions[dir]?.stops ?? []) {
        if (!existingByName.has(st.name)) {
          existingByName.set(st.name, st);
        }
      }
      return nextNames.map((name, idx) => {
        const prev = existingByName.get(name);
        if (prev) {
          return clonePlainObject(prev);
        }
        return {
          id: createShortId(`${dir}_stop_${idx}`),
          name,
        };
      });
    };

    if (imported.format === "oudia" || imported.format === "optdia_project") {
      if (
        imported.routeColor &&
        (!preset.meta.routeColor.trim() ||
          preset.meta.routeColor.toLowerCase() === DEFAULT_ROUTE_COLOR)
      ) {
        preset.meta.routeColor = imported.routeColor;
      }
      const outNames = imported.stopNamesByDirection.outbound ?? [];
      const inNames = imported.stopNamesByDirection.inbound ?? [];
      preset.directions.outbound.stops = rebuildStops("outbound", outNames);
      preset.directions.inbound.stops = rebuildStops("inbound", inNames);
      if (imported.servicePatterns.length > 0) {
        preset.servicePatterns = clonePlainObject(imported.servicePatterns);
      }
      preset.trips = clonePlainObject(imported.trips);
      return;
    }

    // OptDia CSV: 対象方向のみ更新し、もう一方の方向データは保持する
    const targetDir = imported.directions[0] ?? "outbound";
    const nextNames = imported.stopNamesByDirection[targetDir] ?? [];
    preset.directions[targetDir].stops = rebuildStops(targetDir, nextNames);

    // パターンをマージ
    const mergedPatterns = clonePlainObject(preset.servicePatterns);
    const idByName = new Map(mergedPatterns.map((p) => [p.name, p.id]));
    const patternRemap = new Map<string, string>();
    for (const impPat of imported.servicePatterns) {
      const existingId = idByName.get(impPat.name);
      if (existingId) {
        patternRemap.set(impPat.id, existingId);
      } else {
        const freshId = mergedPatterns.some((p) => p.id === impPat.id)
          ? createShortId("pat")
          : impPat.id;
        mergedPatterns.push({
          id: freshId,
          name: impPat.name,
          autoMatchDays: [...impPat.autoMatchDays],
        });
        idByName.set(impPat.name, freshId);
        patternRemap.set(impPat.id, freshId);
      }
    }
    preset.servicePatterns = mergedPatterns;

    const preservedOtherDirTrips = preset.trips.filter(
      (t) => t.direction !== targetDir,
    );
    const remappedTrips = imported.trips.map((t) => ({
      ...clonePlainObject(t),
      patternId: patternRemap.get(t.patternId) ?? t.patternId,
    }));
    preset.trips = [...preservedOtherDirTrips, ...remappedTrips];
  }

  /**
   * 連番キーを持つレコードを数値昇順で整列したエントリ配列を返す
   */
  static getSortedGroupEntries<T>(
    record: Record<string, T> | undefined,
  ): [string, T][] {
    return Object.entries(record ?? {}).sort(([keyA], [keyB]) => {
      const numA = Number(keyA);
      const numB = Number(keyB);
      const aIsNum = Number.isFinite(numA);
      const bIsNum = Number.isFinite(numB);
      if (aIsNum && bIsNum && numA !== numB) {
        return numA - numB;
      }
      return NATURAL_NAME_COLLATOR.compare(keyA, keyB);
    });
  }

  /**
   * 画像・音声アセット辞書を `originalName` の自然順（例: 1, 2, 10）でソートした配列として返す
   */
  static sortAssetEntries<T extends { originalName: string }>(
    assets: Record<string, T> | undefined,
  ): [string, T][] {
    return Object.entries(assets ?? {}).sort(([idA, a], [idB, b]) => {
      const cmp = NATURAL_NAME_COLLATOR.compare(a.originalName, b.originalName);
      return cmp !== 0 ? cmp : idA.localeCompare(idB);
    });
  }

  /**
   * 連番キーを持つレコードから次に割り当てる番号文字列を算出する
   */
  static getNextGroupNumber(record: Record<string, unknown>): string {
    const nums = Object.keys(record)
      .map(Number)
      .filter((n) => !Number.isNaN(n));
    return String((nums.length > 0 ? Math.max(...nums) : 0) + 1);
  }

  /**
   * LCDグループの並び順を変更して 1 からの連番へ再採番し、全参照番号を自動リマップする
   */
  static reorderLcdGroups(
    preset: RoutePreset,
    orderedGroupNos: string[],
  ): Record<string, string> {
    const entries = PresetService.getSortedGroupEntries(preset.lcdGroups);
    const entryMap = new Map(entries);
    const orderedKeys: string[] = [];
    const seen = new Set<string>();

    for (const key of orderedGroupNos) {
      if (entryMap.has(key) && !seen.has(key)) {
        orderedKeys.push(key);
        seen.add(key);
      }
    }
    for (const [key] of entries) {
      if (!seen.has(key)) {
        orderedKeys.push(key);
        seen.add(key);
      }
    }

    const remap: Record<string, string> = {};
    const nextLcdGroups: Record<string, LcdGroup> = {};
    orderedKeys.forEach((oldKey, idx) => {
      const newKey = String(idx + 1);
      remap[oldKey] = newKey;
      const group = entryMap.get(oldKey);
      if (group) {
        nextLcdGroups[newKey] = group;
      }
    });
    preset.lcdGroups = nextLcdGroups;

    const remapNumber = (oldVal: number | undefined): number | undefined => {
      if (oldVal === undefined) return undefined;
      const mapped = remap[String(oldVal)];
      return mapped !== undefined ? Number(mapped) : oldVal;
    };

    preset.commonAudio.defaultAnnounceLcdGroupNo = remapNumber(
      preset.commonAudio.defaultAnnounceLcdGroupNo,
    );
    preset.commonAudio.defaultArriveLcdGroupNo = remapNumber(
      preset.commonAudio.defaultArriveLcdGroupNo,
    );
    preset.commonAudio.defaultDepartLcdGroupNo = remapNumber(
      preset.commonAudio.defaultDepartLcdGroupNo,
    );
    for (const dirOv of Object.values(preset.commonAudio.byDirection ?? {})) {
      if (!dirOv) continue;
      dirOv.defaultAnnounceLcdGroupNo = remapNumber(
        dirOv.defaultAnnounceLcdGroupNo,
      );
      dirOv.defaultArriveLcdGroupNo = remapNumber(
        dirOv.defaultArriveLcdGroupNo,
      );
      dirOv.defaultDepartLcdGroupNo = remapNumber(
        dirOv.defaultDepartLcdGroupNo,
      );
    }

    for (const dir of Object.values(preset.directions)) {
      for (const step of dir.preStartSteps ?? []) {
        step.setLcdGroupNo = remapNumber(step.setLcdGroupNo);
      }
      for (const stop of dir.stops) {
        if (stop.override?.phases) {
          for (const ph of Object.values(stop.override.phases)) {
            if (ph) ph.lcdGroupNo = remapNumber(ph.lcdGroupNo);
          }
        }
        for (const ex of stop.override?.afterSteps ?? []) {
          ex.setLcdGroupNo = remapNumber(ex.setLcdGroupNo);
        }
      }
    }

    for (const intr of preset.interrupts ?? []) {
      intr.lcdGroupNo = remapNumber(intr.lcdGroupNo);
    }

    return remap;
  }

  /**
   * 指定したLCDグループを1つ前または後ろへ移動し、参照番号を自動リマップする
   */
  static moveLcdGroup(
    preset: RoutePreset,
    groupNo: string,
    direction: -1 | 1,
  ): Record<string, string> | null {
    const keys = PresetService.getSortedGroupEntries(preset.lcdGroups).map(
      ([key]) => key,
    );
    const idx = keys.indexOf(groupNo);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= keys.length) {
      return null;
    }
    const nextOrder = [...keys];
    [nextOrder[idx], nextOrder[targetIdx]] = [
      nextOrder[targetIdx],
      nextOrder[idx],
    ];
    return PresetService.reorderLcdGroups(preset, nextOrder);
  }

  /**
   * 音声グループの並び順を変更して 1 からの連番へ再採番し、全 `"group:<番号>"` 参照を自動リマップする
   */
  static reorderAudioGroups(
    preset: RoutePreset,
    orderedGroupNos: string[],
  ): Record<string, string> {
    if (!preset.audioGroups) {
      preset.audioGroups = {};
      return {};
    }

    const entries = PresetService.getSortedGroupEntries(preset.audioGroups);
    const entryMap = new Map(entries);
    const orderedKeys: string[] = [];
    const seen = new Set<string>();

    for (const key of orderedGroupNos) {
      if (entryMap.has(key) && !seen.has(key)) {
        orderedKeys.push(key);
        seen.add(key);
      }
    }
    for (const [key] of entries) {
      if (!seen.has(key)) {
        orderedKeys.push(key);
        seen.add(key);
      }
    }

    const remap: Record<string, string> = {};
    const nextAudioGroups: Record<string, AudioGroup> = {};
    orderedKeys.forEach((oldKey, idx) => {
      const newKey = String(idx + 1);
      remap[oldKey] = newKey;
      const group = entryMap.get(oldKey);
      if (group) {
        nextAudioGroups[newKey] = group;
      }
    });
    preset.audioGroups = nextAudioGroups;

    const remapTargetRef = (
      targetId: string | undefined,
    ): string | undefined => {
      if (!targetId || !targetId.startsWith("group:")) return targetId;
      const oldNo = targetId.slice(6);
      const newNo = remap[oldNo];
      return newNo !== undefined ? `group:${newNo}` : targetId;
    };

    preset.commonAudio.arriveOpenAudioId = remapTargetRef(
      preset.commonAudio.arriveOpenAudioId,
    );
    preset.commonAudio.departCloseAudioId = remapTargetRef(
      preset.commonAudio.departCloseAudioId,
    );
    preset.commonAudio.chimeAudioId = remapTargetRef(
      preset.commonAudio.chimeAudioId,
    );
    for (const dirOv of Object.values(preset.commonAudio.byDirection ?? {})) {
      if (!dirOv) continue;
      dirOv.arriveOpenAudioId = remapTargetRef(dirOv.arriveOpenAudioId);
      dirOv.departCloseAudioId = remapTargetRef(dirOv.departCloseAudioId);
      dirOv.chimeAudioId = remapTargetRef(dirOv.chimeAudioId);
    }

    for (const dir of Object.values(preset.directions)) {
      for (const step of dir.preStartSteps ?? []) {
        step.playAudioId = remapTargetRef(step.playAudioId);
      }
      for (const stop of dir.stops) {
        stop.announceAudioId = remapTargetRef(stop.announceAudioId);
        if (stop.override?.phases) {
          for (const ph of Object.values(stop.override.phases)) {
            if (ph) ph.audioTargetId = remapTargetRef(ph.audioTargetId);
          }
        }
        for (const ex of stop.override?.afterSteps ?? []) {
          ex.playAudioId = remapTargetRef(ex.playAudioId);
        }
      }
    }

    for (const slot of Object.values(preset.audioSlots ?? {})) {
      if (slot.defaultItemId !== undefined) {
        slot.defaultItemId = remapTargetRef(slot.defaultItemId) ?? "";
      }
      for (const [stopNo, val] of Object.entries(slot.items)) {
        slot.items[stopNo] = remapTargetRef(val) ?? val;
      }
    }
    for (const intr of preset.interrupts ?? []) {
      intr.playAudioId = remapTargetRef(intr.playAudioId);
    }

    return remap;
  }

  /**
   * 指定した音声グループを1つ前または後ろへ移動し、全 `"group:<番号>"` 参照を自動リマップする
   */
  static moveAudioGroup(
    preset: RoutePreset,
    groupNo: string,
    direction: -1 | 1,
  ): Record<string, string> | null {
    const keys = PresetService.getSortedGroupEntries(preset.audioGroups).map(
      ([key]) => key,
    );
    const idx = keys.indexOf(groupNo);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= keys.length) {
      return null;
    }
    const nextOrder = [...keys];
    [nextOrder[idx], nextOrder[targetIdx]] = [
      nextOrder[targetIdx],
      nextOrder[idx],
    ];
    return PresetService.reorderAudioGroups(preset, nextOrder);
  }

  /**
   * プリセットの初期レイヤー番号マップ（全て0）を生成する
   */
  static createInitialLayerIndices(
    preset: RoutePreset,
  ): Record<string, number | null> {
    const indices: Record<string, number | null> = {};
    for (const key of Object.keys(preset.layerSlots)) {
      indices[key] = 0;
    }
    return indices;
  }

  /**
   * 画像レイヤースロットと現在のインデックス（および方向）から、表示すべき画像ハッシュIDを解決する
   */
  static resolveLayerImageHash(
    slot: LayerSlot | undefined,
    activeIdx: LayerOperationValue | undefined,
    direction: DirectionId = "outbound",
  ): string {
    if (
      !slot ||
      activeIdx === null ||
      activeIdx === undefined ||
      activeIdx === "+1"
    ) {
      return "";
    }

    const itemsMap = slot.directionItems?.[direction] ?? slot.items;
    const numericIdx = Number(activeIdx);
    if (!Number.isFinite(numericIdx)) {
      return slot.defaultItemId || "";
    }

    if (slot.linkedToCsvStop === false) {
      return itemsMap[String(numericIdx)] || slot.defaultItemId || "";
    }

    if (numericIdx < 0) {
      return slot.defaultItemId || "";
    }

    let bestKey = -1;
    let bestHash = "";
    for (const [rawKey, candidate] of Object.entries(itemsMap)) {
      if (!candidate) continue;
      if (!/^\d+$/.test(rawKey)) continue;
      const keyNum = Number(rawKey);
      if (
        Number.isSafeInteger(keyNum) &&
        keyNum >= 0 &&
        keyNum <= numericIdx &&
        keyNum > bestKey
      ) {
        bestKey = keyNum;
        bestHash = candidate;
      }
    }

    return bestHash || slot.defaultItemId || "";
  }

  /**
   * 指定方向で実行すべき始発前ステップ配列を解決する
   * 上り方向で個別の始発前ステップが未設定の場合は、下り方向の設定を共通設定として継承する
   */
  static resolvePreStartSteps(
    preset: RoutePreset,
    direction: DirectionId,
  ): StopExceptionStep[] {
    const ownSteps = preset.directions[direction]?.preStartSteps ?? [];
    if (ownSteps.length > 0) {
      return ownSteps;
    }
    if (direction === "inbound") {
      return preset.directions.outbound?.preStartSteps ?? [];
    }
    return [];
  }

  /**
   * 指定方向のマスター停留所配列・便別停車リスト・開閉サイクル設定・停留所子階層オーバーライドから、
   * 車載器で実行する全アクションステップ配列を自動構築する
   * @param preset 対象のプリセット
   * @param direction 運行方向（"outbound" | "inbound"）
   * @param tripStops 選択中便の停車リスト（省略時は当該方向の全マスター停留所を停車扱い）
   * @returns 実行用の ActionStep 配列
   */
  static buildEffectiveActions(
    preset: RoutePreset,
    direction: DirectionId = "outbound",
    tripStops?: StopSchedule[],
  ): ActionStep[] {
    const dirConfig = preset.directions[direction];
    const masterStops = dirConfig?.stops ?? [];

    const targets: {
      name: string;
      tripStopIdx: number;
      masterIdx: number;
      masterStop: MasterStop | undefined;
    }[] =
      tripStops && tripStops.length > 0
        ? tripStops.map((stop, idx) => {
            const resolvedMaster =
              typeof stop.masterIndex === "number" &&
              stop.masterIndex >= 0 &&
              stop.masterIndex < masterStops.length
                ? stop.masterIndex
                : masterStops.findIndex((m) => m.name === stop.name);
            const finalMaster = resolvedMaster >= 0 ? resolvedMaster : idx;
            return {
              name: stop.name,
              tripStopIdx: idx,
              masterIdx: finalMaster,
              masterStop: masterStops[finalMaster],
            };
          })
        : masterStops.map((stop, idx) => ({
            name: stop.name,
            tripStopIdx: idx,
            masterIdx: idx,
            masterStop: stop,
          }));

    if (targets.length === 0) {
      return [];
    }

    const result: ActionStep[] = [];
    const linkedLayerKeys = Object.entries(preset.layerSlots)
      .filter(([, slot]) => slot.linkedToCsvStop !== false)
      .map(([key]) => key);

    const pushExceptionSteps = (
      steps: StopExceptionStep[] | undefined,
      insertAfterStopIdx: number,
    ): void => {
      for (const ex of steps ?? []) {
        result.push({
          stepNo: result.length + 1,
          label: ex.label || "特別案内",
          insertAfterStopIdx,
          playAudioId: ex.playAudioId,
          setLcdGroupNo: ex.setLcdGroupNo,
          setLayers: ex.setLayers ? { ...ex.setLayers } : undefined,
        });
      }
    };

    // 始発前の例外ステップ (-1)（上り未設定時は下り設定を共通継承）
    pushExceptionSteps(
      PresetService.resolvePreStartSteps(preset, direction),
      -1,
    );

    const effectiveCommon = PresetService.resolveEffectiveCommonAudio(
      preset,
      direction,
    );
    const effectiveChimeId =
      effectiveCommon.chimeAudioId &&
      effectiveCommon.chimeAudioId !== "__NONE__"
        ? effectiveCommon.chimeAudioId
        : undefined;
    const doorEnabled = preset.doorOperationEnabled;
    const standardPhases: {
      id: StandardPhaseId;
      label: string;
      first: boolean;
      middle: boolean;
      last: boolean;
      defaultLcdGroupNo?: number;
      defaultAudioId?: string;
    }[] = doorEnabled
      ? [
          {
            id: "announce",
            label: "案内",
            first: false,
            middle: true,
            last: true,
            defaultLcdGroupNo: effectiveCommon.defaultAnnounceLcdGroupNo,
            defaultAudioId: undefined,
          },
          {
            id: "arrive_open",
            label: "開け",
            first: true,
            middle: true,
            last: true,
            defaultLcdGroupNo: effectiveCommon.defaultArriveLcdGroupNo,
            defaultAudioId: effectiveCommon.arriveOpenAudioId,
          },
          {
            id: "depart_close",
            label: "閉め",
            first: true,
            middle: true,
            last: false,
            defaultLcdGroupNo: effectiveCommon.defaultDepartLcdGroupNo,
            defaultAudioId: effectiveCommon.departCloseAudioId,
          },
        ]
      : [
          {
            id: "announce",
            label: "案内",
            first: true,
            middle: true,
            last: true,
            defaultLcdGroupNo: effectiveCommon.defaultAnnounceLcdGroupNo,
            defaultAudioId: undefined,
          },
        ];

    const lastIdx = targets.length - 1;
    targets.forEach(
      ({ name: stopName, tripStopIdx, masterIdx, masterStop }) => {
        const isFirst = tripStopIdx === 0;
        const isLast = tripStopIdx === lastIdx && lastIdx > 0;
        const isMiddle = !isFirst && !isLast;
        const phaseOverrides = masterStop?.override?.phases;

        const activePhases = standardPhases.filter((ph) => {
          const ov = phaseOverrides?.[ph.id];
          if (typeof ov?.enabled === "boolean") {
            return ov.enabled;
          }
          return (
            (isFirst && ph.first) ||
            (isMiddle && ph.middle) ||
            (isLast && ph.last)
          );
        });

        activePhases.forEach((ph, pIdx) => {
          const isFirstPhaseOfStop = pIdx === 0;
          const setLayers: Record<string, LayerOperationValue> = {};
          if (isFirstPhaseOfStop) {
            for (const key of linkedLayerKeys) {
              setLayers[key] = masterIdx;
            }
          }

          const ov = phaseOverrides?.[ph.id];
          let resolvedAudioId: string | undefined;
          if (ov?.audioTargetId && ov.audioTargetId.length > 0) {
            resolvedAudioId = ov.audioTargetId;
          } else if (ph.id === "announce") {
            resolvedAudioId = masterStop?.announceAudioId || undefined;
          } else {
            resolvedAudioId = ph.defaultAudioId || undefined;
          }

          const resolvedLcdGroupNo = ov?.lcdGroupNo ?? ph.defaultLcdGroupNo;
          const prependAudioId =
            ph.id === "announce" &&
            effectiveChimeId !== undefined &&
            Boolean(resolvedAudioId) &&
            resolvedAudioId !== "__NONE__"
              ? effectiveChimeId
              : undefined;

          result.push({
            stepNo: result.length + 1,
            label: `${stopName}（${ph.label}）`,
            phaseId: ph.id,
            stopId: masterStop?.id,
            setStopIndex: isFirstPhaseOfStop ? tripStopIdx : undefined,
            masterStopIndex: isFirstPhaseOfStop ? masterIdx : undefined,
            setLcdGroupNo: resolvedLcdGroupNo,
            setLayers: isFirstPhaseOfStop ? setLayers : undefined,
            ...(prependAudioId ? { prependAudioId } : {}),
            playAudioId: resolvedAudioId,
            playAudioSlots: [],
          });
        });

        // 停留所直後の例外差し込みステップ
        pushExceptionSteps(masterStop?.override?.afterSteps, masterIdx);
      },
    );

    return result;
  }

  /**
   * 音声レイヤースロットと現在の停留所インデックスから、再生すべき音声ID（または "group:番号"）を解決する
   */
  static resolveAudioSlotTargetId(
    slot: AudioSlot | undefined,
    stopIndex: number,
  ): string {
    if (!slot) return "";

    if (!slot.linkedToCsvStop) {
      return slot.defaultItemId && slot.defaultItemId !== "__NONE__"
        ? slot.defaultItemId
        : "";
    }

    if (slot.inheritPrevious) {
      if (!Number.isFinite(stopIndex) || stopIndex < 0) {
        return slot.defaultItemId && slot.defaultItemId !== "__NONE__"
          ? slot.defaultItemId
          : "";
      }
      let bestKey = -1;
      let bestVal = "";
      for (const [rawKey, candidate] of Object.entries(slot.items)) {
        if (!candidate) continue;
        if (!/^\d+$/.test(rawKey)) continue;
        const keyNum = Number(rawKey);
        if (
          Number.isSafeInteger(keyNum) &&
          keyNum >= 0 &&
          keyNum <= stopIndex &&
          keyNum > bestKey
        ) {
          bestKey = keyNum;
          bestVal = candidate;
        }
      }
      if (bestVal === "__NONE__") return "";
      if (bestVal) return bestVal;
      return slot.defaultItemId && slot.defaultItemId !== "__NONE__"
        ? slot.defaultItemId
        : "";
    }

    const direct = slot.items[String(stopIndex)];
    if (direct === "__NONE__") return "";
    if (direct) return direct;
    return slot.defaultItemId && slot.defaultItemId !== "__NONE__"
      ? slot.defaultItemId
      : "";
  }

  /**
   * ステップまたは割り込みに明示的な無音化（`"__NONE__"`）指定が含まれるか判定する
   */
  static hasExplicitMuteTarget(
    preset: RoutePreset,
    stopIndex: number,
    playAudioSlots?: string[],
    directAudioId?: string,
  ): boolean {
    if (directAudioId === "__NONE__") return true;

    for (const slotKey of playAudioSlots ?? []) {
      const slot = preset.audioSlots?.[slotKey];
      if (!slot) continue;

      if (!slot.linkedToCsvStop) {
        if (slot.defaultItemId === "__NONE__") return true;
        continue;
      }

      if (slot.inheritPrevious) {
        if (!Number.isFinite(stopIndex) || stopIndex < 0) {
          if (slot.defaultItemId === "__NONE__") return true;
          continue;
        }
        let bestKey = -1;
        let bestVal = "";
        for (const [rawKey, candidate] of Object.entries(slot.items)) {
          if (!candidate) continue;
          if (!/^\d+$/.test(rawKey)) continue;
          const keyNum = Number(rawKey);
          if (
            Number.isSafeInteger(keyNum) &&
            keyNum >= 0 &&
            keyNum <= stopIndex &&
            keyNum > bestKey
          ) {
            bestKey = keyNum;
            bestVal = candidate;
          }
        }
        if (bestVal === "__NONE__") return true;
        if (!bestVal && slot.defaultItemId === "__NONE__") return true;
        continue;
      }

      const direct = slot.items[String(stopIndex)];
      if (direct === "__NONE__") return true;
      if (!direct && slot.defaultItemId === "__NONE__") return true;
    }

    return false;
  }

  /**
   * 先頭(0)から指定インデックスまでのアクションステップを順に畳み込み、
   * 停留所インデックス・LCDグループ番号・各レイヤー番号を算出する
   */
  static resolveStateUpTo(
    preset: RoutePreset,
    targetIdx: number,
    maxStopIdx: number = Infinity,
    effectiveActions: ActionStep[] = [],
  ): ResolvedActionState {
    const defaultGroupNo =
      PresetService.getSortedGroupEntries(preset.lcdGroups)[0]?.[0] ?? "1";
    const layerIndices = PresetService.createInitialLayerIndices(preset);
    const initialMasterStopIndex =
      effectiveActions.find((step) => step.masterStopIndex !== undefined)
        ?.masterStopIndex ?? 0;

    if (targetIdx < 0 || effectiveActions.length === 0) {
      return {
        stopIndex: 0,
        masterStopIndex: initialMasterStopIndex,
        lcdGroupNo: defaultGroupNo,
        layerIndices,
      };
    }

    const clampedIdx = Math.min(targetIdx, effectiveActions.length - 1);
    let stopIndex = 0;
    let masterStopIndex = initialMasterStopIndex;
    let lcdGroupNo = defaultGroupNo;

    for (let i = 0; i <= clampedIdx; i++) {
      const step = effectiveActions[i];
      if (!step) continue;

      if (step.setStopIndex !== undefined) {
        stopIndex =
          step.setStopIndex === "+1"
            ? Math.min(maxStopIdx, stopIndex + 1)
            : Math.min(maxStopIdx, step.setStopIndex);
        masterStopIndex =
          step.masterStopIndex !== undefined ? step.masterStopIndex : stopIndex;
      } else if (step.masterStopIndex !== undefined) {
        masterStopIndex = step.masterStopIndex;
      }

      if (step.setLcdGroupNo !== undefined) {
        lcdGroupNo = String(step.setLcdGroupNo);
      }

      if (step.setLayers) {
        for (const [slotKey, op] of Object.entries(step.setLayers)) {
          if (op === "+1") {
            const current = layerIndices[slotKey];
            layerIndices[slotKey] =
              typeof current === "number" ? current + 1 : 0;
          } else if (typeof op === "number" || op === null) {
            layerIndices[slotKey] = op;
          }
        }
      }
    }

    return { stopIndex, masterStopIndex, lcdGroupNo, layerIndices };
  }

  /**
   * 指定された停留所インデックスへ到達する最初のアクションステップインデックスを算出する
   */
  static findFirstActionIndexForStop(
    preset: RoutePreset,
    effectiveActions: ActionStep[],
    targetStopIdx: number,
    maxStopIdx: number = Infinity,
  ): number {
    if (!preset || targetStopIdx < 0 || effectiveActions.length === 0) {
      return -1;
    }

    if (targetStopIdx === 0) {
      for (let i = 0; i < effectiveActions.length; i++) {
        const step = effectiveActions[i];
        if (!step) continue;
        if (step.setStopIndex === 0) {
          return i;
        }
      }
      const nonPreStartIdx = effectiveActions.findIndex(
        (step) => step.insertAfterStopIdx !== -1,
      );
      return nonPreStartIdx >= 0 ? nonPreStartIdx : 0;
    }

    let stopIndex = 0;
    for (let i = 0; i < effectiveActions.length; i++) {
      const step = effectiveActions[i];
      if (!step) continue;

      if (step.setStopIndex !== undefined) {
        stopIndex =
          step.setStopIndex === "+1"
            ? Math.min(maxStopIdx, stopIndex + 1)
            : Math.min(maxStopIdx, step.setStopIndex);
      }

      if (stopIndex === targetStopIdx) {
        return i;
      }
    }

    return -1;
  }

  /**
   * 現在の停留所・ステップ位置から、次にスキップ可能な停留所インデックスを返す
   */
  static findNextStopIndex(
    preset: RoutePreset,
    effectiveActions: ActionStep[],
    currentActionIdx: number,
    currentStopIdx: number,
    totalStops: number,
  ): number | null {
    if (effectiveActions.length === 0 || totalStops <= 1) {
      return null;
    }

    const maxStopIdx = totalStops - 1;
    const baseStopIdx = currentActionIdx < 0 ? 0 : currentStopIdx;

    for (let stopIdx = baseStopIdx + 1; stopIdx <= maxStopIdx; stopIdx++) {
      const targetActionIdx = PresetService.findFirstActionIndexForStop(
        preset,
        effectiveActions,
        stopIdx,
        maxStopIdx,
      );
      if (targetActionIdx > currentActionIdx) {
        return stopIdx;
      }
    }

    return null;
  }

  /**
   * 車載器および VR オーバーレイ向けの操作ボタン状態（ドア開け・閉めの排他制御と次停留所進行先）を算出する
   */
  static resolveDriverControlState(params: {
    preset: RoutePreset;
    effectiveActions: ActionStep[];
    tripStops: StopSchedule[];
    currentActionIdx: number;
    currentStopIdx: number;
    nextContinuousTripShortLabel: string;
  }): DriverControlState {
    const {
      preset,
      effectiveActions,
      tripStops,
      currentActionIdx,
      currentStopIdx,
      nextContinuousTripShortLabel,
    } = params;
    const doorOperationEnabled = Boolean(preset.doorOperationEnabled);

    if (effectiveActions.length === 0 || tripStops.length === 0) {
      return {
        doorOperationEnabled,
        isDoorOpen: false,
        openActionIdx: -1,
        closeActionIdx: -1,
        canDoorOpen: false,
        canDoorClose: false,
        nextActionKind: "none",
        nextTargetIdx: -1,
        nextButtonLabel: "次",
        canPrimaryNext: false,
        statusBadgeLabel: "",
      };
    }

    const maxStopIdx = Math.max(0, tripStops.length - 1);
    const actionStopIndices: number[] = [];
    let runningStopIdx = 0;
    for (let i = 0; i < effectiveActions.length; i++) {
      const step = effectiveActions[i];
      if (step?.insertAfterStopIdx === -1) {
        actionStopIndices.push(-1);
        continue;
      }
      if (step?.setStopIndex !== undefined) {
        runningStopIdx =
          step.setStopIndex === "+1"
            ? Math.min(maxStopIdx, runningStopIdx + 1)
            : Math.min(maxStopIdx, step.setStopIndex);
      }
      actionStopIndices.push(runningStopIdx);
    }

    const currentStep =
      currentActionIdx >= 0 ? effectiveActions[currentActionIdx] : undefined;

    if (doorOperationEnabled) {
      let openActionIdx = -1;
      let closeActionIdx = -1;
      for (let i = 0; i < effectiveActions.length; i++) {
        if (actionStopIndices[i] !== currentStopIdx) continue;
        const ph = effectiveActions[i]?.phaseId;
        if (ph === "arrive_open" && openActionIdx < 0) openActionIdx = i;
        if (ph === "depart_close" && closeActionIdx < 0) closeActionIdx = i;
      }

      const isDoorOpen =
        currentActionIdx >= 0 &&
        actionStopIndices[currentActionIdx] === currentStopIdx &&
        openActionIdx >= 0 &&
        currentActionIdx >= openActionIdx &&
        (closeActionIdx < 0 || currentActionIdx < closeActionIdx);

      const canDoorOpen = openActionIdx >= 0 && !isDoorOpen;
      const canDoorClose =
        openActionIdx >= 0
          ? closeActionIdx >= 0 && isDoorOpen
          : closeActionIdx >= 0 && currentActionIdx !== closeActionIdx;

      let nextActionKind: "step" | "next_trip" | "none" = "none";
      let nextTargetIdx = -1;
      let nextButtonLabel = "終点";

      // 現在位置の直後で次停留所へ移る前に未実行の例外差し込みステップがあれば優先実行する
      let pendingExceptionIdx = -1;
      for (let i = currentActionIdx + 1; i < effectiveActions.length; i++) {
        if (actionStopIndices[i] > currentStopIdx) break;
        if (!effectiveActions[i]?.phaseId) {
          pendingExceptionIdx = i;
          break;
        }
      }

      if (pendingExceptionIdx >= 0) {
        nextActionKind = "step";
        nextTargetIdx = pendingExceptionIdx;
        nextButtonLabel =
          effectiveActions[pendingExceptionIdx]?.label?.trim() || "次";
      } else {
        const nextStopIdx = PresetService.findNextStopIndex(
          preset,
          effectiveActions,
          currentActionIdx,
          currentStopIdx,
          tripStops.length,
        );
        if (nextStopIdx !== null) {
          const targetIdx = PresetService.findFirstActionIndexForStop(
            preset,
            effectiveActions,
            nextStopIdx,
            maxStopIdx,
          );
          if (targetIdx >= 0) {
            nextActionKind = "step";
            nextTargetIdx = targetIdx;
            nextButtonLabel = tripStops[nextStopIdx]?.name?.trim() || "次";
          }
        } else {
          const terminalArrived =
            closeActionIdx >= 0
              ? currentActionIdx >= closeActionIdx
              : openActionIdx >= 0
                ? currentActionIdx >= openActionIdx
                : currentActionIdx >= effectiveActions.length - 1;
          if (terminalArrived && nextContinuousTripShortLabel.trim()) {
            nextActionKind = "next_trip";
            nextButtonLabel = `次便 ${nextContinuousTripShortLabel.trim()}`;
          }
        }
      }

      const statusBadgeLabel =
        currentActionIdx < 0
          ? "待機中"
          : currentStep && !currentStep.phaseId
            ? currentStep.label
            : isDoorOpen
              ? "開扉中"
              : "";

      return {
        doorOperationEnabled: true,
        isDoorOpen,
        openActionIdx,
        closeActionIdx,
        canDoorOpen,
        canDoorClose,
        nextActionKind,
        nextTargetIdx,
        nextButtonLabel,
        canPrimaryNext: nextActionKind !== "none",
        statusBadgeLabel,
      };
    }

    // ドア開閉なし（1ボタンシンプル進行）
    let nextActionKind: "step" | "next_trip" | "none" = "none";
    let nextTargetIdx = -1;
    let nextButtonLabel = "終点";

    if (currentActionIdx + 1 < effectiveActions.length) {
      const targetIdx = currentActionIdx + 1;
      const nextStep = effectiveActions[targetIdx];
      const targetStopIdx = actionStopIndices[targetIdx] ?? 0;
      nextActionKind = "step";
      nextTargetIdx = targetIdx;
      if (nextStep && !nextStep.phaseId) {
        nextButtonLabel = nextStep.label?.trim() || "次";
      } else if (currentActionIdx < 0 && targetStopIdx === 0) {
        nextButtonLabel = "開始";
      } else {
        nextButtonLabel = tripStops[targetStopIdx]?.name?.trim() || "次";
      }
    } else if (nextContinuousTripShortLabel.trim()) {
      nextActionKind = "next_trip";
      nextButtonLabel = `次便 ${nextContinuousTripShortLabel.trim()}`;
    }

    const statusBadgeLabel =
      currentActionIdx < 0
        ? "待機中"
        : currentStep && !currentStep.phaseId
          ? currentStep.label
          : "";

    return {
      doorOperationEnabled: false,
      isDoorOpen: false,
      openActionIdx: -1,
      closeActionIdx: -1,
      canDoorOpen: false,
      canDoorClose: false,
      nextActionKind,
      nextTargetIdx,
      nextButtonLabel,
      canPrimaryNext: nextActionKind !== "none",
      statusBadgeLabel,
    };
  }

  /**
   * 連続再生グループから方向フィルタ付きの正規化済みアイテム配列を取得する（旧 audioIds のみのデータにも後方互換）
   */
  static getAudioGroupItems(group: AudioGroup | undefined): AudioGroupItem[] {
    if (!group) return [];
    if (Array.isArray(group.items) && group.items.length > 0) {
      return group.items
        .filter(
          (it) => typeof it?.audioId === "string" && it.audioId.length > 0,
        )
        .map((it) => ({
          audioId: it.audioId,
          direction:
            it.direction === "outbound" || it.direction === "inbound"
              ? it.direction
              : "both",
        }));
    }
    return (group.audioIds ?? [])
      .filter((id) => typeof id === "string" && id.length > 0)
      .map((audioId) => ({ audioId, direction: "both" as const }));
  }

  /**
   * 連続再生グループの `items` と後方互換用 `audioIds` を同期更新する
   */
  static syncAudioGroupItems(group: AudioGroup, items: AudioGroupItem[]): void {
    const normalized: AudioGroupItem[] = items
      .filter((it) => typeof it?.audioId === "string" && it.audioId.length > 0)
      .map((it) => ({
        audioId: it.audioId,
        direction:
          it.direction === "outbound" || it.direction === "inbound"
            ? it.direction
            : "both",
      }));
    group.items = normalized;
    group.audioIds = normalized.map((it) => it.audioId);
  }

  /**
   * 指定方向に対する実効的な共通音声・既定 LCD 設定を解決する（未指定項目は共通設定を継承）
   */
  static resolveEffectiveCommonAudio(
    preset: RoutePreset,
    direction: DirectionId,
  ): DirectionalCommonAudioOverride {
    const base = preset.commonAudio;
    const ov = base.byDirection?.[direction];
    return {
      arriveOpenAudioId:
        ov?.arriveOpenAudioId && ov.arriveOpenAudioId.length > 0
          ? ov.arriveOpenAudioId
          : base.arriveOpenAudioId,
      departCloseAudioId:
        ov?.departCloseAudioId && ov.departCloseAudioId.length > 0
          ? ov.departCloseAudioId
          : base.departCloseAudioId,
      chimeAudioId:
        ov?.chimeAudioId && ov.chimeAudioId.length > 0
          ? ov.chimeAudioId
          : base.chimeAudioId,
      defaultAnnounceLcdGroupNo:
        ov?.defaultAnnounceLcdGroupNo ?? base.defaultAnnounceLcdGroupNo,
      defaultArriveLcdGroupNo:
        ov?.defaultArriveLcdGroupNo ?? base.defaultArriveLcdGroupNo,
      defaultDepartLcdGroupNo:
        ov?.defaultDepartLcdGroupNo ?? base.defaultDepartLcdGroupNo,
    };
  }

  /**
   * 単体音声IDまたは音声グループID("group:番号")から再生対象のObject URL配列とファイル名配列を解決する
   * @param direction 現在の運行方向（指定時は "both" または一致方向のグループアイテムのみ抽出、省略時は全件）
   */
  static resolveAudioSequence(
    preset: RoutePreset,
    audioUrls: Record<string, string>,
    targetId?: string,
    direction?: DirectionId,
  ): { urls: string[]; fileNames: string[] } {
    if (!targetId || targetId === "__NONE__") {
      return { urls: [], fileNames: [] };
    }

    if (targetId.startsWith("group:")) {
      const groupNo = targetId.slice(6);
      const group = preset.audioGroups?.[groupNo];
      const items = PresetService.getAudioGroupItems(group);
      if (items.length === 0) {
        return { urls: [], fileNames: [] };
      }
      const urls: string[] = [];
      const fileNames: string[] = [];
      for (const item of items) {
        if (
          direction &&
          item.direction &&
          item.direction !== "both" &&
          item.direction !== direction
        ) {
          continue;
        }
        const url = audioUrls[item.audioId];
        const fName = preset.audios[item.audioId]?.fileName;
        if (url) urls.push(url);
        if (fName) fileNames.push(fName);
      }
      return { urls, fileNames };
    }

    const firstFileName = preset.audios[targetId]?.fileName ?? "";
    const url = audioUrls[targetId];
    return {
      urls: url ? [url] : [],
      fileNames: firstFileName ? [firstFileName] : [],
    };
  }

  /**
   * ステップまたは割り込みで指定された音声スロット配列および直接指定IDから、
   * 再生URL配列とファイル名配列を解決する
   */
  static resolveStepAudios(
    preset: RoutePreset,
    audioUrls: Record<string, string>,
    stopIndex: number,
    playAudioSlots?: string[],
    directAudioId?: string,
    direction?: DirectionId,
    prependAudioId?: string,
  ): { urls: string[]; fileNames: string[] } {
    const bodyUrls: string[] = [];
    const bodyFileNames: string[] = [];

    for (const slotKey of playAudioSlots ?? []) {
      const slot = preset.audioSlots?.[slotKey];
      const targetId = PresetService.resolveAudioSlotTargetId(slot, stopIndex);
      if (!targetId) continue;

      const seq = PresetService.resolveAudioSequence(
        preset,
        audioUrls,
        targetId,
        direction,
      );
      bodyUrls.push(...seq.urls);
      bodyFileNames.push(...seq.fileNames);
    }

    if (directAudioId && directAudioId !== "__NONE__") {
      const seq = PresetService.resolveAudioSequence(
        preset,
        audioUrls,
        directAudioId,
        direction,
      );
      bodyUrls.push(...seq.urls);
      bodyFileNames.push(...seq.fileNames);
    }

    const hasBodyAudio = bodyUrls.length > 0 || bodyFileNames.length > 0;
    if (
      hasBodyAudio &&
      directAudioId !== "__NONE__" &&
      prependAudioId &&
      prependAudioId !== "__NONE__"
    ) {
      const prependSeq = PresetService.resolveAudioSequence(
        preset,
        audioUrls,
        prependAudioId,
        direction,
      );
      // 既に案内本体（連続再生グループ等）の先頭が同一チャイムファイルである場合は二重再生を防止する
      const isDuplicateSingleChime =
        prependSeq.fileNames.length === 1 &&
        bodyFileNames.length > 0 &&
        bodyFileNames[0] === prependSeq.fileNames[0];
      if (
        !isDuplicateSingleChime &&
        (prependSeq.urls.length > 0 || prependSeq.fileNames.length > 0)
      ) {
        return {
          urls: [...prependSeq.urls, ...bodyUrls],
          fileNames: [...prependSeq.fileNames, ...bodyFileNames],
        };
      }
    }

    return {
      urls: bodyUrls,
      fileNames: bodyFileNames,
    };
  }

  /**
   * 現在の運行コンテキストから LCD キャンバス用の全動的変数を解決する
   */
  static resolveLcdVariables(ctx: LcdVariableContext): LcdVariableMap {
    const { preset, direction, pattern, trip, stopIndex, masterStopIndex } =
      ctx;
    const dirConfig = preset.directions[direction];
    const masterStops = dirConfig?.stops ?? [];
    const tripStops = trip?.stops ?? [];

    const hasTrip = tripStops.length > 0;
    const clampedStopIdx = hasTrip
      ? Math.max(0, Math.min(stopIndex, tripStops.length - 1))
      : 0;
    const currentTripStop = hasTrip ? tripStops[clampedStopIdx] : undefined;

    const effectiveMasterIdx =
      currentTripStop !== undefined
        ? currentTripStop.masterIndex
        : Math.max(
            0,
            Math.min(masterStopIndex, Math.max(0, masterStops.length - 1)),
          );

    const stopName =
      currentTripStop?.name ?? masterStops[effectiveMasterIdx]?.name ?? "";
    const prevStop =
      hasTrip && clampedStopIdx > 0
        ? (tripStops[clampedStopIdx - 1]?.name ?? "")
        : !hasTrip && effectiveMasterIdx > 0
          ? (masterStops[effectiveMasterIdx - 1]?.name ?? "")
          : "";
    const nextStop =
      hasTrip && clampedStopIdx + 1 < tripStops.length
        ? (tripStops[clampedStopIdx + 1]?.name ?? "")
        : !hasTrip && effectiveMasterIdx + 1 < masterStops.length
          ? (masterStops[effectiveMasterIdx + 1]?.name ?? "")
          : "";
    const afterNextStop =
      hasTrip && clampedStopIdx + 2 < tripStops.length
        ? (tripStops[clampedStopIdx + 2]?.name ?? "")
        : !hasTrip && effectiveMasterIdx + 2 < masterStops.length
          ? (masterStops[effectiveMasterIdx + 2]?.name ?? "")
          : "";

    const prevMasterStop =
      effectiveMasterIdx > 0
        ? (masterStops[effectiveMasterIdx - 1]?.name ?? "")
        : "";
    const nextMasterStop =
      effectiveMasterIdx + 1 < masterStops.length
        ? (masterStops[effectiveMasterIdx + 1]?.name ?? "")
        : "";

    const totalStops = hasTrip ? tripStops.length : masterStops.length;
    const stopNumber =
      totalStops > 0
        ? String((hasTrip ? clampedStopIdx : effectiveMasterIdx) + 1)
        : "0";

    const destination =
      trip?.destination?.trim() ||
      tripStops[tripStops.length - 1]?.name ||
      masterStops[masterStops.length - 1]?.name ||
      "";

    const currentTime =
      ctx.currentTime ??
      (() => {
        const now = ctx.now ?? new Date();
        return `${String(now.getHours()).padStart(2, "0")}:${String(
          now.getMinutes(),
        ).padStart(2, "0")}`;
      })();

    return {
      route_name: preset.meta.routeName.trim() || preset.meta.name.trim(),
      route_color: PresetService.normalizeHexColor(
        preset.meta.routeColor,
        DEFAULT_ROUTE_COLOR,
      ),
      custom_color: PresetService.normalizeHexColor(
        preset.meta.customColor,
        DEFAULT_CUSTOM_COLOR,
      ),
      direction_name:
        dirConfig?.label?.trim() || (direction === "inbound" ? "上り" : "下り"),
      pattern_name: pattern?.name ?? "",
      trip_number: trip?.tripNumber ?? "",
      operation_number: trip?.operationNumber ?? "",
      destination,
      stop_name: stopName,
      prev_stop: prevStop,
      next_stop: nextStop,
      after_next_stop: afterNextStop,
      prev_master_stop: prevMasterStop,
      next_master_stop: nextMasterStop,
      stop_number: stopNumber,
      total_stops: String(totalStops),
      arrival_time: currentTripStop?.arrival ?? "",
      departure_time: currentTripStop?.departure ?? "",
      current_time: currentTime,
    };
  }

  /**
   * テンプレート文字列内の `{variable}` を動的変数マップで一括展開する
   */
  static expandLcdTemplate(template: string, vars: LcdVariableMap): string {
    if (!template || !template.includes("{")) return template;
    return template.replace(/\{([a-z0-9_]+)\}/g, (match, rawKey: string) => {
      if (Object.prototype.hasOwnProperty.call(vars, rawKey)) {
        return vars[rawKey as LcdVariableKey];
      }
      return match;
    });
  }

  /**
   * 色指定文字列内の `{route_color}` / `{custom_color}` を HEX 色へ解決する
   */
  static resolveColorVariable(rawColor: string, vars: LcdVariableMap): string {
    const trimmed = rawColor.trim();
    if (!trimmed || trimmed.toLowerCase() === "transparent") {
      return "transparent";
    }
    return PresetService.expandLcdTemplate(trimmed, vars);
  }

  /**
   * `hideWhenEmptyVar` で指定された動的変数が空文字かどうかを判定する
   * （`"{prev_stop}"` / `"prev_stop"` のどちらの表記も受け付ける）
   */
  static isLcdVariableEmpty(
    vars: LcdVariableMap,
    varExpr: string | undefined,
  ): boolean {
    if (!varExpr || !varExpr.trim()) return false;
    const key = varExpr.trim().replace(/^\{|\}$/g, "");
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return false;
    return vars[key as LcdVariableKey].trim().length === 0;
  }

  /**
   * 画像レイヤースロットを削除し、全スライドの画像要素・例外ステップから孤立参照を解除する
   */
  static removeLayerSlot(preset: RoutePreset, slotKey: string): void {
    delete preset.layerSlots[slotKey];
    for (const group of Object.values(preset.lcdGroups)) {
      for (const slide of group.slides) {
        for (const el of slide.elements) {
          if (
            el.type === "image" &&
            el.sourceMode === "slot" &&
            el.layerSlotKey === slotKey
          ) {
            el.layerSlotKey = "";
          }
        }
      }
    }
    for (const dir of Object.values(preset.directions)) {
      for (const step of dir.preStartSteps ?? []) {
        if (step.setLayers && slotKey in step.setLayers) {
          delete step.setLayers[slotKey];
        }
      }
      for (const stop of dir.stops) {
        for (const ex of stop.override?.afterSteps ?? []) {
          if (ex.setLayers && slotKey in ex.setLayers) {
            delete ex.setLayers[slotKey];
          }
        }
      }
    }
  }

  /**
   * 音声グループを削除し、プリセット内の全 `"group:<番号>"` 参照を解除する
   */
  static removeAudioGroup(preset: RoutePreset, groupNo: string): void {
    if (!preset.audioGroups) return;
    delete preset.audioGroups[groupNo];

    const targetRef = `group:${groupNo}`;
    const clearIfMatch = (val?: string): string | undefined =>
      val === targetRef ? undefined : val;

    if (preset.commonAudio.arriveOpenAudioId === targetRef) {
      preset.commonAudio.arriveOpenAudioId = "";
    }
    if (preset.commonAudio.departCloseAudioId === targetRef) {
      preset.commonAudio.departCloseAudioId = "";
    }
    if (preset.commonAudio.chimeAudioId === targetRef) {
      preset.commonAudio.chimeAudioId = "";
    }
    for (const dirOv of Object.values(preset.commonAudio.byDirection ?? {})) {
      if (!dirOv) continue;
      if (dirOv.arriveOpenAudioId === targetRef) {
        delete dirOv.arriveOpenAudioId;
      }
      if (dirOv.departCloseAudioId === targetRef) {
        delete dirOv.departCloseAudioId;
      }
      if (dirOv.chimeAudioId === targetRef) {
        delete dirOv.chimeAudioId;
      }
    }

    for (const dir of Object.values(preset.directions)) {
      for (const step of dir.preStartSteps ?? []) {
        step.playAudioId = clearIfMatch(step.playAudioId);
      }
      for (const stop of dir.stops) {
        if (stop.announceAudioId === targetRef) stop.announceAudioId = "";
        if (stop.override?.phases) {
          for (const ph of Object.values(stop.override.phases)) {
            if (ph && ph.audioTargetId === targetRef) {
              ph.audioTargetId = "";
            }
          }
        }
        for (const ex of stop.override?.afterSteps ?? []) {
          ex.playAudioId = clearIfMatch(ex.playAudioId);
        }
      }
    }

    for (const slot of Object.values(preset.audioSlots ?? {})) {
      if (slot.defaultItemId === targetRef) slot.defaultItemId = "";
      for (const [no, val] of Object.entries(slot.items)) {
        if (val === targetRef) slot.items[no] = "";
      }
    }
    for (const intr of preset.interrupts ?? []) {
      intr.playAudioId = clearIfMatch(intr.playAudioId);
    }
  }

  /**
   * LCDグループを削除し、共通設定・停留所上書き・例外ステップ・割り込みの参照を解除する
   */
  static removeLcdGroup(preset: RoutePreset, groupNo: string): void {
    delete preset.lcdGroups[groupNo];

    const targetNum = Number(groupNo);
    if (preset.commonAudio.defaultAnnounceLcdGroupNo === targetNum) {
      preset.commonAudio.defaultAnnounceLcdGroupNo = undefined;
    }
    if (preset.commonAudio.defaultArriveLcdGroupNo === targetNum) {
      preset.commonAudio.defaultArriveLcdGroupNo = undefined;
    }
    if (preset.commonAudio.defaultDepartLcdGroupNo === targetNum) {
      preset.commonAudio.defaultDepartLcdGroupNo = undefined;
    }
    for (const dirOv of Object.values(preset.commonAudio.byDirection ?? {})) {
      if (!dirOv) continue;
      if (dirOv.defaultAnnounceLcdGroupNo === targetNum) {
        delete dirOv.defaultAnnounceLcdGroupNo;
      }
      if (dirOv.defaultArriveLcdGroupNo === targetNum) {
        delete dirOv.defaultArriveLcdGroupNo;
      }
      if (dirOv.defaultDepartLcdGroupNo === targetNum) {
        delete dirOv.defaultDepartLcdGroupNo;
      }
    }

    for (const dir of Object.values(preset.directions)) {
      for (const step of dir.preStartSteps ?? []) {
        if (step.setLcdGroupNo === targetNum) step.setLcdGroupNo = undefined;
      }
      for (const stop of dir.stops) {
        if (stop.override?.phases) {
          for (const ph of Object.values(stop.override.phases)) {
            if (ph && ph.lcdGroupNo === targetNum) {
              ph.lcdGroupNo = undefined;
            }
          }
        }
        for (const ex of stop.override?.afterSteps ?? []) {
          if (ex.setLcdGroupNo === targetNum) ex.setLcdGroupNo = undefined;
        }
      }
    }

    for (const intr of preset.interrupts ?? []) {
      if (intr.lcdGroupNo === targetNum) intr.lcdGroupNo = undefined;
    }
  }

  /**
   * 文字列配列に対するチェックボックスON/OFFを切り替える共通ヘルパー
   */
  static toggleKeyInList(
    list: string[] | undefined,
    key: string,
    checked: boolean,
  ): string[] {
    const current = list ?? [];
    if (checked) {
      return current.includes(key) ? current : [...current, key];
    }
    return current.filter((k) => k !== key);
  }

  /**
   * プリセット内で現在参照されている全画像ハッシュIDの集合を返す
   */
  static collectUsedImageIds(preset: RoutePreset): Set<string> {
    const used = new Set<string>();

    for (const grp of Object.values(preset.lcdGroups)) {
      for (const slide of grp.slides) {
        for (const el of slide.elements) {
          if (el.type === "image" && el.sourceMode === "static" && el.imageId) {
            used.add(el.imageId);
          }
        }
      }
    }

    for (const slot of Object.values(preset.layerSlots)) {
      if (slot.defaultItemId) used.add(slot.defaultItemId);
      for (const imgId of Object.values(slot.items)) {
        if (imgId) used.add(imgId);
      }
      for (const dirItems of Object.values(slot.directionItems ?? {})) {
        for (const imgId of Object.values(dirItems ?? {})) {
          if (imgId) used.add(imgId);
        }
      }
    }

    return used;
  }

  /**
   * プリセット内で現在参照されている全音声ハッシュIDの集合を返す
   */
  static collectUsedAudioIds(preset: RoutePreset): Set<string> {
    const used = new Set<string>();
    const addTarget = (targetId?: string): void => {
      if (!targetId || targetId === "__NONE__") return;
      if (targetId.startsWith("group:")) {
        const grp = preset.audioGroups?.[targetId.slice(6)];
        for (const item of PresetService.getAudioGroupItems(grp)) {
          if (item.audioId) used.add(item.audioId);
        }
      } else {
        used.add(targetId);
      }
    };

    addTarget(preset.commonAudio.arriveOpenAudioId);
    addTarget(preset.commonAudio.departCloseAudioId);
    addTarget(preset.commonAudio.chimeAudioId);
    for (const dirOv of Object.values(preset.commonAudio.byDirection ?? {})) {
      if (!dirOv) continue;
      addTarget(dirOv.arriveOpenAudioId);
      addTarget(dirOv.departCloseAudioId);
      addTarget(dirOv.chimeAudioId);
    }

    for (const grp of Object.values(preset.audioGroups ?? {})) {
      for (const item of PresetService.getAudioGroupItems(grp)) {
        if (item.audioId) used.add(item.audioId);
      }
    }

    for (const dir of Object.values(preset.directions)) {
      for (const step of dir.preStartSteps ?? []) {
        addTarget(step.playAudioId);
      }
      for (const stop of dir.stops) {
        addTarget(stop.announceAudioId);
        if (stop.override?.phases) {
          for (const ph of Object.values(stop.override.phases)) {
            addTarget(ph?.audioTargetId);
          }
        }
        for (const ex of stop.override?.afterSteps ?? []) {
          addTarget(ex.playAudioId);
        }
      }
    }

    for (const slot of Object.values(preset.audioSlots ?? {})) {
      addTarget(slot.defaultItemId);
      for (const val of Object.values(slot.items)) {
        addTarget(val);
      }
    }

    for (const intr of preset.interrupts ?? []) {
      addTarget(intr.playAudioId);
    }

    return used;
  }

  /**
   * 指定した音声ハッシュIDがプリセット内で何箇所から参照されているかを数える
   */
  static countAudioReferences(preset: RoutePreset, audioId: string): number {
    let count = 0;
    const check = (val?: string): void => {
      if (val === audioId) count += 1;
    };

    check(preset.commonAudio.arriveOpenAudioId);
    check(preset.commonAudio.departCloseAudioId);
    check(preset.commonAudio.chimeAudioId);
    for (const dirOv of Object.values(preset.commonAudio.byDirection ?? {})) {
      if (!dirOv) continue;
      check(dirOv.arriveOpenAudioId);
      check(dirOv.departCloseAudioId);
      check(dirOv.chimeAudioId);
    }

    for (const grp of Object.values(preset.audioGroups ?? {})) {
      for (const item of PresetService.getAudioGroupItems(grp)) {
        if (item.audioId === audioId) count += 1;
      }
    }
    for (const dir of Object.values(preset.directions)) {
      for (const step of dir.preStartSteps ?? []) check(step.playAudioId);
      for (const stop of dir.stops) {
        check(stop.announceAudioId);
        for (const ph of Object.values(stop.override?.phases ?? {})) {
          check(ph?.audioTargetId);
        }
        for (const ex of stop.override?.afterSteps ?? []) {
          check(ex.playAudioId);
        }
      }
    }
    for (const slot of Object.values(preset.audioSlots ?? {})) {
      check(slot.defaultItemId);
      for (const val of Object.values(slot.items)) {
        check(val);
      }
    }
    for (const intr of preset.interrupts ?? []) {
      check(intr.playAudioId);
    }
    return count;
  }

  /**
   * 現在のマスター停留所数に対して範囲外となったレイヤー連動データ件数を集計する
   */
  static countOutOfRangeStopData(
    preset: RoutePreset,
    direction: DirectionId = "outbound",
  ): OutOfRangeStopDataSummary {
    const masterStopCount = preset.directions[direction]?.stops.length ?? 0;
    if (masterStopCount <= 0) {
      return {
        layerItemCount: 0,
        audioItemCount: 0,
        lcdOverrideCount: 0,
        ghostActionCount: 0,
        totalCount: 0,
      };
    }

    let layerItemCount = 0;
    for (const slot of Object.values(preset.layerSlots ?? {})) {
      if (slot.linkedToCsvStop === false) continue;
      const itemsMap =
        slot.directionItems?.[direction] ??
        (direction === "outbound" ? slot.items : {});
      for (const key of Object.keys(itemsMap)) {
        if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
          layerItemCount += 1;
        }
      }
    }

    return {
      layerItemCount,
      audioItemCount: 0,
      lcdOverrideCount: 0,
      ghostActionCount: 0,
      totalCount: layerItemCount,
    };
  }

  /**
   * 現在のマスター停留所数に対して範囲外となったレイヤー連動データを一括削除する
   */
  static cleanupOutOfRangeStopData(
    preset: RoutePreset,
    direction: DirectionId = "outbound",
  ): OutOfRangeStopDataSummary {
    const summary = PresetService.countOutOfRangeStopData(preset, direction);
    const masterStopCount = preset.directions[direction]?.stops.length ?? 0;
    if (summary.totalCount === 0 || masterStopCount <= 0) return summary;

    for (const slot of Object.values(preset.layerSlots ?? {})) {
      if (slot.linkedToCsvStop === false) continue;
      const itemsMap =
        slot.directionItems?.[direction] ??
        (direction === "outbound" ? slot.items : undefined);
      if (!itemsMap) continue;
      for (const key of Object.keys(itemsMap)) {
        if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
          delete itemsMap[key];
        }
      }
    }

    return summary;
  }

  /**
   * 停留所連動マップ（数値文字列キー）の 2 つのインデックスを入れ替える内部ヘルパー
   */
  private static swapIndexKeysInRecord(
    map: Record<string, string>,
    idxA: number,
    idxB: number,
  ): void {
    const keyA = String(idxA);
    const keyB = String(idxB);
    const hasA = Object.hasOwn(map, keyA);
    const hasB = Object.hasOwn(map, keyB);
    const valA = map[keyA];
    const valB = map[keyB];

    if (hasB) {
      map[keyA] = valB;
    } else {
      delete map[keyA];
    }
    if (hasA) {
      map[keyB] = valA;
    } else {
      delete map[keyB];
    }
  }

  /**
   * 停留所連動マップ（数値文字列キー）から指定インデックスを削除し、後続キーを 1 つ詰める内部ヘルパー
   */
  private static removeIndexKeyInRecord(
    map: Record<string, string>,
    removedIdx: number,
  ): void {
    const rebuilt: Record<string, string> = {};
    for (const [key, val] of Object.entries(map)) {
      if (!/^\d+$/.test(key)) {
        rebuilt[key] = val;
        continue;
      }
      const num = Number(key);
      if (num < removedIdx) {
        rebuilt[key] = val;
      } else if (num > removedIdx) {
        rebuilt[String(num - 1)] = val;
      }
    }
    for (const key of Object.keys(map)) {
      delete map[key];
    }
    Object.assign(map, rebuilt);
  }

  /**
   * 指定方向のマスター停留所 2 件の順序を入れ替え、同一方向の運行便 `masterIndex` と
   * 停留所連動レイヤースロットのインデックス参照を同時に追従更新する
   */
  static swapMasterStopOrder(
    preset: RoutePreset,
    direction: DirectionId,
    idxA: number,
    idxB: number,
  ): boolean {
    const stops = preset.directions[direction]?.stops;
    if (
      !stops ||
      idxA === idxB ||
      idxA < 0 ||
      idxB < 0 ||
      idxA >= stops.length ||
      idxB >= stops.length
    ) {
      return false;
    }

    const temp = stops[idxA];
    stops[idxA] = stops[idxB];
    stops[idxB] = temp;

    for (const trip of preset.trips) {
      if (trip.direction !== direction) continue;
      for (const stop of trip.stops) {
        if (stop.masterIndex === idxA) {
          stop.masterIndex = idxB;
        } else if (stop.masterIndex === idxB) {
          stop.masterIndex = idxA;
        }
      }
    }

    for (const slot of Object.values(preset.layerSlots ?? {})) {
      if (slot.linkedToCsvStop === false) continue;
      const dirMap = slot.directionItems?.[direction];
      if (dirMap) {
        PresetService.swapIndexKeysInRecord(dirMap, idxA, idxB);
      }
      if (direction === "outbound" && slot.items) {
        PresetService.swapIndexKeysInRecord(slot.items, idxA, idxB);
      }
    }

    return true;
  }

  /**
   * 指定方向のマスター停留所を削除し、同一方向の運行便 `masterIndex` と
   * 停留所連動レイヤースロットのインデックス参照を同時に追従更新する
   */
  static removeMasterStopAt(
    preset: RoutePreset,
    direction: DirectionId,
    removedIdx: number,
  ): boolean {
    const stops = preset.directions[direction]?.stops;
    if (!stops || removedIdx < 0 || removedIdx >= stops.length) {
      return false;
    }

    stops.splice(removedIdx, 1);

    for (const trip of preset.trips) {
      if (trip.direction !== direction) continue;
      trip.stops = trip.stops
        .filter((stop) => stop.masterIndex !== removedIdx)
        .map((stop) =>
          typeof stop.masterIndex === "number" && stop.masterIndex > removedIdx
            ? { ...stop, masterIndex: stop.masterIndex - 1 }
            : stop,
        );
    }

    for (const slot of Object.values(preset.layerSlots ?? {})) {
      if (slot.linkedToCsvStop === false) continue;
      const dirMap = slot.directionItems?.[direction];
      if (dirMap) {
        PresetService.removeIndexKeyInRecord(dirMap, removedIdx);
      }
      if (direction === "outbound" && slot.items) {
        PresetService.removeIndexKeyInRecord(slot.items, removedIdx);
      }
    }

    return true;
  }
}
