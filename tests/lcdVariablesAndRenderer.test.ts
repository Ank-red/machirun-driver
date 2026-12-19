/** LCD 動的変数解決・非表示条件・フレーム差分キーの単体テスト */
import { describe, expect, test } from "bun:test";
import {
  computeLcdRenderStateKey,
  createBlackLcdFrameBytes,
  isLcdElementRenderable,
  LCD_FRAME_BYTE_LEN,
} from "../src/core/lcdRenderer.ts";
import { PresetService } from "../src/core/preset.ts";
import type { BusTrip, LcdSlide, LcdTextElement } from "../src/core/types.ts";

describe("LCD 動的変数解決・hideWhenEmptyVar・イベント駆動フレーム差分キー", () => {
  const preset = PresetService.createDefault();
  preset.meta.name = "町林急行プリセット";
  preset.meta.routeName = "町林急行線";
  preset.meta.routeColor = "#e11d48";
  preset.meta.customColor = "#0284c7";
  preset.directions.outbound.label = "下り（港方面）";
  preset.directions.outbound.stops = [
    { id: "m0", name: "町林駅" },
    { id: "m1", name: "市役所前" },
    { id: "m2", name: "中央公園" },
    { id: "m3", name: "病院前" },
    { id: "m4", name: "港ターミナル" },
  ];

  // 通過便（市役所前・病院前を通過）
  const expressTrip: BusTrip = {
    id: "trip_exp",
    patternId: "weekday",
    direction: "outbound",
    tripNumber: "301",
    operationNumber: "EX-2",
    destination: "港ターミナル",
    stops: [
      { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
      {
        name: "中央公園",
        arrival: "08:10",
        departure: "08:11",
        masterIndex: 2,
      },
      {
        name: "港ターミナル",
        arrival: "08:25",
        departure: null,
        masterIndex: 4,
      },
    ],
  };

  test("全動的変数が始発・途中（通過便）・終着で仕様どおりに解決される", () => {
    const now = new Date(2026, 11, 15, 8, 9);

    // 始発停留所（stopIndex=0）: prev_stop は空文字、next_stop は中央公園、after_next_stop は港ターミナル
    const atFirst = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      pattern: preset.servicePatterns[0],
      trip: expressTrip,
      stopIndex: 0,
      masterStopIndex: 0,
      now,
    });
    expect(atFirst.route_name).toBe("町林急行線");
    expect(atFirst.route_color).toBe("#e11d48");
    expect(atFirst.custom_color).toBe("#0284c7");
    expect(atFirst.direction_name).toBe("下り（港方面）");
    expect(atFirst.pattern_name).toBe("平日");
    expect(atFirst.trip_number).toBe("301");
    expect(atFirst.operation_number).toBe("EX-2");
    expect(atFirst.destination).toBe("港ターミナル");
    expect(atFirst.stop_name).toBe("町林駅");
    expect(atFirst.prev_stop).toBe("");
    expect(atFirst.next_stop).toBe("中央公園");
    expect(atFirst.after_next_stop).toBe("港ターミナル");
    expect(atFirst.prev_master_stop).toBe("");
    expect(atFirst.next_master_stop).toBe("市役所前");
    expect(atFirst.stop_number).toBe("1");
    expect(atFirst.total_stops).toBe("3");
    expect(atFirst.arrival_time).toBe("");
    expect(atFirst.departure_time).toBe("08:00");
    expect(atFirst.current_time).toBe("08:09");

    // 途中停車（stopIndex=1 = 中央公園, masterIndex=2）:
    // 便停車基準 prev/next と 路線マスター基準 prev_master/next_master が正しく区別される
    const atMiddle = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      pattern: preset.servicePatterns[0],
      trip: expressTrip,
      stopIndex: 1,
      masterStopIndex: 2,
      now,
    });
    expect(atMiddle.stop_name).toBe("中央公園");
    expect(atMiddle.prev_stop).toBe("町林駅");
    expect(atMiddle.next_stop).toBe("港ターミナル");
    expect(atMiddle.after_next_stop).toBe("");
    expect(atMiddle.prev_master_stop).toBe("市役所前");
    expect(atMiddle.next_master_stop).toBe("病院前");
    expect(atMiddle.arrival_time).toBe("08:10");
    expect(atMiddle.departure_time).toBe("08:11");

    // 終着停車（stopIndex=2 = 港ターミナル）: next_stop が空文字
    const atLast = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      pattern: preset.servicePatterns[0],
      trip: expressTrip,
      stopIndex: 2,
      masterStopIndex: 4,
      now,
    });
    expect(atLast.prev_stop).toBe("中央公園");
    expect(atLast.next_stop).toBe("");
    expect(atLast.stop_number).toBe("3");

    expect(
      PresetService.expandLcdTemplate(
        "次は {stop_name}（{destination} ゆき）",
        atMiddle,
      ),
    ).toBe("次は 中央公園（港ターミナル ゆき）");
  });

  test("hideWhenEmptyVar により始発駅で {prev_stop} 用要素が自動非表示になり、途中駅で再表示される", () => {
    const prevArrowEl: LcdTextElement = {
      id: "prev_arrow",
      name: "前停留所矢印",
      type: "text",
      x: 10,
      y: 10,
      width: 200,
      height: 50,
      opacity: 1,
      visible: true,
      locked: false,
      template: "← {prev_stop}",
      fontSize: 28,
      fontWeight: 700,
      color: "#ffffff",
      strokeColor: "transparent",
      strokeWidth: 0,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
      hideWhenEmptyVar: "{prev_stop}",
    };

    const varsFirst = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      trip: expressTrip,
      stopIndex: 0,
      masterStopIndex: 0,
    });
    const varsSecond = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      trip: expressTrip,
      stopIndex: 1,
      masterStopIndex: 2,
    });

    expect(isLcdElementRenderable(prevArrowEl, varsFirst)).toBe(false);
    expect(isLcdElementRenderable(prevArrowEl, varsSecond)).toBe(true);
  });

  test("computeLcdRenderStateKey が未使用変数の変化を無視し、実際の描画変化時のみキーを変更する", () => {
    const slideNoClock: LcdSlide = {
      durationSec: 8,
      backgroundColor: "#000000",
      elements: [
        {
          id: "t1",
          name: "停留所名",
          type: "text",
          x: 0,
          y: 0,
          width: 800,
          height: 100,
          opacity: 1,
          visible: true,
          locked: false,
          template: "{stop_name}",
          fontSize: 64,
          fontWeight: 700,
          color: "#ffffff",
          strokeColor: "transparent",
          strokeWidth: 0,
          align: "left",
          verticalAlign: "middle",
          overflow: "shrink",
        },
      ],
    };

    const v1 = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      trip: expressTrip,
      stopIndex: 0,
      masterStopIndex: 0,
      now: new Date(2026, 11, 15, 8, 0),
    });
    const v2 = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      trip: expressTrip,
      stopIndex: 0,
      masterStopIndex: 0,
      now: new Date(2026, 11, 15, 8, 1), // current_time だけ変化
    });
    const v3 = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      trip: expressTrip,
      stopIndex: 1, // stop_name が変化
      masterStopIndex: 2,
      now: new Date(2026, 11, 15, 8, 1),
    });

    const key1 = computeLcdRenderStateKey({
      isStandby: false,
      slide: slideNoClock,
      variables: v1,
      layerSlots: {},
      activeLayerIndices: {},
      direction: "outbound",
      imageCacheRevision: 1,
    });
    const key2 = computeLcdRenderStateKey({
      isStandby: false,
      slide: slideNoClock,
      variables: v2,
      layerSlots: {},
      activeLayerIndices: {},
      direction: "outbound",
      imageCacheRevision: 1,
    });
    const key3 = computeLcdRenderStateKey({
      isStandby: false,
      slide: slideNoClock,
      variables: v3,
      layerSlots: {},
      activeLayerIndices: {},
      direction: "outbound",
      imageCacheRevision: 1,
    });
    const keyStandby = computeLcdRenderStateKey({
      isStandby: true,
      slide: slideNoClock,
      variables: v3,
      layerSlots: {},
      activeLayerIndices: {},
      direction: "outbound",
      imageCacheRevision: 1,
    });

    // {current_time} を使っていないため分が変わっても再送不要（同一キー）
    expect(key1).toBe(key2);
    // 停留所名が変われば即座に別キー
    expect(key3).not.toBe(key2);
    // 待機中は専用の黒画面キー
    expect(keyStandby).toBe("__STANDBY_BLACK__");
  });

  test("createBlackLcdFrameBytes が 1280×720 RGBA (3,686,400 bytes) の不透明黒フレームを生成する", () => {
    const black = createBlackLcdFrameBytes();
    expect(black.byteLength).toBe(LCD_FRAME_BYTE_LEN);
    expect(LCD_FRAME_BYTE_LEN).toBe(1280 * 720 * 4);
    expect(Array.from(black.slice(0, 4))).toEqual([0, 0, 0, 255]);
    expect(Array.from(black.slice(black.length - 4))).toEqual([0, 0, 0, 255]);
  });
});
