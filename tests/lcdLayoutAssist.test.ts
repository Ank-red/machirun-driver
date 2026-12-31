/** LCD Studio のマージン整列・視覚スマートスナップ・安全な計算式入力の単体テスト */
import { describe, expect, test } from "bun:test";
import {
  computeAlignedElementBounds,
  computeSnappedBounds,
  evaluateLayoutExpression,
  isCompoundLayoutExpression,
} from "../src/core/lcdLayoutAssist.ts";
import type { LcdElement } from "../src/core/types.ts";

function makeRectElement(
  id: string,
  name: string,
  bounds: { x: number; y: number; width: number; height: number },
  visible: boolean = true,
): LcdElement {
  return {
    id,
    name,
    type: "shape",
    shapeKind: "rect",
    visible,
    locked: false,
    opacity: 1,
    borderRadius: 0,
    fillColor: "#ffffff",
    strokeColor: "#000000",
    strokeWidth: 0,
    ...bounds,
  };
}

describe("LCD 座標・サイズ計算式評価 (evaluateLayoutExpression)", () => {
  test("四則演算・括弧・全角記号・% 比率・要素変数・マージン変数を安全に評価する", () => {
    const ctx = {
      percentBase: 1280,
      rect: { x: 100, y: 80, width: 300, height: 120 },
      margins: { top: 24, right: 32, bottom: 24, left: 40 },
    };

    expect(evaluateLayoutExpression("1280 - w - mr", ctx)).toBe(948);
    expect(evaluateLayoutExpression("(W - w) / 2", ctx)).toBe(490);
    expect(evaluateLayoutExpression("50%", ctx)).toBe(640);
    expect(evaluateLayoutExpression("50% - w / 2", ctx)).toBe(490);
    expect(
      evaluateLayoutExpression("（１２８０－３００）÷２＋ｍｌ", {
        ...ctx,
        margins: { ...ctx.margins, left: 10 },
      }),
    ).toBeNull(); // 全角英字変数は許可せず半角変数のみ許可
    expect(evaluateLayoutExpression("（１２８０－３００）÷２＋10", ctx)).toBe(
      500,
    );
    expect(
      evaluateLayoutExpression("H - h - mb", { ...ctx, percentBase: 720 }),
    ).toBe(576);
  });

  test("ゼロ除算・不正トークン・空文字を null として安全に拒否する", () => {
    expect(evaluateLayoutExpression("")).toBeNull();
    expect(evaluateLayoutExpression("100 / 0")).toBeNull();
    expect(evaluateLayoutExpression("100 % 0")).toBeNull();
    expect(evaluateLayoutExpression("alert(1)")).toBeNull();
    expect(evaluateLayoutExpression("(10 + 20")).toBeNull();
    expect(isCompoundLayoutExpression("320")).toBe(false);
    expect(isCompoundLayoutExpression("W / 2")).toBe(true);
    expect(isCompoundLayoutExpression("50%")).toBe(true);
  });
});

describe("画面端マージン基準の要素整列 (computeAlignedElementBounds)", () => {
  test("上下左右の個別マージンを基準に左・中央・右・上・下・幅合わせ・高さ合わせを計算する", () => {
    const rect = { x: 120, y: 90, width: 200, height: 100 };
    const margins = { top: 20, right: 60, bottom: 40, left: 30 };

    expect(computeAlignedElementBounds(rect, "left", margins).x).toBe(30);
    expect(computeAlignedElementBounds(rect, "right", margins).x).toBe(
      1280 - 60 - 200,
    );
    // 左右有効領域 30..1220 の中心 = 625 -> x = 625 - 100 = 525
    expect(computeAlignedElementBounds(rect, "center-x", margins).x).toBe(525);

    expect(computeAlignedElementBounds(rect, "top", margins).y).toBe(20);
    expect(computeAlignedElementBounds(rect, "bottom", margins).y).toBe(
      720 - 40 - 100,
    );
    // 上下有効領域 20..680 の中心 = 350 -> y = 350 - 50 = 300
    expect(computeAlignedElementBounds(rect, "center-y", margins).y).toBe(300);

    expect(computeAlignedElementBounds(rect, "fit-width", margins)).toEqual({
      x: 30,
      y: 90,
      width: 1190,
      height: 100,
    });
    expect(computeAlignedElementBounds(rect, "fit-height", margins)).toEqual({
      x: 120,
      y: 20,
      width: 200,
      height: 660,
    });

    // 線分 (isLine: true) の完全水平線 (height=0) / 完全垂直線 (width=0) が整列時に斜め線へ膨張しない
    expect(
      computeAlignedElementBounds(
        { x: 100, y: 192, width: 400, height: 0 },
        "fit-width",
        margins,
        { isLine: true },
      ),
    ).toEqual({ x: 30, y: 192, width: 1190, height: 0 });
    expect(
      computeAlignedElementBounds(
        { x: 640, y: 100, width: 0, height: 300 },
        "fit-height",
        margins,
        { isLine: true },
      ),
    ).toEqual({ x: 640, y: 20, width: 0, height: 660 });
  });
});

describe("他要素の中心・角・端マージンへのスマートスナップ (computeSnappedBounds)", () => {
  const margins = { top: 24, right: 24, bottom: 24, left: 24 };
  const target = makeRectElement("el_target", "行き先ヘッダー", {
    x: 200,
    y: 100,
    width: 400,
    height: 80,
  });
  const hiddenEl = makeRectElement(
    "el_hidden",
    "非表示要素",
    { x: 500, y: 500, width: 100, height: 100 },
    false,
  );
  const moving = makeRectElement("el_move", "移動中テキスト", {
    x: 0,
    y: 0,
    width: 100,
    height: 40,
  });

  test("移動時に他要素の中心同士および角（右端＋下端）へ同時スナップし視覚ガイド線を返す", () => {
    // target 中心は (400, 140)。moving (100x40) の中心が (396, 143) になる位置 (346, 123) へ移動
    const centerSnap = computeSnappedBounds({
      mode: "move",
      rawRect: { x: 346, y: 123, width: 100, height: 40 },
      elementId: "el_move",
      elements: [target, hiddenEl, moving],
      margins,
      snapEnabled: true,
    });
    expect(centerSnap.rect).toEqual({
      x: 350,
      y: 120,
      width: 100,
      height: 40,
    });
    expect(centerSnap.guides).toHaveLength(2);
    expect(centerSnap.guides[0]?.kind).toBe("element");
    expect(centerSnap.guides[0]?.position).toBe(400);
    expect(centerSnap.guides[1]?.position).toBe(140);

    // 端マージン (24, 24) 付近への吸着
    const marginSnap = computeSnappedBounds({
      mode: "move",
      rawRect: { x: 27, y: 20, width: 100, height: 40 },
      elementId: "el_move",
      elements: [target, moving],
      margins,
      snapEnabled: true,
    });
    expect(marginSnap.rect.x).toBe(24);
    expect(marginSnap.rect.y).toBe(24);
    expect(marginSnap.guides.every((g) => g.kind === "margin")).toBe(true);
  });

  test("リサイズ時に対象辺が他要素の端やマージン線へ吸着し、snapEnabled=false 時は吸着しない", () => {
    // 右下ハンドル (se) で右端 596 (target右端600まで差4px)、下端 693 (下マージン696まで差3px)
    const resized = computeSnappedBounds({
      mode: "se",
      rawRect: { x: 200, y: 500, width: 396, height: 193 },
      elementId: "el_move",
      elements: [target, moving],
      margins,
      snapEnabled: true,
    });
    expect(resized.rect).toEqual({
      x: 200,
      y: 500,
      width: 400,
      height: 196,
    });

    // Alt 押下相当 (snapEnabled: false) では生座標のまま丸められる
    const unsnapped = computeSnappedBounds({
      mode: "move",
      rawRect: { x: 27, y: 20, width: 100, height: 40 },
      elementId: "el_move",
      elements: [target, moving],
      margins,
      snapEnabled: false,
    });
    expect(unsnapped.rect.x).toBe(27);
    expect(unsnapped.rect.y).toBe(20);
    expect(unsnapped.guides).toHaveLength(0);
  });

  test("線分 (line) の水平線 (height=0) をスナップ OFF で移動またはリサイズしても斜め線に変形しない", () => {
    const hLine: LcdElement = {
      id: "el_hline",
      name: "区切り線",
      type: "shape",
      shapeKind: "line",
      x: 48,
      y: 192,
      width: 1184,
      height: 0,
      opacity: 1,
      visible: true,
      locked: false,
      fillColor: "#ffffff",
      strokeColor: "#ffffff",
      strokeWidth: 4,
    };

    const movedUnsnapped = computeSnappedBounds({
      mode: "move",
      rawRect: { x: 60, y: 210, width: 1184, height: 0 },
      elementId: "el_hline",
      elements: [target, hLine],
      margins,
      snapEnabled: false,
    });
    expect(movedUnsnapped.rect).toEqual({
      x: 60,
      y: 210,
      width: 1184,
      height: 0,
    });

    const resizedHorizontal = computeSnappedBounds({
      mode: "s",
      rawRect: { x: 48, y: 192, width: 1184, height: 0 },
      elementId: "el_hline",
      elements: [target, hLine],
      margins,
      snapEnabled: true,
    });
    expect(resizedHorizontal.rect.height).toBe(0);
    expect(resizedHorizontal.rect.width).toBe(1184);
  });
});
