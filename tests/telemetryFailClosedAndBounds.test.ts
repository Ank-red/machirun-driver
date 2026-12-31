/** DriverTelemetryService 暗号強制（Fail-Closed）と 3D 境界フィルタの回帰テスト */
import { describe, expect, test } from "bun:test";
import { DriverLocalPoseService } from "../src/core/oscPose.ts";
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

  test("既定設定で適応型サンプリング（コーナー・段差・100ms/0.01m/0.1°精度）と件数閾値早期フラッシュが機能する", async () => {
    const posted: Array<{
      payload: {
        samples: Array<{
          offsetMs: number;
          x: number;
          y: number;
          z: number;
          yawDeg?: number;
          motionHint?: string;
        }>;
      };
    }> = [];
    const service = new DriverTelemetryService({
      manageOscListener: false,
      flushIntervalMs: 600_000,
      flushThresholdCount: 4,
      requireEncryption: false,
      fetchPubKeyFn: async () => ({ enabled: true, recipientKey: null }),
      postBatchFn: async (_url, bodyJson) => {
        posted.push(JSON.parse(bodyJson));
      },
    });
    await service.setOptedIn(true);

    // 1. 直進ののち角 (3.00, 0) で右折 -> 頂点 (3.00, 0) と現在点 (3.00, 1.00) が自動記録される
    expect(
      service.recordSample({
        timestampMs: 60_150,
        x: 0.004,
        y: 1.2,
        z: 0,
        yawDeg: 90.26,
        motionHint: "vehicle",
        source: "osc",
      }),
    ).toBe(true);
    expect(
      service.recordSample({
        timestampMs: 60_350,
        x: 3.004,
        y: 1.2,
        z: 0,
        yawDeg: 90.0,
        motionHint: "vehicle",
        source: "osc",
      }),
    ).toBe(false);
    expect(
      service.recordSample({
        timestampMs: 60_550,
        x: 3.004,
        y: 1.2,
        z: 1.004,
        yawDeg: 180.04,
        motionHint: "vehicle",
        source: "osc",
      }),
    ).toBe(true);
    // 2. 乗降段差（水平 0.8m・鉛直 -0.45m）で 4 点目に達し、flushThresholdCount=4 で早期自動送信される
    expect(
      service.recordSample({
        timestampMs: 60_950,
        x: 3.804,
        y: 0.754,
        z: 1.004,
        yawDeg: 180.0,
        motionHint: "vehicle",
        source: "osc",
      }),
    ).toBe(true);

    await new Promise((r) => setTimeout(r, 30));
    expect(posted).toHaveLength(1);
    const samples = posted[0]?.payload.samples ?? [];
    expect(samples).toHaveLength(4);
    expect(samples[0]).toMatchObject({
      offsetMs: 100,
      x: 0,
      y: 1.2,
      z: 0,
      yawDeg: 90.3,
    });
    expect(samples[1]).toMatchObject({ offsetMs: 300, x: 3, z: 0 });
    expect(samples[2]).toMatchObject({
      offsetMs: 500,
      x: 3,
      z: 1,
      yawDeg: 180,
    });
    expect(samples[3]).toMatchObject({ offsetMs: 900, x: 3.8, y: 0.75, z: 1 });
    expect(service.bufferedCount).toBe(0);
    service.dispose();
  });

  test("DriverLocalPoseService から生カメラヨー角（rawYawDeg）と車両らしさスコア（vehicleScore）が送信バッチへ伝播する", async () => {
    const posted: Array<{
      payload: {
        samples: Array<{
          offsetMs: number;
          yawDeg?: number;
          rawYawDeg?: number;
          motionHint?: string;
          vehicleScore?: number;
        }>;
      };
    }> = [];
    const service = new DriverTelemetryService({
      manageOscListener: false,
      flushIntervalMs: 600_000,
      requireEncryption: false,
      fetchPubKeyFn: async () => ({ enabled: true, recipientKey: null }),
      postBatchFn: async (_url, bodyJson) => {
        posted.push(JSON.parse(bodyJson));
      },
    });
    await service.setOptedIn(true);
    const localPose = new DriverLocalPoseService({
      onSnapshot: (snapshot) => {
        service.recordSample(snapshot);
      },
    });

    for (let i = 0; i < 6; i += 1) {
      localPose.pushPayload({
        timestampMs: 120_000 + i * 200,
        x: 0,
        y: 1.2 + (i % 2 === 0 ? 0 : 0.02),
        z: i * 2.0,
        pitchDeg: 0.4,
        yawDeg: 180.4,
        rollDeg: i % 2 === 0 ? -0.3 : 0.3,
      });
    }

    expect(await service.flush()).toBe(true);
    expect(posted).toHaveLength(1);
    const samples = posted[0]?.payload.samples ?? [];
    expect(samples.length).toBeGreaterThanOrEqual(2);
    // 初期未確定フレームでは偽の vehicleScore: 0 を付与しない
    expect(samples[0]?.vehicleScore).toBeUndefined();
    expect(samples[0]?.rawYawDeg).toBe(180.4);
    // ウィンドウ確定後の走行フレームでは rawYawDeg と vehicleScore が記録される
    const latest = samples.at(-1);
    expect(latest?.rawYawDeg).toBe(180.4);
    expect(latest?.motionHint).toBe("vehicle");
    expect(latest?.vehicleScore).toBeGreaterThanOrEqual(0.6);

    localPose.dispose();
    service.dispose();
  });
});
