import { describe, expect, test } from "bun:test";
import {
  DEFAULT_CUSTOM_COLOR,
  DEFAULT_ROUTE_COLOR,
  PresetService,
} from "../src/core/preset";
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
