<script lang="ts">
  // --- Imports ---

  import { worldToGeo } from "@ankred/toolkit-machirun";
  import type {
    MapOrientationMode,
    PositionSnapshot,
  } from "@ankred/toolkit-machirun";
  import { MapCanvas } from "@ankred/toolkit-machirun/svelte";
  import { filterMiniMapLayers } from "@ankred/toolkit-machirun/vr-minimap";
  import { Button, Chip, Icon } from "aquarim/svelte";
  import { untrack } from "svelte";
  import type { DriverRouteGuideSnapshot } from "../core/driverRouteGuide.ts";
  import { readStorageBoolean, writeStorageBoolean } from "../core/platform.ts";
  import type { RouteMapPreviewData } from "../core/routeMapPreview.ts";
  import { buildTargetStopHighlightFeatures } from "../core/vrMiniMapSync.ts";

  // --- Constants ---

  const HEADING_UP_STORAGE_KEY = "machirun_driver_nav_heading_up";

  // --- Props ---

  let {
    routeGuide,
    routeMapPreview = null,
    currentPose = null,
    onclose,
  }: {
    /** 自動ルート案内エンジンのスナップショット */
    routeGuide: DriverRouteGuideSnapshot;
    /** オフライン・クラウド未取得時にも機能するルートプレビュー補完データ */
    routeMapPreview?: RouteMapPreviewData | null;
    /** OSC ローカル追跡の最新位置スナップショット */
    currentPose?: PositionSnapshot | null;
    /** 横ペインを閉じるコールバック */
    onclose?: () => void;
  } = $props();

  // --- State & Derived ---

  let center = $state({ lon: 139.0, lat: 35.0 });
  let zoom = $state(16);
  let bearingDeg = $state(0);
  let orientationMode = $state<MapOrientationMode>(
    readStorageBoolean(HEADING_UP_STORAGE_KEY, true)
      ? "heading-up"
      : "north-up",
  );
  let followPosition = $state(true);
  let lastInitContextKey = "";
  let hadLivePose = false;

  const bundle = $derived(routeGuide.cloudMapBundle);

  const effectiveTransform = $derived(
    bundle?.coordinateTransform ?? routeMapPreview?.coordinateTransform,
  );

  const effectiveLayers = $derived.by(() => {
    if (bundle) {
      return filterMiniMapLayers(bundle.layers);
    }
    return routeMapPreview?.layers ?? [];
  });

  const effectiveRoutePlan = $derived(
    routeGuide.activeRoute ?? routeMapPreview?.routePlan ?? null,
  );

  const highlightedFeatures = $derived.by(() => {
    if (!effectiveTransform) return [];
    return buildTargetStopHighlightFeatures(routeGuide, effectiveTransform);
  });

  const hasRenderableMap = $derived(
    Boolean(bundle) || Boolean(routeMapPreview?.hasGeometry),
  );

  const remainBadgeText = $derived.by(() => {
    const dist = routeGuide.remainingToStopM;
    if (typeof dist !== "number" || !Number.isFinite(dist) || dist < 0) {
      return "";
    }
    const rounded = dist >= 100 ? Math.round(dist / 10) * 10 : Math.round(dist);
    return `${rounded}m`;
  });

  const turnBadgeText = $derived.by(() => {
    const label = routeGuide.nextTurnLabel;
    const dist = routeGuide.nextTurnDistanceM;
    if (!label) return "";
    if (typeof dist === "number" && Number.isFinite(dist) && dist >= 0) {
      const rounded =
        dist >= 100 ? Math.round(dist / 10) * 10 : Math.round(dist);
      return `${rounded}m ${label}`;
    }
    return label;
  });

  function buildMapInitContextKey(): string {
    const firstStop = routeGuide.resolvedStops.find(
      (s) => s.point !== null,
    )?.point;
    const routeStart = effectiveRoutePlan?.points[0];
    return [
      bundle?.manifest.generatedAt ?? "offline",
      firstStop ? `${Math.round(firstStop.x)}:${Math.round(firstStop.z)}` : "",
      routeStart
        ? `${Math.round(routeStart.x)}:${Math.round(routeStart.z)}`
        : "",
      routeMapPreview?.hasGeometry ? "preview" : "",
    ].join("|");
  }

  function applyInitialMapViewport(
    transform: NonNullable<typeof effectiveTransform>,
  ): void {
    if (currentPose && untrack(() => followPosition)) {
      const poseGeo = worldToGeo(currentPose, transform);
      center = { lon: poseGeo.lon, lat: poseGeo.lat };
      zoom = 16.4;
      return;
    }
    const firstStop = routeGuide.resolvedStops.find(
      (s) => s.point !== null,
    )?.point;
    const anchor = effectiveRoutePlan?.points[0] ?? firstStop;
    if (anchor) {
      const geo = worldToGeo(anchor, transform);
      center = { lon: geo.lon, lat: geo.lat };
      zoom = 15.6;
      return;
    }
    if (routeMapPreview?.hasGeometry) {
      center = routeMapPreview.center;
      zoom = routeMapPreview.zoom;
    } else if (bundle) {
      center = bundle.center;
      zoom = bundle.zoom;
    }
  }

  // 初期表示中心の設定（路線・便の切替時、および初回 OSC 受信時に自動追従開始）
  $effect(() => {
    const transform = effectiveTransform;
    if (!transform) return;
    const contextKey = buildMapInitContextKey();

    if (currentPose && !hadLivePose) {
      hadLivePose = true;
      followPosition = true;
      const poseGeo = worldToGeo(currentPose, transform);
      center = { lon: poseGeo.lon, lat: poseGeo.lat };
      if (untrack(() => zoom) < 15.8) {
        zoom = 16.4;
      }
      lastInitContextKey = contextKey;
      return;
    }
    if (!currentPose) {
      hadLivePose = false;
    }

    if (contextKey === lastInitContextKey) return;
    lastInitContextKey = contextKey;
    applyInitialMapViewport(transform);
  });

  function toggleHeadingMode(): void {
    const next: MapOrientationMode =
      orientationMode === "heading-up" ? "north-up" : "heading-up";
    orientationMode = next;
    writeStorageBoolean(HEADING_UP_STORAGE_KEY, next === "heading-up");
    if (next === "north-up") {
      bearingDeg = 0;
    } else if (
      currentPose?.yawDeg !== undefined &&
      Number.isFinite(currentPose.yawDeg)
    ) {
      bearingDeg = ((currentPose.yawDeg % 360) + 360) % 360;
    }
  }

  function resumeFollowPose(): void {
    if (!currentPose || !effectiveTransform) return;
    followPosition = true;
    const geo = worldToGeo(currentPose, effectiveTransform);
    center = { lon: geo.lon, lat: geo.lat };
    if (zoom < 15.5) {
      zoom = 16.4;
    }
  }
</script>

<aside class="nav-map-pane" aria-label="ライブナビマップ">
  <header class="nav-map-header">
    <div class="nav-guidance-main">
      <Icon name="navigation" size="1.05rem" />
      {#if routeGuide.targetStopName}
        <span class="aq-truncate nav-stop-target">
          次: {routeGuide.targetStopName}
        </span>
      {:else if routeGuide.mapCaption}
        <span class="aq-truncate nav-stop-target">
          {routeGuide.mapCaption}
        </span>
      {:else}
        <span class="aq-muted aq-truncate nav-stop-target">ルートマップ</span>
      {/if}
      {#if remainBadgeText}
        <span class="mono-num nav-remain-pill">{remainBadgeText}</span>
      {/if}
    </div>

    <div class="nav-header-controls">
      {#if turnBadgeText}
        <Chip label={turnBadgeText} tone="primary" />
      {/if}
      <Button
        variant={orientationMode === "heading-up" ? "tonal" : "text"}
        size="sm"
        icon="explore"
        pressed={orientationMode === "heading-up"}
        ariaLabel={orientationMode === "heading-up"
          ? "進行方向上向き（北固定へ切替）"
          : "北上向き固定（進行方向追従へ切替）"}
        title={orientationMode === "heading-up"
          ? "進行方向上向き（クリックで北固定）"
          : "北上向き固定（クリックで進行方向追従）"}
        onClick={toggleHeadingMode}
      />
      {#if currentPose}
        <Button
          variant={followPosition ? "tonal" : "outlined"}
          size="sm"
          icon="my_location"
          pressed={followPosition}
          ariaLabel="現在地を追従"
          title={followPosition
            ? "現在地を追従中"
            : "現在地へ戻って自動追従を再開"}
          onClick={resumeFollowPose}
        />
      {/if}
      {#if onclose}
        <Button
          variant="text"
          size="sm"
          icon="close"
          ariaLabel="ナビマップを閉じる"
          onClick={onclose}
        />
      {/if}
    </div>
  </header>

  <div class="nav-map-stage">
    {#if hasRenderableMap}
      <MapCanvas
        layers={effectiveLayers}
        coordinateTransform={effectiveTransform}
        routePlan={effectiveRoutePlan}
        position={currentPose}
        {highlightedFeatures}
        showNavigationControls={false}
        showBasemapSwitcher={false}
        bind:center
        bind:zoom
        bind:bearingDeg
        bind:orientationMode
        bind:followPosition
        ariaLabel="車載器ライブナビマップ"
      />
      {#if !currentPose}
        <div class="nav-status-pill">OSC 未受信（ルート全体プレビュー）</div>
      {/if}
    {:else}
      <div class="nav-empty-box">
        <Icon name="map" size="1.75rem" />
        <p class="aq-muted nav-empty-text">
          地図データを読み込み中、またはオフラインのため経路データがありません。
        </p>
      </div>
    {/if}
  </div>
</aside>

<style>
  .nav-empty-box {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: var(--aq-space-2);
    inline-size: 100%;
    block-size: 100%;
    padding: var(--aq-space-4);
    text-align: center;
    color: var(--on-surface-variant);
  }

  .nav-empty-text {
    max-inline-size: 18rem;
    margin: 0;
    font-size: 0.84rem;
  }

  .nav-guidance-main {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    gap: var(--aq-space-2);
    min-inline-size: 0;
    color: var(--on-surface);
  }

  .nav-header-controls {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--aq-space-1);
  }

  .nav-map-header {
    display: flex;
    flex-shrink: 0;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--aq-space-2);
    padding: var(--aq-space-2) var(--aq-space-3);
    background-color: var(--surface-container-high);
    border-block-end: 1px solid var(--outline-variant);
  }

  .nav-map-pane {
    display: flex;
    flex: 0 0 clamp(18.5rem, 33vw, 28.5rem);
    flex-direction: column;
    min-inline-size: 0;
    min-block-size: 0;
    overflow: hidden;
    background-color: var(--surface-container);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-xl);
  }

  .nav-map-stage {
    position: relative;
    flex: 1 1 auto;
    min-block-size: 12rem;
  }

  .nav-remain-pill {
    flex-shrink: 0;
    padding: 0.1rem 0.5rem;
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--on-primary-container);
    background-color: var(--primary-container);
    border-radius: var(--aq-radius-full);
  }

  .nav-status-pill {
    position: absolute;
    inset-block-end: 0.6rem;
    inset-inline-end: 0.6rem;
    z-index: 2;
    padding: 0.2rem 0.6rem;
    font-size: 0.74rem;
    font-weight: 600;
    color: var(--on-surface-variant);
    background-color: color-mix(
      in oklab,
      var(--surface-container-highest) 88%,
      transparent
    );
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-full);
    pointer-events: none;
  }

  .nav-stop-target {
    font-size: 0.9rem;
    font-weight: 700;
  }

  @media (max-width: 960px) {
    .nav-map-pane {
      flex: 0 0 clamp(12.5rem, 36dvh, 17.5rem);
      inline-size: 100%;
    }
  }
</style>
