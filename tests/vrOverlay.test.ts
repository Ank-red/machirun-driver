/** VrOverlayService 設定正規化および永続化の単体テスト */
import { describe, expect, test } from "bun:test";
import { clampFiniteNumber } from "../src/core/platform.ts";
import type { VrOverlayConfig } from "../src/core/typesRuntime.ts";
import { VrOverlayService } from "../src/core/vrOverlay.ts";

describe("VrOverlayService.normalizeConfig", () => {
  test("置き場所の指定が無い旧設定は手首・視界固定は既定値で補完する", () => {
    const legacy = VrOverlayService.defaultConfig() as Partial<VrOverlayConfig>;
    delete legacy.placement;
    delete legacy.headLocked;
    const config = VrOverlayService.normalizeConfig(legacy);
    expect(config.placement).toBe("wrist");
    expect(config.headLocked).toEqual(VrOverlayService.defaultHeadLocked());
  });

  test("視界固定の設定を保持し、範囲外や不正な値を補正する", () => {
    const config = VrOverlayService.normalizeConfig({
      placement: "headLocked",
      headLocked: {
        side: "left",
        infoPosition: "oppositeSide",
        horizontalAngleDeg: 120,
        verticalAngleDeg: -80,
        distanceM: Number.NaN,
        buttonsWidthM: 0.3,
        infoWidthM: 0.01,
        idleAlpha: 0.6,
        infoAlpha: 2,
        pointerHand: "both" as never,
        rayMaxDistanceM: 1.5,
      },
    });
    const d = VrOverlayService.defaultHeadLocked();
    expect(config.placement).toBe("headLocked");
    expect(config.headLocked).toEqual({
      side: "left",
      infoPosition: "oppositeSide",
      horizontalAngleDeg: 60,
      verticalAngleDeg: -45,
      distanceM: d.distanceM,
      buttonsWidthM: 0.3,
      infoWidthM: 0.05,
      idleAlpha: 0.6,
      infoAlpha: 1,
      pointerHand: d.pointerHand,
      rayMaxDistanceM: 1.5,
    });
  });

  test("未知の置き場所は手首として扱う", () => {
    const config = VrOverlayService.normalizeConfig({
      placement: "palm" as never,
    });
    expect(config.placement).toBe("wrist");
  });

  test("normalizeHeadLocked が空欄・null 入力時に最小値へ潰さずフォールバック設定を維持する", () => {
    const prev = {
      ...VrOverlayService.defaultHeadLocked(),
      distanceM: 1.4,
      buttonsWidthM: 0.35,
      idleAlpha: 0.7,
    };
    const normalized = VrOverlayService.normalizeHeadLocked(
      {
        ...prev,
        distanceM: null as unknown as number,
        buttonsWidthM: "" as unknown as number,
        idleAlpha: undefined,
      },
      prev,
    );
    expect(normalized.distanceM).toBe(1.4);
    expect(normalized.buttonsWidthM).toBe(0.35);
    expect(normalized.idleAlpha).toBe(0.7);
  });

  test("clampFiniteNumber は空欄・null・undefined・boolean を 0 へ潰さず直前の有効値を返す", () => {
    expect(clampFiniteNumber(null, 0.2, 1.0, 0.94)).toBe(0.94);
    expect(clampFiniteNumber("", 0.08, 0.35, 0.145)).toBe(0.145);
    expect(clampFiniteNumber(undefined, 0.05, 3.0, 0.6)).toBe(0.6);
    expect(clampFiniteNumber(false, 0.2, 1.0, 0.8)).toBe(0.8);
    expect(clampFiniteNumber(0, 0.2, 1.0, 0.94)).toBe(0.2);
    expect(clampFiniteNumber(0.5, 0.2, 1.0, 0.94)).toBe(0.5);
  });

  test("showMap 未指定の旧設定は true で補完し、明示的な false を保持する", () => {
    const legacy = VrOverlayService.defaultConfig() as Partial<VrOverlayConfig>;
    delete legacy.showMap;
    expect(VrOverlayService.normalizeConfig(legacy).showMap).toBe(true);
    expect(VrOverlayService.normalizeConfig({ showMap: false }).showMap).toBe(
      false,
    );
    expect(VrOverlayService.normalizeConfig({ showMap: true }).showMap).toBe(
      true,
    );
  });

  test("旧保存データに含まれるホスト専用パス項目を正規化時に除去する", () => {
    const rawWithPaths = {
      ...VrOverlayService.defaultConfig(),
      openvrDllPath: "C:/evil/openvr_api.dll",
      diagnosticsLogPath: "C:/evil/diag.log",
      fontPath: "C:/evil/font.ttf",
      peerDir: "C:/evil/peers",
    } as Record<string, unknown>;
    const config = VrOverlayService.normalizeConfig(rawWithPaths);
    expect("openvrDllPath" in config).toBe(false);
    expect("diagnosticsLogPath" in config).toBe(false);
    expect("fontPath" in config).toBe(false);
    expect("peerDir" in config).toBe(false);
  });

  test("loadEnabled は初回未設定時に false を返し、保存済み設定のみ復元する", () => {
    const storage = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
      },
    });
    try {
      expect(VrOverlayService.loadEnabled()).toBe(false);
      VrOverlayService.saveEnabled(true);
      expect(VrOverlayService.loadEnabled()).toBe(true);
      VrOverlayService.saveEnabled(false);
      expect(VrOverlayService.loadEnabled()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });
});
