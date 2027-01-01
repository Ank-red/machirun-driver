/** VR オーバーレイ向け自動ズームミニマップの Raw RGBA 描画・静止ヒステリシス・スロットル制御 */

// --- 外部・標準モジュール import ---

import { worldToGeo } from "@ankred/toolkit-machirun";
import type {
  MapLayerSource,
  MapSearchResult,
  PositionSnapshot,
  RoutePlan,
  WorldCoordinateTransform,
  WorldPoint,
} from "@ankred/toolkit-machirun";
// --- 型インポート ---
import {
  computeAngularDiffDeg,
  computeAutoZoomMiniMapViewport,
  filterMiniMapLayers,
  packMiniMapRawFrame,
  renderNavigationMiniMapRgba,
  VR_MINI_MAP_SIZE_BY_PLACEMENT,
  VR_MINIMAP_MOVE_THRESHOLD_M,
  VR_MINIMAP_RAW_HEADER_BYTES,
  VR_MINIMAP_SYNC_INTERVAL_MS,
  VR_MINIMAP_YAW_THRESHOLD_DEG,
} from "@ankred/toolkit-machirun/vr-minimap";
import type {
  NavigationMiniMapRgbaResult,
  RenderNavigationMiniMapOptions,
} from "@ankred/toolkit-machirun/vr-minimap";
import type { DriverRouteGuideSnapshot } from "./driverRouteGuide.ts";
import type { PanelPlacement } from "./typesRuntime.ts";

// --- 定数 ---

/** ミニマップ描画の最小間隔（ミリ秒、約 2.2 Hz 上限） */
export const MINIMAP_THROTTLE_MS = VR_MINIMAP_SYNC_INTERVAL_MS;

/** 速度バケット値（m/s） */
export const MINIMAP_SPEED_BUCKETS = [0, 6, 13, 22] as const;

/** Raw RGBA バイナリフレームのヘッダー長（`[width: u32 LE, height: u32 LE]` = 8 バイト） */
export const MINIMAP_RAW_HEADER_BYTES = VR_MINIMAP_RAW_HEADER_BYTES;

/** 手首パネル（4 バッジ＋操作ボタン構成）埋め込みミニマップの解像度 [px] */
const WRIST_MINIMAP_SIZE = { widthPx: 464, heightPx: 164 } as const;

/** 視界固定パネル埋め込みミニマップの解像度 [px]（toolkit-vr v2.2 仕様準拠） */
const HEAD_LOCKED_MINIMAP_SIZE = VR_MINI_MAP_SIZE_BY_PLACEMENT.headLocked;

// --- 型・インターフェース定義 ---

/** 速度バケット値型（0 / 6 / 13 / 22 m/s） */
export type MiniMapSpeedBucket = (typeof MINIMAP_SPEED_BUCKETS)[number];

/** Raw RGBA ミニマップ描画フレーム */
export interface VrMiniMapRgbaFrame {
  /** 描画幅（px） */
  readonly width: number;
  /** 描画高さ（px） */
  readonly height: number;
  /** RGBA8888 生ピクセル配列（長さ `width * height * 4`） */
  readonly rgba: Uint8Array;
  /** ミニマップ上帯キャプション（未設定時は null） */
  readonly caption: string | null;
}

/** ミニマップ描画に用いる入力スナップショット */
export interface VrMiniMapInput {
  /** ルート案内・クラウド地図スナップショット */
  readonly routeGuide: DriverRouteGuideSnapshot;
  /** クラウド経路未取得時に用いる路線上フォールバック経路計画（省略可） */
  readonly fallbackRoutePlan?: RoutePlan | null;
  /** ローカル OSC 追跡の最新位置スナップショット（未取得時は null） */
  readonly position: PositionSnapshot | null;
  /** パネル置き場所（寸法切替に使用） */
  readonly placement: PanelPlacement;
  /** 地図表示フラグ（false の場合は描画しない） */
  readonly showMap: boolean;
}

/** `VrMiniMapRendererCache.resolve` の判定結果 */
export type VrMiniMapResolveResult =
  | {
      readonly kind: "unchanged";
      readonly caption: string | null;
    }
  | {
      readonly kind: "ready";
      readonly frame: VrMiniMapRgbaFrame | null;
      readonly caption: string | null;
    }
  | {
      readonly kind: "throttled";
      readonly caption: string | null;
      readonly waitMs: number;
    };

/** 前回描画時の基準姿勢（累積移動・方位変化・速度バケット判定用） */
interface MiniMapRenderPose {
  readonly x: number;
  readonly z: number;
  readonly yawDeg: number;
  readonly speedBucket: MiniMapSpeedBucket;
}

/** `VrMiniMapRendererCache` のコンストラクタオプション */
export interface VrMiniMapRendererCacheOptions {
  /** オフスクリーン RGBA 描画関数の差し替え（テスト用） */
  readonly renderRgbaFn?: (
    options: RenderNavigationMiniMapOptions,
  ) => NavigationMiniMapRgbaResult | null;
}

// --- 公開関数 ---

/**
 * パネル置き場所に応じたミニマップ描画解像度を返す
 *
 * @param placement 手首または視界固定
 * @returns 幅・高さ（CSS px）
 */
export function getVrMiniMapSize(placement: PanelPlacement): {
  readonly widthPx: number;
  readonly heightPx: number;
} {
  return placement === "headLocked"
    ? HEAD_LOCKED_MINIMAP_SIZE
    : WRIST_MINIMAP_SIZE;
}

/**
 * 速度（m/s）を `0 / 6 / 13 / 22` の離散バケットへ量子化する
 *
 * @param speedMps 入力速度（m/s、省略・非有限・負値は 0 扱い）
 * @returns バケット化後の代表速度（m/s）
 */
export function bucketSpeedMps(speedMps?: number): MiniMapSpeedBucket {
  if (
    typeof speedMps !== "number" ||
    !Number.isFinite(speedMps) ||
    speedMps < 3
  ) {
    return 0;
  }
  if (speedMps < 9.5) return 6;
  if (speedMps < 17.5) return 13;
  return 22;
}

/**
 * 2 つの角度（度）の最短差分（0〜180°）を返す
 *
 * @param aDeg 角度 A（度）
 * @param bDeg 角度 B（度）
 * @returns 最短角度差（度、0〜180）
 */
export function angularDiffDeg(aDeg: number, bDeg: number): number {
  if (!Number.isFinite(aDeg) || !Number.isFinite(bDeg)) return 0;
  return computeAngularDiffDeg(aDeg, bDeg);
}

/**
 * ミニマップ描画のベース条件（位置・方位・速度以外のルート・配置等）キーを生成する
 *
 * @param input 描画入力
 * @returns ベース変化検知キー文字列
 */
function buildVrMiniMapBaseKey(input: VrMiniMapInput): string {
  const { routeGuide, placement, showMap } = input;
  const firstStop = routeGuide.resolvedStops.find(
    (s) => s.point !== null,
  )?.point;
  const fallbackKey = firstStop
    ? `${Math.round(firstStop.x)}:${Math.round(firstStop.z)}`
    : "empty";
  const fallbackEnd = input.fallbackRoutePlan?.points.at(-1);
  const fallbackRouteKey = fallbackEnd
    ? `${input.fallbackRoutePlan?.points.length ?? 0}:${Math.round(fallbackEnd.x)}:${Math.round(fallbackEnd.z)}`
    : "none";
  return [
    placement,
    showMap ? "1" : "0",
    routeGuide.cloudMapBundle?.manifest.generatedAt ?? "",
    routeGuide.routeVersion,
    routeGuide.targetStopIndex ?? -1,
    fallbackKey,
    fallbackRouteKey,
  ].join("|");
}

/**
 * Raw RGBA フレームを Tauri `InvokeBody::Raw` 送信用バイト列へパックする
 *
 * 形式（Little-Endian）: `[width: u32 LE][height: u32 LE][rgba bytes...]`
 *
 * @param width 画像幅（px、1 以上）
 * @param height 画像高さ（px、1 以上）
 * @param rgba RGBA8888 生バイト列（長さ `width * height * 4`）
 * @returns 送信ペイロード `Uint8Array`
 */
export function packVrMiniMapRawPayload(
  width: number,
  height: number,
  rgba: Uint8Array,
): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    throw new Error(
      `Invalid VR minimap RGBA frame: ${width}x${height}, ${rgba.byteLength} bytes`,
    );
  }
  return packMiniMapRawFrame({ width, height, rgba });
}

/** Rust 側のミニマップ画像をクリアするための 8 バイト Raw ペイロード（`[0, 0]`）を生成する */
export function packVrMiniMapClearPayload(): Uint8Array {
  return new Uint8Array(MINIMAP_RAW_HEADER_BYTES);
}

// --- 公開クラス ---

/**
 * 450ms スロットル・静止ヒステリシス（移動 1.5m / 方位 4° / 速度バケット）・ レイヤー絞り込みキャッシュを保持する VR ミニマップ
 * Raw RGBA 描画キャッシュ
 */
export class VrMiniMapRendererCache {
  private readonly renderRgbaFn: (
    options: RenderNavigationMiniMapOptions,
  ) => NavigationMiniMapRgbaResult | null;
  private readonly filteredLayersCache = new WeakMap<
    readonly MapLayerSource[],
    MapLayerSource[]
  >();

  private lastBaseKey = "";
  private lastPose: MiniMapRenderPose | null = null;
  private lastHasFrame = false;
  private lastZoom: number | null = null;
  private lastRenderAtMs = 0;

  constructor(options?: VrMiniMapRendererCacheOptions) {
    this.renderRgbaFn = options?.renderRgbaFn ?? renderNavigationMiniMapRgba;
  }

  /**
   * 静止ヒステリシスと 450ms スロットルを評価し、必要時のみオフスクリーン RGBA 描画を実行する
   *
   * @param input 描画入力
   * @param nowMs 現在時刻（Unix ミリ秒、テスト差し替え用）
   * @returns 未変更・描画完了・スロットル待機のいずれか
   */
  resolve(
    input: VrMiniMapInput,
    nowMs: number = Date.now(),
  ): VrMiniMapResolveResult {
    const bundle = input.routeGuide.cloudMapBundle;
    if (!input.showMap || !bundle) {
      const hadState = this.lastBaseKey !== "" || this.lastHasFrame;
      this.clear();
      return hadState
        ? { kind: "ready", frame: null, caption: null }
        : { kind: "unchanged", caption: null };
    }

    const baseKey = buildVrMiniMapBaseKey(input);
    const caption = input.routeGuide.mapCaption || null;
    const nextPose = toRenderPose(input.position);

    if (
      baseKey === this.lastBaseKey &&
      !hasPoseChangedBeyondThreshold(this.lastPose, nextPose)
    ) {
      return {
        kind: "unchanged",
        caption: this.lastHasFrame ? caption : null,
      };
    }

    const elapsed = nowMs - this.lastRenderAtMs;
    if (this.lastRenderAtMs !== 0 && elapsed < MINIMAP_THROTTLE_MS) {
      return {
        kind: "throttled",
        caption: this.lastHasFrame ? caption : null,
        waitMs: MINIMAP_THROTTLE_MS - elapsed,
      };
    }

    return this.renderNow(input, baseKey, nowMs);
  }

  /**
   * スロットル経過後や設定切替時に即座に再描画してキャッシュを更新する
   *
   * @param input 描画入力
   * @param baseKey 事前計算済みベースキー（省略時は内部計算）
   * @param nowMs 現在時刻（Unix ミリ秒）
   * @returns 最新描画結果
   */
  renderNow(
    input: VrMiniMapInput,
    baseKey: string = buildVrMiniMapBaseKey(input),
    nowMs: number = Date.now(),
  ): {
    readonly kind: "ready";
    readonly frame: VrMiniMapRgbaFrame | null;
    readonly caption: string | null;
  } {
    const bundle = input.routeGuide.cloudMapBundle;
    if (!input.showMap || !bundle) {
      this.clear();
      return { kind: "ready", frame: null, caption: null };
    }

    this.lastRenderAtMs = nowMs;
    const raw = this.renderRgba(input);
    this.lastBaseKey = baseKey;
    this.lastPose = toRenderPose(input.position);
    this.lastHasFrame = raw !== null;

    if (!raw) {
      return { kind: "ready", frame: null, caption: null };
    }
    const caption = input.routeGuide.mapCaption || null;
    return {
      kind: "ready",
      frame: {
        width: raw.width,
        height: raw.height,
        rgba: raw.rgba,
        caption,
      },
      caption,
    };
  }

  /** キャッシュキー・基準姿勢・ズーム履歴・時刻をすべてクリアする */
  clear(): void {
    this.lastBaseKey = "";
    this.lastPose = null;
    this.lastHasFrame = false;
    this.lastZoom = null;
    this.lastRenderAtMs = 0;
  }

  private getFilteredLayers(
    layers: readonly MapLayerSource[],
  ): MapLayerSource[] {
    const cached = this.filteredLayersCache.get(layers);
    if (cached) return cached;
    const filtered = filterMiniMapLayers(layers);
    this.filteredLayersCache.set(layers, filtered);
    return filtered;
  }

  private renderRgba(
    input: VrMiniMapInput,
  ): NavigationMiniMapRgbaResult | null {
    const { routeGuide, position, placement } = input;
    const bundle = routeGuide.cloudMapBundle;
    if (!bundle) return null;

    const targetPose = resolveMiniMapTargetPose(routeGuide, position);
    if (!targetPose) return null;

    const size = getVrMiniMapSize(placement);
    const effectiveRoutePlan =
      routeGuide.activeRoute ?? input.fallbackRoutePlan ?? null;
    const viewport = computeAutoZoomMiniMapViewport({
      position: targetPose.input,
      widthPx: size.widthPx,
      heightPx: size.heightPx,
      coordinateTransform: bundle.coordinateTransform,
      routePlan: effectiveRoutePlan,
      routeProgress: targetPose.headingUp ? routeGuide.routeProgress : null,
      roadGraph: bundle.roadGraph,
      previousZoom: targetPose.headingUp
        ? (this.lastZoom ?? undefined)
        : undefined,
      headingUp: targetPose.headingUp,
    });
    if (targetPose.headingUp) {
      this.lastZoom = viewport.zoom;
    }

    const filteredLayers = this.getFilteredLayers(bundle.layers);
    const quantizedPosition =
      targetPose.headingUp && position
        ? { ...position, speedMps: bucketSpeedMps(position.speedMps) }
        : null;
    const highlightedFeatures = buildTargetStopHighlightFeatures(
      routeGuide,
      bundle.coordinateTransform,
    );

    return this.renderRgbaFn({
      viewport,
      layers: filteredLayers,
      ...(highlightedFeatures.length > 0 ? { highlightedFeatures } : {}),
      routePlan: effectiveRoutePlan,
      position: quantizedPosition,
      coordinateTransform: bundle.coordinateTransform,
    });
  }
}

// --- 内部補助関数 ---

/** 位置スナップショットをヒステリシス判定用の基準姿勢へ変換する */
function toRenderPose(
  position: PositionSnapshot | null,
): MiniMapRenderPose | null {
  if (!position) return null;
  return {
    x: position.x,
    z: position.z,
    yawDeg: position.yawDeg ?? 0,
    speedBucket: bucketSpeedMps(position.speedMps),
  };
}

/** 前回描画基準から水平 1.5m 以上・方位 4.0° 以上・速度バケット変化のいずれかを超えたか判定する */
function hasPoseChangedBeyondThreshold(
  prev: MiniMapRenderPose | null,
  next: MiniMapRenderPose | null,
): boolean {
  if (prev === null && next === null) return false;
  if (prev === null || next === null) return true;
  if (prev.speedBucket !== next.speedBucket) return true;
  if (
    Math.hypot(next.x - prev.x, next.z - prev.z) >= VR_MINIMAP_MOVE_THRESHOLD_M
  ) {
    return true;
  }
  return (
    angularDiffDeg(prev.yawDeg, next.yawDeg) >= VR_MINIMAP_YAW_THRESHOLD_DEG
  );
}

/** ミニマップ描画基準座標を現在地 → ルート先頭点 → 始発停留所座標の優先順で解決する */
function resolveMiniMapTargetPose(
  routeGuide: DriverRouteGuideSnapshot,
  position: PositionSnapshot | null,
): {
  input: {
    x: number;
    y: number;
    z: number;
    yawDeg?: number;
    speedMps?: number;
  };
  headingUp: boolean;
} | null {
  if (position) {
    return {
      input: {
        x: position.x,
        y: position.y,
        z: position.z,
        ...(position.yawDeg !== undefined ? { yawDeg: position.yawDeg } : {}),
        speedMps: bucketSpeedMps(position.speedMps),
      },
      headingUp: true,
    };
  }
  const routeStart: WorldPoint | undefined = routeGuide.activeRoute?.points[0];
  if (routeStart) {
    return {
      input: { x: routeStart.x, y: routeStart.y, z: routeStart.z },
      headingUp: false,
    };
  }
  const firstStopPoint = routeGuide.resolvedStops.find(
    (stop) => stop.point !== null,
  )?.point;
  if (firstStopPoint) {
    return {
      input: { x: firstStopPoint.x, y: firstStopPoint.y, z: firstStopPoint.z },
      headingUp: false,
    };
  }
  return null;
}

/**
 * 次に目指す停留所のワールド座標を `MapSearchResult` ハイライト地物へ変換する
 *
 * VR ミニマップや横ペインナビマップ上で、間引き対象となる一般バス停レイヤーとは独立に「次に停車するバス停」の
 * ピンと停留所名ラベルを明示描画するために使用する。
 */
export function buildTargetStopHighlightFeatures(
  routeGuide: Pick<
    DriverRouteGuideSnapshot,
    "targetStopIndex" | "targetStopName" | "resolvedStops"
  >,
  coordinateTransform: WorldCoordinateTransform,
): MapSearchResult[] {
  const idx = routeGuide.targetStopIndex;
  if (idx === null || idx < 0) return [];
  const resolved = routeGuide.resolvedStops[idx];
  if (!resolved?.point) return [];
  const geo = worldToGeo(resolved.point, coordinateTransform);
  const coord: readonly [number, number] = [geo.lon, geo.lat];
  const stopName =
    routeGuide.targetStopName.trim() || resolved.name.trim() || "次停留所";
  const label = `次: ${stopName}`;
  return [
    {
      layerId: "driver-target-stop",
      layerName: label,
      category: "bus-stop",
      center: coord,
      score: 100,
      feature: {
        type: "Feature",
        id: `driver-target-stop-${idx}`,
        geometry: {
          type: "Point",
          coordinates: coord,
        },
        properties: {
          id: `driver-target-stop-${idx}`,
          name: label,
          category: "bus-stop",
        },
      },
    },
  ];
}
