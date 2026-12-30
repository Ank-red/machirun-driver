<script lang="ts">
  // --- Imports ---

  import { MapCanvas } from "@ankred/toolkit-machirun/svelte";
  import { Card, Chip } from "aquarim/svelte";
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
<Card
  as="article"
  headingLevel={2}
  title={`ルートマッププレビュー（${directionLabel}）`}
  icon="map"
>
  {#snippet headerActions()}
    {#if preset.directions[direction]?.routeMap?.clockwise !== undefined}
      <Chip
        label={preset.directions[direction]?.routeMap?.clockwise
          ? "時計回り"
          : "反時計回り"}
      />
    {/if}
  {/snippet}

  {#if preview.hasGeometry}
    <div class="map-preview-frame">
      <MapCanvas
        layers={preview.layers}
        coordinateTransform={preview.coordinateTransform}
        bind:center
        bind:zoom
        ariaLabel={`${directionLabel} ルートマッププレビュー`}
      />
    </div>
  {:else}
    <p class="aq-muted empty-map-note">
      停留所座標またはルート座標（<code>routeMap.polyline</code> /
      <code>stops[].location</code
      >）が設定されると、この領域に経路プレビューを表示します。
    </p>
  {/if}
</Card>

<style>
  .empty-map-note {
    margin: 0;
    font-size: 0.86rem;
  }

  .map-preview-frame {
    position: relative;
    block-size: 16rem;
    overflow: hidden;
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }
</style>
