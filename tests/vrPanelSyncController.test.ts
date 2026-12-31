/** VR パネル同期コントローラ・停留所キャッシュの単体テスト */
import { describe, expect, test } from "bun:test";
import {
  DriverRouteGuide,
  extractDirectionRouteAnchors,
} from "../src/core/driverRouteGuide.ts";
import { PresetService } from "../src/core/preset.ts";
import { VrMiniMapRendererCache } from "../src/core/vrMiniMapSync.ts";
import { VrPanelSyncController } from "../src/core/vrPanelSync.ts";
import {
  createDummyPanel,
  createManyLayerBundle,
  makePose,
} from "./helpers/vrMiniMapFixtures.ts";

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
      position: makePose(0, 0, 1000),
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

    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(0, 0, 1000) },
      1000,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(renderCount).toBe(0);
    expect(events).toEqual(["panel", "synced"]);

    previewVisible = true;
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(0, 0, 1000) },
      1500,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(renderCount).toBe(1);
    expect(events).toEqual(["panel", "synced", "minimap", "synced"]);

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

  test("手首では visible: true かつ isActivePeer: true のみ描画し、headLocked では isActivePeer: false でも描画継続する", async () => {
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
      position: makePose(0, 0, 1000),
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

    expect(controller.shouldRenderMiniMapNow()).toBe(false);
    controller.sync(
      createDummyPanel(snap.mapCaption || null),
      { routeGuide: snap, position: makePose(0, 0, 1000) },
      1000,
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(renderCount).toBe(0);
    expect(miniMapSendCount).toBe(0);

    // 手首かつ非アクティブピア（isActivePeer: false）時は描画を抑止
    status = {
      running: true,
      steamvrConnected: true,
      visible: true,
      isActivePeer: false,
    };
    expect(controller.shouldRenderMiniMapNow()).toBe(false);

    // 手首かつアクティブピア（visible: true, isActivePeer: true）で描画実行
    status = {
      running: true,
      steamvrConnected: true,
      visible: true,
      isActivePeer: true,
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
      position: makePose(0, 0, 1000),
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

    controller.sync(panel, { routeGuide: snap, position: pose }, 1000);
    await new Promise((r) => setTimeout(r, 10));
    expect(panelAttempts).toBe(1);
    expect(miniMapAttempts).toBe(1);
    expect(renderCount).toBe(1);
    expect(syncedCount).toBe(0);

    failPanel = false;
    failMiniMap = false;
    controller.sync(panel, { routeGuide: snap, position: pose }, 1050);
    await new Promise((r) => setTimeout(r, 10));
    expect(panelAttempts).toBe(2);
    expect(miniMapAttempts).toBe(2);
    expect(renderCount).toBe(2);
    expect(syncedCount).toBe(2);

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
