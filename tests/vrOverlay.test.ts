import { describe, expect, test } from "bun:test";
import type { VrOverlayConfig } from "../src/core/types";
import { VrOverlayService } from "../src/core/vrOverlay";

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
});
