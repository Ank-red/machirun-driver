/** ルートマッププレビュー・次案内テキスト・Fail-Closed クラウドテレメトリの単体テスト */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  decryptTelemetryBatch,
  generateTelemetryKeyPair,
} from "@ankred/toolkit-machirun/telemetry";
import { PresetService } from "../src/core/preset.ts";
import {
  buildNextGuidanceText,
  buildRouteMapPreview,
} from "../src/core/routeMapPreview.ts";
import {
  CLOUD_TELEMETRY_ENDPOINT_URL,
  CLOUD_TELEMETRY_PUBKEY_URL,
  DriverTelemetryService,
  TELEMETRY_OPT_IN_STORAGE_KEY,
} from "../src/core/telemetry.ts";

import type {
  EncryptedTelemetryEnvelope,
  PlainTelemetryBatchV1,
} from "@ankred/toolkit-machirun";

function clearTelemetryStorage(): void {
  try {
    localStorage.removeItem(TELEMETRY_OPT_IN_STORAGE_KEY);
  } catch {
    // 非ブラウザ環境で localStorage が利用不可の場合は無視
  }
}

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

describe("DriverTelemetryService (CloudTelemetrySender 統合・Fail-Closed)", () => {
  beforeEach(() => {
    clearTelemetryStorage();
  });

  afterEach(() => {
    clearTelemetryStorage();
  });

  test("既定 OFF 時は記録・通信を行わず、明示 ON 時のみ E2EE 封筒でクラウド送信する", async () => {
    const { publicKeyConfig, privateKey } =
      await generateTelemetryKeyPair("test-key-1");
    const pubKeyCalls: string[] = [];
    const posted: { url: string; bodyJson: string }[] = [];
    const bufferEvents: number[] = [];

    const service = new DriverTelemetryService({
      fetchPubKeyFn: async (url) => {
        pubKeyCalls.push(url);
        return { enabled: true, recipientKey: publicKeyConfig };
      },
      postBatchFn: async (url, bodyJson) => {
        posted.push({ url, bodyJson });
      },
      onBufferChange: (count) => {
        bufferEvents.push(count);
      },
    });

    try {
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
      expect(await service.flush()).toBe(false);
      expect(pubKeyCalls).toHaveLength(0);
      expect(posted).toHaveLength(0);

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

      expect(await service.flush()).toBe(true);
      expect(pubKeyCalls).toEqual([CLOUD_TELEMETRY_PUBKEY_URL]);
      expect(posted).toHaveLength(1);
      expect(posted[0].url).toBe(CLOUD_TELEMETRY_ENDPOINT_URL);
      expect(service.bufferedCount).toBe(0);

      const envelope = JSON.parse(
        posted[0].bodyJson,
      ) as EncryptedTelemetryEnvelope;
      expect(envelope.algorithm).toBe("ECDH-P256-HKDF-SHA256-AES-256-GCM");
      expect(envelope.keyId).toBe("test-key-1");

      const decrypted = await decryptTelemetryBatch(
        envelope,
        privateKey,
        "test-key-1",
      );
      expect(decrypted.samples).toHaveLength(1);
      expect(decrypted.samples[0].x).toBe(10);
      expect(decrypted.samples[0].z).toBe(20);
      expect("worldId" in decrypted).toBe(false);
      expect("playerName" in decrypted).toBe(false);
      expect(bufferEvents).toContain(1);
      expect(bufferEvents.at(-1)).toBe(0);
    } finally {
      service.dispose();
    }
  });

  test("公開鍵が null の場合は plain-v1 で送信し、サーバー側 enabled=false 時は送信しない", async () => {
    const posted: { url: string; bodyJson: string }[] = [];
    let serverEnabled = true;

    const service = new DriverTelemetryService({
      fetchPubKeyFn: async () => ({
        enabled: serverEnabled,
        recipientKey: null,
      }),
      postBatchFn: async (url, bodyJson) => {
        posted.push({ url, bodyJson });
      },
    });

    try {
      await service.setOptedIn(true);
      service.recordSample({
        timestampMs: 1_700_000_000_000,
        x: 5,
        y: 0,
        z: 10,
        source: "osc",
      });
      expect(await service.flush()).toBe(true);
      expect(posted).toHaveLength(1);
      expect(posted[0].url).toBe(CLOUD_TELEMETRY_ENDPOINT_URL);

      const plain = JSON.parse(posted[0].bodyJson) as PlainTelemetryBatchV1;
      expect(plain.schemaVersion).toBe(1);
      expect(plain.mode).toBe("plain-v1");
      expect(plain.payload.samples).toHaveLength(1);

      // サーバー側受信無効時は POST しない
      serverEnabled = false;
      service.recordSample({
        timestampMs: 1_700_000_010_000,
        x: 30,
        y: 0,
        z: 40,
        source: "osc",
      });
      expect(await service.flush()).toBe(false);
      expect(posted).toHaveLength(1);
    } finally {
      service.dispose();
    }
  });

  test("オプトアウト・clear・dispose で未送信バッファを即時破棄し、dispose 後は再開されない", async () => {
    const errors: unknown[] = [];
    const posted: string[] = [];
    const service = new DriverTelemetryService({
      fetchPubKeyFn: async () => {
        throw new Error("network down");
      },
      postBatchFn: async (_url, bodyJson) => {
        posted.push(bodyJson);
      },
      onError: (err) => {
        errors.push(err);
      },
    });

    await service.setOptedIn(true);
    service.recordSample({
      timestampMs: 1_700_000_000_000,
      x: 1,
      y: 0,
      z: 2,
      source: "osc",
    });
    expect(service.bufferedCount).toBe(1);

    // clear は同意状態を維持してバッファのみ空にする
    service.clear();
    expect(service.optedIn).toBe(true);
    expect(service.bufferedCount).toBe(0);

    // オプトアウト時はバッファを即時破棄
    service.recordSample({
      timestampMs: 1_700_000_010_000,
      x: 50,
      y: 1,
      z: 60,
      source: "osc",
    });
    expect(service.bufferedCount).toBe(1);
    await service.setOptedIn(false);
    expect(service.optedIn).toBe(false);
    expect(service.bufferedCount).toBe(0);

    // 送信エラーは onError に通知され false を返し、未送信バッファは非破壊で保持される
    await service.setOptedIn(true);
    service.recordSample({
      timestampMs: 1_700_000_020_000,
      x: 80,
      y: 1,
      z: 90,
      source: "osc",
    });
    expect(await service.flush()).toBe(false);
    expect(errors).toHaveLength(1);
    expect(posted).toHaveLength(0);
    expect(service.bufferedCount).toBe(1);

    // dispose 後はバッファ破棄かつ再利用不可
    service.recordSample({
      timestampMs: 1_700_000_030_000,
      x: 120,
      y: 1,
      z: 130,
      source: "osc",
    });
    expect(service.bufferedCount).toBe(2);
    service.dispose();
    expect(service.optedIn).toBe(false);
    expect(service.bufferedCount).toBe(0);

    await service.setOptedIn(true);
    expect(service.optedIn).toBe(false);
    expect(
      service.recordSample({
        timestampMs: 1_700_000_040_000,
        x: 200,
        y: 1,
        z: 210,
        source: "osc",
      }),
    ).toBe(false);
  });

  test("dispose({ flushPending: true }) はオプトイン中かつ未送信ありの場合にベストエフォート送信を完了してから破棄する", async () => {
    const posted: string[] = [];
    const bufferEvents: number[] = [];
    let releasePost: () => void = () => {};
    const postStarted = new Promise<void>((resolve) => {
      releasePost = resolve;
    });
    let allowPostFinish: () => void = () => {};
    const postGate = new Promise<void>((resolve) => {
      allowPostFinish = resolve;
    });

    const service = new DriverTelemetryService({
      manageOscListener: false,
      fetchPubKeyFn: async () => ({ enabled: true, recipientKey: null }),
      postBatchFn: async (_url, bodyJson) => {
        posted.push(bodyJson);
        releasePost();
        await postGate;
      },
      onBufferChange: (count) => {
        bufferEvents.push(count);
      },
    });

    await service.setOptedIn(true);
    service.recordSample({
      timestampMs: 1_700_000_000_000,
      x: 10,
      y: 0,
      z: 20,
      yawDeg: 90,
      speedMps: 5.5,
      source: "osc",
    });
    expect(service.bufferedCount).toBe(1);

    // 進行中 flush と dispose({ flushPending: true }) が重なっても二重送信・途中キャンセルされない
    const manualFlush = service.flush();
    expect(service.isFlushing).toBe(true);
    service.dispose({ flushPending: true });
    expect(service.optedIn).toBe(false);
    expect(
      service.recordSample({
        timestampMs: 1_700_000_010_000,
        x: 40,
        y: 0,
        z: 50,
        source: "osc",
      }),
    ).toBe(false);

    await postStarted;
    expect(posted).toHaveLength(1);
    allowPostFinish();

    expect(await manualFlush).toBe(true);
    expect(service.isFlushing).toBe(false);
    await Promise.resolve();
    expect(service.bufferedCount).toBe(0);
    expect(bufferEvents.at(-1)).toBe(0);

    const parsed = JSON.parse(posted[0]) as PlainTelemetryBatchV1;
    expect(parsed.payload.samples[0]?.speedMps).toBe(5.5);
    expect(parsed.payload.samples[0]?.yawDeg).toBe(90);
  });

  test("オプトイン OFF 後の dispose({ flushPending: true }) は送信しない", async () => {
    const posted: string[] = [];
    const service = new DriverTelemetryService({
      manageOscListener: false,
      fetchPubKeyFn: async () => ({ enabled: true, recipientKey: null }),
      postBatchFn: async (_url, bodyJson) => {
        posted.push(bodyJson);
      },
    });

    await service.setOptedIn(true);
    service.recordSample({
      timestampMs: 1_700_000_000_000,
      x: 1,
      y: 0,
      z: 2,
      source: "osc",
    });
    await service.setOptedIn(false);
    service.dispose({ flushPending: true });
    await Promise.resolve();
    expect(posted).toHaveLength(0);
    expect(service.bufferedCount).toBe(0);
  });
});
