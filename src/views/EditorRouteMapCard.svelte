<script lang="ts">
  // --- Imports ---

  import { MapCanvas } from "@ankred/toolkit-machirun/svelte";
  import { buildRouteMapPreview } from "../core/routeMapPreview.ts";
  import type { DirectionId, RoutePreset } from "../core/types.ts";

  // --- Props ---

  let {
    preset,
    direction,
    directionLabel,
  }: {
    preset: RoutePreset;
    direction: DirectionId;
    directionLabel: string;
  } = $props();

  // --- Derived ---

  let preview = $derived(buildRouteMapPreview(preset, direction));
  let center = $state({ lon: 139.0, lat: 35.0 });
  let zoom = $state(14);

  $effect(() => {
    center = preview.center;
    zoom = preview.zoom;
  });
</script>

<!-- ルートマッププレビューカード（@ankred/toolkit-machirun 統合） -->
<article class="border round surface-container-low">
  <div class="row wrap">
    <h2 class="section-heading max no-margin">
      <i>map</i>
      <span>ルートマッププレビュー（{directionLabel}）</span>
    </h2>
    {#if preset.directions[direction]?.routeMap?.clockwise !== undefined}
      <span class="chip tiny border no-margin">
        {preset.directions[direction]?.routeMap?.clockwise
          ? "時計回り"
          : "反時計回り"}
      </span>
    {/if}
  </div>

  <div class="small-space"></div>

  {#if preview.hasGeometry}
    <div class="map-preview-frame border round">
      <MapCanvas
        layers={preview.layers}
        coordinateTransform={preview.coordinateTransform}
        bind:center
        bind:zoom
        ariaLabel={`${directionLabel} ルートマッププレビュー`}
      />
    </div>
  {:else}
    <p class="small-text muted-text no-margin">
      停留所座標またはルート座標（<code>routeMap.polyline</code> /
      <code>stops[].location</code
      >）が設定されると、この領域に経路プレビューを表示します。
    </p>
  {/if}
</article>

<style>
  .map-preview-frame {
    block-size: 16rem;
    overflow: hidden;
    position: relative;
  }

  .muted-text {
    opacity: 0.78;
  }

  .section-heading {
    align-items: center;
    display: inline-flex;
    font-size: 1rem;
    font-weight: 700;
    gap: 0.45rem;
    line-height: 1.35;
  }
</style>
