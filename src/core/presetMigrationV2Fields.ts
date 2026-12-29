/** .mchrn v2.0 拡張オプショナルフィールドの正規化ヘルパー */

// --- 外部・標準モジュール import ---

import { clonePlainObject } from "./presetDefaults.ts";
// --- 型インポート ---
import type {
  AssetCredit,
  DirectionRouteMap,
  PresetCredit,
  StopLocation,
} from "./types.ts";

// --- 公開関数 ---

/** 画像・音声アセット辞書の各エントリを安全に複製し、`credit` フィールドを正規化する */
export function normalizeAssetMap<
  T extends { fileName: string; originalName: string; credit?: AssetCredit },
>(rawMap: Record<string, T> | undefined): Record<string, T> {
  if (!rawMap) return {};
  const cloned = clonePlainObject(rawMap);
  for (const asset of Object.values(cloned)) {
    if (!asset || typeof asset !== "object") continue;
    const credit = normalizeAssetCredit(asset.credit);
    if (credit) {
      asset.credit = credit;
    } else {
      delete asset.credit;
    }
  }
  return cloned;
}

/** プリセット全体のクレジット表記配列を検証・正規化する（`http(s):` 以外の URL を除外） */
export function normalizePresetCredits(rawList: unknown[]): PresetCredit[] {
  const result: PresetCredit[] = [];
  for (const entry of rawList) {
    if (typeof entry !== "object" || entry === null) continue;
    const obj = entry as Record<string, unknown>;
    const rawLabel = obj["label"];
    const label = typeof rawLabel === "string" ? rawLabel.trim() : "";
    if (!label) continue;
    const rawRole = obj["role"];
    const role =
      typeof rawRole === "string" && rawRole.trim().length > 0
        ? rawRole.trim()
        : undefined;
    const rawUrl = obj["url"];
    const url =
      typeof rawUrl === "string" && /^https?:\/\//i.test(rawUrl.trim())
        ? rawUrl.trim()
        : undefined;
    result.push({
      label,
      ...(role ? { role } : {}),
      ...(url ? { url } : {}),
    });
  }
  return result;
}

/** 停留所座標オブジェクト（ワールド座標および任意で地理座標）を検証・正規化する */
export function normalizeStopLocation(raw: unknown): StopLocation | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const obj = raw as Record<string, unknown>;
  const x = obj["x"];
  const z = obj["z"];
  if (
    typeof x !== "number" ||
    !Number.isFinite(x) ||
    typeof z !== "number" ||
    !Number.isFinite(z)
  ) {
    return undefined;
  }
  const rawY = obj["y"];
  const y =
    typeof rawY === "number" && Number.isFinite(rawY) ? rawY : undefined;
  const rawLon = obj["lon"];
  const lon =
    typeof rawLon === "number" && Number.isFinite(rawLon) ? rawLon : undefined;
  const rawLat = obj["lat"];
  const lat =
    typeof rawLat === "number" && Number.isFinite(rawLat) ? rawLat : undefined;
  return {
    x,
    z,
    ...(y !== undefined ? { y } : {}),
    ...(lon !== undefined ? { lon } : {}),
    ...(lat !== undefined ? { lat } : {}),
  };
}

/** 方向別ルートマップ定義（ポリライン・道路ノード参照・環状方向）を検証・正規化する */
export function normalizeRouteMap(raw: unknown): DirectionRouteMap | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const obj = raw as Record<string, unknown>;
  const polyline: (
    readonly [number, number] | readonly [number, number, number]
  )[] = [];
  const rawPolyline = obj["polyline"];
  if (Array.isArray(rawPolyline)) {
    for (const pt of rawPolyline) {
      if (!Array.isArray(pt) || (pt.length !== 2 && pt.length !== 3)) continue;
      if (!pt.every((v) => typeof v === "number" && Number.isFinite(v))) {
        continue;
      }
      polyline.push(
        pt.length === 3
          ? ([pt[0], pt[1], pt[2]] as const)
          : ([pt[0], pt[1]] as const),
      );
    }
  }
  const rawRoadNodeRefs = obj["roadNodeRefs"];
  const roadNodeRefs = Array.isArray(rawRoadNodeRefs)
    ? rawRoadNodeRefs.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : undefined;
  const rawClockwise = obj["clockwise"];
  const clockwise =
    typeof rawClockwise === "boolean" ? rawClockwise : undefined;

  if (
    polyline.length === 0 &&
    (!roadNodeRefs || roadNodeRefs.length === 0) &&
    clockwise === undefined
  ) {
    return undefined;
  }
  return {
    ...(polyline.length > 0 ? { polyline } : {}),
    ...(roadNodeRefs && roadNodeRefs.length > 0 ? { roadNodeRefs } : {}),
    ...(clockwise !== undefined ? { clockwise } : {}),
  };
}

// --- 内部補助関数 ---

function normalizeAssetCredit(raw: unknown): AssetCredit | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const obj = raw as Record<string, unknown>;
  const rawEngine = obj["engine"];
  const engine =
    rawEngine === "voicevox" || rawEngine === "custom" ? rawEngine : null;
  const rawLabel = obj["label"];
  const label = typeof rawLabel === "string" ? rawLabel.trim() : "";
  if (!engine || !label) return undefined;
  const rawSpeakerName = obj["speakerName"];
  const speakerName =
    typeof rawSpeakerName === "string" && rawSpeakerName.trim().length > 0
      ? rawSpeakerName.trim()
      : undefined;
  return {
    engine,
    label,
    ...(speakerName ? { speakerName } : {}),
  };
}
