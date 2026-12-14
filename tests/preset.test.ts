import { describe, expect, test } from "bun:test";
import {
  DEFAULT_CUSTOM_COLOR,
  DEFAULT_ROUTE_COLOR,
  PresetService,
} from "../src/core/preset";
import { TimetableService } from "../src/core/timetable";
import type { ActionStep, LayerOperationValue } from "../src/core/types";

describe("PresetService 停留所スキップ算出ロジック", () => {
  const stops = ["町林駅", "市役所前", "中央公園", "港ターミナル"];

  test("標準3段階フェーズで各停留所の先頭アクションインデックスを正確に算出できる", () => {
    const preset = PresetService.createDefault();
    const actions = PresetService.buildEffectiveActions(preset, stops);

    // 始発(#0): 到着(0), 発車(1)
    // 途中(#1): 案内(2), 到着(3), 発車(4)
    // 途中(#2): 案内(5), 到着(6), 発車(7)
    // 終点(#3): 案内(8), 到着(9)
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 0)).toBe(
      0,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 1)).toBe(
      2,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 2)).toBe(
      5,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 3)).toBe(
      8,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 4)).toBe(
      -1,
    );
  });

  test("insertAfterStopIdx の例外差し込みステップが含まれても指定停留所の先頭を正確に算出できる", () => {
    const preset = PresetService.createDefault();
    preset.actions = [
      {
        stepNo: 1,
        label: "始発前 業務放送",
        insertAfterStopIdx: -1,
        playAudioSlots: [],
      },
      {
        stepNo: 2,
        label: "始発後 特別案内",
        insertAfterStopIdx: 0,
        playAudioSlots: [],
      },
      {
        stepNo: 3,
        label: "市役所前直後 マナー放送",
        insertAfterStopIdx: 1,
        playAudioSlots: [],
      },
    ];

    const actions = PresetService.buildEffectiveActions(preset, stops);

    // 0: 始発前 業務放送 (insertAfterStopIdx: -1)
    // 1: 町林駅 - 到着 (setStopIndex: 0)
    // 2: 町林駅 - 発車
    // 3: 始発後 特別案内 (insertAfterStopIdx: 0)
    // 4: 市役所前 - 次停留所案内 (setStopIndex: 1)
    // 5: 市役所前 - 到着
    // 6: 市役所前 - 発車
    // 7: 市役所前直後 マナー放送 (insertAfterStopIdx: 1)
    // 8: 中央公園 - 次停留所案内 (setStopIndex: 2)
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 0)).toBe(
      1,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 1)).toBe(
      4,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 2)).toBe(
      8,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 3)).toBe(
      11,
    );

    // resolveStateUpTo と結果が一致することを検証
    for (let s = 0; s < stops.length; s++) {
      const idx = PresetService.findFirstActionIndexForStop(
        preset,
        actions,
        s,
        stops.length - 1,
      );
      const resolved = PresetService.resolveStateUpTo(
        preset,
        idx,
        stops.length - 1,
        actions,
      );
      expect(resolved.stopIndex).toBe(s);
    }
  });

  test("レガシー形式の setStopIndex: '+1' ステップでも resolveStateUpTo 準拠で算出できる", () => {
    const preset = PresetService.createDefault();
    const legacyActions: ActionStep[] = [
      { stepNo: 1, label: "始発発車" },
      { stepNo: 2, label: "次停留所", setStopIndex: "+1" },
      { stepNo: 3, label: "到着" },
      { stepNo: 4, label: "終点へ", setStopIndex: "+1" },
    ];

    expect(
      PresetService.findFirstActionIndexForStop(preset, legacyActions, 0, 2),
    ).toBe(0);
    expect(
      PresetService.findFirstActionIndexForStop(preset, legacyActions, 1, 2),
    ).toBe(1);
    expect(
      PresetService.findFirstActionIndexForStop(preset, legacyActions, 2, 2),
    ).toBe(3);
  });

  test("findNextStopIndex が運行準備中・途中・終点で適切な次の停留所インデックスを返す", () => {
    const preset = PresetService.createDefault();
    const actions = PresetService.buildEffectiveActions(preset, stops);

    // 運行準備中 (-1) -> 次の停留所は #1 (市役所前)
    expect(
      PresetService.findNextStopIndex(preset, actions, -1, 0, stops.length),
    ).toBe(1);

    // 始発(#0)の途中 -> #1
    expect(
      PresetService.findNextStopIndex(preset, actions, 0, 0, stops.length),
    ).toBe(1);

    // 途中(#1)の途中 -> #2
    expect(
      PresetService.findNextStopIndex(preset, actions, 3, 1, stops.length),
    ).toBe(2);

    // 途中(#2)の途中 -> #3 (終点)
    expect(
      PresetService.findNextStopIndex(preset, actions, 6, 2, stops.length),
    ).toBe(3);

    // 終点(#3) -> スキップ先なし (null)
    expect(
      PresetService.findNextStopIndex(preset, actions, 8, 3, stops.length),
    ).toBeNull();

    // 空アクション・単一停留所 -> null
    expect(PresetService.findNextStopIndex(preset, [], -1, 0, 3)).toBeNull();
    expect(
      PresetService.findNextStopIndex(preset, actions, -1, 0, 1),
    ).toBeNull();
  });
});

describe("PresetService スキーマ拡張・自然順ソート・グループ並び替え", () => {
  test("旧プリセットの ensureMigrated で路線名・路線カラー・カスタムカラーが既定値へフォールバックする", () => {
    const legacy = PresetService.ensureMigrated({
      meta: { name: "旧循環線" },
    });

    expect(legacy.meta.name).toBe("旧循環線");
    expect(legacy.meta.routeName).toBe("");
    expect(legacy.meta.routeColor).toBe(DEFAULT_ROUTE_COLOR);
    expect(legacy.meta.customColor).toBe(DEFAULT_CUSTOM_COLOR);

    // 3桁HEXは6桁小文字HEXへ正規化され、不正文字列は既定値にフォールバックする
    const custom = PresetService.ensureMigrated({
      meta: {
        name: "急行",
        routeName: "町林急行線",
        routeColor: "#F60",
        customColor: "invalid-color",
      },
    });
    expect(custom.meta.routeName).toBe("町林急行線");
    expect(custom.meta.routeColor).toBe("#ff6600");
    expect(custom.meta.customColor).toBe(DEFAULT_CUSTOM_COLOR);
  });

  test("sortAssetEntries が originalName を自然順 (1, 2, 10) でソートする", () => {
    const sorted = PresetService.sortAssetEntries({
      h10: { fileName: "h10.avif", originalName: "運賃_10.png" },
      h2: { fileName: "h2.avif", originalName: "運賃_2.png" },
      h1: { fileName: "h1.avif", originalName: "運賃_1.png" },
      h20: { fileName: "h20.avif", originalName: "20_案内.png" },
      h3: { fileName: "h3.avif", originalName: "3_案内.png" },
    });

    expect(sorted.map(([, a]) => a.originalName)).toEqual([
      "3_案内.png",
      "20_案内.png",
      "運賃_1.png",
      "運賃_2.png",
      "運賃_10.png",
    ]);
  });

  test("moveLcdGroup / reorderLcdGroups でグループ順序変更時に全参照番号が衝突せず自動リマップされる", () => {
    const preset = PresetService.createDefault();
    preset.lcdGroups = {
      "1": { name: "通常", loop: true, slides: [] },
      "2": { name: "到着", loop: false, slides: [] },
      "4": { name: "降車", loop: true, slides: [] },
    };
    preset.progressionPhases = [
      {
        id: "p1",
        label: "案内",
        lcdGroupNo: 1,
        playAudioSlots: [],
        applyAtFirstStop: true,
        applyAtMiddleStops: true,
        applyAtLastStop: true,
      },
      {
        id: "p2",
        label: "到着",
        lcdGroupNo: 2,
        playAudioSlots: [],
        applyAtFirstStop: true,
        applyAtMiddleStops: true,
        applyAtLastStop: true,
      },
      {
        id: "p3",
        label: "終点",
        lcdGroupNo: 4,
        playAudioSlots: [],
        applyAtFirstStop: false,
        applyAtMiddleStops: false,
        applyAtLastStop: true,
      },
    ];
    preset.stopLcdOverrides = {
      "0": { p1: 2 },
      "2": { p2: 4, p3: 1 },
    };
    preset.actions = [
      { stepNo: 1, label: "例外1", setLcdGroupNo: 4, playAudioSlots: [] },
      { stepNo: 2, label: "例外2", setLcdGroupNo: 1, playAudioSlots: [] },
    ];
    preset.interrupts = [
      {
        id: "i1",
        label: "降車",
        shortcutKey: "Space",
        lcdGroupNo: 4,
        playAudioSlots: [],
      },
    ];

    // 先に #4 を上へ移動（[1, 2, 4] -> [1, 4, 2] -> 再採番 1:通常, 2:降車, 3:到着）
    const remap1 = PresetService.moveLcdGroup(preset, "4", -1);
    expect(remap1).toEqual({ "1": "1", "4": "2", "2": "3" });
    expect(Object.keys(preset.lcdGroups)).toEqual(["1", "2", "3"]);
    expect(preset.lcdGroups["1"]?.name).toBe("通常");
    expect(preset.lcdGroups["2"]?.name).toBe("降車");
    expect(preset.lcdGroups["3"]?.name).toBe("到着");
    expect(preset.progressionPhases.map((p) => p.lcdGroupNo)).toEqual([
      1, 3, 2,
    ]);
    expect(preset.stopLcdOverrides).toEqual({
      "0": { p1: 3 },
      "2": { p2: 2, p3: 1 },
    });
    expect(preset.actions.map((a) => a.setLcdGroupNo)).toEqual([2, 1]);
    expect(preset.interrupts[0]?.lcdGroupNo).toBe(2);

    // 続けて #1 と #2 をスワップ（双方向入替で値が潰れないこと）
    const remap2 = PresetService.moveLcdGroup(preset, "1", 1);
    expect(remap2).toEqual({ "2": "1", "1": "2", "3": "3" });
    expect(preset.lcdGroups["1"]?.name).toBe("降車");
    expect(preset.lcdGroups["2"]?.name).toBe("通常");
    expect(preset.progressionPhases.map((p) => p.lcdGroupNo)).toEqual([
      2, 3, 1,
    ]);
    expect(preset.stopLcdOverrides).toEqual({
      "0": { p1: 3 },
      "2": { p2: 1, p3: 2 },
    });
    expect(preset.actions.map((a) => a.setLcdGroupNo)).toEqual([1, 2]);
    expect(preset.interrupts[0]?.lcdGroupNo).toBe(1);

    // 範囲外移動は null を返し変更しないこと
    expect(PresetService.moveLcdGroup(preset, "1", -1)).toBeNull();
    expect(PresetService.moveLcdGroup(preset, "3", 1)).toBeNull();
  });

  test("moveAudioGroup で音声グループ順序変更時に group:<番号> 参照がすべて自動リマップされる", () => {
    const preset = PresetService.createDefault();
    preset.audioGroups = {
      "1": { name: "チャイム+次駅", audioIds: ["a1", "a2"] },
      "2": { name: "到着案内", audioIds: ["a3"] },
      "5": { name: "発車案内", audioIds: ["a4"] },
    };
    preset.audioSlots = {
      announce: {
        name: "案内",
        linkedToCsvStop: true,
        defaultItemId: "group:1",
        items: {
          "0": "group:2",
          "1": "group:5",
          "2": "direct_audio_id",
          "3": "__NONE__",
        },
      },
    };
    preset.actions = [
      { stepNo: 1, label: "例外", playAudioId: "group:5", playAudioSlots: [] },
      {
        stepNo: 2,
        label: "直接",
        playAudioId: "direct_id",
        playAudioSlots: [],
      },
    ];
    preset.interrupts = [
      {
        id: "i1",
        label: "降車",
        shortcutKey: "Space",
        playAudioId: "group:2",
        playAudioSlots: [],
      },
    ];

    // #1 を下へ移動（[1, 2, 5] -> [2, 1, 5] -> 再採番 1:到着案内, 2:チャイム+次駅, 3:発車案内）
    const remap = PresetService.moveAudioGroup(preset, "1", 1);
    expect(remap).toEqual({ "2": "1", "1": "2", "5": "3" });
    expect(Object.keys(preset.audioGroups ?? {})).toEqual(["1", "2", "3"]);
    expect(preset.audioGroups?.["1"]?.name).toBe("到着案内");
    expect(preset.audioGroups?.["2"]?.name).toBe("チャイム+次駅");
    expect(preset.audioGroups?.["3"]?.name).toBe("発車案内");
    expect(preset.audioSlots.announce.defaultItemId).toBe("group:2");
    expect(preset.audioSlots.announce.items).toEqual({
      "0": "group:1",
      "1": "group:3",
      "2": "direct_audio_id",
      "3": "__NONE__",
    });
    expect(preset.actions[0]?.playAudioId).toBe("group:3");
    expect(preset.actions[1]?.playAudioId).toBe("direct_id");
    expect(preset.interrupts[0]?.playAudioId).toBe("group:1");
  });
});

describe("PresetService Proxy安全複製・巨大インデックス耐性・データ整合性", () => {
  test("duplicateActionStep が Proxy ラップされた ActionStep を DataCloneError なしで独立複製できる", () => {
    const preset = PresetService.createDefault();
    const rawStep: ActionStep = {
      stepNo: 1,
      label: "臨時案内",
      insertAfterStopIdx: 2,
      setLcdGroupNo: 1,
      setLayers: new Proxy<Record<string, LayerOperationValue>>(
        { stop: 1, fare: "+1" },
        {},
      ),
      playAudioSlots: new Proxy(["announce"], {}),
      playAudioId: "group:1",
    };
    const proxiedStep = new Proxy(rawStep, {});
    preset.actions = [proxiedStep];

    expect(() => PresetService.duplicateActionStep(preset, 0)).not.toThrow();
    expect(preset.actions.length).toBe(2);
    expect(preset.actions[1]?.stepNo).toBe(2);
    expect(preset.actions[1]?.label).toBe("臨時案内");
    expect(preset.actions[1]?.playAudioSlots).toEqual(["announce"]);
    expect(preset.actions[1]?.setLayers).toEqual({ stop: 1, fare: "+1" });

    // 複製先を変更しても複製元へ影響しないこと
    preset.actions[1]?.playAudioSlots?.push("arrive");
    expect(preset.actions[0]?.playAudioSlots).toEqual(["announce"]);
  });

  test("resolveLayerImageHash / resolveAudioSlotTargetId が巨大 activeIdx (1_000_000_000) でも即時完了する", () => {
    const start = performance.now();
    const hash = PresetService.resolveLayerImageHash(
      {
        name: "停留所名",
        linkedToCsvStop: true,
        defaultItemId: "def_img",
        items: { "0": "img0", "5": "img5", "999999999": "imgMax" },
      },
      1_000_000_000,
    );
    const audio = PresetService.resolveAudioSlotTargetId(
      {
        name: "案内",
        linkedToCsvStop: true,
        inheritPrevious: true,
        defaultItemId: "def_aud",
        items: { "0": "aud0", "42": "aud42" },
      },
      1_000_000_000,
    );
    const elapsedMs = performance.now() - start;

    expect(hash).toBe("imgMax");
    expect(audio).toBe("aud42");
    expect(elapsedMs).toBeLessThan(100);

    // 継承途中で __NONE__ が直近なら無音になること
    const muted = PresetService.resolveAudioSlotTargetId(
      {
        name: "案内",
        linkedToCsvStop: true,
        inheritPrevious: true,
        defaultItemId: "def_aud",
        items: { "0": "aud0", "10": "__NONE__" },
      },
      1_000_000_000,
    );
    expect(muted).toBe("");
  });

  test("removeLayerSlot が visibleLayers に加えて layerOverrides と actions.setLayers の孤立キーも削除する", () => {
    const preset = PresetService.createDefault();
    preset.layerSlots.custom = { name: "臨時", items: { "0": "img1" } };
    preset.lcdGroups["1"] = {
      name: "通常",
      loop: true,
      slides: [
        {
          baseImageId: "",
          durationSec: 8,
          visibleLayers: ["stop", "custom", "fare"],
          layerOverrides: { custom: 3, fare: 1 },
        },
      ],
    };
    preset.actions = [
      {
        stepNo: 1,
        label: "例外",
        setLayers: { custom: 2, stop: 0 },
        playAudioSlots: [],
      },
    ];

    PresetService.removeLayerSlot(preset, "custom");

    expect(preset.layerSlots.custom).toBeUndefined();
    expect(preset.lcdGroups["1"].slides[0].visibleLayers).toEqual([
      "stop",
      "fare",
    ]);
    expect(preset.lcdGroups["1"].slides[0].layerOverrides).toEqual({ fare: 1 });
    expect(preset.actions[0].setLayers).toEqual({ stop: 0 });
  });

  test("normalizeSlideDurationSec と ensureMigrated が空欄・null・NaN を安全な秒数へ正規化する", () => {
    expect(PresetService.normalizeSlideDurationSec(null)).toBe(8);
    expect(PresetService.normalizeSlideDurationSec(undefined)).toBe(8);
    expect(PresetService.normalizeSlideDurationSec("")).toBe(8);
    expect(PresetService.normalizeSlideDurationSec(Number.NaN)).toBe(8);
    expect(PresetService.normalizeSlideDurationSec(0)).toBe(1);
    expect(PresetService.normalizeSlideDurationSec(999)).toBe(300);
    expect(PresetService.normalizeSlideDurationSec(12.6)).toBe(13);

    const migrated = PresetService.ensureMigrated({
      lcdGroups: {
        "1": {
          name: "テスト",
          loop: true,
          slides: [
            {
              baseImageId: "",
              durationSec: null as unknown as number,
              visibleLayers: [],
            },
          ],
        },
      },
    });
    expect(migrated.lcdGroups["1"].slides[0].durationSec).toBe(8);
  });
});

describe("区間便・通過便の停留所インデックス整合性と OptDia 通過記号処理", () => {
  const sampleCsv = [
    "列車番号,,101,102,103",
    "運転日,,毎日,毎日,毎日",
    "運用番号,,A1,A2,A3",
    "行き先,,港ターミナル,港ターミナル,中央公園",
    "町林駅,発,08:00,09:00,",
    "市役所前,着,08:05,レ,10:00",
    "市役所前,発,08:06,レ,10:01",
    "中央公園,着,08:12,09:10,10:08",
    "中央公園,発,08:13,09:11,||",
    "病院前,着,08:18,‥,",
    "病院前,発,08:19,‥,",
    "港ターミナル,着,08:25,09:20,",
  ].join("\n");

  test("parseOptDiaCsv が通過記号（レ・||・‥ 等）を非停車扱いとし各停車へ正しい masterIndex を付与する", () => {
    const masterStops = TimetableService.extractMasterStops(sampleCsv);
    expect(masterStops).toEqual([
      "町林駅",
      "市役所前",
      "中央公園",
      "病院前",
      "港ターミナル",
    ]);

    const trips = TimetableService.parseOptDiaCsv(sampleCsv);
    expect(trips.length).toBe(3);

    // 101便: 各駅停車
    expect(trips[0].stops.map((s) => [s.name, s.masterIndex])).toEqual([
      ["町林駅", 0],
      ["市役所前", 1],
      ["中央公園", 2],
      ["病院前", 3],
      ["港ターミナル", 4],
    ]);

    // 102便: 通過便（市役所前=レ、病院前=‥ を除外）
    expect(trips[1].stops.map((s) => [s.name, s.masterIndex])).toEqual([
      ["町林駅", 0],
      ["中央公園", 2],
      ["港ターミナル", 4],
    ]);

    // 103便: 区間便（市役所前始発、中央公園は着時刻あり・発=||で終着扱い）
    expect(trips[2].stops).toEqual([
      {
        name: "市役所前",
        arrival: "10:00",
        departure: "10:01",
        masterIndex: 1,
      },
      { name: "中央公園", arrival: "10:08", departure: null, masterIndex: 2 },
    ]);
  });

  test("通過便・区間便で setStopIndex は便内インデックス、setLayers・stopLcdOverrides・masterStopIndex・音声解決はマスター基準になる", () => {
    const masterStops = TimetableService.extractMasterStops(sampleCsv);
    const trips = TimetableService.parseOptDiaCsv(sampleCsv);
    const expressTrip = trips[1]; // 102便: 町林駅(0) -> 中央公園(2) -> 港ターミナル(4)
    const shortTurnTrip = trips[2]; // 103便: 市役所前(1) -> 中央公園(2)

    const preset = PresetService.createDefault();
    preset.lcdGroups["2"] = { name: "特別表示", loop: true, slides: [] };
    preset.stopLcdOverrides = {
      "2": { phase_announce: 2 },
    };
    preset.actions = [
      {
        stepNo: 1,
        label: "通過駅の例外（差し込まれない）",
        insertAfterStopIdx: 1,
        playAudioSlots: [],
      },
      {
        stepNo: 2,
        label: "中央公園直後の例外",
        insertAfterStopIdx: 2,
        playAudioSlots: [],
      },
    ];

    // 通過便 (102便)
    const expressActions = PresetService.buildEffectiveActions(
      preset,
      masterStops,
      expressTrip.stops,
    );
    expect(
      expressActions.some((s) => s.label === "通過駅の例外（差し込まれない）"),
    ).toBe(false);
    expect(expressActions.some((s) => s.label === "中央公園直後の例外")).toBe(
      true,
    );

    // 便内停留所 #1 = 中央公園 (masterIndex = 2) へスキップ可能
    const skipStopIdx = PresetService.findNextStopIndex(
      preset,
      expressActions,
      0,
      0,
      expressTrip.stops.length,
    );
    expect(skipStopIdx).toBe(1);
    const jumpActionIdx = PresetService.findFirstActionIndexForStop(
      preset,
      expressActions,
      1,
      expressTrip.stops.length - 1,
    );
    expect(jumpActionIdx).toBeGreaterThan(0);

    const resolvedExpress = PresetService.resolveStateUpTo(
      preset,
      jumpActionIdx,
      expressTrip.stops.length - 1,
      expressActions,
    );
    expect(resolvedExpress.stopIndex).toBe(1);
    expect(resolvedExpress.masterStopIndex).toBe(2);
    expect(resolvedExpress.layerIndices.stop).toBe(2);
    expect(resolvedExpress.layerIndices.fare).toBe(2);
    expect(resolvedExpress.lcdGroupNo).toBe("2");

    // 区間便 (103便): 始発は市役所前(masterIndex=1)、終点は中央公園(masterIndex=2)
    const shortActions = PresetService.buildEffectiveActions(
      preset,
      masterStops,
      shortTurnTrip.stops,
    );
    // 始発(#0=市役所前)は 3段階テンプレートなので到着・発車の2ステップ
    const resolvedShortStart = PresetService.resolveStateUpTo(
      preset,
      0,
      shortTurnTrip.stops.length - 1,
      shortActions,
    );
    expect(resolvedShortStart.stopIndex).toBe(0);
    expect(resolvedShortStart.masterStopIndex).toBe(1);
    expect(resolvedShortStart.layerIndices.stop).toBe(1);
    expect(shortActions[0]?.label).toBe("市役所前 - 到着 (ドア開)");

    // 終点(#1=中央公園)の案内ステップで stopLcdOverrides["2"] が適用される
    const shortLastIdx = PresetService.findFirstActionIndexForStop(
      preset,
      shortActions,
      1,
      shortTurnTrip.stops.length - 1,
    );
    const resolvedShortLast = PresetService.resolveStateUpTo(
      preset,
      shortLastIdx,
      shortTurnTrip.stops.length - 1,
      shortActions,
    );
    expect(resolvedShortLast.stopIndex).toBe(1);
    expect(resolvedShortLast.masterStopIndex).toBe(2);
    expect(resolvedShortLast.lcdGroupNo).toBe("2");
  });

  test("hasExplicitMuteTarget が __NONE__ 無音化指定を正確に判別し、LCD切替のみと区別できる", () => {
    const preset = PresetService.createDefault();
    preset.audioSlots.announce = {
      name: "案内",
      linkedToCsvStop: true,
      inheritPrevious: true,
      defaultItemId: "a_def",
      items: {
        "0": "a0",
        "1": "__NONE__",
      },
    };
    preset.audioSlots.bgm = {
      name: "BGM",
      linkedToCsvStop: false,
      defaultItemId: "__NONE__",
      items: {},
    };

    // 直接指定 __NONE__
    expect(PresetService.hasExplicitMuteTarget(preset, 0, [], "__NONE__")).toBe(
      true,
    );
    // 音声スロット・直接指定とも空（LCD切替のみ）
    expect(PresetService.hasExplicitMuteTarget(preset, 0, [], undefined)).toBe(
      false,
    );
    // 停留所 #0 は a0 が鳴るため無音化ではない
    expect(PresetService.hasExplicitMuteTarget(preset, 0, ["announce"])).toBe(
      false,
    );
    // 停留所 #1 は __NONE__、停留所 #2 も inheritPrevious で __NONE__ 継承
    expect(PresetService.hasExplicitMuteTarget(preset, 1, ["announce"])).toBe(
      true,
    );
    expect(PresetService.hasExplicitMuteTarget(preset, 2, ["announce"])).toBe(
      true,
    );
    // 非連動スロットの defaultItemId === __NONE__
    expect(PresetService.hasExplicitMuteTarget(preset, 0, ["bgm"])).toBe(true);
  });

  test("cleanupOutOfRangeStopData が停留所減少時の範囲外データ・幽霊例外ステップのみを削除し非連動・始発前例外を保護する", () => {
    const preset = PresetService.createDefault();
    preset.layerSlots.stop.items = {
      "0": "i0",
      "1": "i1",
      "3": "i3",
      "5": "i5",
    };
    preset.layerSlots.manual = {
      name: "行先表示",
      linkedToCsvStop: false,
      items: { "0": "m0", "9": "m9" },
    };
    preset.audioSlots.announce.items = { "0": "a0", "2": "a2", "4": "a4" };
    preset.audioSlots.bgm = {
      name: "BGM",
      linkedToCsvStop: false,
      items: { "8": "b8" },
    };
    preset.stopLcdOverrides = {
      "0": { phase_announce: 1 },
      "2": { phase_announce: 1 },
      "3": { phase_announce: 1 },
    };
    preset.actions = [
      {
        stepNo: 1,
        label: "始発前",
        insertAfterStopIdx: -1,
        playAudioSlots: [],
      },
      {
        stepNo: 2,
        label: "停留所#1直後",
        insertAfterStopIdx: 1,
        playAudioSlots: [],
      },
      { stepNo: 3, label: "幽霊#2", insertAfterStopIdx: 2, playAudioSlots: [] },
      { stepNo: 4, label: "幽霊#5", insertAfterStopIdx: 5, playAudioSlots: [] },
    ];

    // CSV 未読込 (0件) では保護のため 0 件
    expect(PresetService.countOutOfRangeStopData(preset, 0).totalCount).toBe(0);

    // 停留所数が 2 件（有効インデックス 0, 1）へ減少した場合
    const count = PresetService.countOutOfRangeStopData(preset, 2);
    expect(count).toEqual({
      layerItemCount: 2,
      audioItemCount: 2,
      lcdOverrideCount: 2,
      ghostActionCount: 2,
      totalCount: 8,
    });

    const removed = PresetService.cleanupOutOfRangeStopData(preset, 2);
    expect(removed.totalCount).toBe(8);
    expect(preset.layerSlots.stop.items).toEqual({ "0": "i0", "1": "i1" });
    // 非連動レイヤー・非連動音声は削除されないこと
    expect(preset.layerSlots.manual.items).toEqual({ "0": "m0", "9": "m9" });
    expect(preset.audioSlots.bgm.items).toEqual({ "8": "b8" });
    expect(preset.audioSlots.announce.items).toEqual({ "0": "a0" });
    expect(preset.stopLcdOverrides).toEqual({ "0": { phase_announce: 1 } });
    expect(preset.actions.map((a) => [a.stepNo, a.label])).toEqual([
      [1, "始発前"],
      [2, "停留所#1直後"],
    ]);
  });

  test("parseClockMinutes と computeScheduleDiff が定刻・早着・遅延・日付またぎを正しく算出する", () => {
    expect(TimetableService.parseClockMinutes("10:32")).toBe(632);
    expect(TimetableService.parseClockMinutes(" 9:05 ")).toBe(545);
    expect(TimetableService.parseClockMinutes("10:32:45")).toBe(632);
    expect(TimetableService.parseClockMinutes("1032")).toBe(632);
    expect(TimetableService.parseClockMinutes("905")).toBe(545);
    expect(TimetableService.parseClockMinutes("25:10")).toBe(70);
    expect(TimetableService.parseClockMinutes("")).toBeNull();
    expect(TimetableService.parseClockMinutes("--")).toBeNull();
    expect(TimetableService.parseClockMinutes("10:75")).toBeNull();

    const makeTime = (h: number, m: number) => new Date(2026, 0, 1, h, m, 0);

    // 早着
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 28), "10:29", "10:31"),
    ).toEqual({ label: "あと 3 分", tone: "info", diffMinutes: -3 });

    // 定刻
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 31), null, "10:31"),
    ).toEqual({ label: "定刻", tone: "success", diffMinutes: 0 });

    // 1〜4 分遅れ (warning)
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 34), "10:30", "10:31"),
    ).toEqual({ label: "3 分遅れ", tone: "warning", diffMinutes: 3 });

    // 5 分以上遅れ (danger)
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 40), null, "10:31"),
    ).toEqual({ label: "9 分遅れ", tone: "danger", diffMinutes: 9 });

    // 日付またぎ（23:58 予定に対して 00:02）
    expect(
      TimetableService.computeScheduleDiff(makeTime(0, 2), null, "23:58"),
    ).toEqual({ label: "4 分遅れ", tone: "warning", diffMinutes: 4 });

    // 発車時刻が無い終点は到着時刻を使用
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 55), "11:00", null),
    ).toEqual({ label: "あと 5 分", tone: "info", diffMinutes: -5 });

    // 予定時刻なし
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 31), null, null),
    ).toEqual({ label: "--", tone: "neutral", diffMinutes: null });
  });
});
