/** Svelte 5 Proxy 境界における structuredClone / DataCloneError 耐性の検証テスト */
import { describe, expect, test } from "bun:test";
import { clonePlainObject, PresetService } from "../src/core/preset.ts";
import { VrOverlayService } from "../src/core/vrOverlay.ts";

/**
 * Svelte 5 `$state` Proxy を模した再帰的 Proxy ラッパーを生成する
 * （`structuredClone()` にそのまま渡すとブラウザと同様に DataCloneError を再現できる）
 */
function createProxyTrapMock<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  return new Proxy(value as object, {
    get(target, prop, receiver) {
      const raw = Reflect.get(target, prop, receiver);
      if (typeof raw === "object" && raw !== null) {
        return createProxyTrapMock(raw);
      }
      return raw;
    },
  }) as T;
}

/**
 * 値をプレーンなスナップショットへ変換する（`$state.snapshot()` 相当）
 */
function unwrapProxySnapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("Svelte 5 Proxy 境界 structuredClone 検証", () => {
  test("生の Proxy オブジェクトを structuredClone に渡すと DataCloneError が発生する", () => {
    const preset = PresetService.createDefault();
    const proxied = createProxyTrapMock(preset);
    expect(() => structuredClone(proxied)).toThrow();
  });

  test("clonePlainObject は Proxy ラップ済みプリセットでも安全にディープコピーできる", () => {
    const preset = PresetService.createDefault();
    preset.meta.name = "Proxyテスト路線";
    const proxied = createProxyTrapMock(preset);

    const cloned = clonePlainObject(proxied);
    expect(cloned.meta.name).toBe("Proxyテスト路線");
    expect(() => structuredClone(cloned)).not.toThrow();
  });

  test("snapshot 化後のプリセットおよび VR 設定は structuredClone で確実に複製できる", () => {
    const preset = createProxyTrapMock(PresetService.createDefault());
    const vrConfig = createProxyTrapMock(VrOverlayService.defaultConfig());

    const presetCopy = structuredClone(unwrapProxySnapshot(preset));
    const vrCopy = structuredClone(unwrapProxySnapshot(vrConfig));

    expect(presetCopy.schemaVersion).toBe(2);
    expect(vrCopy.placement).toBe("wrist");
  });
});
