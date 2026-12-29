/** ルートマッププレビュー・次案内テキスト・Fail-Closed クラウドテレメトリの単体テスト */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { worldToGeo } from "@ankred/toolkit-machirun";
import type {
  EncryptedTelemetryEnvelope,
  PlainTelemetryBatchV1,
  WorldCoordinateTransform,
} from "@ankred/toolkit-machirun";
import {
  decryptTelemetryBatch,
  generateTelemetryKeyPair,
} from "@ankred/toolkit-machirun/telemetry";
import {
  DEFAULT_OSC_BIND_MODE,
  DEFAULT_OSC_POSE_HOST,
  DEFAULT_OSC_POSE_PORT,
  DriverLocalPoseService,
  normalizeOscBindMode,
  normalizeOscLoopbackHost,
  normalizeOscPosePort,
  OSC_POSE_BIND_MODE_STORAGE_KEY,
  OSC_POSE_ENABLED_STORAGE_KEY,
  OSC_POSE_HOST_STORAGE_KEY,
  OSC_POSE_PORT_STORAGE_KEY,
  parseOscLoopbackHost,
  parseOscPosePortInput,
} from "../src/core/oscPose.ts";
import type { OscPoseStatus } from "../src/core/oscPose.ts";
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

function clearTelemetryStorage(): void {
  try {
    localStorage.removeItem(TELEMETRY_OPT_IN_STORAGE_KEY);
    localStorage.removeItem(OSC_POSE_PORT_STORAGE_KEY);
    localStorage.removeItem(OSC_POSE_BIND_MODE_STORAGE_KEY);
    localStorage.removeItem(OSC_POSE_HOST_STORAGE_KEY);
    localStorage.removeItem(OSC_POSE_ENABLED_STORAGE_KEY);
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
    expect(stopPreview.layers[1]!.collection.features[0]?.properties.name).toBe(
      "M01 駅",
    );
  });

  test("buildRouteMapPreview が rotationDeg / invertZ を含む座標変換に worldToGeo を適用する", () => {
    const preset = PresetService.createDefault();
    preset.directions.outbound.routeMap = {
      polyline: [
        [0, 0],
        [100, 200],
      ],
    };
    preset.directions.outbound.stops = [
      { id: "s0", name: "始点", location: { x: 0, z: 0 } },
      { id: "s1", name: "終点", location: { x: 100, z: 200 } },
    ];
    const transform: WorldCoordinateTransform = {
      originX: 10,
      originZ: 20,
      originY: 0,
      originLon: 139.5,
      originLat: 35.5,
      metersPerDegreeLon: 91_287,
      metersPerDegreeLat: 111_000,
      rotationDeg: 90,
      invertZ: true,
    };

    const preview = buildRouteMapPreview(preset, "outbound", {
      currentPosition: { x: 100, z: 200 },
      coordinateTransform: transform,
    });
    const expected = worldToGeo({ x: 100, y: 0, z: 200 }, transform);

    const lineFeature = preview.layers.find(
      (l) => l.entry.id === "preview-route-line",
    )?.collection.features[0];
    expect(lineFeature?.geometry.type).toBe("LineString");
    if (lineFeature?.geometry.type === "LineString") {
      expect(lineFeature.geometry.coordinates[1]?.[0]).toBeCloseTo(
        expected.lon,
        10,
      );
      expect(lineFeature.geometry.coordinates[1]?.[1]).toBeCloseTo(
        expected.lat,
        10,
      );
    }

    const stopFeature = preview.layers.find(
      (l) => l.entry.id === "preview-route-stops",
    )?.collection.features[1];
    expect(stopFeature?.geometry.type).toBe("Point");
    if (stopFeature?.geometry.type === "Point") {
      expect(stopFeature.geometry.coordinates[0]).toBeCloseTo(expected.lon, 10);
      expect(stopFeature.geometry.coordinates[1]).toBeCloseTo(expected.lat, 10);
    }

    const poseFeature = preview.layers.find(
      (l) => l.entry.id === "preview-current-pose",
    )?.collection.features[0];
    expect(poseFeature?.geometry.type).toBe("Point");
    if (poseFeature?.geometry.type === "Point") {
      expect(poseFeature.geometry.coordinates[0]).toBeCloseTo(expected.lon, 10);
      expect(poseFeature.geometry.coordinates[1]).toBeCloseTo(expected.lat, 10);
    }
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
      expect(posted[0]!.url).toBe(CLOUD_TELEMETRY_ENDPOINT_URL);
      expect(service.bufferedCount).toBe(0);

      const envelope = JSON.parse(
        posted[0]!.bodyJson,
      ) as EncryptedTelemetryEnvelope;
      expect(envelope.algorithm).toBe("ECDH-P256-HKDF-SHA256-AES-256-GCM");
      expect(envelope.keyId).toBe("test-key-1");

      const decrypted = await decryptTelemetryBatch(
        envelope,
        privateKey,
        "test-key-1",
      );
      expect(decrypted.samples).toHaveLength(1);
      expect(decrypted.samples[0]!.x).toBe(10);
      expect(decrypted.samples[0]!.z).toBe(20);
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
      requireEncryption: false,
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
      expect(posted[0]!.url).toBe(CLOUD_TELEMETRY_ENDPOINT_URL);

      const plain = JSON.parse(posted[0]!.bodyJson) as PlainTelemetryBatchV1;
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
      requireEncryption: false,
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

    const parsed = JSON.parse(posted[0]!) as PlainTelemetryBatchV1;
    expect(parsed.payload.samples[0]?.speedMps).toBe(5.5);
    expect(parsed.payload.samples[0]?.yawDeg).toBe(90);
  });

  test("オプトイン OFF 後の dispose({ flushPending: true }) は送信しない", async () => {
    const posted: string[] = [];
    const service = new DriverTelemetryService({
      manageOscListener: false,
      requireEncryption: false,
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

  test("他アプリが送信オーナーの場合（setSuspendedByPeer(true)）は重複蓄積・重複送信を停止し、昇格後に再開する", async () => {
    const posted: string[] = [];
    const bufferEvents: number[] = [];
    const service = new DriverTelemetryService({
      manageOscListener: false,
      requireEncryption: false,
      fetchPubKeyFn: async () => ({ enabled: true, recipientKey: null }),
      postBatchFn: async (_url, bodyJson) => {
        posted.push(bodyJson);
      },
      onBufferChange: (count) => {
        bufferEvents.push(count);
      },
    });

    try {
      await service.setOptedIn(true);
      expect(
        service.recordSample({
          timestampMs: 1_700_000_000_000,
          x: 10,
          y: 0,
          z: 20,
          source: "osc",
        }),
      ).toBe(true);
      expect(service.bufferedCount).toBe(1);

      // 他アプリがオーナーになり待機状態へ移行すると、未送信重複バッファを破棄し新規記録も抑止する
      service.setSuspendedByPeer(true);
      expect(service.suspendedByPeer).toBe(true);
      expect(service.bufferedCount).toBe(0);
      expect(bufferEvents.at(-1)).toBe(0);
      expect(
        service.recordSample({
          timestampMs: 1_700_000_010_000,
          x: 30,
          y: 0,
          z: 40,
          source: "osc",
        }),
      ).toBe(false);
      expect(await service.flush()).toBe(false);
      expect(posted).toHaveLength(0);

      // 他アプリ終了により自アプリがオーナーへ昇格すると再び記録・送信可能になる
      service.setSuspendedByPeer(false);
      expect(service.suspendedByPeer).toBe(false);
      expect(
        service.recordSample({
          timestampMs: 1_700_000_020_000,
          x: 60,
          y: 0,
          z: 80,
          source: "osc",
        }),
      ).toBe(true);
      expect(await service.flush()).toBe(true);
      expect(posted).toHaveLength(1);
    } finally {
      service.dispose();
    }
  });
});

const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "localStorage",
);

function installMockLocalStorage(): Map<string, string> {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: mockStorage,
  });
  return store;
}

function restoreLocalStorage(): void {
  if (originalLocalStorageDescriptor) {
    Object.defineProperty(
      globalThis,
      "localStorage",
      originalLocalStorageDescriptor,
    );
  } else {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

describe("OSC 受信ポート検証・永続化・DriverLocalPoseService 状態通知", () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = installMockLocalStorage();
  });

  afterEach(() => {
    restoreLocalStorage();
  });

  test("parseOscPosePortInput と normalizeOscPosePort が 1〜65535 の整数のみ受理する", () => {
    expect(parseOscPosePortInput(1)).toBe(1);
    expect(parseOscPosePortInput(9001)).toBe(9001);
    expect(parseOscPosePortInput("65535")).toBe(65535);
    expect(parseOscPosePortInput(" 9010 ")).toBe(9010);

    expect(parseOscPosePortInput(0)).toBeNull();
    expect(parseOscPosePortInput(65536)).toBeNull();
    expect(parseOscPosePortInput(-1)).toBeNull();
    expect(parseOscPosePortInput(9001.5)).toBeNull();
    expect(parseOscPosePortInput("9001abc")).toBeNull();
    expect(parseOscPosePortInput("")).toBeNull();

    expect(normalizeOscPosePort("invalid")).toBe(DEFAULT_OSC_POSE_PORT);
    expect(normalizeOscPosePort("0")).toBe(DEFAULT_OSC_POSE_PORT);
    expect(normalizeOscPosePort("19001")).toBe(19001);
  });

  test("DriverLocalPoseService がポートを永続化し、setPort / restart で状態を更新通知する", async () => {
    const statuses: OscPoseStatus[] = [];
    const poseService = new DriverLocalPoseService({
      onStatusChange: (s) => statuses.push(s),
    });

    try {
      expect(poseService.getPort()).toBe(DEFAULT_OSC_POSE_PORT);
      expect(poseService.getStatus().mode).toBe("stopped");

      await expect(poseService.setPort(0)).rejects.toThrow("1〜65535");
      await expect(poseService.restart(70000)).rejects.toThrow("1〜65535");

      const saved = await poseService.setPort(9123);
      expect(saved).toBe(9123);
      expect(store.get(OSC_POSE_PORT_STORAGE_KEY)).toBe("9123");
      expect(poseService.getPort()).toBe(9123);
      expect(DriverLocalPoseService.loadPort()).toBe(9123);
      expect(statuses.at(-1)?.port).toBe(9123);

      // 保存済みポートが新規インスタンスの初期ポートとして復元されること
      const restored = new DriverLocalPoseService();
      try {
        expect(restored.getPort()).toBe(9123);
      } finally {
        restored.dispose();
      }

      // 破損値保存時は既定値へフォールバックすること
      store.set(OSC_POSE_PORT_STORAGE_KEY, "99999");
      expect(DriverLocalPoseService.loadPort()).toBe(DEFAULT_OSC_POSE_PORT);

      await poseService.restart();
      expect(poseService.getPort()).toBe(9123);
    } finally {
      poseService.dispose();
    }
  });

  test("DriverLocalPoseService が OSCQuery 自動モード・ループバックホスト検証・有効フラグ永続化を管理する", async () => {
    expect(normalizeOscBindMode("auto")).toBe("auto");
    expect(normalizeOscBindMode("manual")).toBe("manual");
    expect(normalizeOscBindMode("unknown")).toBe(DEFAULT_OSC_BIND_MODE);

    expect(parseOscLoopbackHost(" 127.0.0.1 ")).toBe("127.0.0.1");
    expect(parseOscLoopbackHost("LOCALHOST")).toBe("localhost");
    expect(parseOscLoopbackHost("::1")).toBe("::1");
    expect(parseOscLoopbackHost("0.0.0.0")).toBeNull();
    expect(parseOscLoopbackHost("192.168.1.10")).toBeNull();
    expect(normalizeOscLoopbackHost("0.0.0.0")).toBe(DEFAULT_OSC_POSE_HOST);

    const poseService = new DriverLocalPoseService();
    try {
      expect(poseService.getBindMode()).toBe("auto");
      expect(poseService.getHost()).toBe("127.0.0.1");
      expect(poseService.isEnabled()).toBe(true);

      await poseService.setBindMode("manual");
      expect(poseService.getBindMode()).toBe("manual");
      expect(store.get(OSC_POSE_BIND_MODE_STORAGE_KEY)).toBe("manual");

      await expect(
        poseService.applyConnectionConfig({
          bindMode: "manual",
          host: "0.0.0.0",
          port: 9001,
        }),
      ).rejects.toThrow("ループバック");

      const applied = await poseService.applyConnectionConfig({
        bindMode: "auto",
        host: "::1",
        port: 9015,
      });
      expect(applied).toEqual({
        bindMode: "auto",
        host: "::1",
        port: 9015,
      });
      expect(store.get(OSC_POSE_HOST_STORAGE_KEY)).toBe("::1");

      await poseService.setEnabled(false);
      expect(poseService.isEnabled()).toBe(false);
      expect(store.get(OSC_POSE_ENABLED_STORAGE_KEY)).toBe("false");
    } finally {
      poseService.dispose();
    }
  });

  test("DriverLocalPoseService.pushPayload が 6DoF 姿勢から vehicle / foot の motionHint を推定し stop でリセットする", async () => {
    const snapshots: Array<{
      motionHint?: string;
      pitchDeg?: number;
      rollDeg?: number;
    }> = [];
    const poseService = new DriverLocalPoseService({
      onSnapshot: (s) => snapshots.push(s),
    });

    try {
      // 車両相当: 10 m/s 直進（+Z）、yaw=0°、ロール微振動
      for (let i = 0; i < 6; i += 1) {
        poseService.pushPayload({
          x: 0,
          y: i % 2 === 0 ? 0 : 0.02,
          z: i * 2.0,
          pitchDeg: 0.4,
          yawDeg: 0,
          rollDeg: i % 2 === 0 ? -0.3 : 0.3,
          timestampMs: 1_700_000_000_000 + i * 200,
        });
      }
      expect(snapshots.at(-1)?.motionHint).toBe("vehicle");
      expect(snapshots.at(-1)?.pitchDeg).toBeCloseTo(0.4, 5);
      expect(snapshots.at(-1)?.rollDeg).toBeCloseTo(0.3, 5);

      // stop() 後は検出器のヒステリシスがリセットされ、徒歩相当で foot を返す
      await poseService.stop();
      for (let i = 0; i < 6; i += 1) {
        poseService.pushPayload({
          x: 0,
          y: 0,
          z: i * 0.3,
          pitchDeg: 0,
          yawDeg: 90,
          rollDeg: 0,
          timestampMs: 1_700_000_002_000 + i * 200,
        });
      }
      expect(snapshots.at(-1)?.motionHint).toBe("foot");
    } finally {
      poseService.dispose();
    }
  });
});
