/** `@ankred/toolkit-machirun` を用いたルートマッププレビュー・次案内生成アダプタ */

// --- 外部・標準モジュール import ---

import { DEFAULT_ROUTE_COLOR, normalizeHexColor } from "./presetDefaults.ts";

// --- 型インポート ---

import type {
  GeoPoint,
  MapFeature,
  MapLayerSource,
  WorldCoordinateTransform,
} from "@ankred/toolkit-machirun";
import type { DirectionConfig, DirectionId, RoutePreset } from "./types.ts";

// --- 定数 ---

/** ワールド座標（メートル）→ 擬似 CRS84 座標の簡易投影変換パラメータ（プレビュー表示用） */
export const DEFAULT_PREVIEW_WORLD_TRANSFORM: WorldCoordinateTransform = {
  originX: 0,
  originZ: 0,
  originLon: 139.0,
  originLat: 35.0,
  metersPerDegreeLon: 91_287,
  metersPerDegreeLat: 111_000,
  rotationDeg: 0,
  invertZ: false,
  originY: 0,
};

// --- 型・インターフェース定義 ---

/** ルートマッププレビュー生成結果 */
export interface RouteMapPreviewData {
  /** 描画可能な座標が存在するか */
  readonly hasGeometry: boolean;
  /** `MapCanvas` へ渡すレイヤー配列 */
  readonly layers: readonly MapLayerSource[];
  /** 初期表示中心座標 */
  readonly center: GeoPoint;
  /** 初期表示ズームレベル */
  readonly zoom: number;
  /** 使用するワールド座標⇔地理座標変換 */
  readonly coordinateTransform: WorldCoordinateTransform;
}

// --- 公開関数 ---

/**
 * プリセットの指定方向データ（`routeMap.polyline`・`stops[].location`）から
 * `@ankred/toolkit-machirun/svelte` の `MapCanvas` 用プレビューデータを生成する
 * @param preset 対象プリセット
 * @param direction 対象方向
 * @returns マップレイヤーと初期ビューポート情報
 */
export function buildRouteMapPreview(
  preset: RoutePreset,
  direction: DirectionId,
): RouteMapPreviewData {
  const dirConfig: DirectionConfig | undefined = preset.directions[direction];
  const color = normalizeHexColor(preset.meta.routeColor, DEFAULT_ROUTE_COLOR);
  const transform = DEFAULT_PREVIEW_WORLD_TRANSFORM;

  const pointsLonLat: [number, number][] = [];
  const lineFeatures: MapFeature[] = [];
  const stopFeatures: MapFeature[] = [];

  const polyline = dirConfig?.routeMap?.polyline ?? [];
  if (polyline.length >= 2) {
    const coords = polyline.map((pt) => {
      const worldX = pt[0];
      const worldZ = pt.length === 3 ? pt[2] : pt[1];
      const [lon, lat] = projectWorldToLonLat(worldX, worldZ, transform);
      pointsLonLat.push([lon, lat]);
      return [lon, lat] as const;
    });
    lineFeatures.push({
      type: "Feature",
      id: `route_${direction}`,
      geometry: {
        type: "LineString",
        coordinates: coords,
      },
      properties: {
        id: `route_${direction}`,
        name: `${preset.meta.routeName || preset.meta.name} (${dirConfig?.label ?? direction})`,
        category: "bus-route",
        color,
        strokeWidth: 4,
      },
    });
  }

  for (const stop of dirConfig?.stops ?? []) {
    if (!stop.location) continue;
    const coord = resolveStopLonLat(stop.location, transform);
    pointsLonLat.push([coord[0], coord[1]]);
    stopFeatures.push({
      type: "Feature",
      id: stop.id,
      geometry: {
        type: "Point",
        coordinates: coord,
      },
      properties: {
        id: stop.id,
        name: stop.stationNumber
          ? `${stop.stationNumber} ${stop.name}`
          : stop.name,
        category: "bus-stop",
        color,
      },
    });
  }

  // polyline 未登録でも停留所座標が 2 点以上あれば順路を補助線として表示する
  if (lineFeatures.length === 0 && stopFeatures.length >= 2) {
    const stopCoords = stopFeatures
      .map((f) =>
        f.geometry.type === "Point"
          ? ([f.geometry.coordinates[0], f.geometry.coordinates[1]] as const)
          : null,
      )
      .filter((c): c is readonly [number, number] => c !== null);
    lineFeatures.push({
      type: "Feature",
      id: `route_stops_${direction}`,
      geometry: {
        type: "LineString",
        coordinates: stopCoords,
      },
      properties: {
        id: `route_stops_${direction}`,
        name: `${preset.meta.routeName || preset.meta.name} (${dirConfig?.label ?? direction})`,
        category: "bus-route",
        color,
        strokeWidth: 3,
      },
    });
  }

  const layers: MapLayerSource[] = [];
  if (lineFeatures.length > 0) {
    layers.push({
      entry: {
        id: "preview-route-line",
        name: "ルート経路",
        category: "bus-route",
        url: "about:blank",
        color,
        zIndex: 10,
      },
      collection: {
        type: "FeatureCollection",
        features: lineFeatures,
      },
      visible: true,
    });
  }
  if (stopFeatures.length > 0) {
    layers.push({
      entry: {
        id: "preview-route-stops",
        name: "停留所",
        category: "bus-stop",
        url: "about:blank",
        color,
        zIndex: 20,
      },
      collection: {
        type: "FeatureCollection",
        features: stopFeatures,
      },
      visible: true,
    });
  }

  const center = computeCenter(pointsLonLat, transform);
  return {
    hasGeometry: pointsLonLat.length > 0,
    layers,
    center,
    zoom: pointsLonLat.length > 0 ? 15 : 14,
    coordinateTransform: transform,
  };
}

/**
 * 現在の停車停留所・次停留所・距離から VR オーバーレイ表示用の短い 1 行案内文を生成する
 * @param params 現在停留所名・次停留所名・任意で次停留所までの残距離（m）
 * @returns VR パネル向けの 1 行案内文字列（案内不要時は空文字）
 */
export function buildNextGuidanceText(params: {
  nextStopName?: string;
  distanceMeters?: number | null;
}): string {
  const nextName = params.nextStopName?.trim() ?? "";
  if (!nextName) return "";
  if (
    typeof params.distanceMeters === "number" &&
    Number.isFinite(params.distanceMeters) &&
    params.distanceMeters >= 0
  ) {
    const rounded =
      params.distanceMeters >= 100
        ? Math.round(params.distanceMeters / 10) * 10
        : Math.round(params.distanceMeters);
    return `次: ${nextName} (${rounded}m)`;
  }
  return `次: ${nextName}`;
}

// --- 内部補助関数 ---

function projectWorldToLonLat(
  x: number,
  z: number,
  transform: WorldCoordinateTransform,
): readonly [number, number] {
  const lon =
    transform.originLon +
    (x - transform.originX) / transform.metersPerDegreeLon;
  const lat =
    transform.originLat +
    (z - transform.originZ) / transform.metersPerDegreeLat;
  return [lon, lat];
}

function resolveStopLonLat(
  location: { x: number; z: number; lon?: number; lat?: number },
  transform: WorldCoordinateTransform,
): readonly [number, number] {
  if (
    typeof location.lon === "number" &&
    Number.isFinite(location.lon) &&
    typeof location.lat === "number" &&
    Number.isFinite(location.lat)
  ) {
    return [location.lon, location.lat];
  }
  return projectWorldToLonLat(location.x, location.z, transform);
}

function computeCenter(
  points: readonly (readonly [number, number])[],
  transform: WorldCoordinateTransform,
): GeoPoint {
  if (points.length === 0) {
    return { lon: transform.originLon, lat: transform.originLat };
  }
  let sumLon = 0;
  let sumLat = 0;
  for (const [lon, lat] of points) {
    sumLon += lon;
    sumLat += lat;
  }
  return {
    lon: sumLon / points.length,
    lat: sumLat / points.length,
  };
}
