import type {
  ActionStep,
  AudioGroup,
  AudioSlot,
  LayerOperationValue,
  LayerSlot,
  LcdGroup,
  LcdSlide,
  ProgressionPhase,
  ResolvedActionState,
  RoutePreset,
  StopSchedule,
} from "./types";

/** 路線カラーの既定値 */
export const DEFAULT_ROUTE_COLOR = "#106f10";

/** カスタムテーマ／アクセントカラーの既定値 */
export const DEFAULT_CUSTOM_COLOR = "#106f10";

/** 日本語＋数値自然順ソート用の Collator */
const NATURAL_NAME_COLLATOR = new Intl.Collator("ja", {
  numeric: true,
  sensitivity: "base",
});

/** スライド表示秒数の既定値（秒） */
export const DEFAULT_SLIDE_DURATION_SEC = 8;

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
 * （空欄・null・NaN・無限大・0以下の混入を防止する）
 * @param raw 入力値
 * @param fallback 不正値時のフォールバック秒数
 * @returns 正規化済み秒数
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

/** 停留所数減少時に検出・整理される範囲外データの件数サマリー */
export interface OutOfRangeStopDataSummary {
  layerItemCount: number;
  audioItemCount: number;
  lcdOverrideCount: number;
  ghostActionCount: number;
  totalCount: number;
}

/**
 * プリセットの生成・マイグレーション・状態解決・編集操作を一元管理するサービスクラス
 */
export class PresetService {
  /**
   * 進行パターンのテンプレート（1段階または3段階）を生成する
   * @param pattern "1-step"（案内のみ）または "3-step"（案内・到着・発車）
   * @returns ProgressionPhase の配列
   */
  static createPhaseTemplate(pattern: "1-step" | "3-step"): ProgressionPhase[] {
    if (pattern === "1-step") {
      return [
        {
          id: "phase_announce",
          label: "案内",
          lcdGroupNo: 1,
          playAudioSlots: ["announce"],
          applyAtFirstStop: true,
          applyAtMiddleStops: true,
          applyAtLastStop: true,
        },
      ];
    }

    return [
      {
        id: "phase_announce",
        label: "次停留所案内",
        lcdGroupNo: 1,
        playAudioSlots: ["announce"],
        applyAtFirstStop: false,
        applyAtMiddleStops: true,
        applyAtLastStop: true,
      },
      {
        id: "phase_arrive",
        label: "到着 (ドア開)",
        lcdGroupNo: undefined,
        playAudioSlots: ["arrive"],
        applyAtFirstStop: true,
        applyAtMiddleStops: true,
        applyAtLastStop: true,
      },
      {
        id: "phase_depart",
        label: "発車 (ドア閉)",
        lcdGroupNo: 1,
        playAudioSlots: ["depart"],
        applyAtFirstStop: true,
        applyAtMiddleStops: true,
        applyAtLastStop: false,
      },
    ];
  }

  /**
   * スライド表示秒数（durationSec）を 1〜300 の安全な整数秒へ正規化する
   * @param raw 入力値
   * @param fallback 不正値時のフォールバック秒数
   * @returns 正規化済み秒数
   */
  static normalizeSlideDurationSec(
    raw: unknown,
    fallback: number = DEFAULT_SLIDE_DURATION_SEC,
  ): number {
    return normalizeSlideDuration(raw, fallback);
  }

  /**
   * HEX カラー文字列（#RRGGBB / #RGB）を小文字 6 桁 HEX へ正規化する
   * @param raw 入力カラー文字列
   * @param fallback 不正値・未設定時のフォールバックカラー
   * @returns 正規化された `#rrggbb` 形式文字列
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
   * 初期状態の空プリセットを生成する
   * @returns 初期化された RoutePreset オブジェクト
   */
  static createDefault(): RoutePreset {
    return {
      meta: {
        name: "新規プリセット",
        routeName: "",
        routeColor: DEFAULT_ROUTE_COLOR,
        customColor: DEFAULT_CUSTOM_COLOR,
      },
      images: {},
      layerSlots: {
        stop: { name: "停留所名レイヤー", linkedToCsvStop: true, items: {} },
        fare: { name: "運賃表レイヤー", linkedToCsvStop: true, items: {} },
      },
      audios: {},
      audioGroups: {},
      audioSlots: {
        announce: {
          name: "次停留所放送",
          linkedToCsvStop: true,
          inheritPrevious: false,
          items: {},
        },
        arrive: {
          name: "到着・開扉放送",
          linkedToCsvStop: true,
          inheritPrevious: true,
          items: {},
        },
        depart: {
          name: "発車・閉扉放送",
          linkedToCsvStop: true,
          inheritPrevious: true,
          items: {},
        },
      },
      lcdGroups: {
        "1": {
          name: "通常走行ループ",
          loop: true,
          slides: [
            {
              baseImageId: "",
              durationSec: 8,
              visibleLayers: ["stop", "fare"],
            },
          ],
        },
      },
      stopLcdOverrides: {},
      progressionPhases: PresetService.createPhaseTemplate("3-step"),
      actions: [],
      interrupts: [],
    };
  }

  /**
   * 旧バージョンのプリセット構造を最新構造へ非破壊マイグレーションする
   * @param raw 読み込まれたプリセットオブジェクト
   * @returns マイグレーション済みの RoutePreset
   */
  static ensureMigrated(raw: Partial<RoutePreset>): RoutePreset {
    const defaults = PresetService.createDefault();
    const rawMeta = raw.meta;
    const preset: RoutePreset = {
      meta: {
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
      },
      images: raw.images ?? {},
      layerSlots: raw.layerSlots ?? defaults.layerSlots,
      audios: raw.audios ?? {},
      audioGroups: raw.audioGroups ?? {},
      audioSlots: raw.audioSlots ?? defaults.audioSlots,
      lcdGroups: raw.lcdGroups ?? defaults.lcdGroups,
      stopLcdOverrides: raw.stopLcdOverrides ?? {},
      progressionPhases:
        raw.progressionPhases && raw.progressionPhases.length > 0
          ? raw.progressionPhases
          : defaults.progressionPhases,
      actions: raw.actions ?? [],
      interrupts: raw.interrupts ?? [],
    };

    for (const step of preset.actions) {
      if (!step.playAudioSlots) {
        step.playAudioSlots = [];
      }
    }

    for (const group of Object.values(preset.lcdGroups)) {
      if (!Array.isArray(group.slides)) {
        group.slides = [];
      }
      for (const slide of group.slides) {
        slide.durationSec = normalizeSlideDuration(slide.durationSec);
        if (!Array.isArray(slide.visibleLayers)) {
          slide.visibleLayers = [];
        }
      }
    }

    return preset;
  }

  /**
   * 連番キーを持つレコードを数値昇順で整列したエントリ配列を返す
   * @param record 対象のレコードオブジェクト
   * @returns `[番号文字列, 値]` の数値昇順配列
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
   * @param assets 画像または音声アセットのマップ
   * @returns `[hashId, asset]` の自然順ソート済み配列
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
   * @param record 対象のレコードオブジェクト
   * @returns 次の連番文字列 (例: "1", "2")
   */
  static getNextGroupNumber(record: Record<string, unknown>): string {
    const nums = Object.keys(record)
      .map(Number)
      .filter((n) => !Number.isNaN(n));
    return String((nums.length > 0 ? Math.max(...nums) : 0) + 1);
  }

  /**
   * LCDグループの並び順を変更して 1 からの連番へ再採番し、全参照番号を自動リマップする
   * @param preset 対象のプリセット
   * @param orderedGroupNos 希望する並び順の旧グループ番号配列
   * @returns `旧番号文字列 -> 新番号文字列` のリマップ辞書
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

    for (const phase of preset.progressionPhases) {
      phase.lcdGroupNo = remapNumber(phase.lcdGroupNo);
    }
    if (preset.stopLcdOverrides) {
      for (const phaseMap of Object.values(preset.stopLcdOverrides)) {
        for (const [phaseId, overrideNo] of Object.entries(phaseMap)) {
          const mapped = remapNumber(overrideNo);
          if (mapped !== undefined) {
            phaseMap[phaseId] = mapped;
          }
        }
      }
    }
    for (const step of preset.actions) {
      step.setLcdGroupNo = remapNumber(step.setLcdGroupNo);
    }
    for (const intr of preset.interrupts ?? []) {
      intr.lcdGroupNo = remapNumber(intr.lcdGroupNo);
    }

    return remap;
  }

  /**
   * 指定したLCDグループを1つ前または後ろへ移動し、参照番号を自動リマップする
   * @param preset 対象のプリセット
   * @param groupNo 移動対象のグループ番号文字列
   * @param direction 移動方向 (-1: 上へ, 1: 下へ)
   * @returns 移動が行われた場合はリマップ辞書、範囲外等で未変更時は null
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
   * @param preset 対象のプリセット
   * @param orderedGroupNos 希望する並び順の旧グループ番号配列
   * @returns `旧番号文字列 -> 新番号文字列` のリマップ辞書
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

    for (const slot of Object.values(preset.audioSlots ?? {})) {
      if (slot.defaultItemId !== undefined) {
        slot.defaultItemId = remapTargetRef(slot.defaultItemId) ?? "";
      }
      for (const [stopNo, val] of Object.entries(slot.items)) {
        slot.items[stopNo] = remapTargetRef(val) ?? val;
      }
    }
    for (const step of preset.actions) {
      step.playAudioId = remapTargetRef(step.playAudioId);
    }
    for (const intr of preset.interrupts ?? []) {
      intr.playAudioId = remapTargetRef(intr.playAudioId);
    }

    return remap;
  }

  /**
   * 指定した音声グループを1つ前または後ろへ移動し、全 `"group:<番号>"` 参照を自動リマップする
   * @param preset 対象のプリセット
   * @param groupNo 移動対象のグループ番号文字列
   * @param direction 移動方向 (-1: 上へ, 1: 下へ)
   * @returns 移動が行われた場合はリマップ辞書、範囲外等で未変更時は null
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
   * @param preset 対象のプリセット
   * @returns 各スロットキーを0に初期化したマップ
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
   * 画像レイヤースロットと現在のインデックスから、表示すべき画像ハッシュIDを解決する
   * （対象インデックスが空欄の場合は、それ以前の直近の有効な設定値またはデフォルト画像を継承する）
   * @param slot 対象の画像レイヤースロット
   * @param activeIdx 現在のインデックス
   * @returns 解決された画像ハッシュID（非表示または未設定時は空文字）
   */
  static resolveLayerImageHash(
    slot: LayerSlot | undefined,
    activeIdx: LayerOperationValue | undefined,
  ): string {
    if (
      !slot ||
      activeIdx === null ||
      activeIdx === undefined ||
      activeIdx === "+1"
    ) {
      return "";
    }

    const numericIdx = Number(activeIdx);
    if (!Number.isFinite(numericIdx)) {
      return slot.defaultItemId || "";
    }

    if (slot.linkedToCsvStop === false) {
      return slot.items[String(numericIdx)] || slot.defaultItemId || "";
    }

    if (numericIdx < 0) {
      return slot.defaultItemId || "";
    }

    let bestKey = -1;
    let bestHash = "";
    for (const [rawKey, candidate] of Object.entries(slot.items)) {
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
   * マスター停留所一覧・便別停車リスト・進行フェーズ定義・例外差し込みステップから、
   * 実際に車載器で実行する全アクションステップ配列を自動構築する
   * @param preset 対象のプリセット
   * @param masterStops CSVから抽出されたマスター停留所名配列
   * @param tripStops 現在選択中の便の停車リスト（区間便・通過便対応。省略時は全マスター停留所を停車扱い）
   * @returns 実行用の ActionStep 配列
   */
  static buildEffectiveActions(
    preset: RoutePreset,
    masterStops: string[],
    tripStops?: StopSchedule[],
  ): ActionStep[] {
    const targets: { name: string; tripStopIdx: number; masterIdx: number }[] =
      tripStops && tripStops.length > 0
        ? tripStops.map((stop, idx) => {
            const resolvedMaster =
              typeof stop.masterIndex === "number" && stop.masterIndex >= 0
                ? stop.masterIndex
                : masterStops.indexOf(stop.name);
            return {
              name: stop.name,
              tripStopIdx: idx,
              masterIdx: resolvedMaster >= 0 ? resolvedMaster : idx,
            };
          })
        : masterStops.map((name, idx) => ({
            name,
            tripStopIdx: idx,
            masterIdx: idx,
          }));

    if (targets.length === 0) {
      return preset.actions;
    }

    const result: ActionStep[] = [];
    const linkedLayerKeys = Object.entries(preset.layerSlots)
      .filter(([, slot]) => slot.linkedToCsvStop !== false)
      .map(([key]) => key);

    const pushExceptionsFor = (masterStopIdx: number): void => {
      for (const ex of preset.actions) {
        if (ex.insertAfterStopIdx === masterStopIdx) {
          result.push({ ...ex, stepNo: result.length + 1 });
        }
      }
    };

    // 始発前の例外ステップ (-1)
    pushExceptionsFor(-1);

    const lastIdx = targets.length - 1;
    targets.forEach(({ name: stopName, tripStopIdx, masterIdx }) => {
      const isFirst = tripStopIdx === 0;
      const isLast = tripStopIdx === lastIdx && lastIdx > 0;
      const isMiddle = !isFirst && !isLast;

      const activePhases = preset.progressionPhases.filter(
        (p) =>
          (isFirst && p.applyAtFirstStop) ||
          (isMiddle && p.applyAtMiddleStops) ||
          (isLast && p.applyAtLastStop),
      );

      activePhases.forEach((phase, pIdx) => {
        const isFirstPhaseOfStop = pIdx === 0;
        const setLayers: Record<string, LayerOperationValue> = {};

        if (isFirstPhaseOfStop) {
          for (const key of linkedLayerKeys) {
            setLayers[key] = masterIdx;
          }
        }

        const overrideLcd =
          preset.stopLcdOverrides?.[String(masterIdx)]?.[phase.id];

        result.push({
          stepNo: result.length + 1,
          label: `${stopName} - ${phase.label}`,
          phaseId: phase.id,
          setStopIndex: isFirstPhaseOfStop ? tripStopIdx : undefined,
          masterStopIndex: isFirstPhaseOfStop ? masterIdx : undefined,
          setLcdGroupNo: overrideLcd ?? phase.lcdGroupNo,
          setLayers: isFirstPhaseOfStop ? setLayers : undefined,
          playAudioSlots: [...phase.playAudioSlots],
        });
      });

      // 当該停留所の直後に差し込む例外ステップ（マスター停留所基準）
      pushExceptionsFor(masterIdx);
    });

    return result;
  }

  /**
   * 音声レイヤースロットと現在の停留所インデックスから、再生すべき音声ID（または "group:番号"）を解決する
   * @param slot 対象の音声レイヤースロット
   * @param stopIndex 現在の停留所インデックス
   * @returns 解決された音声IDまたはグループ指定文字列（無音時は空文字）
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
   * @param preset 対象のプリセット
   * @param stopIndex 現在のマスター停留所インデックス
   * @param playAudioSlots チェックされた音声スロットキーの配列
   * @param directAudioId 直接指定された音声IDまたはグループID
   * @returns 明示的な無音化指定が1件でも解決される場合は true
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
   * @param preset 対象のプリセット
   * @param targetIdx 畳み込む最終ステップのインデックス（負数の場合は初期状態）
   * @param maxStopIdx 停留所インデックスの上限値
   * @param effectiveActions 自動構築済みのステップ配列（省略時は preset.actions）
   * @returns 解決された状態オブジェクト
   */
  static resolveStateUpTo(
    preset: RoutePreset,
    targetIdx: number,
    maxStopIdx: number = Infinity,
    effectiveActions: ActionStep[] = preset.actions,
  ): ResolvedActionState {
    const defaultGroupNo = Object.keys(preset.lcdGroups)[0] ?? "1";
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
   * （例外差し込みステップを含め、resolveStateUpTo と同じ畳み込み規則で解決する）
   * @param preset 対象のプリセット
   * @param effectiveActions 自動構築済みのステップ配列
   * @param targetStopIdx 到達先の停留所インデックス（0始まり）
   * @param maxStopIdx 停留所インデックスの上限値
   * @returns 該当する先頭アクションインデックス（見つからない場合は -1）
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
      // レガシー定義で setStopIndex: 0 が明示されない場合は始発前例外以外の先頭を返す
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
   * @param preset 対象のプリセット
   * @param effectiveActions 自動構築済みのステップ配列
   * @param currentActionIdx 現在のアクションステップインデックス（-1 は運行準備中）
   * @param currentStopIdx 現在の停留所インデックス
   * @param totalStops 対象便の全停留所数
   * @returns 次の停留所インデックス（スキップ不可の場合は null）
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
   * 単体音声IDまたは音声グループID("group:番号")から再生対象のObject URL配列とファイル名配列を解決する
   * @param preset 対象のプリセット
   * @param audioUrls 音声ハッシュIDからObject URLへのマップ
   * @param targetId 再生対象のIDまたはグループ指定文字列
   * @returns Object URL配列・ファイル名配列・先頭ファイル名
   */
  static resolveAudioSequence(
    preset: RoutePreset,
    audioUrls: Record<string, string>,
    targetId?: string,
  ): { urls: string[]; fileNames: string[] } {
    if (!targetId) return { urls: [], fileNames: [] };

    if (targetId.startsWith("group:")) {
      const groupNo = targetId.slice(6);
      const group = preset.audioGroups?.[groupNo];
      if (!group || group.audioIds.length === 0) {
        return { urls: [], fileNames: [] };
      }
      const urls: string[] = [];
      const fileNames: string[] = [];
      for (const id of group.audioIds) {
        const url = audioUrls[id];
        const fName = preset.audios[id]?.fileName;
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
   * ステップまたは割り込みで指定された音声スロット配列（および直接指定ID）から、
   * 現在の停留所インデックスに応じた再生URL配列と先頭ファイル名を解決する
   * @param preset 対象のプリセット
   * @param audioUrls 音声ハッシュIDからObject URLへのマップ
   * @param stopIndex 現在の停留所インデックス
   * @param playAudioSlots チェックされた音声スロットキーの配列
   * @param directAudioId 直接指定された音声IDまたはグループID（オプション）
   * @returns 結合されたObject URL配列と先頭ファイル名
   */
  static resolveStepAudios(
    preset: RoutePreset,
    audioUrls: Record<string, string>,
    stopIndex: number,
    playAudioSlots?: string[],
    directAudioId?: string,
  ): { urls: string[]; fileNames: string[] } {
    const allUrls: string[] = [];
    const allFileNames: string[] = [];

    for (const slotKey of playAudioSlots ?? []) {
      const slot = preset.audioSlots?.[slotKey];
      const targetId = PresetService.resolveAudioSlotTargetId(slot, stopIndex);
      if (!targetId) continue;

      const seq = PresetService.resolveAudioSequence(
        preset,
        audioUrls,
        targetId,
      );
      allUrls.push(...seq.urls);
      allFileNames.push(...seq.fileNames);
    }

    if (directAudioId) {
      const seq = PresetService.resolveAudioSequence(
        preset,
        audioUrls,
        directAudioId,
      );
      allUrls.push(...seq.urls);
      allFileNames.push(...seq.fileNames);
    }

    return {
      urls: allUrls,
      fileNames: allFileNames,
    };
  }

  /**
   * 画像レイヤースロットを削除し、全スライドの可視レイヤー配列・個別上書き (`layerOverrides`)・
   * アクションステップのレイヤー操作 (`setLayers`) からも孤立キーを除外する
   * @param preset 対象のプリセット
   * @param slotKey 削除するスロットのキー
   */
  static removeLayerSlot(preset: RoutePreset, slotKey: string): void {
    delete preset.layerSlots[slotKey];
    for (const group of Object.values(preset.lcdGroups)) {
      for (const slide of group.slides) {
        slide.visibleLayers = slide.visibleLayers.filter((k) => k !== slotKey);
        if (slide.layerOverrides && slotKey in slide.layerOverrides) {
          delete slide.layerOverrides[slotKey];
        }
      }
    }
    for (const step of preset.actions) {
      if (step.setLayers && slotKey in step.setLayers) {
        delete step.setLayers[slotKey];
      }
    }
  }

  /**
   * 音声レイヤースロットを削除し、進行フェーズ・ステップ・割り込みからも除外する
   * @param preset 対象のプリセット
   * @param slotKey 削除する音声スロットのキー
   */
  static removeAudioSlot(preset: RoutePreset, slotKey: string): void {
    delete preset.audioSlots[slotKey];
    for (const phase of preset.progressionPhases) {
      phase.playAudioSlots = phase.playAudioSlots.filter((k) => k !== slotKey);
    }
    for (const step of preset.actions) {
      if (step.playAudioSlots) {
        step.playAudioSlots = step.playAudioSlots.filter((k) => k !== slotKey);
      }
    }
    for (const intr of preset.interrupts) {
      intr.playAudioSlots = intr.playAudioSlots.filter((k) => k !== slotKey);
    }
  }

  /**
   * 音声グループを削除し、各音声スロット・ステップ・割り込み内の "group:<番号>" 参照を解除する
   * @param preset 対象のプリセット
   * @param groupNo 削除する音声グループ番号
   */
  static removeAudioGroup(preset: RoutePreset, groupNo: string): void {
    if (!preset.audioGroups) return;
    delete preset.audioGroups[groupNo];

    const targetRef = `group:${groupNo}`;
    for (const slot of Object.values(preset.audioSlots ?? {})) {
      if (slot.defaultItemId === targetRef) slot.defaultItemId = "";
      for (const [no, val] of Object.entries(slot.items)) {
        if (val === targetRef) slot.items[no] = "";
      }
    }
    for (const step of preset.actions) {
      if (step.playAudioId === targetRef) step.playAudioId = undefined;
    }
    for (const intr of preset.interrupts ?? []) {
      if (intr.playAudioId === targetRef) intr.playAudioId = undefined;
    }
  }

  /**
   * LCDグループを削除し、進行フェーズ・停留所上書き・ステップ・割り込み内の参照を解除する
   * @param preset 対象のプリセット
   * @param groupNo 削除するLCDグループ番号
   */
  static removeLcdGroup(preset: RoutePreset, groupNo: string): void {
    delete preset.lcdGroups[groupNo];

    const targetNum = Number(groupNo);
    for (const phase of preset.progressionPhases) {
      if (phase.lcdGroupNo === targetNum) phase.lcdGroupNo = undefined;
    }
    if (preset.stopLcdOverrides) {
      for (const phaseMap of Object.values(preset.stopLcdOverrides)) {
        for (const [phaseId, overrideNo] of Object.entries(phaseMap)) {
          if (overrideNo === targetNum) delete phaseMap[phaseId];
        }
      }
    }
    for (const step of preset.actions) {
      if (step.setLcdGroupNo === targetNum) step.setLcdGroupNo = undefined;
    }
    for (const intr of preset.interrupts ?? []) {
      if (intr.lcdGroupNo === targetNum) intr.lcdGroupNo = undefined;
    }
  }

  /**
   * 文字列配列（visibleLayers や playAudioSlots）に対するチェックボックスON/OFFを切り替える共通ヘルパー
   * @param list 対象のキー配列
   * @param key 追加・削除するキー
   * @param checked チェック状態
   * @returns 更新後の新しい配列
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
   * スライドの可視レイヤーのON/OFFを切り替える
   * @param slide 対象のLCDスライド
   * @param slotKey レイヤースロットのキー
   * @param checked 表示する場合はtrue
   */
  static toggleSlideLayer(
    slide: LcdSlide,
    slotKey: string,
    checked: boolean,
  ): void {
    slide.visibleLayers = PresetService.toggleKeyInList(
      slide.visibleLayers,
      slotKey,
      checked,
    );
  }

  /**
   * アクションステップ配列の stepNo を 1 からの連番に振り直す
   * @param actions アクションステップ配列
   */
  static renumberSteps(actions: ActionStep[]): void {
    actions.forEach((step, idx) => {
      step.stepNo = idx + 1;
    });
  }

  /**
   * 新規の例外差し込みアクションステップを末尾に追加する
   * @param preset 対象のプリセット
   */
  static addExceptionStep(preset: RoutePreset): void {
    preset.actions.push({
      stepNo: preset.actions.length + 1,
      label: "特別案内・業務放送",
      insertAfterStopIdx: -1,
      setStopIndex: undefined,
      setLcdGroupNo: undefined,
      setLayers: {},
      playAudioSlots: [],
      playAudioId: undefined,
    });
  }

  /**
   * 指定インデックスのアクションステップを複製して直後に挿入する
   * （Svelte 5 `$state` Proxy が渡されても `DataCloneError` を起こさない）
   * @param preset 対象のプリセット
   * @param idx 複製元ステップのインデックス
   */
  static duplicateActionStep(preset: RoutePreset, idx: number): void {
    const source = preset.actions[idx];
    if (!source) return;
    const clone: ActionStep = clonePlainObject(source);
    preset.actions.splice(idx + 1, 0, clone);
    PresetService.renumberSteps(preset.actions);
  }

  /**
   * 指定インデックスのアクションステップを上下に移動する
   * @param preset 対象のプリセット
   * @param idx 移動元インデックス
   * @param direction 移動方向 (-1: 上へ, 1: 下へ)
   */
  static moveActionStep(
    preset: RoutePreset,
    idx: number,
    direction: -1 | 1,
  ): void {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= preset.actions.length) return;
    const temp = preset.actions[idx];
    preset.actions[idx] = preset.actions[targetIdx];
    preset.actions[targetIdx] = temp;
    PresetService.renumberSteps(preset.actions);
  }

  /**
   * 指定インデックスのアクションステップを削除する
   * @param preset 対象のプリセット
   * @param idx 削除するインデックス
   */
  static removeActionStep(preset: RoutePreset, idx: number): void {
    preset.actions.splice(idx, 1);
    PresetService.renumberSteps(preset.actions);
  }

  /**
   * プリセット内で現在参照されている全画像ハッシュIDの集合を返す
   * @param preset 対象のプリセット
   * @returns 使用中画像IDのSet
   */
  static collectUsedImageIds(preset: RoutePreset): Set<string> {
    const used = new Set<string>();

    for (const grp of Object.values(preset.lcdGroups)) {
      for (const slide of grp.slides) {
        if (slide.baseImageId) used.add(slide.baseImageId);
      }
    }

    for (const slot of Object.values(preset.layerSlots)) {
      if (slot.defaultItemId) used.add(slot.defaultItemId);
      for (const imgId of Object.values(slot.items)) {
        if (imgId) used.add(imgId);
      }
    }

    return used;
  }

  /**
   * プリセット内で現在参照されている全音声ハッシュIDの集合を返す
   * @param preset 対象のプリセット
   * @returns 使用中音声IDのSet
   */
  static collectUsedAudioIds(preset: RoutePreset): Set<string> {
    const used = new Set<string>();
    const addTarget = (targetId?: string): void => {
      if (!targetId || targetId === "__NONE__") return;
      if (targetId.startsWith("group:")) {
        const grp = preset.audioGroups?.[targetId.slice(6)];
        for (const id of grp?.audioIds ?? []) {
          if (id) used.add(id);
        }
      } else {
        used.add(targetId);
      }
    };

    for (const grp of Object.values(preset.audioGroups ?? {})) {
      for (const id of grp.audioIds) {
        if (id) used.add(id);
      }
    }

    for (const slot of Object.values(preset.audioSlots ?? {})) {
      addTarget(slot.defaultItemId);
      for (const val of Object.values(slot.items)) {
        addTarget(val);
      }
    }

    for (const step of preset.actions) {
      addTarget(step.playAudioId);
    }

    for (const intr of preset.interrupts ?? []) {
      addTarget(intr.playAudioId);
    }

    return used;
  }

  /**
   * 現在のマスター停留所数に対して範囲外となった停留所連動データ・幽霊例外ステップ件数を集計する
   * （CSV 未読込時 `masterStopCount <= 0` は手組み作成中を保護するため 0 件扱いとする）
   * @param preset 対象のプリセット
   * @param masterStopCount 現在のマスター停留所数
   * @returns 範囲外データの種別ごと・合計件数
   */
  static countOutOfRangeStopData(
    preset: RoutePreset,
    masterStopCount: number,
  ): OutOfRangeStopDataSummary {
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
      for (const key of Object.keys(slot.items)) {
        if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
          layerItemCount += 1;
        }
      }
    }

    let audioItemCount = 0;
    for (const slot of Object.values(preset.audioSlots ?? {})) {
      if (slot.linkedToCsvStop === false) continue;
      for (const key of Object.keys(slot.items)) {
        if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
          audioItemCount += 1;
        }
      }
    }

    let lcdOverrideCount = 0;
    for (const key of Object.keys(preset.stopLcdOverrides ?? {})) {
      if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
        lcdOverrideCount += 1;
      }
    }

    let ghostActionCount = 0;
    for (const step of preset.actions ?? []) {
      if (
        typeof step.insertAfterStopIdx === "number" &&
        step.insertAfterStopIdx >= masterStopCount
      ) {
        ghostActionCount += 1;
      }
    }

    return {
      layerItemCount,
      audioItemCount,
      lcdOverrideCount,
      ghostActionCount,
      totalCount:
        layerItemCount + audioItemCount + lcdOverrideCount + ghostActionCount,
    };
  }

  /**
   * 現在のマスター停留所数に対して範囲外となった停留所連動データ・幽霊例外ステップを一括削除する
   * @param preset 対象のプリセット
   * @param masterStopCount 現在のマスター停留所数
   * @returns 削除された件数サマリー
   */
  static cleanupOutOfRangeStopData(
    preset: RoutePreset,
    masterStopCount: number,
  ): OutOfRangeStopDataSummary {
    const summary = PresetService.countOutOfRangeStopData(
      preset,
      masterStopCount,
    );
    if (summary.totalCount === 0) return summary;

    for (const slot of Object.values(preset.layerSlots ?? {})) {
      if (slot.linkedToCsvStop === false) continue;
      for (const key of Object.keys(slot.items)) {
        if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
          delete slot.items[key];
        }
      }
    }

    for (const slot of Object.values(preset.audioSlots ?? {})) {
      if (slot.linkedToCsvStop === false) continue;
      for (const key of Object.keys(slot.items)) {
        if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
          delete slot.items[key];
        }
      }
    }

    if (preset.stopLcdOverrides) {
      for (const key of Object.keys(preset.stopLcdOverrides)) {
        if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
          delete preset.stopLcdOverrides[key];
        }
      }
    }

    if (summary.ghostActionCount > 0) {
      preset.actions = preset.actions.filter(
        (step) =>
          typeof step.insertAfterStopIdx !== "number" ||
          step.insertAfterStopIdx < masterStopCount,
      );
      PresetService.renumberSteps(preset.actions);
    }

    return summary;
  }
}
