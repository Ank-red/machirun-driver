/** 扉開閉単一トグル・前停留所巻き戻し再再生・ミニマップ路線上ルート案内の単体テスト */

// --- 外部・標準モジュール import ---

import { describe, expect, test } from "bun:test";
import type { WorldCoordinateTransform } from "@ankred/toolkit-machirun";
import type { CloudMapBundle } from "@ankred/toolkit-machirun/cloud";
import type { RenderNavigationMiniMapOptions } from "@ankred/toolkit-machirun/vr-minimap";
import { resolveAquarimIconPath } from "aquarim";
import { AudioPlayerService } from "../src/core/audioPlayer.ts";
import {
  buildAboutChangelogReleases,
  buildAquarimReleaseNotes,
} from "../src/core/changelog.ts";
import { registerDriverIcons } from "../src/core/driverIcons.ts";
import { DriverRouteGuide } from "../src/core/driverRouteGuide.ts";
import {
  resolveDoorToggleAction,
  resolvePreviousStopTransition,
  resolveStepTransition,
} from "../src/core/driverStepEngine.ts";
// --- 型インポート ---
import { PresetService } from "../src/core/preset.ts";
import {
  buildActiveRouteGuideGeometry,
  buildRouteMapPreview,
  buildRoutePlanFromGuideGeometry,
} from "../src/core/routeMapPreview.ts";
import type { RoutePreset } from "../src/core/types.ts";
import { VrMiniMapRendererCache } from "../src/core/vrMiniMapSync.ts";

// --- フィクスチャ ---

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

function createThreeStopPreset(doorEnabled = true): RoutePreset {
  const preset = PresetService.createDefault();
  preset.doorOperationEnabled = doorEnabled;
  preset.directions.outbound.stops = [
    { id: "s0", name: "町林駅", location: { x: 0, z: 0 } },
    { id: "s1", name: "市役所前", location: { x: 0, z: 200 } },
    { id: "s2", name: "中央公園", location: { x: 200, z: 200 } },
  ];
  preset.directions.outbound.routeMap = {
    polyline: [
      [0, 0],
      [0, 200],
      [200, 200],
    ],
  };
  return preset;
}

function createEmptyRoadBundle(): CloudMapBundle {
  return {
    catalog: null,
    world: null,
    manifest: {
      schemaVersion: 2,
      generatedAt: "2026-12-23T00:00:00Z",
      coordinateTransform: TEST_TRANSFORM,
      layers: [],
    },
    coordinateTransform: TEST_TRANSFORM,
    layers: [],
    roadGraph: { schemaVersion: 1, nodes: [], edges: [] },
    routeEndpoints: [],
    center: { lon: TEST_TRANSFORM.originLon, lat: TEST_TRANSFORM.originLat },
    zoom: 15,
  };
}

// --- テスト ---

describe("resolveDoorToggleAction 相互排他単一トグルボタン", () => {
  test("閉扉中は「扉を開ける」、開扉中は「扉を閉める」、閉扉のみ可能な停留所は「扉を閉める」を返す", () => {
    expect(
      resolveDoorToggleAction({
        isDoorOpen: false,
        canDoorOpen: true,
        canDoorClose: false,
      }),
    ).toEqual({
      action: "open",
      label: "扉を開ける",
      icon: "door_open",
      enabled: true,
      isOpen: false,
    });

    expect(
      resolveDoorToggleAction({
        isDoorOpen: true,
        canDoorOpen: false,
        canDoorClose: true,
      }),
    ).toEqual({
      action: "close",
      label: "扉を閉める",
      icon: "door_front",
      enabled: true,
      isOpen: true,
    });

    // 開扉不可かつ閉扉のみ有効な特殊停留所
    expect(
      resolveDoorToggleAction({
        isDoorOpen: false,
        canDoorOpen: false,
        canDoorClose: true,
      }),
    ).toEqual({
      action: "close",
      label: "扉を閉める",
      icon: "door_front",
      enabled: true,
      isOpen: false,
    });

    // どちらも操作不可な終端状態
    expect(
      resolveDoorToggleAction({
        isDoorOpen: false,
        canDoorOpen: false,
        canDoorClose: false,
      }),
    ).toEqual({
      action: "open",
      label: "扉を開ける",
      icon: "door_open",
      enabled: false,
      isOpen: false,
    });
  });
});

describe("前の停留所へ戻る完全巻き戻しと音声再再生トリガ", () => {
  test("resolvePreviousStopTransition が直前停留所の先頭ステップへ戻り音声再再生を要求する", () => {
    const preset = createThreeStopPreset(true);
    const tripStops = preset.directions.outbound.stops.map((s, idx) => ({
      name: s.name,
      arrival: idx === 0 ? null : `08:0${idx * 3}`,
      departure: idx === 2 ? null : `08:0${idx * 3}`,
      masterIndex: idx,
    }));
    const actions = PresetService.buildEffectiveActions(
      preset,
      "outbound",
      tripStops,
    );

    // 始発前待機状態からは戻れない
    expect(
      resolvePreviousStopTransition({
        preset,
        effectiveActions: actions,
        tripStopCount: tripStops.length,
        currentActionIdx: -1,
        currentStopIdx: 0,
      }),
    ).toBeNull();

    // 停留所 0 の閉扉ステップ（idx 1）→ 停留所 0 の先頭（idx 0）へ巻き戻し＋音声再再生
    expect(
      resolvePreviousStopTransition({
        preset,
        effectiveActions: actions,
        tripStopCount: tripStops.length,
        currentActionIdx: 1,
        currentStopIdx: 0,
      }),
    ).toEqual({
      targetActionIdx: 0,
      shouldPlayAudio: true,
      targetStopIdx: 0,
    });

    // 停留所 0 の先頭ステップ（idx 0）→ 始発前待機（-1・音声なし）
    expect(
      resolvePreviousStopTransition({
        preset,
        effectiveActions: actions,
        tripStopCount: tripStops.length,
        currentActionIdx: 0,
        currentStopIdx: 0,
      }),
    ).toEqual({
      targetActionIdx: -1,
      shouldPlayAudio: false,
      targetStopIdx: 0,
    });

    // 停留所 1（市役所前）の開扉ステップ → 停留所 0（町林駅）の先頭（idx 0）へ完全巻き戻し
    const s1OpenIdx = actions.findIndex(
      (a) => a.stopId === "s1" && a.phaseId === "arrive_open",
    );
    expect(s1OpenIdx).toBeGreaterThan(1);
    expect(
      resolvePreviousStopTransition({
        preset,
        effectiveActions: actions,
        tripStopCount: tripStops.length,
        currentActionIdx: s1OpenIdx,
        currentStopIdx: 1,
      }),
    ).toEqual({
      targetActionIdx: 0,
      shouldPlayAudio: true,
      targetStopIdx: 0,
    });

    // 停留所 2（中央公園）の案内ステップ → 停留所 1（市役所前）の先頭（announce）へ完全巻き戻し
    const s1AnnounceIdx = actions.findIndex(
      (a) => a.stopId === "s1" && a.phaseId === "announce",
    );
    const s2AnnounceIdx = actions.findIndex(
      (a) => a.stopId === "s2" && a.phaseId === "announce",
    );
    expect(
      resolvePreviousStopTransition({
        preset,
        effectiveActions: actions,
        tripStopCount: tripStops.length,
        currentActionIdx: s2AnnounceIdx,
        currentStopIdx: 2,
      }),
    ).toEqual({
      targetActionIdx: s1AnnounceIdx,
      shouldPlayAudio: true,
      targetStopIdx: 1,
    });

    // forceResetSlide=true なら同一 LCD グループでもスライド先頭リセットフラグが true になる
    const transition = resolveStepTransition({
      preset,
      effectiveActions: actions,
      tripStopCount: tripStops.length,
      currentActionIdx: s2AnnounceIdx,
      targetIdx: s1AnnounceIdx,
      activeLcdGroupNo: "1",
      forceResetSlide: true,
    });
    expect(transition.actionIdx).toBe(s1AnnounceIdx);
    expect(transition.stopIdx).toBe(1);
    expect(transition.resetSlide).toBe(true);
  });

  test("AudioPlayerService.playUrls が前の再生を停止してから頭出し再再生する", async () => {
    const origAudioCtx = (globalThis as { AudioContext?: unknown })
      .AudioContext;
    const origFetch = globalThis.fetch;
    const events: string[] = [];

    class MockSource {
      buffer: AudioBuffer | null = null;
      onended: (() => void) | null = null;
      connect(): void {}
      disconnect(): void {}
      start(offset = 0): void {
        events.push(`start:${offset}`);
      }
      stop(): void {
        events.push("stop");
      }
    }

    (globalThis as { AudioContext?: unknown }).AudioContext = class {
      state: AudioContextState = "running";
      destination = {};
      createGain() {
        return { gain: { value: 1 }, connect() {} };
      }
      createBufferSource() {
        return new MockSource();
      }
      async resume() {}
      async close() {}
      async decodeAudioData() {
        return { duration: 1 } as AudioBuffer;
      }
    };
    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    })) as unknown as typeof fetch;

    try {
      const player = new AudioPlayerService(10);
      player.playUrls(["blob:stop1"]);
      for (let i = 0; i < 6; i++) await Promise.resolve();
      // 同一停留所の音声を巻き戻して再再生すると stop → start:0 が発生する
      player.playUrls(["blob:stop1"]);
      for (let i = 0; i < 6; i++) await Promise.resolve();
      expect(events).toEqual(["start:0", "stop", "start:0"]);
    } finally {
      (globalThis as { AudioContext?: unknown }).AudioContext = origAudioCtx;
      globalThis.fetch = origFetch;
    }
  });
});

describe("ミニマップ路線上ルート案内生成とフォールバック連携", () => {
  test("現在地が路線近傍なら現在地→次停留所→終点ポリライン・距離・ハイライトレイヤーを生成する", () => {
    const preset = createThreeStopPreset(true);
    const tripStops = preset.directions.outbound.stops.map((s, idx) => ({
      name: s.name,
      masterIndex: idx,
    }));

    // 現在地は (10, 50) → 路線 [0,0]-[0,200]-[200,200] から 10m 離れており近傍扱い
    const guide = buildActiveRouteGuideGeometry({
      preset,
      direction: "outbound",
      currentPosition: { x: 10, z: 50 },
      targetStopIdx: 1,
      tripStops,
    });
    expect(guide).not.toBeNull();
    expect(guide!.source).toBe("preset-polyline");
    expect(guide!.distanceFromRouteM).toBeCloseTo(10, 1);
    expect(guide!.nextStopName).toBe("市役所前");
    expect(guide!.distanceToNextStopM).toBeCloseTo(160, 0);
    expect(guide!.totalRemainingDistanceM).toBeCloseTo(360, 0);
    expect(guide!.points.at(-1)).toEqual({ x: 200, y: 0, z: 200 });

    const preview = buildRouteMapPreview(preset, "outbound", {
      currentPosition: { x: 10, z: 50 },
      targetStopIdx: 1,
      tripStops,
    });
    expect(preview.activeGuide).not.toBeNull();
    expect(preview.guidanceText).toBe("次: 市役所前 (160m)");
    expect(preview.layers.map((l) => l.entry.id)).toEqual([
      "preview-route-line",
      "preview-active-guide",
      "preview-route-stops",
      "preview-current-pose",
    ]);

    // VrMiniMapRendererCache へ fallbackRoutePlan として渡した際も描画オプションに反映される
    const fallbackPlan = buildRoutePlanFromGuideGeometry(guide!);
    const routeGuide = new DriverRouteGuide();
    routeGuide.setCloudMapBundle(createEmptyRoadBundle());
    const snap = routeGuide.updateContext({
      presetId: "p1",
      preset,
      direction: "outbound",
      trip: {
        id: "t1",
        stops: tripStops.map((s) => ({
          ...s,
          arrival: null,
          departure: null,
          masterIndex: s.masterIndex,
        })),
      },
      currentActionIdx: 0,
      currentStopIdx: 0,
      nextSkipStopIdx: 1,
      isAtTerminalComplete: false,
      position: {
        timestampMs: 1000,
        x: 10,
        y: 0,
        z: 50,
        speedMps: 0,
        source: "osc",
        sampleCount: 1,
      },
    });
    expect(snap.activeRoute).toBeNull();

    const captured: RenderNavigationMiniMapOptions[] = [];
    const cache = new VrMiniMapRendererCache({
      renderRgbaFn: (opts) => {
        captured.push(opts);
        return {
          width: 2,
          height: 2,
          rgba: new Uint8Array(16),
          zoom: opts.viewport.zoom,
          aheadDistanceM: 120,
        };
      },
    });
    const res = cache.resolve(
      {
        routeGuide: snap,
        fallbackRoutePlan: fallbackPlan,
        position: {
          timestampMs: 1000,
          x: 10,
          y: 0,
          z: 50,
          speedMps: 0,
          source: "osc",
          sampleCount: 1,
        },
        placement: "wrist",
        showMap: true,
      },
      1000,
    );
    expect(res.kind).toBe("ready");
    expect(captured[0]?.routePlan?.points).toEqual(guide!.points);

    // 路線から 120m 以上離れた現在地では案内ポリラインを返さない
    expect(
      buildActiveRouteGuideGeometry({
        preset,
        direction: "outbound",
        currentPosition: { x: 150, z: -100 },
        targetStopIdx: 1,
        tripStops,
      }),
    ).toBeNull();
  });

  test("buildAboutChangelogReleases がバージョン別に内部コミットを除外して整形する", () => {
    const releases = buildAboutChangelogReleases([
      {
        version: "v2.0.4",
        date: "2026-12-23",
        commits: [
          { message: "Add: 扉開閉ボタンを統一" },
          { message: "Dev: テストを追加" },
        ],
      },
      {
        version: "2.0.3",
        date: "2026-12-22",
        commits: ["Fix: 地図案内を修正"],
      },
      {
        version: "v2.0.2",
        date: "2026-12-21",
        commits: [{ message: "Dev: 内部のみ" }],
      },
    ]);
    expect(releases).toEqual([
      {
        version: "v2.0.4",
        date: "2026-12-23",
        commits: [{ message: "Add: 扉開閉ボタンを統一" }],
      },
      {
        version: "v2.0.3",
        date: "2026-12-22",
        commits: [{ message: "Fix: 地図案内を修正" }],
      },
    ]);
  });

  test("buildAquarimReleaseNotes がプレフィックス別に ReleaseNoteEntry グループへ分類する", () => {
    const notes = buildAquarimReleaseNotes([
      {
        version: "2.1.1",
        date: "2026-12-30",
        commits: [
          "Add: LCD Studio を TectLayout へ移行",
          "Change: UI ライブラリを aquarim へ刷新",
          "Fix: テーマ復元時のコントラストを改善",
          "Remove: BeerCSS 依存を廃止",
          "Dev: 内部テスト整備",
        ],
      },
    ]);
    expect(notes).toEqual([
      {
        version: "v2.1.1",
        date: "2026-12-30",
        groups: [
          {
            id: "add",
            label: "新機能・追加",
            icon: "add_circle",
            tone: "primary",
            items: ["LCD Studio を TectLayout へ移行"],
          },
          {
            id: "change",
            label: "変更・改善",
            icon: "sync",
            tone: "secondary",
            items: ["UI ライブラリを aquarim へ刷新"],
          },
          {
            id: "fix",
            label: "不具合修正",
            icon: "bug_report",
            tone: "info",
            items: ["テーマ復元時のコントラストを改善"],
          },
          {
            id: "remove",
            label: "削除・廃止",
            icon: "remove",
            tone: "error",
            items: ["BeerCSS 依存を廃止"],
          },
        ],
      },
    ]);
  });

  test("registerDriverIcons 実行後に車載器・エディタ・VR 設定の主要アイコンがすべて解決できる", () => {
    registerDriverIcons();
    const requiredIcons = [
      "directions_bus",
      "door_open",
      "door_front",
      "skip_previous",
      "skip_next",
      "alt_route",
      "tv",
      "library_music",
      "record_voice_over",
      "head_mounted_device",
      "map",
      "my_location",
      "navigation",
      "mic",
      "mic_off",
      "sensors",
      "sensors_off",
      "align_horizontal_center",
      "align_vertical_center",
      "fit_page_width",
      "fit_page_height",
    ];
    for (const iconName of requiredIcons) {
      const svgPath = resolveAquarimIconPath(iconName);
      expect(svgPath).not.toBeNull();
      expect((svgPath ?? "").length).toBeGreaterThan(10);
    }
  });
});
