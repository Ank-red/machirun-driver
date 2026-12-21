/** VR オーバーレイ向け自動ズームミニマップの描画・スロットル・変化検知ヘルパー */

// --- 外部・標準モジュール import ---

import {
  computeAutoZoomMiniMapViewport,
  renderNavigationMiniMapPngBase64,
} from "@ankred/toolkit-machirun/vr-minimap";

// --- 型インポート ---

import type { PositionSnapshot, WorldPoint } from "@ankred/toolkit-machirun";
import type { DriverRouteGuideSnapshot } from "./driverRouteGuide.ts";
import type { PanelPlacement } from "./types.ts";

// --- 定数 ---

/** ミニマップ描画の最小間隔（ミリ秒） */
export const MINIMAP_THROTTLE_MS = 250;

/** 手首パネル埋め込みミニマップの解像度 [px]（toolkit-vr v2.1.0 仕様準拠） */
export const WRIST_MINIMAP_SIZE = { widthPx: 464, heightPx: 164 } as const;

/** 視界固定パネル埋め込みミニマップの解像度 [px]（toolkit-vr v2.1.0 仕様準拠） */
export const HEAD_LOCKED_MINIMAP_SIZE = {
  widthPx: 472,
  heightPx: 280,
} as const;

// --- 型・インターフェース定義 ---

/** ミニマップ描画に用いる入力スナップショット */
export interface VrMiniMapInput {
  /** ルート案内・クラウド地図スナップショット */
  readonly routeGuide: DriverRouteGuideSnapshot;
  /** ローカル OSC 追跡の最新位置スナップショット（未取得時は null） */
  readonly position: PositionSnapshot | null;
  /** パネル置き場所（寸法切替に使用） */
  readonly placement: PanelPlacement;
  /** 地図表示フラグ（false の場合は描画しない） */
  readonly showMap: boolean;
}

/** `VrMiniMapThrottleCache.resolve` の判定結果 */
export type VrMiniMapResolveResult =
  | {
      readonly kind: "ready";
      readonly pngBase64: string | null;
      readonly caption: string | null;
    }
  | {
      readonly kind: "throttled";
      readonly pngBase64: string | null;
      readonly caption: string | null;
      readonly waitMs: number;
    };

// --- 公開関数 ---

/**
 * パネル置き場所に応じたミニマップ描画解像度を返す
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
 * ミニマップ描画の要否を判定する変化検知キーを生成する
 * @param input 描画入力
 * @returns 変化検知キー文字列
 */
export function buildVrMiniMapRenderKey(input: VrMiniMapInput): string {
  const { routeGuide, position, placement, showMap } = input;
  const poseKey = position
    ? `${Math.round(position.x * 2)}:${Math.round(position.z * 2)}:${Math.round((position.yawDeg ?? 0) / 2)}`
    : "none";
  const firstStop = routeGuide.resolvedStops.find(
    (s) => s.point !== null,
  )?.point;
  const fallbackKey = firstStop
    ? `${Math.round(firstStop.x)}:${Math.round(firstStop.z)}`
    : "empty";
  return [
    placement,
    showMap ? "1" : "0",
    routeGuide.cloudMapBundle?.manifest.generatedAt ?? "",
    routeGuide.routeVersion,
    routeGuide.targetStopIndex ?? -1,
    poseKey,
    fallbackKey,
  ].join("|");
}

// --- 公開クラス ---

/**
 * 250ms スロットル・変化検知・自動ズーム平滑化を保持する VR ミニマップ描画キャッシュ
 */
export class VrMiniMapRendererCache {
  private lastKey = "";
  private lastPngBase64: string | null = null;
  private lastZoom: number | null = null;
  private lastRenderAtMs = 0;

  /**
   * 変化検知とスロットルを評価し、必要時のみオフスクリーン Canvas 描画を実行する
   * @param input 描画入力
   * @param nowMs 現在時刻（Unix ミリ秒、テスト差し替え用）
   * @returns 描画結果またはスロットル待機指示
   */
  resolve(
    input: VrMiniMapInput,
    nowMs: number = Date.now(),
  ): VrMiniMapResolveResult {
    const bundle = input.routeGuide.cloudMapBundle;
    if (!input.showMap || !bundle) {
      this.clear();
      return { kind: "ready", pngBase64: null, caption: null };
    }

    const renderKey = buildVrMiniMapRenderKey(input);
    const caption = input.routeGuide.mapCaption || null;
    if (renderKey === this.lastKey) {
      return {
        kind: "ready",
        pngBase64: this.lastPngBase64,
        caption: this.lastPngBase64 ? caption : null,
      };
    }

    const elapsed = nowMs - this.lastRenderAtMs;
    if (this.lastRenderAtMs !== 0 && elapsed < MINIMAP_THROTTLE_MS) {
      return {
        kind: "throttled",
        pngBase64: this.lastPngBase64,
        caption: this.lastPngBase64 ? caption : null,
        waitMs: MINIMAP_THROTTLE_MS - elapsed,
      };
    }

    return this.renderNow(input, renderKey, nowMs);
  }

  /**
   * スロットル経過後や設定切替時に即座に再描画してキャッシュを更新する
   * @param input 描画入力
   * @param nowMs 現在時刻（Unix ミリ秒）
   * @returns 最新描画結果
   */
  renderNow(
    input: VrMiniMapInput,
    renderKey: string = buildVrMiniMapRenderKey(input),
    nowMs: number = Date.now(),
  ): {
    readonly kind: "ready";
    readonly pngBase64: string | null;
    readonly caption: string | null;
  } {
    const bundle = input.routeGuide.cloudMapBundle;
    if (!input.showMap || !bundle) {
      this.clear();
      return { kind: "ready", pngBase64: null, caption: null };
    }

    this.lastRenderAtMs = nowMs;
    const pngBase64 = this.renderPngBase64(input);
    this.lastKey = renderKey;
    this.lastPngBase64 = pngBase64;
    const caption = pngBase64 ? input.routeGuide.mapCaption || null : null;
    return { kind: "ready", pngBase64, caption };
  }

  /**
   * キャッシュキー・直近画像・ズーム履歴・時刻をすべてクリアする
   */
  clear(): void {
    this.lastKey = "";
    this.lastPngBase64 = null;
    this.lastZoom = null;
    this.lastRenderAtMs = 0;
  }

  private renderPngBase64(input: VrMiniMapInput): string | null {
    const { routeGuide, position, placement } = input;
    const bundle = routeGuide.cloudMapBundle;
    if (!bundle) return null;

    const targetPose = resolveMiniMapTargetPose(routeGuide, position);
    if (!targetPose) return null;

    const size = getVrMiniMapSize(placement);
    const viewport = computeAutoZoomMiniMapViewport({
      position: targetPose.input,
      widthPx: size.widthPx,
      heightPx: size.heightPx,
      coordinateTransform: bundle.coordinateTransform,
      routePlan: routeGuide.activeRoute,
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

    return renderNavigationMiniMapPngBase64({
      viewport,
      layers: bundle.layers,
      routePlan: routeGuide.activeRoute,
      position: targetPose.headingUp ? position : null,
      coordinateTransform: bundle.coordinateTransform,
    });
  }
}

// --- 内部補助関数 ---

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
        speedMps: position.speedMps,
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
