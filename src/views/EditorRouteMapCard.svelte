<script lang="ts">
  // --- Imports ---

  import type { CloudMapBundle } from "@ankred/toolkit-machirun/cloud";
  import { MapCanvas } from "@ankred/toolkit-machirun/svelte";
  import { Card, Chip } from "aquarim/svelte";
  import { onMount } from "svelte";
  import { loadDriverCloudMapBundle } from "../core/driverRouteGuide.ts";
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

  // --- State & Derived ---

  let cloudMapBundle = $state<CloudMapBundle | null>(null);
  let center = $state({ lon: 139.0, lat: 35.0 });
  let zoom = $state(14);

  let preview = $derived(
    buildRouteMapPreview(preset, direction, {
      cloudMapBundle,
    }),
  );

  $effect(() => {
    center = preview.center;
    zoom = preview.zoom;
  });

  onMount(() => {
    let disposed = false;
    void loadDriverCloudMapBundle().then((bundle) => {
      if (!disposed && bundle) {
        cloudMapBundle = bundle;
      }
    });
    return () => {
      disposed = true;
    };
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
        routePlan={preview.routePlan}
        coordinateTransform={preview.coordinateTransform}
        showNavigationControls={false}
        bind:center
        bind:zoom
        ariaLabel={`${directionLabel} ルートマッププレビュー`}
      />
    </div>
  {:else}
    <p class="aq-muted empty-map-note">
      停留所名または座標が設定されると、町林市マップ上の道路経路プレビューを表示します。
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
