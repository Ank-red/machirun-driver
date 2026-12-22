/** VR プレビューゲート・ミニマップ静止ヒステリシス・Raw RGBA パック・停留所キャッシュの単体テスト */

// --- 外部・標準モジュール import ---

import { describe, expect, test } from "bun:test";
import {
  DriverRouteGuide,
  extractDirectionRouteAnchors,
} from "../src/core/driverRouteGuide.ts";
import { PresetService } from "../src/core/preset.ts";
import {
  angularDiffDeg,
  bucketSpeedMps,
  MINIMAP_RAW_HEADER_BYTES,
  MINIMAP_THROTTLE_MS,
  packVrMiniMapClearPayload,
  packVrMiniMapRawPayload,
  VrMiniMapRendererCache,
} from "../src/core/vrMiniMapSync.ts";
import { VrPanelSyncController } from "../src/core/vrPanelSync.ts";
import {
  PREVIEW_REFRESH_THROTTLE_MS,
  VrPreviewScheduler,
} from "../src/core/vrPreviewScheduler.ts";

// --- 型インポート ---

import type {
  MapLayerSource,
  PositionSnapshot,
  RoadGraph,
  WorldCoordinateTransform,
} from "@ankred/toolkit-machirun";
import type { CloudMapBundle } from "@ankred/toolkit-machirun/cloud";
import type { RenderNavigationMiniMapOptions } from "@ankred/toolkit-machirun/vr-minimap";
import type { DriverVrPanelState } from "../src/core/types.ts";

// --- テスト用フィクスチャ ---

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

function createManyLayerBundle(): CloudMapBundle {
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

function makePose(
  x: number,
  z: number,
  timestampMs: number,
  yawDeg = 0,
  speedMps = 0,
): PositionSnapshot {
  return {
    timestampMs,
    x,
    y: 0,
    z,
    yawDeg,
    speedMps,
    source: "osc",
    sampleCount: 1,
  };
}

function createDummyPanel(caption: string | null = null): DriverVrPanelState {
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

// --- テスト ---

describe("VrPreviewScheduler 表示ゲート・1 Hz スロットル", () => {
  test("非表示時は自動更新が 0 回で、表示中は最大 1 Hz（1000ms）に制限される", () => {
    let now = 10_000;
    let calls = 0;
    let nextTimerId = 1;
    const timers = new Map<number, { fn: () => void; delayMs: number }>();

    const scheduler = new VrPreviewScheduler({
      throttleMs: PREVIEW_REFRESH_THROTTLE_MS,
      nowMs: () => now,
      onRefresh: () => {
        calls += 1;
      },
      setTimeoutFn: (fn, delayMs) => {
        const id = nextTimerId++;
        timers.set(id, { fn, delayMs });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeoutFn: (id) => {
        timers.delete(id as unknown as number);
      },
    });

    // 非表示時は何度要求しても 0 Hz
    scheduler.scheduleRefresh();
    scheduler.scheduleRefresh();
    expect(calls).toBe(0);
    expect(timers.size).toBe(0);

    // 表示へ切替えると初回 1 回実行
    scheduler.setVisible(true);
    expect(calls).toBe(1);

    // 200ms 後の連続要求は 800ms 後の単一タイマーに集約
    now += 200;
    scheduler.scheduleRefresh();
    scheduler.scheduleRefresh();
    expect(calls).toBe(1);
    expect(timers.size).toBe(1);
    const pending = [...timers.values()][0];
    expect(pending?.delayMs).toBe(800);

    // タイマー発火前に非表示へ戻すとタイマー解除され、以後 0 Hz
    scheduler.setVisible(false);
    expect(timers.size).toBe(0);
    scheduler.scheduleRefresh();
    expect(calls).toBe(1);

    // 1000ms 経過後に再表示すると即座に 1 回更新
    now += 800;
    scheduler.setVisible(true);
    expect(calls).toBe(2);

    // 300ms 後に予約して 700ms 後のタイマー発火で 1 回実行
    now += 300;
    scheduler.scheduleRefresh();
    expect(timers.size).toBe(1);
    const timerEntry = [...timers.entries()][0];
    if (timerEntry) {
      timers.delete(timerEntry[0]);
      now += timerEntry[1].delayMs;
      timerEntry[1].fn();
    }
    expect(calls).toBe(3);

    // 手動更新は即時実行される
    scheduler.refreshNow();
    expect(calls).toBe(4);
  });
});

describe("VrMiniMapRendererCache 静止ヒステリシス・速度バケット・レイヤー絞り込み・Raw パック", () => {
  test("速度バケット化と最短角度差計算が仕様通り", () => {
    expect(bucketSpeedMps(undefined)).toBe(0);
    expect(bucketSpeedMps(-5)).toBe(0);
    expect(bucketSpeedMps(2.9)).toBe(0);
    expect(bucketSpeedMps(3.0)).toBe(6);
    expect(bucketSpeedMps(9.4)).toBe(6);
    expect(bucketSpeedMps(9.5)).toBe(13);
    expect(bucketSpeedMps(17.4)).toBe(13);
    expect(bucketSpeedMps(17.5)).toBe(22);
    expect(bucketSpeedMps(40)).toBe(22);

    expect(angularDiffDeg(359, 1)).toBe(2);
    expect(angularDiffDeg(10, 14)).toBe(4);
    expect(angularDiffDeg(0, 180)).toBe(180);
  });

  test("30+ レイヤーを road / building のみへ絞り込み、静止時は unchanged、閾値超えかつ 450ms 経過時のみ再描画する", () => {
    const bundle = createManyLayerBundle();
    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = [
      { id: "m0", name: "町林駅", location: { x: 0, z: 0 } },
      { id: "m1", name: "終点", location: { x: 0, z: 200 } },
    ];
    const trip = {
      id: "trip-1",
      stops: [
        { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
        { name: "終点", arrival: "08:05", departure: null, masterIndex: 1 },
      ],
    };
    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(bundle);
    const dirData = extractDirectionRouteAnchors("p1", preset, "outbound");
    const snap = guide.updateContext({
      presetId: dirData.presetId,
      directionConfig: dirData.directionConfig,
      direction: dirData.direction,
      trip,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      doorOperationEnabled: dirData.doorOperationEnabled,
      position: makePose(0, 0, 1000, 359, 1.0),
    });

    const recordedCalls: RenderNavigationMiniMapOptions[] = [];
    const cache = new VrMiniMapRendererCache({
      renderRgbaFn: (opts) => {
        recordedCalls.push(opts);
        return {
          width: 2,
          height: 2,
          rgba: new Uint8Array(16).fill(128),
          zoom: opts.viewport.zoom,
          aheadDistanceM: 130,
        };
      },
    });

    const first = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0, 0, 1000, 359, 1.0),
        placement: "wrist",
        showMap: true,
      },
      1000,
    );
    expect(first.kind).toBe("ready");
    expect(recordedCalls).toHaveLength(1);
    expect(recordedCalls[0]?.layers.map((l) => l.entry.category)).toEqual([
      "road",
      "building",
    ]);
    expect(recordedCalls[0]?.position?.speedMps).toBe(0);

    // 水平 1.0m (< 1.5m)、方位 359° → 1° (2° < 4°)、速度 1.0 → 2.5 (同じバケット 0) は unchanged
    const still = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0.6, 0.8, 2000, 1, 2.5),
        placement: "wrist",
        showMap: true,
      },
      2000,
    );
    expect(still.kind).toBe("unchanged");
    expect(recordedCalls).toHaveLength(1);

    // 累積水平移動 1.5m に達したが、前回 1000ms から 450ms 未満ではないので即再描画
    const moved = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0, 1.5, 2100, 1, 2.5),
        placement: "wrist",
        showMap: true,
      },
      2100,
    );
    expect(moved.kind).toBe("ready");
    expect(recordedCalls).toHaveLength(2);

    // 200ms 後に方位が 4° 変化 → 450ms スロットルで waitMs = 250
    const throttledYaw = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0, 1.5, 2300, 5, 2.5),
        placement: "wrist",
        showMap: true,
      },
      2300,
    );
    expect(throttledYaw.kind).toBe("throttled");
    if (throttledYaw.kind === "throttled") {
      expect(throttledYaw.waitMs).toBe(MINIMAP_THROTTLE_MS - 200);
    }

    // 速度バケット変化 (0 -> 6) かつ 450ms 経過で再描画され、量子化済み速度が渡される
    const speedChanged = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0, 1.5, 2550, 5, 7.2),
        placement: "wrist",
        showMap: true,
      },
      2550,
    );
    expect(speedChanged.kind).toBe("ready");
    expect(recordedCalls).toHaveLength(3);
    expect(recordedCalls[2]?.position?.speedMps).toBe(6);
  });

  test("packVrMiniMapRawPayload / packVrMiniMapClearPayload のバイナリ形式と検証", () => {
    const rgba = new Uint8Array(2 * 3 * 4);
    rgba[0] = 0xaa;
    rgba[23] = 0x55;
    const packed = packVrMiniMapRawPayload(2, 3, rgba);
    expect(packed.byteLength).toBe(MINIMAP_RAW_HEADER_BYTES + 24);
    const view = new DataView(packed.buffer);
    expect(view.getUint32(0, true)).toBe(2);
    expect(view.getUint32(4, true)).toBe(3);
    expect(packed[8]).toBe(0xaa);
    expect(packed[31]).toBe(0x55);

    const cleared = packVrMiniMapClearPayload();
    expect(cleared.byteLength).toBe(8);
    expect(new DataView(cleared.buffer).getUint32(0, true)).toBe(0);
    expect(new DataView(cleared.buffer).getUint32(4, true)).toBe(0);

    expect(() => packVrMiniMapRawPayload(2, 3, new Uint8Array(4))).toThrow();
    expect(() => packVrMiniMapRawPayload(0, 2, new Uint8Array(0))).toThrow();
  });
});

describe("VrPanelSyncController 可視ゲート・順序保証", () => {
  test("プレビュー非表示かつ手首非表示・SteamVR 未接続・非アクティブ時はミニマップ描画と Raw IPC をスキップする", async () => {
    const bundle = createManyLayerBundle();
    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = [
      { id: "m0", name: "町林駅", location: { x: 0, z: 0 } },
    ];
    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(bundle);
    const dirData = extractDirectionRouteAnchors("p1", preset, "outbound");
    const snap = guide.updateContext({
      presetId: dirData.presetId,
      directionConfig: dirData.directionConfig,
      direction: dirData.direction,
      trip: {
        id: "t1",
        stops: [
          { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
        ],
      },
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: null,
      isAtTerminalComplete: false,
      doorOperationEnabled: false,
      position: makePose(0, 0, 1000, 0, 0),
    });

    const events: string[] = [];
    let renderCount = 0;
    let previewVisible = false;
    let showMap = true;
    let status = {
      running: true,
      steamvrConnected: false,
      visible: false,
      isActivePeer: false,
    };

    const controller = new VrPanelSyncController({
      isEnabled: () => true,
      getStatus: () => status,
      getPlacement: () => "wrist",
      getShowMap: () => showMap,
      isPreviewVisible: () => previewVisible,
      sendPanel: async () => {
        events.push("panel");
      },
      sendMiniMapRaw: async () => {
        events.push("minimap");
      },
      clearMiniMapRaw: async () => {
        events.push("clear");
      },
      onSynced: () => {
        events.push("synced");
      },
      miniMapCache: new VrMiniMapRendererCache({
        renderRgbaFn: (opts) => {
          renderCount += 1;
          return {
            width: 2,
            height: 2,
            rgba: new Uint8Array(16).fill(255),
            zoom: opts.viewport.zoom,
            aheadDistanceM: 130,
          };
        },
      }),
    });

    // SteamVR 未接続・手首非表示・非アクティブ・プレビュー非表示 → 描画スキップ
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(0, 0, 1000) },
      1000,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(renderCount).toBe(0);
    expect(events).toEqual(["panel", "synced"]);

    // プレビュー表示時のみ描画・Raw IPC 送信（同一パネル内容は重複送信せずミニマップのみ送る）
    previewVisible = true;
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(0, 0, 1000) },
      1500,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(renderCount).toBe(1);
    expect(events).toEqual(["panel", "synced", "minimap", "synced"]);

    // 地図 OFF で clearMiniMapRaw が 1 回だけ呼ばれる
    showMap = false;
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(0, 0, 1500) },
      2000,
    );
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(0, 0, 2000) },
      2500,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(events.filter((e) => e === "clear")).toHaveLength(1);

    // 再度地図 ON にして VR 実表示中のみ描画再開されること
    showMap = true;
    previewVisible = false;
    status = {
      running: true,
      steamvrConnected: true,
      visible: true,
      isActivePeer: true,
    };
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(5, 5, 3000) },
      3000,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(renderCount).toBe(2);
  });

  test("isActivePeer: false でも visible: true や headLocked では描画継続し、手首非表示（visible: false）はスキップする", async () => {
    const bundle = createManyLayerBundle();
    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = [
      { id: "m0", name: "町林駅", location: { x: 0, z: 0 } },
    ];
    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(bundle);
    const dirData = extractDirectionRouteAnchors("p1", preset, "outbound");
    const snap = guide.updateContext({
      presetId: dirData.presetId,
      directionConfig: dirData.directionConfig,
      direction: dirData.direction,
      trip: {
        id: "t1",
        stops: [
          { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
        ],
      },
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: null,
      isAtTerminalComplete: false,
      doorOperationEnabled: false,
      position: makePose(0, 0, 1000, 0, 0),
    });

    let renderCount = 0;
    let miniMapSendCount = 0;
    let placement: "wrist" | "headLocked" = "wrist";
    let status = {
      running: true,
      steamvrConnected: true,
      visible: false,
      isActivePeer: true,
    };

    const controller = new VrPanelSyncController({
      isEnabled: () => true,
      getStatus: () => status,
      getPlacement: () => placement,
      getShowMap: () => true,
      isPreviewVisible: () => false,
      sendPanel: async () => {},
      sendMiniMapRaw: async () => {
        miniMapSendCount += 1;
      },
      clearMiniMapRaw: async () => {},
      onSynced: () => {},
      miniMapCache: new VrMiniMapRendererCache({
        renderRgbaFn: (opts) => {
          renderCount += 1;
          return {
            width: 2,
            height: 2,
            rgba: new Uint8Array(16).fill(255),
            zoom: opts.viewport.zoom,
            aheadDistanceM: 130,
          };
        },
      }),
    });

    // 手首かつ visible: false（exclusiveTab 非表示タブ相当）は 0 Hz スキップ
    expect(controller.shouldRenderMiniMapNow()).toBe(false);
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(0, 0, 1000) },
      1000,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(renderCount).toBe(0);
    expect(miniMapSendCount).toBe(0);

    // 手首かつ visible: true・isActivePeer: false（stackedOffset 並列表示相当）は描画・送信を継続
    status = {
      running: true,
      steamvrConnected: true,
      visible: true,
      isActivePeer: false,
    };
    expect(controller.shouldRenderMiniMapNow()).toBe(true);
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(0, 0, 1000) },
      1000,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(renderCount).toBe(1);
    expect(miniMapSendCount).toBe(1);

    // headLocked では visible: false・isActivePeer: false でも描画・送信を継続
    placement = "headLocked";
    status = {
      running: true,
      steamvrConnected: true,
      visible: false,
      isActivePeer: false,
    };
    expect(controller.shouldRenderMiniMapNow()).toBe(true);
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(5, 0, 2000) },
      2000,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(renderCount).toBe(2);
    expect(miniMapSendCount).toBe(2);
  });

  test("sendPanel / sendMiniMapRaw 失敗時は送信済み状態を破棄し、次回ティックで再送する", async () => {
    const bundle = createManyLayerBundle();
    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = [
      { id: "m0", name: "町林駅", location: { x: 0, z: 0 } },
    ];
    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(bundle);
    const dirData = extractDirectionRouteAnchors("p1", preset, "outbound");
    const snap = guide.updateContext({
      presetId: dirData.presetId,
      directionConfig: dirData.directionConfig,
      direction: dirData.direction,
      trip: {
        id: "t1",
        stops: [
          { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
        ],
      },
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: null,
      isAtTerminalComplete: false,
      doorOperationEnabled: false,
      position: makePose(0, 0, 1000, 0, 0),
    });

    let failPanel = true;
    let failMiniMap = true;
    let panelAttempts = 0;
    let miniMapAttempts = 0;
    let syncedCount = 0;
    let renderCount = 0;

    const controller = new VrPanelSyncController({
      isEnabled: () => true,
      getStatus: () => ({
        running: true,
        steamvrConnected: true,
        visible: true,
        isActivePeer: true,
      }),
      getPlacement: () => "wrist",
      getShowMap: () => true,
      isPreviewVisible: () => false,
      sendPanel: async () => {
        panelAttempts += 1;
        if (failPanel) throw new Error("panel IPC failed");
      },
      sendMiniMapRaw: async () => {
        miniMapAttempts += 1;
        if (failMiniMap) throw new Error("minimap IPC failed");
      },
      clearMiniMapRaw: async () => {},
      onSynced: () => {
        syncedCount += 1;
      },
      miniMapCache: new VrMiniMapRendererCache({
        renderRgbaFn: (opts) => {
          renderCount += 1;
          return {
            width: 2,
            height: 2,
            rgba: new Uint8Array(16).fill(255),
            zoom: opts.viewport.zoom,
            aheadDistanceM: 130,
          };
        },
      }),
    });

    const panel = createDummyPanel(snap.mapCaption || null);
    const pose = makePose(0, 0, 1000);

    // 1回目: パネル・ミニマップとも IPC 失敗 → onSynced は呼ばれない
    controller.sync(panel, { routeGuide: snap, position: pose }, 1000);
    await new Promise((r) => setTimeout(r, 10));
    expect(panelAttempts).toBe(1);
    expect(miniMapAttempts).toBe(1);
    expect(renderCount).toBe(1);
    expect(syncedCount).toBe(0);

    // 2回目: 同一パネル・同一位置でも失敗後なので再送される（今度は成功）
    failPanel = false;
    failMiniMap = false;
    controller.sync(panel, { routeGuide: snap, position: pose }, 1050);
    await new Promise((r) => setTimeout(r, 10));
    expect(panelAttempts).toBe(2);
    expect(miniMapAttempts).toBe(2);
    expect(renderCount).toBe(2);
    expect(syncedCount).toBe(2);

    // 3回目: 成功済みの同一内容は重複送信されない
    controller.sync(panel, { routeGuide: snap, position: pose }, 1100);
    await new Promise((r) => setTimeout(r, 10));
    expect(panelAttempts).toBe(2);
    expect(miniMapAttempts).toBe(2);
    expect(renderCount).toBe(2);
  });
});

describe("extractDirectionRouteAnchors 停留所キャッシュ", () => {
  test("対象方向の停留所・ポリラインのみを抽出し、同一参照での更新では routeVersion が増えない", () => {
    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = [
      { id: "m0", name: "町林駅", location: { x: 0, z: 0 } },
      { id: "m1", name: "終点", location: { x: 0, z: 200 } },
    ];
    preset.directions.outbound.routeMap = {
      polyline: [
        [0, 0],
        [0, 200],
      ],
    };

    const cached = extractDirectionRouteAnchors("p1", preset, "outbound");
    expect(cached.directionConfig.stops).toHaveLength(2);
    expect(cached.directionConfig.routeMap?.polyline).toEqual([
      [0, 0],
      [0, 200],
    ]);

    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(createManyLayerBundle());
    const trip = {
      id: "trip-1",
      stops: [
        { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
        { name: "終点", arrival: "08:05", departure: null, masterIndex: 1 },
      ],
    };

    const s1 = guide.updateContext({
      presetId: cached.presetId,
      directionConfig: cached.directionConfig,
      direction: cached.direction,
      trip,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      doorOperationEnabled: cached.doorOperationEnabled,
      position: makePose(0, 0, 1000),
    });
    const s2 = guide.updateContext({
      presetId: cached.presetId,
      directionConfig: cached.directionConfig,
      direction: cached.direction,
      trip,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      doorOperationEnabled: cached.doorOperationEnabled,
      position: makePose(0, 5, 1100),
    });
    expect(s2.routeVersion).toBe(s1.routeVersion);
  });
});
