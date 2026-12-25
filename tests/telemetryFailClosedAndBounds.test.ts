/** DriverTelemetryService 暗号強制（Fail-Closed）と 3D 境界フィルタの回帰テスト */
import { describe, expect, test } from "bun:test";
import { DriverTelemetryService } from "../src/core/telemetry.ts";

describe("DriverTelemetryService Fail-Closed 暗号強制と 3D 境界検証", () => {
  test("[A-5] requireEncryption 既定 true 時は公開鍵未取得で平文送信を拒否し未送信バッファを保持する", async () => {
    let posted = 0;
    const errors: unknown[] = [];
    const service = new DriverTelemetryService({
      manageOscListener: false,
      flushIntervalMs: 600_000,
      fetchPubKeyFn: async () => ({ enabled: true, recipientKey: null }),
      postBatchFn: async () => {
        posted += 1;
      },
      onError: (err) => errors.push(err),
    });
    await service.setOptedIn(true);
    service.recordSample({
      timestampMs: 1_000,
      x: 10,
      y: 2,
      z: 10,
      source: "osc",
      pitchDeg: 0.5,
      rollDeg: -0.5,
      motionHint: "vehicle",
    });
    service.recordSample({
      timestampMs: 2_000,
      x: 20,
      y: 2,
      z: 10,
      source: "osc",
    });

    const sent = await service.flush();
    expect(sent).toBe(false);
    expect(posted).toBe(0);
    expect(errors.length).toBeGreaterThan(0);
    expect(service.bufferedCount).toBe(2);
    service.dispose();
  });

  test("[A-4] setValidBounds による境界外・異常高度サンプルの記録抑止が機能する", async () => {
    const service = new DriverTelemetryService({
      manageOscListener: false,
      flushIntervalMs: 600_000,
    });
    await service.setOptedIn(true);
    service.setValidBounds({
      minX: -100,
      maxX: 100,
      minY: -60,
      maxY: 450,
      minZ: -100,
      maxZ: 100,
    });

    expect(
      service.recordSample({
        timestampMs: 1_000,
        x: 500,
        y: 0,
        z: 0,
        source: "osc",
      }),
    ).toBe(false);
    expect(
      service.recordSample({
        timestampMs: 2_000,
        x: 0,
        y: 600,
        z: 0,
        source: "osc",
      }),
    ).toBe(false);
    expect(
      service.recordSample({
        timestampMs: 3_000,
        x: 20,
        y: 5,
        z: -30,
        source: "osc",
      }),
    ).toBe(true);
    expect(service.bufferedCount).toBe(1);
    service.dispose();
  });
});
