/** プリセット停留所巡回の自動ルート案内・クラウド地図キャッシュ管理エンジン */

// --- 外部・標準モジュール import ---

import type {
  PositionSnapshot,
  RouteGuidanceManeuver,
  RouteGuidanceStep,
  RoutePlan,
  RouteProgress,
  WorldPoint,
} from "@ankred/toolkit-machirun";
import { fetchCloudMapBundle } from "@ankred/toolkit-machirun/cloud";
import type { CloudMapBundle } from "@ankred/toolkit-machirun/cloud";
// --- 型インポート ---
import {
  buildSequentialStopsRoute,
  composeActiveMultiStopRoute,
  evaluateRouteProgress,
  resolveStopSequenceWorldPoints,
  snapPositionToRoadGraph,
} from "@ankred/toolkit-machirun/routing";
import type {
  ResolvedStopWorldPoint,
  SequentialStopsRoute,
  StopSequenceInput,
} from "@ankred/toolkit-machirun/routing";
import {
  buildNextGuidanceText,
  projectStopsOntoRoadGraph,
} from "./routeMapPreview.ts";
import type {
  BusTrip,
  DirectionConfig,
  DirectionId,
  RoutePreset,
  StandardPhaseId,
} from "./types.ts";

// --- 定数 ---

/** 町林市クラウドベクター地図カタログ URL（HTTPS 固定） */
const DEFAULT_CLOUD_MAP_CATALOG_URL =
  "https://maps.machirun.ank.red/catalog.json";

/** ルート逸脱判定の水平距離閾値（メートル、既定 35m） */
const DRIVER_OFF_ROUTE_THRESHOLD_M = 35;

/** 連続逸脱による第 1 区間再計算の発動回数（既定 3 回） */
const DRIVER_REROUTE_CONSECUTIVE_COUNT = 3;

/** バス運転席視点高・勾配を考慮した通常走行中の道路スナップ許容鉛直差（メートル） */
const DRIVER_VEHICLE_ELEVATION_TOLERANCE_M = 8;

/** 営業所敷地内・大きな標高差箇所からの地上車道フォールバックスナップ最大水平距離（メートル） */
const DRIVER_VEHICLE_SURFACE_FALLBACK_MAX_DISTANCE_M = 180;

/** 走行中に背後通過済みアプローチ区間を再合成・刈り込む水平進行距離閾値（メートル） */
const DRIVER_APPROACH_TRIM_ADVANCE_M = 18;

/** 右左折系マヌーバの日本語短縮ラベルレジストリ */
const TURN_MANEUVER_LABELS: Partial<Record<RouteGuidanceManeuver, string>> = {
  "slight-right": "やや右",
  right: "右折",
  "sharp-right": "大きく右",
  uturn: "Uターン",
  "sharp-left": "大きく左",
  left: "左折",
  "slight-left": "やや左",
};

// --- 型・インターフェース定義 ---

/** `DriverRouteGuide.updateContext` の入力コンテキスト */
export interface DriverRouteGuideContext {
  /** 読み込み済みプリセット識別子（キャッシュ識別用） */
  readonly presetId: string;
  /** 選択中プリセット（`directionConfig` 未指定時に参照する後方互換フィールド） */
  readonly preset?: RoutePreset;
  /** 事前抽出した対象方向の停留所・ポリライン（指定時は `preset` の参照・スナップショットを避ける） */
  readonly directionConfig?: DirectionConfig;
  /** 選択中の運行方向 */
  readonly direction: DirectionId;
  /** 選択中の運行便（未選択時は null） */
  readonly trip: Pick<BusTrip, "id" | "stops"> | null;
  /** 現在のアクションステップインデックス（-1 は始発前） */
  readonly currentActionIdx: number;
  /** 現在の停留所インデックス（0 始まり） */
  readonly currentStopIdx: number;
  /** 次スキップ先の停留所インデックス（終着時・算出不可時は null） */
  readonly nextSkipStopIdx: number | null;
  /** 終着完了済みかどうか */
  readonly isAtTerminalComplete: boolean;
  /** 現在ステップのフェーズ ID（`announce` 走行中判定用、省略可） */
  readonly currentStepPhaseId?: StandardPhaseId | (string & {});
  /** ドア開閉サイクルが有効かどうか（省略時は `preset.doorOperationEnabled`） */
  readonly doorOperationEnabled?: boolean;
  /** ローカル OSC 追跡の最新位置スナップショット（未取得時は null） */
  readonly position: PositionSnapshot | null;
}

/** ルート案内用に事前抽出した対象方向のプレーンキャッシュ */
export interface CachedDirectionRouteData {
  readonly presetId: string;
  readonly direction: DirectionId;
  readonly doorOperationEnabled: boolean;
  readonly directionConfig: DirectionConfig;
}

/** ルート案内エンジンの出力スナップショット */
export interface DriverRouteGuideSnapshot {
  /** 読込済みクラウド地図バンドル（未取得・オフライン時は null） */
  readonly cloudMapBundle: CloudMapBundle | null;
  /** 解決済みの停留所ワールド座標列 */
  readonly resolvedStops: readonly ResolvedStopWorldPoint[];
  /** 現在目指している目標停留所インデックス（終着完了・便未選択時は null） */
  readonly targetStopIndex: number | null;
  /** 目標停留所名（未確定時は空文字） */
  readonly targetStopName: string;
  /** 合成済みの動的巡回ルート計画（クラウド地図未取得・到達不能時は null） */
  readonly activeRoute: RoutePlan | null;
  /** 現在位置に対する経路進行評価結果（未計算時は null） */
  readonly routeProgress: RouteProgress | null;
  /** 次の右左折案内距離（メートル、該当なし時は null） */
  readonly nextTurnDistanceM: number | null;
  /** 次の右左折ラベル（例: "右折" / "左折"、該当なし時は null） */
  readonly nextTurnLabel: string | null;
  /** 目標停留所までの残距離（メートル、未算出時は null） */
  readonly remainingToStopM: number | null;
  /** VR パネル `nextGuidanceText` 用の 1 行案内テキスト */
  readonly nextGuidanceText: string;
  /** VR ミニマップ上帯 `mapCaption` 用の短い案内キャプション */
  readonly mapCaption: string;
  /** オフライン等の簡易フォールバック案内を使用しているか */
  readonly isFallback: boolean;
  /** 累計ルート再計算回数 */
  readonly rerouteCount: number;
  /** 描画変化検知用のルート更新リビジョン番号 */
  readonly routeVersion: number;
}

/** 案内テキスト生成結果 */
export interface DriverGuidanceTexts {
  /** VR パネル本体向けの 1 行案内文 */
  readonly nextGuidanceText: string;
  /** VR ミニマップキャプション向けの短縮案内文 */
  readonly mapCaption: string;
  /** 次の右左折距離（メートル、該当なし時は null） */
  readonly nextTurnDistanceM: number | null;
  /** 次の右左折ラベル（該当なし時は null） */
  readonly nextTurnLabel: string | null;
  /** 目標停留所までの残距離（メートル、未算出時は null） */
  readonly remainingToStopM: number | null;
}

// --- 内部状態（モジュールレベルキャッシュ） ---

let cachedCloudBundle: CloudMapBundle | null = null;
let inFlightCloudBundlePromise: Promise<CloudMapBundle | null> | null = null;

// --- 公開関数 ---

/**
 * クラウドベクター地図バンドルを非同期読込・メモリキャッシュする
 *
 * オフライン・通信エラー・検証失敗時は例外を投げず `null` を返し、運行操作を一切ブロックしない。 通常読込では `toolkit-machirun`
 * による自動 `?v=<dataVersion>` キャッシュ制御を利用し、 手動リフレッシュ（`bustCache: true` または
 * `forceRefresh: true`）時のみキャッシュを無視する。
 *
 * @param options 取得先カタログ URL・`fetch` 差し替え・強制再取得／キャッシュ無効化フラグ
 * @returns 取得済みバンドル（失敗時は null）
 */
export async function loadDriverCloudMapBundle(options?: {
  readonly catalogUrl?: string;
  readonly fetchFn?: typeof fetch;
  readonly forceRefresh?: boolean;
  readonly bustCache?: boolean;
}): Promise<CloudMapBundle | null> {
  const catalogUrl = options?.catalogUrl ?? DEFAULT_CLOUD_MAP_CATALOG_URL;
  const forceRefresh = options?.forceRefresh === true;
  const bustCache = options?.bustCache ?? forceRefresh;
  if (!forceRefresh && cachedCloudBundle && !options?.fetchFn) {
    return cachedCloudBundle;
  }
  if (!forceRefresh && inFlightCloudBundlePromise && !options?.fetchFn) {
    return inFlightCloudBundlePromise;
  }
  const promise = (async () => {
    try {
      const bundle = await fetchCloudMapBundle({
        catalogUrl,
        ...(bustCache ? { bustCache: true } : {}),
        ...(options?.fetchFn ? { fetchFn: options.fetchFn } : {}),
      });
      if (!options?.fetchFn) {
        cachedCloudBundle = bundle;
      }
      return bundle;
    } catch {
      return null;
    } finally {
      if (!options?.fetchFn) {
        inFlightCloudBundlePromise = null;
      }
    }
  })();
  if (!options?.fetchFn) {
    inFlightCloudBundlePromise = promise;
  }
  return promise;
}

/** クラウド地図バンドルのメモリキャッシュを破棄する（テスト・再読込用） */
export function clearDriverCloudMapBundleCache(): void {
  cachedCloudBundle = null;
  inFlightCloudBundlePromise = null;
}

/**
 * 運行進行状態から次に目指すべき停留所インデックスを解決する
 *
 * - 始発前（`currentActionIdx < 0`）: `0`
 * - 終着完了（`isAtTerminalComplete`）または停留所 0 件: `null`
 * - 運行中（`currentActionIdx >= 0`）:
 *
 *   - ドア開閉ありで案内中（`phaseId === "announce"`、向かっている最中）は `currentStopIdx`
 *   - 開扉停車中・閉扉後などは `nextSkipStopIdx`（無い場合は `currentStopIdx`）
 */
export function resolveTargetStopIndex(params: {
  readonly stopCount: number;
  readonly currentActionIdx: number;
  readonly currentStopIdx: number;
  readonly nextSkipStopIdx: number | null;
  readonly isAtTerminalComplete: boolean;
  readonly currentStepPhaseId?: StandardPhaseId | (string & {});
  readonly doorOperationEnabled?: boolean;
}): number | null {
  const { stopCount, currentActionIdx, isAtTerminalComplete } = params;
  if (stopCount <= 0 || isAtTerminalComplete) return null;
  if (currentActionIdx < 0) return 0;

  const clampedCurrent = clampIndex(params.currentStopIdx, stopCount);
  if (params.doorOperationEnabled && params.currentStepPhaseId === "announce") {
    return clampedCurrent;
  }
  if (
    params.nextSkipStopIdx !== null &&
    params.nextSkipStopIdx >= 0 &&
    params.nextSkipStopIdx < stopCount
  ) {
    return params.nextSkipStopIdx;
  }
  return clampedCurrent;
}

/**
 * 経路進行評価結果（またはオフライン時の簡易距離）から VR 案内文を生成する
 *
 * @param params 経路計画・進捗・目標停留所名・フォールバック座標情報
 * @returns `nextGuidanceText`・`mapCaption`・右左折距離およびラベル・残距離
 */
export function buildDriverGuidanceTexts(params: {
  readonly targetStopName: string;
  readonly isAtTerminalComplete: boolean;
  readonly activeRoute: RoutePlan | null;
  readonly routeProgress: RouteProgress | null;
  readonly fallbackDistanceM?: number | null;
}): DriverGuidanceTexts {
  const stopName = params.targetStopName.trim();
  if (params.isAtTerminalComplete) {
    return {
      nextGuidanceText: "終着",
      mapCaption: "終着",
      nextTurnDistanceM: null,
      nextTurnLabel: null,
      remainingToStopM: 0,
    };
  }
  if (!stopName) {
    return {
      nextGuidanceText: "",
      mapCaption: "",
      nextTurnDistanceM: null,
      nextTurnLabel: null,
      remainingToStopM: null,
    };
  }

  const { activeRoute, routeProgress } = params;
  if (activeRoute && routeProgress) {
    const turn = findNextTurnGuidance(activeRoute.steps, routeProgress);
    const remainingToStopM = computeRemainingDistanceToNextStop(
      activeRoute.steps,
      routeProgress,
    );
    const formattedRemain = formatRoundedMeters(remainingToStopM);

    if (turn) {
      const turnDistText = formatRoundedMeters(turn.distanceM);
      const stopPart = formattedRemain
        ? `次: ${stopName} (${formattedRemain})`
        : `次: ${stopName}`;
      return {
        nextGuidanceText: `${turnDistText} ${turn.label} / ${stopPart}`,
        mapCaption: `${turnDistText} ${turn.label} → ${stopName}`,
        nextTurnDistanceM: turn.distanceM,
        nextTurnLabel: turn.label,
        remainingToStopM,
      };
    }

    const guidance = buildNextGuidanceText({
      nextStopName: stopName,
      distanceMeters: remainingToStopM,
    });
    return {
      nextGuidanceText: guidance,
      mapCaption: guidance,
      nextTurnDistanceM: null,
      nextTurnLabel: null,
      remainingToStopM,
    };
  }

  const fallbackDist =
    typeof params.fallbackDistanceM === "number" &&
    Number.isFinite(params.fallbackDistanceM) &&
    params.fallbackDistanceM >= 0
      ? params.fallbackDistanceM
      : null;
  const fallbackText = buildNextGuidanceText({
    nextStopName: stopName,
    distanceMeters: fallbackDist,
  });
  return {
    nextGuidanceText: fallbackText,
    mapCaption: fallbackText,
    nextTurnDistanceM: null,
    nextTurnLabel: null,
    remainingToStopM: fallbackDist,
  };
}

/**
 * プリセットから対象方向の停留所アンカー・ポリラインのみをプレーン抽出する （LCD・音声・他便を含むプリセット全体のディープコピーを避けるため
 * `$derived` と併用する）
 */
export function extractDirectionRouteAnchors(
  presetId: string,
  preset: RoutePreset,
  direction: DirectionId,
): CachedDirectionRouteData {
  const dir = preset.directions[direction];
  const stops = (dir?.stops ?? []).map((stop) => ({
    id: stop.id,
    name: stop.name,
    ...(stop.location ? { location: { ...stop.location } } : {}),
  }));
  const polyline = dir?.routeMap?.polyline?.map((pt) =>
    pt.length === 3
      ? ([pt[0], pt[1], pt[2]] as [number, number, number])
      : ([pt[0], pt[1]] as [number, number]),
  );
  return {
    presetId,
    direction,
    doorOperationEnabled: preset.doorOperationEnabled,
    directionConfig: {
      id: direction,
      label: dir?.label ?? "",
      stops,
      ...(polyline ? { routeMap: { polyline } } : {}),
    },
  };
}

/** 初期状態の空 `DriverRouteGuideSnapshot` を返す */
export function createEmptyRouteGuideSnapshot(): DriverRouteGuideSnapshot {
  return {
    cloudMapBundle: null,
    resolvedStops: [],
    targetStopIndex: null,
    targetStopName: "",
    activeRoute: null,
    routeProgress: null,
    nextTurnDistanceM: null,
    nextTurnLabel: null,
    remainingToStopM: null,
    nextGuidanceText: "",
    mapCaption: "",
    isFallback: true,
    rerouteCount: 0,
    routeVersion: 0,
  };
}

// --- 公開クラス ---

/** プリセット停留所列の静的区間キャッシュ・動的巡回合成・進行評価・連続逸脱リルートを担う案内エンジン */
export class DriverRouteGuide {
  private cloudMapBundle: CloudMapBundle | null = null;
  private cacheKey = "";
  private lastDirRef: DirectionConfig | undefined = undefined;
  private lastTripRef: Pick<BusTrip, "id" | "stops"> | null = null;
  private resolvedStops: readonly ResolvedStopWorldPoint[] = [];
  private roadAnchorStops: readonly ResolvedStopWorldPoint[] = [];
  private sequentialRoute: SequentialStopsRoute | null = null;
  private activeTargetStopIndex: number | null = null;
  private activeRoute: RoutePlan | null = null;
  private activeRouteHasApproach = false;
  private routeProgress: RouteProgress | null = null;
  private consecutiveOffRouteCount = 0;
  private lastEvaluatedPoseKey = "";
  private lastRouteHadPosition = false;
  private lastComposedPose: WorldPoint | null = null;
  private rerouteCount = 0;
  private routeVersion = 0;
  private snapshot: DriverRouteGuideSnapshot = createEmptyRouteGuideSnapshot();

  /**
   * クラウド地図バンドルを差し替え、次回更新で停留所照合・静的ルートを再構築させる
   *
   * @param bundle 取得済みバンドル（オフライン時は null）
   */
  setCloudMapBundle(bundle: CloudMapBundle | null): void {
    if (this.cloudMapBundle === bundle) return;
    this.cloudMapBundle = bundle;
    this.resetRouteCache();
  }

  /** 現在の最新スナップショットを取得する */
  getSnapshot(): DriverRouteGuideSnapshot {
    return this.snapshot;
  }

  /**
   * 運行状態と現在位置からルート案内を更新し、最新スナップショットを返す
   *
   * @param ctx プリセット・方向・便・進行状態・現在位置
   * @returns 更新後のスナップショット
   */
  updateContext(ctx: DriverRouteGuideContext): DriverRouteGuideSnapshot {
    const dirConfig =
      ctx.directionConfig ?? ctx.preset?.directions[ctx.direction];
    const tripStops = ctx.trip?.stops ?? [];
    const targetStopIndex = resolveTargetStopIndex({
      stopCount: tripStops.length,
      currentActionIdx: ctx.currentActionIdx,
      currentStopIdx: ctx.currentStopIdx,
      nextSkipStopIdx: ctx.nextSkipStopIdx,
      isAtTerminalComplete: ctx.isAtTerminalComplete,
      currentStepPhaseId: ctx.currentStepPhaseId,
      doorOperationEnabled:
        ctx.doorOperationEnabled ?? ctx.preset?.doorOperationEnabled,
    });
    const targetStopName =
      targetStopIndex !== null ? (tripStops[targetStopIndex]?.name ?? "") : "";
    const currentPos = ctx.position
      ? ({
          x: ctx.position.x,
          y: ctx.position.y,
          z: ctx.position.z,
        } satisfies WorldPoint)
      : null;

    if (!this.cloudMapBundle || tripStops.length === 0) {
      return this.buildFallbackSnapshot({
        ctx,
        dirConfig,
        targetStopIndex,
        targetStopName,
        currentPos,
      });
    }

    const bundle = this.cloudMapBundle;
    this.ensureRouteCache(bundle, ctx, dirConfig);

    if (targetStopIndex === null || !this.sequentialRoute) {
      this.activeTargetStopIndex = null;
      this.activeRoute = null;
      this.activeRouteHasApproach = false;
      this.routeProgress = null;
      this.consecutiveOffRouteCount = 0;
      const texts = buildDriverGuidanceTexts({
        targetStopName,
        isAtTerminalComplete: ctx.isAtTerminalComplete,
        activeRoute: null,
        routeProgress: null,
      });
      this.snapshot = {
        cloudMapBundle: bundle,
        resolvedStops: this.resolvedStops,
        targetStopIndex,
        targetStopName,
        activeRoute: null,
        routeProgress: null,
        ...texts,
        isFallback: false,
        rerouteCount: this.rerouteCount,
        routeVersion: this.routeVersion,
      };
      return this.snapshot;
    }

    this.ensureActiveRoute(bundle, ctx, targetStopIndex, currentPos);
    this.evaluatePoseAndReroute(bundle, ctx, targetStopIndex, currentPos);

    const useRoadGuidance =
      this.activeRoute !== null && this.activeRouteHasApproach;
    const fallbackDist = !useRoadGuidance
      ? computeFallbackDistanceMeters({
          dirConfig,
          trip: ctx.trip,
          targetStopIndex,
          position: currentPos,
          resolvedStops: this.resolvedStops,
        })
      : null;
    const texts = buildDriverGuidanceTexts({
      targetStopName,
      isAtTerminalComplete: ctx.isAtTerminalComplete,
      activeRoute: useRoadGuidance ? this.activeRoute : null,
      routeProgress: useRoadGuidance ? this.routeProgress : null,
      fallbackDistanceM: fallbackDist,
    });

    this.snapshot = {
      cloudMapBundle: bundle,
      resolvedStops: this.resolvedStops,
      targetStopIndex,
      targetStopName,
      activeRoute: this.activeRoute,
      routeProgress: this.routeProgress,
      ...texts,
      isFallback: this.activeRoute === null,
      rerouteCount: this.rerouteCount,
      routeVersion: this.routeVersion,
    };
    return this.snapshot;
  }

  private buildFallbackSnapshot(params: {
    ctx: DriverRouteGuideContext;
    dirConfig: DirectionConfig | undefined;
    targetStopIndex: number | null;
    targetStopName: string;
    currentPos: WorldPoint | null;
  }): DriverRouteGuideSnapshot {
    const fallbackDist = computeFallbackDistanceMeters({
      dirConfig: params.dirConfig,
      trip: params.ctx.trip,
      targetStopIndex: params.targetStopIndex,
      position: params.currentPos,
    });
    const texts = buildDriverGuidanceTexts({
      targetStopName: params.targetStopName,
      isAtTerminalComplete: params.ctx.isAtTerminalComplete,
      activeRoute: null,
      routeProgress: null,
      fallbackDistanceM: fallbackDist,
    });
    this.snapshot = {
      cloudMapBundle: this.cloudMapBundle,
      resolvedStops: [],
      targetStopIndex: params.targetStopIndex,
      targetStopName: params.targetStopName,
      activeRoute: null,
      routeProgress: null,
      ...texts,
      isFallback: true,
      rerouteCount: this.rerouteCount,
      routeVersion: this.routeVersion,
    };
    return this.snapshot;
  }

  private ensureRouteCache(
    bundle: CloudMapBundle,
    ctx: DriverRouteGuideContext,
    dirConfig: DirectionConfig | undefined,
  ): void {
    const sameInputsRef =
      this.cacheKey !== "" &&
      ctx.directionConfig !== undefined &&
      this.lastDirRef === ctx.directionConfig &&
      this.lastTripRef === ctx.trip;
    if (sameInputsRef) return;

    const stopInputs = buildStopSequenceInputs(dirConfig, ctx.trip);
    const nextCacheKey = buildRouteCacheKey(
      ctx.presetId,
      ctx.direction,
      ctx.trip?.id ?? "",
      stopInputs,
    );
    if (nextCacheKey !== this.cacheKey) {
      this.cacheKey = nextCacheKey;
      this.resolvedStops = resolveStopSequenceWorldPoints(
        stopInputs,
        bundle.layers,
        bundle.coordinateTransform,
        { direction: ctx.direction },
      );
      this.roadAnchorStops = projectStopsOntoRoadGraph(
        this.resolvedStops,
        bundle,
      );
      this.sequentialRoute = buildSequentialStopsRoute(
        bundle.roadGraph,
        this.roadAnchorStops,
        { mode: "driving" },
      );
      this.activeTargetStopIndex = null;
      this.activeRoute = null;
      this.activeRouteHasApproach = false;
      this.routeProgress = null;
      this.consecutiveOffRouteCount = 0;
      this.lastEvaluatedPoseKey = "";
      this.lastRouteHadPosition = false;
      this.lastComposedPose = null;
      this.routeVersion += 1;
    }
    this.lastDirRef = ctx.directionConfig;
    this.lastTripRef = ctx.trip;
  }

  private ensureActiveRoute(
    bundle: CloudMapBundle,
    ctx: DriverRouteGuideContext,
    targetStopIndex: number,
    currentPos: WorldPoint | null,
  ): void {
    const needInitialCompose =
      this.activeTargetStopIndex !== targetStopIndex ||
      this.activeRoute === null ||
      (currentPos !== null && !this.lastRouteHadPosition) ||
      (currentPos === null && this.lastRouteHadPosition);
    if (!needInitialCompose || !this.sequentialRoute) return;

    this.activeTargetStopIndex = targetStopIndex;
    this.consecutiveOffRouteCount = 0;
    this.lastEvaluatedPoseKey = "";
    this.lastRouteHadPosition = currentPos !== null;
    this.lastComposedPose = currentPos ? { ...currentPos } : null;
    const composed = composeDriverActiveRoute({
      bundle,
      sequentialRoute: this.sequentialRoute,
      targetStopIndex,
      currentPos,
      currentYawDeg: ctx.position?.yawDeg,
    });
    this.activeRoute = composed.route;
    this.activeRouteHasApproach = composed.hasApproach;
    this.routeVersion += 1;
  }

  private tryRecoverMissingApproach(
    bundle: CloudMapBundle,
    ctx: DriverRouteGuideContext,
    targetStopIndex: number,
    currentPos: WorldPoint,
  ): void {
    this.routeProgress = null;
    if (
      !this.sequentialRoute ||
      !shouldTrimPassedApproach(this.lastComposedPose, currentPos)
    ) {
      return;
    }
    this.lastComposedPose = { ...currentPos };
    const recovered = composeDriverActiveRoute({
      bundle,
      sequentialRoute: this.sequentialRoute,
      targetStopIndex,
      currentPos,
      currentYawDeg: ctx.position?.yawDeg,
    });
    if (recovered.hasApproach && recovered.route) {
      this.activeRoute = recovered.route;
      this.activeRouteHasApproach = true;
      this.routeVersion += 1;
      this.routeProgress = evaluateRouteProgress(currentPos, recovered.route, {
        offRouteThresholdM: DRIVER_OFF_ROUTE_THRESHOLD_M,
      });
    }
  }

  private evaluatePoseAndReroute(
    bundle: CloudMapBundle,
    ctx: DriverRouteGuideContext,
    targetStopIndex: number,
    currentPos: WorldPoint | null,
  ): void {
    if (!this.activeRoute || !currentPos) {
      this.routeProgress = null;
      return;
    }
    if (!this.activeRouteHasApproach) {
      this.tryRecoverMissingApproach(bundle, ctx, targetStopIndex, currentPos);
      return;
    }
    const poseKey = `${ctx.position?.timestampMs ?? 0}:${Math.round(currentPos.x * 10)}:${Math.round(currentPos.z * 10)}`;
    if (poseKey === this.lastEvaluatedPoseKey && this.routeProgress) return;

    this.lastEvaluatedPoseKey = poseKey;
    let progress = evaluateRouteProgress(currentPos, this.activeRoute, {
      offRouteThresholdM: DRIVER_OFF_ROUTE_THRESHOLD_M,
    });
    if (!progress.isOffRoute) {
      this.consecutiveOffRouteCount = 0;
      if (
        this.sequentialRoute &&
        shouldTrimPassedApproach(this.lastComposedPose, currentPos)
      ) {
        const trimmed = composeDriverActiveRoute({
          bundle,
          sequentialRoute: this.sequentialRoute,
          targetStopIndex,
          currentPos,
          currentYawDeg: ctx.position?.yawDeg,
        });
        if (trimmed.hasApproach && trimmed.route) {
          this.activeRoute = trimmed.route;
          this.activeRouteHasApproach = true;
          this.lastComposedPose = { ...currentPos };
          this.routeVersion += 1;
          progress = evaluateRouteProgress(currentPos, trimmed.route, {
            offRouteThresholdM: DRIVER_OFF_ROUTE_THRESHOLD_M,
          });
        }
      }
      this.routeProgress = progress;
      return;
    }

    this.consecutiveOffRouteCount += 1;
    if (
      this.consecutiveOffRouteCount >= DRIVER_REROUTE_CONSECUTIVE_COUNT &&
      this.sequentialRoute
    ) {
      this.consecutiveOffRouteCount = 0;
      this.rerouteCount += 1;
      const recomputed = composeDriverActiveRoute({
        bundle,
        sequentialRoute: this.sequentialRoute,
        targetStopIndex,
        currentPos,
        currentYawDeg: ctx.position?.yawDeg,
      });
      if (recomputed.route) {
        this.activeRoute = recomputed.route;
        this.activeRouteHasApproach = recomputed.hasApproach;
        this.lastComposedPose = { ...currentPos };
        this.routeVersion += 1;
        progress = recomputed.hasApproach
          ? evaluateRouteProgress(currentPos, recomputed.route, {
              offRouteThresholdM: DRIVER_OFF_ROUTE_THRESHOLD_M,
            })
          : progress;
      }
      if (!recomputed.hasApproach) {
        this.routeProgress = null;
        return;
      }
    }
    this.routeProgress = progress;
  }

  private resetRouteCache(): void {
    this.cacheKey = "";
    this.lastDirRef = undefined;
    this.lastTripRef = null;
    this.resolvedStops = [];
    this.roadAnchorStops = [];
    this.sequentialRoute = null;
    this.activeTargetStopIndex = null;
    this.activeRoute = null;
    this.activeRouteHasApproach = false;
    this.routeProgress = null;
    this.consecutiveOffRouteCount = 0;
    this.lastEvaluatedPoseKey = "";
    this.lastRouteHadPosition = false;
    this.lastComposedPose = null;
    this.routeVersion += 1;
  }
}

// --- 内部補助関数 ---

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.min(length - 1, Math.max(0, Math.floor(index)));
}

function buildStopSequenceInputs(
  dirConfig: DirectionConfig | undefined,
  trip: Pick<BusTrip, "id" | "stops"> | null,
): StopSequenceInput[] {
  if (!trip) return [];
  const masterStops = dirConfig?.stops ?? [];
  return trip.stops.map((stop) => {
    const master = masterStops[stop.masterIndex];
    const loc = master?.location;
    return {
      ...(master?.id ? { id: master.id } : {}),
      name: master?.name?.trim() || stop.name,
      ...(loc
        ? {
            location: {
              x: loc.x,
              ...(loc.y !== undefined ? { y: loc.y } : {}),
              z: loc.z,
              ...(loc.lon !== undefined ? { lon: loc.lon } : {}),
              ...(loc.lat !== undefined ? { lat: loc.lat } : {}),
            },
          }
        : {}),
    };
  });
}

function buildRouteCacheKey(
  presetId: string,
  direction: DirectionId,
  tripId: string,
  stops: readonly StopSequenceInput[],
): string {
  const stopSig = stops
    .map(
      (s) =>
        `${s.id ?? ""}:${s.name}:${s.location?.x ?? ""},${s.location?.z ?? ""}`,
    )
    .join("|");
  return `${presetId}::${direction}::${tripId}::${stopSig}`;
}

function findNextTurnGuidance(
  steps: readonly RouteGuidanceStep[],
  progress: RouteProgress,
): { distanceM: number; label: string } | null {
  const startIdx = Math.max(0, progress.nextStepIndex);
  let accumulated = progress.distanceToNextStepM;
  for (let i = startIdx; i < steps.length; i += 1) {
    const step = steps[i];
    if (!step) break;
    if (step.maneuver === "arrive") return null;
    const label = TURN_MANEUVER_LABELS[step.maneuver];
    if (label) {
      return { distanceM: Math.max(0, accumulated), label };
    }
    accumulated += Math.max(0, step.distanceM);
  }
  return null;
}

function computeRemainingDistanceToNextStop(
  steps: readonly RouteGuidanceStep[],
  progress: RouteProgress,
): number {
  if (steps.length === 0) return Math.max(0, progress.remainingDistanceM);
  const startIdx = Math.max(0, progress.nextStepIndex);
  let accumulated = Math.max(0, progress.distanceToNextStepM);
  for (let i = startIdx; i < steps.length; i += 1) {
    const step = steps[i];
    if (!step) break;
    if (step.maneuver === "arrive") {
      return accumulated;
    }
    accumulated += Math.max(0, step.distanceM);
  }
  return Math.max(0, progress.remainingDistanceM);
}

function formatRoundedMeters(meters: number | null): string {
  if (typeof meters !== "number" || !Number.isFinite(meters) || meters < 0) {
    return "";
  }
  const rounded =
    meters >= 100 ? Math.round(meters / 10) * 10 : Math.round(meters);
  return `${rounded}m`;
}

function resolveFallbackTargetWorldPoint(params: {
  dirConfig: DirectionConfig | undefined;
  trip: Pick<BusTrip, "id" | "stops">;
  targetStopIndex: number;
  resolvedStops?: readonly ResolvedStopWorldPoint[];
}): { x: number; z: number } | null {
  const { dirConfig, trip, targetStopIndex, resolvedStops } = params;
  const resolvedPt = resolvedStops?.[targetStopIndex]?.point;
  if (resolvedPt) return { x: resolvedPt.x, z: resolvedPt.z };

  const targetStop = trip.stops[targetStopIndex];
  const loc = targetStop
    ? dirConfig?.stops[targetStop.masterIndex]?.location
    : undefined;
  if (
    loc &&
    Number.isFinite(loc.x) &&
    Number.isFinite(loc.z) &&
    Math.abs(loc.x) + Math.abs(loc.z) > 0.01
  ) {
    return { x: loc.x, z: loc.z };
  }

  const last =
    targetStopIndex === trip.stops.length - 1
      ? dirConfig?.routeMap?.polyline?.at(-1)
      : undefined;
  if (!last) return null;
  const tx = last[0];
  const tz = last.length === 3 ? last[2] : last[1];
  return Number.isFinite(tx) && Number.isFinite(tz) ? { x: tx, z: tz } : null;
}

function computeFallbackDistanceMeters(params: {
  dirConfig: DirectionConfig | undefined;
  trip: Pick<BusTrip, "id" | "stops"> | null;
  targetStopIndex: number | null;
  position: WorldPoint | null;
  resolvedStops?: readonly ResolvedStopWorldPoint[];
}): number | null {
  const { dirConfig, trip, targetStopIndex, position, resolvedStops } = params;
  if (!position || !trip || targetStopIndex === null) return null;
  const targetPt = resolveFallbackTargetWorldPoint({
    dirConfig,
    trip,
    targetStopIndex,
    resolvedStops,
  });
  return targetPt
    ? Math.hypot(targetPt.x - position.x, targetPt.z - position.z)
    : null;
}

function shouldTrimPassedApproach(
  lastComposedPose: WorldPoint | null,
  currentPos: WorldPoint,
): boolean {
  if (!lastComposedPose) return true;
  return (
    Math.hypot(
      currentPos.x - lastComposedPose.x,
      currentPos.z - lastComposedPose.z,
    ) >= DRIVER_APPROACH_TRIM_ADVANCE_M
  );
}

interface ComposedDriverRoute {
  readonly route: RoutePlan | null;
  readonly hasApproach: boolean;
}

function composeDriverActiveRoute(params: {
  bundle: CloudMapBundle;
  sequentialRoute: SequentialStopsRoute;
  targetStopIndex: number;
  currentPos: WorldPoint | null;
  currentYawDeg?: number;
}): ComposedDriverRoute {
  const {
    bundle,
    sequentialRoute,
    targetStopIndex,
    currentPos,
    currentYawDeg,
  } = params;
  const yawOption = currentYawDeg !== undefined ? { currentYawDeg } : undefined;
  if (!currentPos) {
    return {
      route: composeActiveMultiStopRoute(bundle.roadGraph, sequentialRoute, {
        currentPosition: null,
        targetStopIndex,
        mode: "driving",
      }),
      hasApproach: false,
    };
  }

  const direct = composeActiveMultiStopRoute(
    bundle.roadGraph,
    sequentialRoute,
    {
      currentPosition: currentPos,
      ...yawOption,
      targetStopIndex,
      mode: "driving",
      maxElevationDiffM: DRIVER_VEHICLE_ELEVATION_TOLERANCE_M,
    },
  );
  if (direct) return { route: direct, hasApproach: true };

  const surfaceSnap = snapPositionToRoadGraph(currentPos, bundle.roadGraph, {
    mode: "driving",
    snapMode: "2d-surface",
    maxDistanceM: DRIVER_VEHICLE_SURFACE_FALLBACK_MAX_DISTANCE_M,
    ...(currentYawDeg !== undefined ? { yawDeg: currentYawDeg } : {}),
  });
  if (surfaceSnap) {
    const fromSurface = composeActiveMultiStopRoute(
      bundle.roadGraph,
      sequentialRoute,
      {
        currentPosition: surfaceSnap.point,
        ...yawOption,
        targetStopIndex,
        mode: "driving",
        maxElevationDiffM: DRIVER_VEHICLE_ELEVATION_TOLERANCE_M,
      },
    );
    if (fromSurface) return { route: fromSurface, hasApproach: true };
  }

  return {
    route: composeActiveMultiStopRoute(bundle.roadGraph, sequentialRoute, {
      currentPosition: null,
      targetStopIndex,
      mode: "driving",
    }),
    hasApproach: false,
  };
}
