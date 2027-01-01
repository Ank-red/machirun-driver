/** 停留所巡回自動ルート案内・オフラインフォールバック・ローカル OSC 分離の単体テスト */

// --- 外部・標準モジュール import ---

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
  PositionSnapshot,
  RoadGraph,
  WorldCoordinateTransform,
} from "@ankred/toolkit-machirun";
import type { CloudMapBundle } from "@ankred/toolkit-machirun/cloud";
import {
  buildDriverGuidanceTexts,
  clearDriverCloudMapBundleCache,
  DriverRouteGuide,
  loadDriverCloudMapBundle,
  resolveTargetStopIndex,
} from "../src/core/driverRouteGuide.ts";
import { DriverLocalPoseService } from "../src/core/oscPose.ts";
import { PresetService } from "../src/core/preset.ts";
// --- 型インポート ---
import {
  DriverTelemetryService,
  TELEMETRY_OPT_IN_STORAGE_KEY,
} from "../src/core/telemetry.ts";
import type { BusTrip, RoutePreset } from "../src/core/types.ts";
import {
  buildTargetStopHighlightFeatures,
  getVrMiniMapSize,
  VrMiniMapRendererCache,
} from "../src/core/vrMiniMapSync.ts";

// --- テスト用フィクスチャ ---

const TEST_TRANSFORM: WorldCoordinateTransform = {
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

function createTestRoadGraph(): RoadGraph {
  // L 字の幹線道路 + 迂回支線（z 方向に 200m 進み、x 方向に 200m 右折する）
  return {
    schemaVersion: 1,
    nodes: [
      { id: "n0", x: 0, y: 0, z: 0, layerId: "road" },
      { id: "n1", x: 0, y: 0, z: 100, layerId: "road" },
      { id: "n2", x: 0, y: 0, z: 200, layerId: "road" },
      { id: "n3", x: 200, y: 0, z: 200, layerId: "road" },
      { id: "n4", x: 200, y: 0, z: 400, layerId: "road" },
      { id: "n_off", x: -100, y: 0, z: 100, layerId: "road" },
    ],
    edges: [
      {
        id: "e01",
        from: "n0",
        to: "n1",
        lengthM: 100,
        layerId: "road",
        roadClass: "arterial",
      },
      {
        id: "e12",
        from: "n1",
        to: "n2",
        lengthM: 100,
        layerId: "road",
        roadClass: "arterial",
      },
      {
        id: "e23",
        from: "n2",
        to: "n3",
        lengthM: 200,
        layerId: "road",
        roadClass: "arterial",
      },
      {
        id: "e34",
        from: "n3",
        to: "n4",
        lengthM: 200,
        layerId: "road",
        roadClass: "arterial",
      },
      {
        id: "e1_off",
        from: "n1",
        to: "n_off",
        lengthM: 100,
        layerId: "road",
        roadClass: "street",
      },
      {
        id: "e_off_3",
        from: "n_off",
        to: "n3",
        lengthM: Math.hypot(300, 100),
        layerId: "road",
        roadClass: "street",
      },
    ],
  };
}

function projectLonLat(x: number, z: number): readonly [number, number] {
  return [
    TEST_TRANSFORM.originLon + x / TEST_TRANSFORM.metersPerDegreeLon,
    TEST_TRANSFORM.originLat + z / TEST_TRANSFORM.metersPerDegreeLat,
  ];
}

function createTestCloudBundle(): CloudMapBundle {
  return {
    catalog: null,
    world: null,
    manifest: {
      schemaVersion: 2,
      generatedAt: "2026-12-21T00:00:00Z",
      coordinateTransform: TEST_TRANSFORM,
      layers: [],
    },
    coordinateTransform: TEST_TRANSFORM,
    layers: [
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
              id: "bs0",
              geometry: { type: "Point", coordinates: projectLonLat(0, 0) },
              properties: { name: "町林駅（発）" },
            },
            {
              type: "Feature",
              id: "bs1_out",
              geometry: { type: "Point", coordinates: projectLonLat(0, 100) },
              properties: { name: "市役所前（往）" },
            },
            {
              type: "Feature",
              id: "bs1_in",
              geometry: { type: "Point", coordinates: projectLonLat(10, 100) },
              properties: { name: "市役所前（復）" },
            },
            {
              type: "Feature",
              id: "bs2",
              geometry: { type: "Point", coordinates: projectLonLat(200, 200) },
              properties: { name: "中央公園" },
            },
            {
              type: "Feature",
              id: "bs3",
              geometry: { type: "Point", coordinates: projectLonLat(200, 400) },
              properties: { name: "港ターミナル（終）" },
            },
          ],
        },
      },
    ],
    roadGraph: createTestRoadGraph(),
    routeEndpoints: [],
    center: { lon: TEST_TRANSFORM.originLon, lat: TEST_TRANSFORM.originLat },
    zoom: 15,
  };
}

function createTestPresetAndTrip(): { preset: RoutePreset; trip: BusTrip } {
  const preset = PresetService.createDefault();
  preset.directions.outbound.stops = [
    { id: "m0", name: "町林駅" },
    { id: "m1", name: "市役所前" },
    { id: "m2", name: "中央公園" },
    { id: "m3", name: "港ターミナル" },
  ];
  const trip: BusTrip = {
    id: "trip-1",
    patternId: preset.servicePatterns[0]?.id ?? "weekday",
    direction: "outbound",
    tripNumber: "1",
    operationNumber: "A1",
    destination: "港ターミナル",
    stops: [
      { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
      {
        name: "市役所前",
        arrival: "08:03",
        departure: "08:03",
        masterIndex: 1,
      },
      {
        name: "中央公園",
        arrival: "08:08",
        departure: "08:08",
        masterIndex: 2,
      },
      {
        name: "港ターミナル",
        arrival: "08:15",
        departure: null,
        masterIndex: 3,
      },
    ],
  };
  return { preset, trip };
}

function makePose(
  x: number,
  z: number,
  timestampMs: number,
  yawDeg = 0,
): PositionSnapshot {
  return {
    timestampMs,
    x,
    y: 0,
    z,
    yawDeg,
    speedMps: 8,
    source: "osc",
    sampleCount: 1,
  };
}

function clearTelemetryStorage(): void {
  try {
    localStorage.removeItem(TELEMETRY_OPT_IN_STORAGE_KEY);
  } catch {
    // 非ブラウザ環境では無視
  }
}

describe("DriverRouteGuide 停留所巡回自動ルート案内", () => {
  beforeEach(() => {
    clearDriverCloudMapBundleCache();
  });

  afterEach(() => {
    clearDriverCloudMapBundleCache();
  });

  test("resolveTargetStopIndex が始発前・案内走行中・開扉停車中・終着完了を正しく切り替える", () => {
    expect(
      resolveTargetStopIndex({
        stopCount: 4,
        currentActionIdx: -1,
        currentStopIdx: 0,
        nextSkipStopIdx: 1,
        isAtTerminalComplete: false,
      }),
    ).toBe(0);

    // 開扉停車中は発車後の次停留所（nextSkipStopIdx）を目標とする
    expect(
      resolveTargetStopIndex({
        stopCount: 4,
        currentActionIdx: 1,
        currentStopIdx: 0,
        nextSkipStopIdx: 1,
        isAtTerminalComplete: false,
        currentStepPhaseId: "arrive_open",
        doorOperationEnabled: true,
      }),
    ).toBe(1);

    // ドア開閉ありの案内走行中（announce）は現在向かっている停留所を目標とする
    expect(
      resolveTargetStopIndex({
        stopCount: 4,
        currentActionIdx: 2,
        currentStopIdx: 1,
        nextSkipStopIdx: 2,
        isAtTerminalComplete: false,
        currentStepPhaseId: "announce",
        doorOperationEnabled: true,
      }),
    ).toBe(1);

    // 終着完了後は null
    expect(
      resolveTargetStopIndex({
        stopCount: 4,
        currentActionIdx: 9,
        currentStopIdx: 3,
        nextSkipStopIdx: null,
        isAtTerminalComplete: true,
      }),
    ).toBeNull();
  });

  test("始発前→走行中→終着後まで停留所順路を追従し、右左折と残距離を mapCaption へ反映する", () => {
    const bundle = createTestCloudBundle();
    const { preset, trip } = createTestPresetAndTrip();
    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(bundle);

    // 始発前（位置あり）: stop[0] が目標
    const preStart = guide.updateContext({
      presetId: "p1",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      position: makePose(0, 0, 1000, 0),
    });
    expect(preStart.isFallback).toBe(false);
    expect(preStart.targetStopIndex).toBe(0);
    expect(preStart.targetStopName).toBe("町林駅");
    expect(preStart.resolvedStops[1]?.matchedFeatureName).toBe(
      "市役所前（往）",
    );
    expect(preStart.activeRoute).not.toBeNull();

    // 市役所前開扉後 → 次は中央公園（途中で右折がある）
    const toPark = guide.updateContext({
      presetId: "p1",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 2,
      currentStopIdx: 1,
      nextSkipStopIdx: 2,
      isAtTerminalComplete: false,
      currentStepPhaseId: "arrive_open",
      position: makePose(0, 120, 2000, 0),
    });
    expect(toPark.targetStopIndex).toBe(2);
    expect(toPark.targetStopName).toBe("中央公園");
    expect(toPark.nextTurnLabel).toBe("右折");
    expect(toPark.mapCaption).toContain("右折");
    expect(toPark.mapCaption).toContain("中央公園");
    expect(toPark.nextGuidanceText).toContain("右折");
    expect(toPark.nextGuidanceText).toContain("中央公園");

    // 終着完了
    const terminal = guide.updateContext({
      presetId: "p1",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 10,
      currentStopIdx: 3,
      nextSkipStopIdx: null,
      isAtTerminalComplete: true,
      position: makePose(200, 400, 3000, 0),
    });
    expect(terminal.targetStopIndex).toBeNull();
    expect(terminal.activeRoute).toBeNull();
    expect(terminal.mapCaption).toBe("終着");
  });

  test("35m 超の逸脱が 3 回連続した場合のみ現在地から目標停留所への第 1 区間を再計算する", () => {
    const bundle = createTestCloudBundle();
    const { preset, trip } = createTestPresetAndTrip();
    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(bundle);

    guide.updateContext({
      presetId: "p1",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 2,
      currentStopIdx: 1,
      nextSkipStopIdx: 2,
      isAtTerminalComplete: false,
      currentStepPhaseId: "arrive_open",
      position: makePose(0, 100, 1000, 0),
    });

    // 1 回目・2 回目の逸脱ではまだ再計算しない（幹線から西へ 100m 逸脱）
    const off1 = guide.updateContext({
      presetId: "p1",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 2,
      currentStopIdx: 1,
      nextSkipStopIdx: 2,
      isAtTerminalComplete: false,
      currentStepPhaseId: "arrive_open",
      position: makePose(-100, 100, 2000, 270),
    });
    expect(off1.rerouteCount).toBe(0);

    const off2 = guide.updateContext({
      presetId: "p1",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 2,
      currentStopIdx: 1,
      nextSkipStopIdx: 2,
      isAtTerminalComplete: false,
      currentStepPhaseId: "arrive_open",
      position: makePose(-102, 100, 3000, 270),
    });
    expect(off2.rerouteCount).toBe(0);

    // 3 回連続でリルート発動
    const off3 = guide.updateContext({
      presetId: "p1",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 2,
      currentStopIdx: 1,
      nextSkipStopIdx: 2,
      isAtTerminalComplete: false,
      currentStepPhaseId: "arrive_open",
      position: makePose(-104, 100, 4000, 270),
    });
    expect(off3.rerouteCount).toBe(1);
    expect(off3.routeProgress?.isOffRoute).toBe(false);
  });

  test("オフライン・取得失敗時は例外を投げず null を返し、routeMap・停留所座標の簡易案内へフォールバックする", async () => {
    const offlineFetch: typeof fetch = Object.assign(
      async (): Promise<Response> => {
        throw new Error("offline");
      },
      { preconnect: () => {} },
    );
    const failed = await loadDriverCloudMapBundle({
      fetchFn: offlineFetch,
    });
    expect(failed).toBeNull();

    const { preset, trip } = createTestPresetAndTrip();
    preset.directions.outbound.stops[1] = {
      id: "m1",
      name: "市役所前",
      location: { x: 0, z: 150 },
    };
    preset.directions.outbound.routeMap = {
      polyline: [
        [0, 0],
        [0, 150],
      ],
    };

    const guide = new DriverRouteGuide();
    const snap = guide.updateContext({
      presetId: "offline",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 1,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      currentStepPhaseId: "arrive_open",
      position: makePose(0, 50, 1000, 0),
    });
    expect(snap.isFallback).toBe(true);
    expect(snap.activeRoute).toBeNull();
    expect(snap.targetStopName).toBe("市役所前");
    expect(snap.remainingToStopM).toBeCloseTo(100, 1);
    expect(snap.mapCaption).toBe("次: 市役所前 (100m)");
    expect(snap.nextGuidanceText).toBe("次: 市役所前 (100m)");
  });

  test("停留所座標が (0, 0) プレースホルダの場合はフォールバック距離から除外する", () => {
    const { preset, trip } = createTestPresetAndTrip();
    preset.directions.outbound.stops[1] = {
      id: "m1",
      name: "市役所前",
      location: { x: 0, z: 0, lat: 35.1, lon: 139.1 },
    };

    const guide = new DriverRouteGuide();
    const snap = guide.updateContext({
      presetId: "offline-zero",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 1,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      currentStepPhaseId: "arrive_open",
      position: makePose(200, 300, 1000, 0),
    });
    expect(snap.isFallback).toBe(true);
    expect(snap.remainingToStopM).toBeNull();
    expect(snap.mapCaption).toBe("次: 市役所前");
  });

  test("loadDriverCloudMapBundle は通常時に v クエリを利用し、bustCache / forceRefresh 時のみ _cb と no-store を付与する", async () => {
    const requested: { url: string; cache?: RequestCache }[] = [];
    const manifestUrl = "https://maps.example.invalid/manifest.json";
    const roadUrl = "https://maps.example.invalid/road.json";
    const layersUrl = "https://maps.example.invalid/stops.geojson";

    const mockFetch: typeof fetch = Object.assign(
      async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ): Promise<Response> => {
        const url = String(input);
        requested.push({ url, cache: init?.cache });
        const cleanUrl = url.split("?")[0];
        if (cleanUrl === "https://maps.example.invalid/catalog.json") {
          return Response.json({
            schemaVersion: 1,
            generatedAt: "2026-12-21T00:00:00Z",
            defaultWorldId: "town",
            worlds: [{ id: "town", name: "町林", manifestUrl }],
          });
        }
        if (cleanUrl === manifestUrl) {
          return Response.json({
            schemaVersion: 2,
            dataVersion: "2026-12-21.r4",
            generatedAt: "2026-12-21T00:00:00Z",
            coordinateTransform: TEST_TRANSFORM,
            roadGraphUrl: roadUrl,
            layers: [
              {
                id: "stops",
                name: "停留所",
                category: "bus-stop",
                url: layersUrl,
              },
            ],
          });
        }
        if (cleanUrl === roadUrl) {
          return Response.json(createTestRoadGraph());
        }
        return Response.json({ type: "FeatureCollection", features: [] });
      },
      { preconnect: () => {} },
    );

    const normal = await loadDriverCloudMapBundle({
      catalogUrl: "https://maps.example.invalid/catalog.json",
      fetchFn: mockFetch,
    });
    expect(normal).not.toBeNull();
    const normalRoadReq = requested.find((r) => r.url.startsWith(roadUrl));
    expect(normalRoadReq?.url).toContain("v=2026-12-21.r4");
    expect(normalRoadReq?.url).not.toContain("_cb=");
    expect(normalRoadReq?.cache).toBeUndefined();

    requested.length = 0;
    const busted = await loadDriverCloudMapBundle({
      catalogUrl: "https://maps.example.invalid/catalog.json",
      fetchFn: mockFetch,
      bustCache: true,
    });
    expect(busted).not.toBeNull();
    const bustedRoadReq = requested.find((r) => r.url.startsWith(roadUrl));
    expect(bustedRoadReq?.url).toContain("v=2026-12-21.r4");
    expect(bustedRoadReq?.url).toContain("_cb=");
    expect(bustedRoadReq?.cache).toBe("no-store");
  });

  test("buildDriverGuidanceTexts が空目標・終着・通常距離フォールバックを安全に整形する", () => {
    expect(
      buildDriverGuidanceTexts({
        targetStopName: "",
        isAtTerminalComplete: false,
        activeRoute: null,
        routeProgress: null,
      }).mapCaption,
    ).toBe("");
    expect(
      buildDriverGuidanceTexts({
        targetStopName: "終点",
        isAtTerminalComplete: true,
        activeRoute: null,
        routeProgress: null,
      }).nextGuidanceText,
    ).toBe("終着");
  });
});

describe("ローカル OSC 追跡とオプトインテレメトリ送信の分離", () => {
  beforeEach(() => {
    clearTelemetryStorage();
  });

  afterEach(() => {
    clearTelemetryStorage();
  });

  test("テレメトリ OFF でもローカル位置追跡は継続し、平滑化・速度算出済みスナップショットのみをシンクへ渡す", async () => {
    const receivedPoses: PositionSnapshot[] = [];
    const postedBodies: string[] = [];
    const sinkSnapshots: PositionSnapshot[] = [];

    const telemetry = new DriverTelemetryService({
      manageOscListener: false,
      fetchPubKeyFn: async () => ({ enabled: true, recipientKey: null }),
      postBatchFn: async (_url, body) => {
        postedBodies.push(body);
      },
    });
    const localPose = new DriverLocalPoseService({
      coordinateTransform: TEST_TRANSFORM,
      onSnapshot: (snapshot) => {
        sinkSnapshots.push(snapshot);
        telemetry.recordSample(snapshot);
      },
    });
    const unsubscribe = localPose.subscribe((snap) => {
      if (snap) receivedPoses.push(snap);
    });

    try {
      // デフォルト OFF 状態でもローカル位置追跡は動作する
      localPose.pushPayload({
        x: 0,
        y: 0,
        z: 0,
        yawDeg: 0,
        timestampMs: 1_000,
      });
      localPose.pushPayload({
        x: 0,
        y: 0,
        z: 10,
        yawDeg: 0,
        timestampMs: 3_000,
      });
      expect(receivedPoses).toHaveLength(2);
      expect(sinkSnapshots).toHaveLength(2);
      // 2 点目には PositionTracker 通過後の sampleCount / speedMps / yawDeg が付与される
      expect(sinkSnapshots[1]?.sampleCount).toBe(2);
      expect(sinkSnapshots[1]?.speedMps).toBeGreaterThan(0);
      expect(typeof sinkSnapshots[1]?.yawDeg).toBe("number");
      expect(telemetry.optedIn).toBe(false);
      expect(telemetry.bufferedCount).toBe(0);
      expect(await telemetry.flush()).toBe(false);
      expect(postedBodies).toHaveLength(0);

      // 一度 ON → OFF に戻してもローカル位置追跡は維持される
      await telemetry.setOptedIn(true);
      localPose.pushPayload({
        x: 0,
        y: 0,
        z: 20,
        yawDeg: 0,
        timestampMs: 5_000,
      });
      expect(telemetry.bufferedCount).toBe(1);

      await telemetry.setOptedIn(false);
      expect(telemetry.bufferedCount).toBe(0);
      localPose.pushPayload({
        x: 0,
        y: 0,
        z: 30,
        yawDeg: 0,
        timestampMs: 7_000,
      });
      expect(receivedPoses).toHaveLength(4);
      expect(sinkSnapshots[3]?.sampleCount).toBe(4);
      expect(telemetry.bufferedCount).toBe(0);
    } finally {
      unsubscribe();
      localPose.dispose();
      telemetry.dispose();
    }
  });
});

describe("VrMiniMapRendererCache サイズ・スロットル・無効時フォールバック", () => {
  test("手首・視界固定の描画解像度が仕様通りで、showMap=false 時は null を返す", () => {
    expect(getVrMiniMapSize("wrist")).toEqual({ widthPx: 464, heightPx: 164 });
    expect(getVrMiniMapSize("headLocked")).toEqual({
      widthPx: 472,
      heightPx: 340,
    });

    const cache = new VrMiniMapRendererCache();
    const { preset, trip } = createTestPresetAndTrip();
    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(createTestCloudBundle());
    const snap = guide.updateContext({
      presetId: "p1",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      position: makePose(0, 0, 1000, 0),
    });

    const disabled = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0, 0, 1000, 0),
        placement: "wrist",
        showMap: false,
      },
      1000,
    );
    expect(disabled).toEqual({
      kind: "unchanged",
      caption: null,
    });

    // 初回実行（非 DOM 環境では frame=null だがスロットル時刻は記録される）
    const first = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0, 0, 1000, 0),
        placement: "wrist",
        showMap: true,
      },
      1000,
    );
    expect(first.kind).toBe("ready");

    // 100ms 後の位置変化は throttled（最小間隔 450ms）
    const throttled = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(5, 5, 1100, 0),
        placement: "wrist",
        showMap: true,
      },
      1100,
    );
    expect(throttled.kind).toBe("throttled");
    if (throttled.kind === "throttled") {
      expect(throttled.waitMs).toBe(350);
    }

    // 450ms 経過後は ready
    const afterWait = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(5, 5, 1450, 0),
        placement: "wrist",
        showMap: true,
      },
      1450,
    );
    expect(afterWait.kind).toBe("ready");
  });

  test("バス停の 3D 標高と道路標高が 6〜8m 乖離していても道路アンカー投影で経路を生成し、次バス停ハイライトと走行進行刈り込みを行う", () => {
    const elevatedGraph: RoadGraph = {
      schemaVersion: 1,
      nodes: [
        { id: "n0", x: 0, y: 4.72, z: 0, layerId: "road" },
        { id: "n1", x: 0, y: 1.45, z: 100, layerId: "road" },
        { id: "n2", x: 0, y: 2.1, z: 200, layerId: "road" },
        { id: "n3", x: 200, y: 2.5, z: 200, layerId: "road" },
      ],
      edges: [
        {
          id: "e01",
          from: "n0",
          to: "n1",
          lengthM: 100,
          layerId: "road",
          roadClass: "arterial",
        },
        {
          id: "e12",
          from: "n1",
          to: "n2",
          lengthM: 100,
          layerId: "road",
          roadClass: "arterial",
        },
        {
          id: "e23",
          from: "n2",
          to: "n3",
          lengthM: 200,
          layerId: "road",
          roadClass: "arterial",
        },
      ],
    };

    const elevatedBundle: CloudMapBundle = {
      catalog: null,
      world: null,
      manifest: {
        schemaVersion: 2,
        generatedAt: "2027-01-02T00:00:00Z",
        coordinateTransform: TEST_TRANSFORM,
        layers: [],
      },
      coordinateTransform: TEST_TRANSFORM,
      layers: [
        {
          entry: {
            id: "bus-stops-3d",
            name: "停留所",
            category: "bus-stop",
            url: "https://example.invalid/stops-3d.geojson",
          },
          visible: true,
          collection: {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                id: "bs0",
                geometry: {
                  type: "Point",
                  // 道路 y=+4.72 に対してバス停 y=-4.00（差 8.72m）
                  coordinates: [...projectLonLat(4, 0), -4.0],
                },
                properties: { name: "町林駅" },
              },
              {
                type: "Feature",
                id: "bs1",
                geometry: {
                  type: "Point",
                  // 道路 y=+1.45 に対してバス停 y=-5.21（差 6.66m）
                  coordinates: [...projectLonLat(4, 100), -5.21],
                },
                properties: { name: "市役所前" },
              },
              {
                type: "Feature",
                id: "bs2",
                geometry: {
                  type: "Point",
                  coordinates: [...projectLonLat(200, 204), -3.8],
                },
                properties: { name: "中央公園" },
              },
            ],
          },
        },
      ],
      roadGraph: elevatedGraph,
      routeEndpoints: [],
      center: { lon: TEST_TRANSFORM.originLon, lat: TEST_TRANSFORM.originLat },
      zoom: 15,
    };

    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = [
      { id: "m0", name: "町林駅" },
      { id: "m1", name: "市役所前" },
      { id: "m2", name: "中央公園" },
    ];
    const trip: BusTrip = {
      id: "trip-elev",
      patternId: preset.servicePatterns[0]?.id ?? "weekday",
      direction: "outbound",
      tripNumber: "1",
      operationNumber: "A1",
      destination: "中央公園",
      stops: [
        { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
        {
          name: "市役所前",
          arrival: "08:03",
          departure: "08:03",
          masterIndex: 1,
        },
        {
          name: "中央公園",
          arrival: "08:08",
          departure: null,
          masterIndex: 2,
        },
      ],
    };

    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(elevatedBundle);

    // バス運転席視点高（道路 +2.8m = y: +4.25）で市役所前発車 → 中央公園を目指す
    const snap1 = guide.updateContext({
      presetId: "elev-test",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 2,
      currentStopIdx: 1,
      nextSkipStopIdx: 2,
      isAtTerminalComplete: false,
      currentStepPhaseId: "arrive_open",
      position: {
        ...makePose(1, 105, 1000, 0),
        y: 4.25,
      },
    });
    expect(snap1.isFallback).toBe(false);
    expect(snap1.activeRoute).not.toBeNull();
    expect(snap1.targetStopName).toBe("中央公園");
    expect(snap1.nextTurnLabel).toBe("右折");
    expect(snap1.remainingToStopM).toBeGreaterThan(250);

    // 次バス停ハイライト地物が生成され、VrMiniMapRendererCache の描画引数に渡る
    const highlights = buildTargetStopHighlightFeatures(snap1, TEST_TRANSFORM);
    expect(highlights).toHaveLength(1);
    expect(highlights[0]?.feature.properties.name).toBe("次: 中央公園");

    let renderedHighlightedCount = 0;
    const renderCache = new VrMiniMapRendererCache({
      renderRgbaFn: (opts) => {
        renderedHighlightedCount = opts.highlightedFeatures?.length ?? 0;
        return {
          width: 4,
          height: 4,
          rgba: new Uint8Array(64),
          zoom: opts.viewport.zoom,
          aheadDistanceM: 120,
        };
      },
    });
    renderCache.resolve(
      {
        routeGuide: snap1,
        position: { ...makePose(1, 105, 1000, 0), y: 4.25 },
        placement: "wrist",
        showMap: true,
      },
      1000,
    );
    expect(renderedHighlightedCount).toBe(1);

    // 40m 前進すると背後アプローチが刈り込まれて routeVersion が進み、残距離も減少する
    const prevVersion = snap1.routeVersion;
    const snap2 = guide.updateContext({
      presetId: "elev-test",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: 2,
      currentStopIdx: 1,
      nextSkipStopIdx: 2,
      isAtTerminalComplete: false,
      currentStepPhaseId: "arrive_open",
      position: {
        ...makePose(1, 145, 2000, 0),
        y: 4.5,
      },
    });
    expect(snap2.routeVersion).toBeGreaterThan(prevVersion);
    expect(snap2.remainingToStopM!).toBeLessThan(snap1.remainingToStopM! - 30);
  });

  test("営業所敷地などアプローチ探索失敗時も残余停留所ルートを保持しつつ、1つ先の区間案内へズレず直線距離案内し道路接近時に復帰する", () => {
    const bundle = createTestCloudBundle();
    // 道路網から孤立した営業所構内エッジを追加し、構内座標が本線ノードへ無制限フォールバックしない状態を再現
    const isolatedBundle: CloudMapBundle = {
      ...bundle,
      roadGraph: {
        ...bundle.roadGraph,
        nodes: [
          ...bundle.roadGraph.nodes,
          { id: "depot_a", x: -400, y: 30, z: -300, layerId: "road" },
          { id: "depot_b", x: -380, y: 30, z: -300, layerId: "road" },
        ],
        edges: [
          ...bundle.roadGraph.edges,
          {
            id: "e_depot",
            from: "depot_a",
            to: "depot_b",
            lengthM: 20,
            layerId: "road",
            roadClass: "street",
          },
        ],
      },
    };
    const { preset, trip } = createTestPresetAndTrip();
    const guide = new DriverRouteGuide();
    guide.setCloudMapBundle(isolatedBundle);

    // 営業所構内（本線と非連結）から第0停留所「町林駅」(0, 0) を目指す
    const inDepot1 = guide.updateContext({
      presetId: "depot-test",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      position: { ...makePose(-390, -300, 1000, 90), y: 30 },
    });
    // ミニマップ用の残余ルート（町林駅→市役所前→中央公園→港ターミナル）は消失せず保持される
    expect(inDepot1.activeRoute).not.toBeNull();
    // ただしアプローチ未接続のため「町林駅→市役所前」の距離(100m)ではなく現在地→町林駅の直線距離(約492m)を案内する
    expect(inDepot1.routeProgress).toBeNull();
    expect(inDepot1.targetStopName).toBe("町林駅");
    expect(inDepot1.remainingToStopM).toBeCloseTo(Math.hypot(390, 300), 0);
    expect(inDepot1.mapCaption).toBe("次: 町林駅 (490m)");

    // 構内を連続移動しても無駄な rerouteCount 加算は起きない
    for (let step = 1; step <= 4; step += 1) {
      const moved = guide.updateContext({
        presetId: "depot-test",
        preset,
        direction: "outbound",
        trip,
        currentActionIdx: -1,
        currentStopIdx: 0,
        nextSkipStopIdx: 1,
        isAtTerminalComplete: false,
        position: {
          ...makePose(-390 + step * 3, -300, 1000 + step * 1000, 90),
          y: 30,
        },
      });
      expect(moved.rerouteCount).toBe(0);
    }

    // 本線付近へ出た時点でアプローチ付き経路と進捗評価へ自動復帰する
    const onRoad = guide.updateContext({
      presetId: "depot-test",
      preset,
      direction: "outbound",
      trip,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      position: makePose(0, 40, 8000, 180),
    });
    expect(onRoad.routeProgress).not.toBeNull();
    expect(onRoad.remainingToStopM).toBeCloseTo(40, 1);
  });
});
