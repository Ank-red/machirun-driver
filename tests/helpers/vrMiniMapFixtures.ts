/** VR ミニマップ・パネル同期テスト共通フィクスチャ */
import type {
  MapLayerSource,
  PositionSnapshot,
  RoadGraph,
  WorldCoordinateTransform,
} from "@ankred/toolkit-machirun";
import type { CloudMapBundle } from "@ankred/toolkit-machirun/cloud";
import type { DriverVrPanelState } from "../../src/core/types.ts";

const TRANSFORM: WorldCoordinateTransform = {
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

function createRoadGraph(): RoadGraph {
  return {
    schemaVersion: 1,
    nodes: [
      { id: "n0", x: 0, y: 0, z: 0, layerId: "road" },
      { id: "n1", x: 0, y: 0, z: 200, layerId: "road" },
    ],
    edges: [
      {
        id: "e01",
        from: "n0",
        to: "n1",
        lengthM: 200,
        layerId: "road",
        roadClass: "arterial",
      },
    ],
  };
}

export function createManyLayerBundle(): CloudMapBundle {
  const layers: MapLayerSource[] = [
    {
      entry: {
        id: "road-main",
        name: "道路",
        category: "road",
        url: "https://example.invalid/road.geojson",
      },
      visible: true,
      collection: { type: "FeatureCollection", features: [] },
    },
    {
      entry: {
        id: "building-main",
        name: "建物",
        category: "building",
        url: "https://example.invalid/building.geojson",
      },
      visible: true,
      collection: { type: "FeatureCollection", features: [] },
    },
    {
      entry: {
        id: "bus-stops",
        name: "停留所",
        category: "bus-stop",
        url: "https://example.invalid/stops.geojson",
      },
      visible: true,
      collection: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "s0",
            geometry: {
              type: "Point",
              coordinates: [TRANSFORM.originLon, TRANSFORM.originLat],
            },
            properties: { name: "町林駅" },
          },
          {
            type: "Feature",
            id: "s1",
            geometry: {
              type: "Point",
              coordinates: [
                TRANSFORM.originLon,
                TRANSFORM.originLat + 200 / TRANSFORM.metersPerDegreeLat,
              ],
            },
            properties: { name: "終点" },
          },
        ],
      },
    },
  ];
  for (let i = 0; i < 32; i += 1) {
    layers.push({
      entry: {
        id: `poi-${i}`,
        name: `店舗 ${i}`,
        category: "shop",
        url: `https://example.invalid/poi-${i}.geojson`,
      },
      visible: true,
      collection: { type: "FeatureCollection", features: [] },
    });
  }
  return {
    catalog: null,
    world: null,
    manifest: {
      schemaVersion: 2,
      generatedAt: "2026-12-22T00:00:00Z",
      coordinateTransform: TRANSFORM,
      layers: [],
    },
    coordinateTransform: TRANSFORM,
    layers,
    roadGraph: createRoadGraph(),
    routeEndpoints: [],
    center: { lon: TRANSFORM.originLon, lat: TRANSFORM.originLat },
    zoom: 15,
  };
}

export function makePose(
  x: number,
  z: number,
  timestampMs: number,
  options?: { yawDeg?: number; speedMps?: number },
): PositionSnapshot {
  return {
    timestampMs,
    x,
    y: 0,
    z,
    yawDeg: options?.yawDeg ?? 0,
    speedMps: options?.speedMps ?? 0,
    source: "osc",
    sampleCount: 1,
  };
}

export function createDummyPanel(
  caption: string | null = null,
): DriverVrPanelState {
  return {
    presetName: "町林循環線",
    stopName: "町林駅",
    stopIndex: 0,
    totalStops: 2,
    actionIndex: 0,
    totalActions: 4,
    currentStepLabel: "発車",
    nextStepLabel: "次",
    nextSkipStopName: "終点",
    canAdvance: true,
    canRetreat: false,
    canSkipStop: true,
    canCyclePreset: false,
    doorOperationEnabled: false,
    canDoorOpen: false,
    canDoorClose: false,
    isDoorOpen: false,
    primaryNextLabel: "終点 ▶",
    canPrimaryNext: true,
    isDirty: false,
    isStreaming: false,
    isMicActive: false,
    isMicConnected: false,
    loadedPresetCount: 1,
    inDriverView: true,
    scheduledArrival: "",
    scheduledDeparture: "08:00",
    currentTime: "08:00",
    mapCaption: caption,
  };
}
