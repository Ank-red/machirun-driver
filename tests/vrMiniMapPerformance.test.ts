/** VR プレビューゲート・ミニマップ静止ヒステリシス・Raw RGBA パックの単体テスト */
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
import {
  PREVIEW_REFRESH_THROTTLE_MS,
  VrPreviewScheduler,
} from "../src/core/vrPreviewScheduler.ts";
import type { RenderNavigationMiniMapOptions } from "@ankred/toolkit-machirun/vr-minimap";
import {
  createManyLayerBundle,
  makePose,
} from "./helpers/vrMiniMapFixtures.ts";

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

    scheduler.scheduleRefresh();
    scheduler.scheduleRefresh();
    expect(calls).toBe(0);
    expect(timers.size).toBe(0);

    scheduler.setVisible(true);
    expect(calls).toBe(1);

    now += 200;
    scheduler.scheduleRefresh();
    scheduler.scheduleRefresh();
    expect(calls).toBe(1);
    expect(timers.size).toBe(1);
    const pending = [...timers.values()][0];
    expect(pending?.delayMs).toBe(800);

    scheduler.setVisible(false);
    expect(timers.size).toBe(0);
    scheduler.scheduleRefresh();
    expect(calls).toBe(1);

    now += 800;
    scheduler.setVisible(true);
    expect(calls).toBe(2);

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
      position: makePose(0, 0, 1000, { yawDeg: 359, speedMps: 1.0 }),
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
        position: makePose(0, 0, 1000, { yawDeg: 359, speedMps: 1.0 }),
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

    const still = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0.6, 0.8, 2000, { yawDeg: 1, speedMps: 2.5 }),
        placement: "wrist",
        showMap: true,
      },
      2000,
    );
    expect(still.kind).toBe("unchanged");
    expect(recordedCalls).toHaveLength(1);

    const moved = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0, 1.5, 2100, { yawDeg: 1, speedMps: 2.5 }),
        placement: "wrist",
        showMap: true,
      },
      2100,
    );
    expect(moved.kind).toBe("ready");
    expect(recordedCalls).toHaveLength(2);

    const throttledYaw = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0, 1.5, 2300, { yawDeg: 5, speedMps: 2.5 }),
        placement: "wrist",
        showMap: true,
      },
      2300,
    );
    expect(throttledYaw.kind).toBe("throttled");
    if (throttledYaw.kind === "throttled") {
      expect(throttledYaw.waitMs).toBe(MINIMAP_THROTTLE_MS - 200);
    }

    const speedChanged = cache.resolve(
      {
        routeGuide: snap,
        position: makePose(0, 1.5, 2550, { yawDeg: 5, speedMps: 7.2 }),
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
