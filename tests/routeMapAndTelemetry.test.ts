/** ルートマッププレビュー・次案内テキスト・Fail-Closed テレメトリの単体テスト */
import { describe, expect, test } from "bun:test";
import { generateTelemetryKeyPair } from "@ankred/toolkit-machirun/telemetry";
import { PresetService } from "../src/core/preset.ts";
import {
  buildNextGuidanceText,
  buildRouteMapPreview,
} from "../src/core/routeMapPreview.ts";
import { DriverTelemetryService } from "../src/core/telemetry.ts";

describe("@ankred/toolkit-machirun ルートマッププレビュー & 次案内基盤", () => {
  test("座標未設定時は hasGeometry=false を返し、停留所座標や polyline からレイヤーを構築する", () => {
    const preset = PresetService.createDefault();
    const emptyPreview = buildRouteMapPreview(preset, "outbound");
    expect(emptyPreview.hasGeometry).toBe(false);
    expect(emptyPreview.layers).toHaveLength(0);

    preset.directions.outbound.stops = [
      {
        id: "s0",
        name: "駅",
        stationNumber: "M01",
        location: { x: 0, z: 0 },
      },
      {
        id: "s1",
        name: "港",
        location: { x: 100, z: 150 },
      },
    ];
    const stopPreview = buildRouteMapPreview(preset, "outbound");
    expect(stopPreview.hasGeometry).toBe(true);
    expect(stopPreview.layers.map((l) => l.entry.id)).toEqual([
      "preview-route-line",
      "preview-route-stops",
    ]);
    expect(stopPreview.layers[1].collection.features[0]?.properties.name).toBe(
      "M01 駅",
    );
  });

  test("buildNextGuidanceText が距離の有無に応じて短い 1 行案内文を返す", () => {
    expect(buildNextGuidanceText({})).toBe("");
    expect(buildNextGuidanceText({ nextStopName: "市役所前" })).toBe(
      "次: 市役所前",
    );
    expect(
      buildNextGuidanceText({ nextStopName: "市役所前", distanceMeters: 42.4 }),
    ).toBe("次: 市役所前 (42m)");
    expect(
      buildNextGuidanceText({ nextStopName: "市役所前", distanceMeters: 234 }),
    ).toBe("次: 市役所前 (230m)");
  });
});

describe("DriverTelemetryService (Fail-Closed オプトイン収集)", () => {
  test("既定 OFF 時は recordSample / flush が完全 No-Op となり、明示 ON 時のみ収集・暗号化できる", async () => {
    const { publicKeyConfig } = await generateTelemetryKeyPair("test-key-1");
    const service = new DriverTelemetryService({
      recipientKey: publicKeyConfig,
    });

    expect(service.optedIn).toBe(false);
    expect(
      service.recordSample({
        timestampMs: 1_700_000_000_000,
        x: 0,
        y: 0,
        z: 0,
        source: "osc",
      }),
    ).toBe(false);
    expect(service.bufferedCount).toBe(0);
    expect(await service.flush()).toBeNull();

    await service.setOptedIn(true);
    expect(service.optedIn).toBe(true);
    expect(
      service.recordSample({
        timestampMs: 1_700_000_000_000,
        x: 10,
        y: 1,
        z: 20,
        source: "osc",
      }),
    ).toBe(true);
    expect(service.bufferedCount).toBe(1);

    const env = await service.flush();
    expect(env).not.toBeNull();
    expect(env?.algorithm).toBe("ECDH-P256-HKDF-SHA256-AES-256-GCM");
    expect(env?.keyId).toBe("test-key-1");

    // 再度記録してから OFF に戻すと即座に破棄される
    service.recordSample({
      timestampMs: 1_700_000_010_000,
      x: 50,
      y: 1,
      z: 60,
      source: "osc",
    });
    expect(service.bufferedCount).toBe(1);
    await service.setOptedIn(false);
    expect(service.bufferedCount).toBe(0);
  });
});
