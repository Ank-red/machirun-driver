/** `@ankred/toolkit-machirun` を用いたルートマッププレビュー・路線上ルート案内・次案内生成アダプタ */

// --- 外部・標準モジュール import ---

import { worldToGeo } from "@ankred/toolkit-machirun";
import type {
  GeoPoint,
  MapFeature,
  MapLayerSource,
  RoutePlan,
  WorldCoordinateTransform,
  WorldPoint,
} from "@ankred/toolkit-machirun";
import type { CloudMapBundle } from "@ankred/toolkit-machirun/cloud";
import {
  buildSequentialStopsRoute,
  resolveStopSequenceWorldPoints,
  snapPositionToRoadGraph,
} from "@ankred/toolkit-machirun/routing";
import type {
  ResolvedStopWorldPoint,
  RoadSnapResult,
  StopSequenceInput,
} from "@ankred/toolkit-machirun/routing";
import { filterMiniMapLayers } from "@ankred/toolkit-machirun/vr-minimap";
// --- 型インポート ---
import { DEFAULT_ROUTE_COLOR, normalizeHexColor } from "./presetDefaults.ts";
import type { DirectionConfig, DirectionId, RoutePreset } from "./types.ts";

// --- 定数 ---

/** ワールド座標（メートル）→ 擬似 CRS84 座標の簡易投影変換パラメータ（プレビュー表示用） */
const DEFAULT_PREVIEW_WORLD_TRANSFORM: WorldCoordinateTransform = {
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

/** 現在地が運行路線上または近傍にあるとみなす水平距離閾値（メートル） */
const ROUTE_GUIDE_SNAP_THRESHOLD_M = 80;

/** 路線上ルート案内ハイライトの標準色 */
const ROUTE_GUIDE_HIGHLIGHT_COLOR = "#00bcd4";

/** バス停地物から最寄り車道エッジへの事前スナップ最大水平距離（メートル） */
const STOP_ROAD_SNAP_MAX_DISTANCE_M = 150;

// --- 型・インターフェース定義 ---

/** 路線上ルート案内ジオメトリ算出入力 */
export interface ActiveRouteGuideInput {
  /** 対象プリセット */
  readonly preset: RoutePreset;
  /** 対象方向 */
  readonly direction: DirectionId;
  /** 現在位置ワールド座標（未取得時は null） */
  readonly currentPosition: {
    readonly x: number;
    readonly y?: number;
    readonly z: number;
  } | null;
  /** 目標（次）停留所の便内またはマスターインデックス（未確定時は null） */
  readonly targetStopIdx?: number | null;
  /** 対象便の停留所列（指定時は `targetStopIdx` をマスター座標へ正確に解決する） */
  readonly tripStops?: readonly {
    readonly name: string;
    readonly masterIndex?: number;
  }[];
  /** クラウド道路網で計算済みの経路計画（存在時は最優先で使用） */
  readonly activeRoute?: RoutePlan | null;
  /** 路線近傍判定の水平距離閾値（メートル、既定 `80`） */
  readonly snapThresholdM?: number;
}

/** 現在地から次停留所・終点へ続く路線上ルート案内ジオメトリ */
export interface ActiveRouteGuideGeometry {
  /** 現在地から路線を経由して終点へ続くワールド座標列 */
  readonly points: readonly WorldPoint[];
  /** 次停留所のワールド座標（解決不可時は null） */
  readonly nextStopPoint: WorldPoint | null;
  /** 次停留所名（未確定時は空文字） */
  readonly nextStopName: string;
  /** 次停留所までの路線上距離（メートル、解決不可時は null） */
  readonly distanceToNextStopM: number | null;
  /** 終点までの路線上総残距離（メートル） */
  readonly totalRemainingDistanceM: number;
  /** 現在地から路線中心線までの最短水平距離（メートル） */
  readonly distanceFromRouteM: number;
  /** 案内ポリラインの算出元種別 */
  readonly source: "road-graph" | "preset-polyline" | "stop-sequence";
}

/** ルートマッププレビュー生成の追加オプション */
export interface RouteMapPreviewOptions {
  /** 現在位置ワールド座標（指定かつ路線近傍なら案内ハイライトを重ねる） */
  readonly currentPosition?: {
    readonly x: number;
    readonly y?: number;
    readonly z: number;
  } | null;
  /** 目標（次）停留所インデックス */
  readonly targetStopIdx?: number | null;
  /** 対象便の停留所列 */
  readonly tripStops?: readonly {
    readonly name: string;
    readonly masterIndex?: number;
  }[];
  /** クラウド道路網の経路計画（最優先） */
  readonly activeRoute?: RoutePlan | null;
  /** クラウドベクター地図バンドル（指定時は道路背景・停留所名照合・経路探索を統合表示） */
  readonly cloudMapBundle?: CloudMapBundle | null;
  /** ワールド座標変換パラメータ（省略時はプレビュー既定値） */
  readonly coordinateTransform?: WorldCoordinateTransform;
  /** 既定の次案内テキスト（指定時は距離計算と統合表示） */
  readonly nextGuidanceText?: string;
}

/** ルートマッププレビュー生成結果 */
export interface RouteMapPreviewData {
  /** 描画可能な座標が存在するか */
  readonly hasGeometry: boolean;
  /** `MapCanvas` へ渡すレイヤー配列 */
  readonly layers: readonly MapLayerSource[];
  /** `MapCanvas` へ渡す探索済み道路ルート計画（算出できた場合のみ） */
  readonly routePlan: RoutePlan | null;
  /** 初期表示中心座標 */
  readonly center: GeoPoint;
  /** 初期表示ズームレベル */
  readonly zoom: number;
  /** 使用するワールド座標⇔地理座標変換 */
  readonly coordinateTransform: WorldCoordinateTransform;
  /** 現在地が路線近傍にある場合のアクティブ案内ジオメトリ（非該当時は null） */
  readonly activeGuide: ActiveRouteGuideGeometry | null;
  /** プレビュー枠内へ表示する次案内・距離テキスト（不要時は空文字） */
  readonly guidanceText: string;
}

// --- 公開関数 ---

function resolveSnapThresholdM(raw: number | undefined): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0
    ? raw
    : ROUTE_GUIDE_SNAP_THRESHOLD_M;
}

function collectRemainingGuidePoints(
  currentPt: WorldPoint,
  snappedPoint: WorldPoint,
  segmentIndex: number,
  basePoints: readonly WorldPoint[],
): WorldPoint[] {
  const remainingPoints: WorldPoint[] = [currentPt];
  if (horizontalDistance(currentPt, snappedPoint) > 0.5) {
    remainingPoints.push(snappedPoint);
  }
  for (let i = segmentIndex + 1; i < basePoints.length; i++) {
    const pt = basePoints[i];
    const lastPt = remainingPoints[remainingPoints.length - 1];
    if (pt && lastPt && horizontalDistance(lastPt, pt) > 0.25) {
      remainingPoints.push(pt);
    }
  }
  if (remainingPoints.length < 2) {
    const fallbackEnd = basePoints[basePoints.length - 1];
    if (fallbackEnd) {
      remainingPoints.push(fallbackEnd);
    }
  }
  return remainingPoints;
}

function resolveDistanceToNextStop(params: {
  currentPt: WorldPoint;
  targetPoint: WorldPoint | null;
  remainingPoints: readonly WorldPoint[];
  thresholdM: number;
  source: ActiveRouteGuideGeometry["source"];
  totalRemainingDistanceM: number;
}): number | null {
  const {
    currentPt,
    targetPoint,
    remainingPoints,
    thresholdM,
    source,
    totalRemainingDistanceM,
  } = params;
  if (targetPoint) {
    const stopSnap = projectPointOntoPolyline(targetPoint, remainingPoints);
    return stopSnap && stopSnap.distanceM <= thresholdM
      ? stopSnap.distanceAlongM
      : horizontalDistance(currentPt, targetPoint);
  }
  return source === "road-graph" ? totalRemainingDistanceM : null;
}

/**
 * 現在地が運行路線上（または近傍）にある場合に、 現在地から次停留所・終点へ続くルート案内ポリラインと残距離を算出する
 *
 * @param input プリセット・方向・現在地・目標停留所・クラウド経路
 * @returns 案内ジオメトリ（現在地なし・路線座標不足・閾値外時は null）
 */
export function buildActiveRouteGuideGeometry(
  input: ActiveRouteGuideInput,
): ActiveRouteGuideGeometry | null {
  const pos = input.currentPosition;
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) {
    return null;
  }

  const thresholdM = resolveSnapThresholdM(input.snapThresholdM);
  const currentPt: WorldPoint = {
    x: pos.x,
    y: typeof pos.y === "number" && Number.isFinite(pos.y) ? pos.y : 0,
    z: pos.z,
  };

  const dirConfig = input.preset.directions[input.direction];
  const resolvedBase = resolveBasePolyline(dirConfig, input.activeRoute);
  if (!resolvedBase) return null;

  const nearest = projectPointOntoPolyline(currentPt, resolvedBase.points);
  if (!nearest || nearest.distanceM > thresholdM) {
    return null;
  }

  const remainingPoints = collectRemainingGuidePoints(
    currentPt,
    nearest.snappedPoint,
    nearest.segmentIndex,
    resolvedBase.points,
  );
  const totalRemainingDistanceM = computePolylineLength(remainingPoints);
  const targetInfo = resolveTargetStopWorldPoint(
    dirConfig,
    input.tripStops,
    input.targetStopIdx ?? null,
  );
  const distanceToNextStopM = resolveDistanceToNextStop({
    currentPt,
    targetPoint: targetInfo.point,
    remainingPoints,
    thresholdM,
    source: resolvedBase.source,
    totalRemainingDistanceM,
  });

  return {
    points: remainingPoints,
    nextStopPoint: targetInfo.point,
    nextStopName: targetInfo.name,
    distanceToNextStopM,
    totalRemainingDistanceM,
    distanceFromRouteM: nearest.distanceM,
    source: resolvedBase.source,
  };
}

/**
 * 路線上案内ジオメトリから `@ankred/toolkit-machirun` のミニマップ描画互換 `RoutePlan` を生成する
 *
 * @param guide 算出済みの案内ジオメトリ
 * @returns ミニマップへそのまま渡せる簡易 `RoutePlan`
 */
export function buildRoutePlanFromGuideGeometry(
  guide: ActiveRouteGuideGeometry,
): RoutePlan {
  const destinationPoint = guide.points[guide.points.length - 1] ?? {
    x: 0,
    y: 0,
    z: 0,
  };
  return {
    points: guide.points,
    nodeIds: [],
    edgeIds: [],
    totalDistanceM: guide.totalRemainingDistanceM,
    travelMode: "driving",
    steps: [
      {
        index: 0,
        maneuver: "depart",
        distanceM: guide.distanceToNextStopM ?? guide.totalRemainingDistanceM,
        instruction: guide.nextStopName
          ? `${guide.nextStopName}方面へ進む`
          : "路線に沿って進む",
        point: guide.points[0] ?? destinationPoint,
        turnAngleDeg: 0,
      },
      {
        index: 1,
        maneuver: "arrive",
        distanceM: 0,
        instruction: guide.nextStopName
          ? `${guide.nextStopName}に到着`
          : "終点に到着",
        point: guide.nextStopPoint ?? destinationPoint,
        turnAngleDeg: 0,
      },
    ],
  };
}

function resolveStopPreviewCoord(
  stop: NonNullable<DirectionConfig["stops"]>[number],
  cloudPt: WorldPoint | null,
  transform: WorldCoordinateTransform,
): readonly [number, number] | null {
  if (stop.location) {
    return resolveStopLonLat(stop.location, transform);
  }
  if (!cloudPt) return null;
  const geo = worldToGeo(cloudPt, transform);
  return [geo.lon, geo.lat];
}

function buildPolylineLineFeature(params: {
  routeLabel: string;
  direction: DirectionId;
  color: string;
  polyline: readonly (
    readonly [number, number] | readonly [number, number, number]
  )[];
  transform: WorldCoordinateTransform;
  pointsLonLat: [number, number][];
}): MapFeature | null {
  const { routeLabel, direction, color, polyline, transform, pointsLonLat } =
    params;
  if (polyline.length < 2) return null;
  const coords = polyline.map((pt) => {
    const worldX = pt[0];
    const worldY = pt.length === 3 ? pt[1] : 0;
    const worldZ = pt.length === 3 ? pt[2] : pt[1];
    const geo = worldToGeo({ x: worldX, y: worldY, z: worldZ }, transform);
    pointsLonLat.push([geo.lon, geo.lat]);
    return [geo.lon, geo.lat] as const;
  });
  return {
    type: "Feature",
    id: `route_${direction}`,
    geometry: { type: "LineString", coordinates: coords },
    properties: {
      id: `route_${direction}`,
      name: routeLabel,
      category: "bus-route",
      color,
      strokeWidth: 4,
    },
  };
}

function buildBaseRouteFeatures(params: {
  preset: RoutePreset;
  dirConfig: DirectionConfig | undefined;
  direction: DirectionId;
  color: string;
  transform: WorldCoordinateTransform;
  cloudResolvedStops?: readonly ResolvedStopWorldPoint[];
}): {
  pointsLonLat: [number, number][];
  lineFeatures: MapFeature[];
  stopFeatures: MapFeature[];
} {
  const {
    preset,
    dirConfig,
    direction,
    color,
    transform,
    cloudResolvedStops = [],
  } = params;
  const pointsLonLat: [number, number][] = [];
  const lineFeatures: MapFeature[] = [];
  const stopFeatures: MapFeature[] = [];
  const routeLabel = `${preset.meta.routeName || preset.meta.name} (${dirConfig?.label ?? direction})`;

  const polyFeature = buildPolylineLineFeature({
    routeLabel,
    direction,
    color,
    polyline: dirConfig?.routeMap?.polyline ?? [],
    transform,
    pointsLonLat,
  });
  if (polyFeature) {
    lineFeatures.push(polyFeature);
  }

  for (const [idx, stop] of (dirConfig?.stops ?? []).entries()) {
    const coord = resolveStopPreviewCoord(
      stop,
      cloudResolvedStops[idx]?.point ?? null,
      transform,
    );
    if (!coord) continue;
    pointsLonLat.push([coord[0], coord[1]]);
    stopFeatures.push({
      type: "Feature",
      id: stop.id,
      geometry: { type: "Point", coordinates: coord },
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
      geometry: { type: "LineString", coordinates: stopCoords },
      properties: {
        id: `route_stops_${direction}`,
        name: routeLabel,
        category: "bus-route",
        color,
        strokeWidth: 3,
      },
    });
  }

  return { pointsLonLat, lineFeatures, stopFeatures };
}

function buildActiveGuideLayer(
  activeGuide: ActiveRouteGuideGeometry,
  transform: WorldCoordinateTransform,
): MapLayerSource {
  const guideCoords = activeGuide.points.map((pt) => {
    const geo = worldToGeo(pt, transform);
    return [geo.lon, geo.lat] as const;
  });
  return {
    entry: {
      id: "preview-active-guide",
      name: "ルート案内",
      category: "bus-route",
      url: "about:blank",
      color: ROUTE_GUIDE_HIGHLIGHT_COLOR,
      zIndex: 15,
    },
    collection: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "active-guide-polyline",
          geometry: { type: "LineString", coordinates: guideCoords },
          properties: {
            id: "active-guide-polyline",
            name: activeGuide.nextStopName
              ? `案内: ${activeGuide.nextStopName}`
              : "案内ルート",
            category: "bus-route",
            color: ROUTE_GUIDE_HIGHLIGHT_COLOR,
            strokeWidth: 6,
          },
        },
      ],
    },
    visible: true,
  };
}

function buildCurrentPoseLayer(
  currentPosition: NonNullable<RouteMapPreviewOptions["currentPosition"]>,
  transform: WorldCoordinateTransform,
): MapLayerSource {
  const poseY =
    typeof currentPosition.y === "number" && Number.isFinite(currentPosition.y)
      ? currentPosition.y
      : 0;
  const poseGeo = worldToGeo(
    { x: currentPosition.x, y: poseY, z: currentPosition.z },
    transform,
  );
  const poseCoord: readonly [number, number] = [poseGeo.lon, poseGeo.lat];
  return {
    entry: {
      id: "preview-current-pose",
      name: "現在地",
      category: "bus-stop",
      url: "about:blank",
      color: "#ff5722",
      zIndex: 30,
    },
    collection: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "current-pose-marker",
          geometry: { type: "Point", coordinates: poseCoord },
          properties: {
            id: "current-pose-marker",
            name: "現在地",
            category: "bus-stop",
            color: "#ff5722",
          },
        },
      ],
    },
    visible: true,
  };
}

function buildTargetStopFeature(
  activeGuide: ActiveRouteGuideGeometry,
  transform: WorldCoordinateTransform,
): MapFeature | null {
  if (!activeGuide.nextStopPoint) return null;
  const targetGeo = worldToGeo(activeGuide.nextStopPoint, transform);
  return {
    type: "Feature",
    id: "preview-target-stop",
    geometry: {
      type: "Point",
      coordinates: [targetGeo.lon, targetGeo.lat] as const,
    },
    properties: {
      id: "preview-target-stop",
      name: activeGuide.nextStopName
        ? `次: ${activeGuide.nextStopName}`
        : "次停留所",
      category: "bus-stop",
      color: ROUTE_GUIDE_HIGHLIGHT_COLOR,
    },
  };
}

function resolvePreviewGuidanceText(
  activeGuide: ActiveRouteGuideGeometry | null,
  fallbackGuidanceText: string | undefined,
): string {
  const fallback = fallbackGuidanceText?.trim() ?? "";
  if (!activeGuide) return fallback;
  return (
    buildNextGuidanceText({
      nextStopName: activeGuide.nextStopName,
      distanceMeters: activeGuide.distanceToNextStopM,
    }) || fallback
  );
}

function hasFiniteWorldPosition(
  pos: RouteMapPreviewOptions["currentPosition"],
): pos is NonNullable<RouteMapPreviewOptions["currentPosition"]> {
  return Boolean(pos && Number.isFinite(pos.x) && Number.isFinite(pos.z));
}

function appendPreviewOverlayLayers(params: {
  layers: MapLayerSource[];
  lineFeatures: readonly MapFeature[];
  stopFeatures: MapFeature[];
  activeGuide: ActiveRouteGuideGeometry | null;
  effectiveRoutePlan: RoutePlan | null;
  currentPosition: RouteMapPreviewOptions["currentPosition"];
  color: string;
  transform: WorldCoordinateTransform;
}): void {
  const {
    layers,
    lineFeatures,
    stopFeatures,
    activeGuide,
    effectiveRoutePlan,
    currentPosition,
    color,
    transform,
  } = params;
  if (!effectiveRoutePlan && lineFeatures.length > 0) {
    layers.push({
      entry: {
        id: "preview-route-line",
        name: "ルート経路",
        category: "bus-route",
        url: "about:blank",
        color,
        zIndex: 10,
      },
      collection: { type: "FeatureCollection", features: lineFeatures },
      visible: true,
    });
  }
  if (!effectiveRoutePlan && activeGuide && activeGuide.points.length >= 2) {
    layers.push(buildActiveGuideLayer(activeGuide, transform));
  }
  const targetFeature = activeGuide
    ? buildTargetStopFeature(activeGuide, transform)
    : null;
  if (targetFeature) {
    stopFeatures.push(targetFeature);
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
      collection: { type: "FeatureCollection", features: stopFeatures },
      visible: true,
    });
  }
  if (hasFiniteWorldPosition(currentPosition)) {
    layers.push(buildCurrentPoseLayer(currentPosition, transform));
  }
}

function resolvePreviewTransform(
  options: RouteMapPreviewOptions | undefined,
  bundle: CloudMapBundle | null,
): WorldCoordinateTransform {
  return (
    options?.coordinateTransform ??
    bundle?.coordinateTransform ??
    DEFAULT_PREVIEW_WORLD_TRANSFORM
  );
}

/**
 * プリセットの指定方向データ（`routeMap.polyline`・`stops[].location`）と任意の現在地情報から
 * `@ankred/toolkit-machirun/svelte` の `MapCanvas` 用プレビューデータを生成する
 *
 * @param preset 対象プリセット
 * @param direction 対象方向
 * @param options 現在位置・目標停留所・クラウド経路等の追加オプション
 * @returns マップレイヤーと初期ビューポート情報・案内ハイライト
 */
export function buildRouteMapPreview(
  preset: RoutePreset,
  direction: DirectionId,
  options: RouteMapPreviewOptions = {},
): RouteMapPreviewData {
  const dirConfig: DirectionConfig | undefined = preset.directions[direction];
  const color = normalizeHexColor(preset.meta.routeColor, DEFAULT_ROUTE_COLOR);
  const bundle = options.cloudMapBundle ?? null;
  const transform = resolvePreviewTransform(options, bundle);
  const cloudPreview = bundle
    ? resolveCloudPreviewStopsAndRoute(dirConfig, direction, bundle)
    : null;

  const { pointsLonLat, lineFeatures, stopFeatures } = buildBaseRouteFeatures({
    preset,
    dirConfig,
    direction,
    color,
    transform,
    cloudResolvedStops: cloudPreview?.resolvedStops,
  });

  const effectiveRoutePlan =
    options.activeRoute ?? cloudPreview?.routePlan ?? null;
  if (effectiveRoutePlan) {
    for (const pt of effectiveRoutePlan.points) {
      const geo = worldToGeo(pt, transform);
      pointsLonLat.push([geo.lon, geo.lat]);
    }
  }

  const activeGuide = options.currentPosition
    ? buildActiveRouteGuideGeometry({
        preset,
        direction,
        currentPosition: options.currentPosition,
        targetStopIdx: options.targetStopIdx,
        tripStops: options.tripStops,
        activeRoute: effectiveRoutePlan,
      })
    : null;

  const layers: MapLayerSource[] = bundle
    ? [...filterMiniMapLayers(bundle.layers)]
    : [];
  appendPreviewOverlayLayers({
    layers,
    lineFeatures,
    stopFeatures,
    activeGuide,
    effectiveRoutePlan,
    currentPosition: options.currentPosition,
    color,
    transform,
  });

  const hasGeometry = pointsLonLat.length > 0;
  return {
    hasGeometry,
    layers,
    routePlan: effectiveRoutePlan,
    center: computeCenter(pointsLonLat, transform),
    zoom: hasGeometry ? 15 : 14,
    coordinateTransform: transform,
    activeGuide,
    guidanceText: resolvePreviewGuidanceText(
      activeGuide,
      options.nextGuidanceText,
    ),
  };
}

/**
 * 現在の停車停留所・次停留所・距離から VR オーバーレイ表示用の短い 1 行案内文を生成する
 *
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

/**
 * 解決済みバス停座標を道路グラフの地上車道エッジへ直交投影し、道路側標高 `y` と整合させる
 *
 * 町林市クラウド地図ではバス停ポイント地物と車道センターラインの 3D 標高 `y` が数メートル乖離している箇所があるため、 経路探索に渡すアンカー座標を
 * `snapMode: "2d-surface"` で道路エッジ自身の 3D 座標へ正規化する。
 */
export function projectStopsOntoRoadGraph(
  stops: readonly ResolvedStopWorldPoint[],
  bundle: Pick<CloudMapBundle, "roadGraph">,
): ResolvedStopWorldPoint[] {
  return stops.map((stop) => {
    if (!stop.point) return stop;
    const snap: RoadSnapResult | null = snapPositionToRoadGraph(
      stop.point,
      bundle.roadGraph,
      {
        mode: "driving",
        snapMode: "2d-surface",
        maxDistanceM: STOP_ROAD_SNAP_MAX_DISTANCE_M,
      },
    );
    if (!snap) return stop;
    return {
      ...stop,
      point: snap.point,
    };
  });
}

// --- 内部補助関数 ---

function resolveBasePolyline(
  dirConfig: DirectionConfig | undefined,
  activeRoute: RoutePlan | null | undefined,
): {
  points: WorldPoint[];
  source: "road-graph" | "preset-polyline" | "stop-sequence";
} | null {
  if (activeRoute && activeRoute.points.length >= 2) {
    return {
      points: [...activeRoute.points],
      source: "road-graph",
    };
  }
  const rawPoly = dirConfig?.routeMap?.polyline ?? [];
  if (rawPoly.length >= 2) {
    return {
      points: rawPoly.map((pt) =>
        pt.length === 3
          ? { x: pt[0], y: pt[1], z: pt[2] }
          : { x: pt[0], y: 0, z: pt[1] },
      ),
      source: "preset-polyline",
    };
  }
  const stopPts: WorldPoint[] = [];
  for (const stop of dirConfig?.stops ?? []) {
    if (
      stop.location &&
      Number.isFinite(stop.location.x) &&
      Number.isFinite(stop.location.z) &&
      Math.abs(stop.location.x) + Math.abs(stop.location.z) > 0.01
    ) {
      stopPts.push({
        x: stop.location.x,
        y: stop.location.y ?? 0,
        z: stop.location.z,
      });
    }
  }
  if (stopPts.length >= 2) {
    return { points: stopPts, source: "stop-sequence" };
  }
  return null;
}

function resolveTargetStopWorldPoint(
  dirConfig: DirectionConfig | undefined,
  tripStops:
    | readonly { readonly name: string; readonly masterIndex?: number }[]
    | undefined,
  targetStopIdx: number | null,
): { point: WorldPoint | null; name: string } {
  if (targetStopIdx === null || targetStopIdx < 0) {
    return { point: null, name: "" };
  }
  const masterStops = dirConfig?.stops ?? [];
  const tripStop = tripStops?.[targetStopIdx];
  const masterIdx =
    tripStop && typeof tripStop.masterIndex === "number"
      ? tripStop.masterIndex
      : targetStopIdx;
  const master = masterStops[masterIdx];
  const name = tripStop?.name?.trim() || master?.name?.trim() || "";
  if (
    master?.location &&
    Number.isFinite(master.location.x) &&
    Number.isFinite(master.location.z) &&
    Math.abs(master.location.x) + Math.abs(master.location.z) > 0.01
  ) {
    return {
      point: {
        x: master.location.x,
        y: master.location.y ?? 0,
        z: master.location.z,
      },
      name,
    };
  }
  return { point: null, name };
}

function projectPointOntoPolyline(
  point: WorldPoint,
  polyline: readonly WorldPoint[],
): {
  snappedPoint: WorldPoint;
  distanceM: number;
  segmentIndex: number;
  distanceAlongM: number;
} | null {
  if (polyline.length === 0) return null;
  const firstPt = polyline[0]!;
  if (polyline.length === 1) {
    return {
      snappedPoint: firstPt,
      distanceM: horizontalDistance(point, firstPt),
      segmentIndex: 0,
      distanceAlongM: 0,
    };
  }
  let bestDist = Infinity;
  let bestPt = firstPt;
  let bestSeg = 0;
  let bestAlong = 0;
  let prefixLen = 0;

  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i]!;
    const b = polyline[i + 1]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLenSq = dx * dx + dz * dz;
    const segLen = Math.sqrt(segLenSq);
    const t =
      segLenSq > 1e-6
        ? Math.max(
            0,
            Math.min(
              1,
              ((point.x - a.x) * dx + (point.z - a.z) * dz) / segLenSq,
            ),
          )
        : 0;
    const proj: WorldPoint = {
      x: a.x + dx * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + dz * t,
    };
    const dist = horizontalDistance(point, proj);
    if (dist < bestDist) {
      bestDist = dist;
      bestPt = proj;
      bestSeg = i;
      bestAlong = prefixLen + segLen * t;
    }
    prefixLen += segLen;
  }

  return {
    snappedPoint: bestPt,
    distanceM: bestDist,
    segmentIndex: bestSeg,
    distanceAlongM: bestAlong,
  };
}

function horizontalDistance(a: WorldPoint, b: WorldPoint): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

function computePolylineLength(points: readonly WorldPoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length - 1; i++) {
    sum += horizontalDistance(points[i]!, points[i + 1]!);
  }
  return sum;
}

function resolveStopLonLat(
  location: { x: number; y?: number; z: number; lon?: number; lat?: number },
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
  const geo = worldToGeo(
    { x: location.x, y: location.y ?? 0, z: location.z },
    transform,
  );
  return [geo.lon, geo.lat];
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

function resolveCloudPreviewStopsAndRoute(
  dirConfig: DirectionConfig | undefined,
  direction: DirectionId,
  bundle: CloudMapBundle,
): {
  resolvedStops: readonly ResolvedStopWorldPoint[];
  routePlan: RoutePlan | null;
} {
  const rawStops = dirConfig?.stops ?? [];
  if (rawStops.length === 0) {
    return { resolvedStops: [], routePlan: null };
  }
  const inputs: StopSequenceInput[] = rawStops.map((stop) => ({
    id: stop.id,
    name: stop.name,
    ...(stop.location ? { location: stop.location } : {}),
  }));
  const resolvedStops = resolveStopSequenceWorldPoints(
    inputs,
    bundle.layers,
    bundle.coordinateTransform,
    { direction },
  );
  const roadAnchors = projectStopsOntoRoadGraph(resolvedStops, bundle);
  const sequential = buildSequentialStopsRoute(bundle.roadGraph, roadAnchors, {
    mode: "driving",
  });
  if (sequential.fullRoute) {
    return { resolvedStops, routePlan: sequential.fullRoute };
  }
  const firstValidLeg = sequential.legs.find((leg) => leg !== null) ?? null;
  return { resolvedStops, routePlan: firstValidLeg };
}
