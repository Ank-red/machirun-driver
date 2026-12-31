/** PresetService の正規化・ソート・並び替え・範囲外整理単体テスト */
import { describe, expect, test } from "bun:test";
import {
  moveEditorAudioGroup,
  removeEditorAudioGroup,
} from "../src/core/editorAudioActions.ts";
import type { EditorAudioActionsHost } from "../src/core/editorAudioActions.ts";
import {
  DEFAULT_CUSTOM_COLOR,
  DEFAULT_ROUTE_COLOR,
  PresetService,
} from "../src/core/preset.ts";
import { TimetableService } from "../src/core/timetable.ts";
import type { ActionStep, MasterStop } from "../src/core/types.ts";

function makeStops(names: string[]): MasterStop[] {
  return names.map((name, idx) => ({ id: `stop_${idx}`, name }));
}

describe("PresetService 停留所スキップ算出ロジック", () => {
  const stopNames = ["町林駅", "市役所前", "中央公園", "港ターミナル"];

  test("標準3段階サイクル（doorOperationEnabled=true）で各停留所の先頭アクションインデックスを正確に算出できる", () => {
    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = makeStops(stopNames);
    const actions = PresetService.buildEffectiveActions(preset, "outbound");

    // 始発(#0): 到着・開扉(0), 発車・閉扉(1)
    // 途中(#1): 次停留所案内(2), 到着・開扉(3), 発車・閉扉(4)
    // 途中(#2): 次停留所案内(5), 到着・開扉(6), 発車・閉扉(7)
    // 終点(#3): 次停留所案内(8), 到着・開扉(9)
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

  test("preStartSteps / afterSteps 例外差し込みステップが含まれても指定停留所の先頭を正確に算出できる", () => {
    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = makeStops(stopNames);
    preset.directions.outbound.preStartSteps = [
      { id: "pre1", label: "始発前 業務放送" },
    ];
    preset.directions.outbound.stops[0]!.override = {
      afterSteps: [{ id: "ex0", label: "始発後 特別案内" }],
    };
    preset.directions.outbound.stops[1]!.override = {
      afterSteps: [{ id: "ex1", label: "市役所前直後 マナー放送" }],
    };

    const actions = PresetService.buildEffectiveActions(preset, "outbound");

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

    for (let s = 0; s < stopNames.length; s++) {
      const idx = PresetService.findFirstActionIndexForStop(
        preset,
        actions,
        s,
        stopNames.length - 1,
      );
      const resolved = PresetService.resolveStateUpTo(
        preset,
        idx,
        stopNames.length - 1,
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
    preset.directions.outbound.stops = makeStops(stopNames);
    const actions = PresetService.buildEffectiveActions(preset, "outbound");

    expect(
      PresetService.findNextStopIndex({
        preset,
        effectiveActions: actions,
        currentActionIdx: -1,
        currentStopIdx: 0,
        totalStops: stopNames.length,
      }),
    ).toBe(1);
    expect(
      PresetService.findNextStopIndex({
        preset,
        effectiveActions: actions,
        currentActionIdx: 0,
        currentStopIdx: 0,
        totalStops: stopNames.length,
      }),
    ).toBe(1);
    expect(
      PresetService.findNextStopIndex({
        preset,
        effectiveActions: actions,
        currentActionIdx: 3,
        currentStopIdx: 1,
        totalStops: stopNames.length,
      }),
    ).toBe(2);
    expect(
      PresetService.findNextStopIndex({
        preset,
        effectiveActions: actions,
        currentActionIdx: 6,
        currentStopIdx: 2,
        totalStops: stopNames.length,
      }),
    ).toBe(3);
    expect(
      PresetService.findNextStopIndex({
        preset,
        effectiveActions: actions,
        currentActionIdx: 8,
        currentStopIdx: 3,
        totalStops: stopNames.length,
      }),
    ).toBeNull();
    expect(
      PresetService.findNextStopIndex({
        preset,
        effectiveActions: [],
        currentActionIdx: -1,
        currentStopIdx: 0,
        totalStops: 3,
      }),
    ).toBeNull();
    expect(
      PresetService.findNextStopIndex({
        preset,
        effectiveActions: actions,
        currentActionIdx: -1,
        currentStopIdx: 0,
        totalStops: 1,
      }),
    ).toBeNull();
  });
});

describe("PresetService スキーマ正規化・自然順ソート・グループ並び替え", () => {
  test("旧プリセットの ensureMigrated で路線名・路線カラー・カスタムカラーが既定値へフォールバックする", () => {
    const legacy = PresetService.ensureMigrated({
      meta: { name: "旧循環線" },
    });

    expect(legacy.schemaVersion).toBe(2);
    expect(legacy.meta.name).toBe("旧循環線");
    expect(legacy.meta.routeName).toBe("");
    expect(legacy.meta.routeColor).toBe(DEFAULT_ROUTE_COLOR);
    expect(legacy.meta.customColor).toBe(DEFAULT_CUSTOM_COLOR);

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

  test("moveLcdGroup でグループ順序変更時に全参照番号が衝突せず自動リマップされる", () => {
    const preset = PresetService.createDefault();
    preset.lcdGroups = {
      "1": { name: "通常", loop: true, slides: [] },
      "2": { name: "到着", loop: false, slides: [] },
      "4": { name: "降車", loop: true, slides: [] },
    };
    preset.commonAudio.defaultAnnounceLcdGroupNo = 1;
    preset.commonAudio.defaultArriveLcdGroupNo = 2;
    preset.commonAudio.defaultDepartLcdGroupNo = 4;
    preset.directions.outbound.stops = [
      {
        id: "s0",
        name: "駅A",
        override: {
          phases: { announce: { lcdGroupNo: 2 } },
          afterSteps: [{ id: "ex1", label: "例外", setLcdGroupNo: 4 }],
        },
      },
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

    const remap = PresetService.moveLcdGroup(preset, "4", -1);
    expect(remap).toEqual({ "1": "1", "4": "2", "2": "3" });
    expect(preset.commonAudio.defaultAnnounceLcdGroupNo).toBe(1);
    expect(preset.commonAudio.defaultArriveLcdGroupNo).toBe(3);
    expect(preset.commonAudio.defaultDepartLcdGroupNo).toBe(2);
    expect(
      preset.directions.outbound.stops[0]!.override?.phases?.announce
        ?.lcdGroupNo,
    ).toBe(3);
    expect(
      preset.directions.outbound.stops[0]!.override?.afterSteps?.[0]
        ?.setLcdGroupNo,
    ).toBe(2);
    expect(preset.interrupts[0]?.lcdGroupNo).toBe(2);
  });

  test("moveAudioGroup で音声グループ順序変更時に group:<番号> 参照がすべて自動リマップされる", () => {
    const preset = PresetService.createDefault();
    preset.audioGroups = {
      "1": { name: "チャイム+次駅", audioIds: ["a1", "a2"] },
      "2": { name: "到着案内", audioIds: ["a3"] },
      "5": { name: "発車案内", audioIds: ["a4"] },
    };
    preset.commonAudio.arriveOpenAudioId = "group:2";
    preset.commonAudio.departCloseAudioId = "group:5";
    preset.directions.outbound.stops = [
      {
        id: "s0",
        name: "駅A",
        announceAudioId: "group:1",
        override: {
          phases: { arrive_open: { audioTargetId: "group:5" } },
          afterSteps: [{ id: "ex", label: "例外", playAudioId: "group:2" }],
        },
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

    const remap = PresetService.moveAudioGroup(preset, "1", 1);
    expect(remap).toEqual({ "2": "1", "1": "2", "5": "3" });
    expect(preset.commonAudio.arriveOpenAudioId).toBe("group:1");
    expect(preset.commonAudio.departCloseAudioId).toBe("group:3");
    expect(preset.directions.outbound.stops[0]!.announceAudioId).toBe(
      "group:2",
    );
    expect(
      preset.directions.outbound.stops[0]!.override?.phases?.arrive_open
        ?.audioTargetId,
    ).toBe("group:3");
    expect(
      preset.directions.outbound.stops[0]!.override?.afterSteps?.[0]
        ?.playAudioId,
    ).toBe("group:1");
    expect(preset.interrupts[0]?.playAudioId).toBe("group:1");
  });

  test("removeLcdGroup / removeAudioGroup で参照解除後に空の停留所フェーズ上書きが残らず、VOICEVOX 手動割当先も追従・リセットされる", () => {
    const preset = PresetService.createDefault();
    preset.lcdGroups["2"] = { name: "臨時", loop: true, slides: [] };
    preset.audioGroups = {
      "1": { name: "案内1", audioIds: ["a1"] },
      "2": { name: "案内2", audioIds: ["a2"] },
    };
    preset.directions.outbound.stops = [
      {
        id: "s0",
        name: "駅A",
        override: {
          phases: {
            announce: { lcdGroupNo: 2 },
            arrive_open: { audioTargetId: "group:1" },
            depart_close: { enabled: false, lcdGroupNo: 2 },
          },
        },
      },
    ];

    PresetService.removeLcdGroup(preset, "2");
    expect(
      preset.directions.outbound.stops[0]!.override?.phases?.announce,
    ).toBeUndefined();
    expect(
      preset.directions.outbound.stops[0]!.override?.phases?.depart_close,
    ).toEqual({ enabled: false });

    const host: EditorAudioActionsHost = {
      deps: {
        getPreset: () => preset,
        getImageBlobs: () => ({}),
        setImageBlobs() {},
        getImageUrls: () => ({}),
        setImageUrls() {},
        getAudioBlobs: () => ({}),
        setAudioBlobs() {},
        getAudioUrls: () => ({}),
        setAudioUrls() {},
      },
      commonAudioScope: "common",
      pendingGroupAudioId: { "1": "a1", "2": "a2" },
      voicevox: { manualAssignTarget: "group:1" },
      async registerAudioFile() {
        return null;
      },
    };

    moveEditorAudioGroup(host, "1", 1);
    expect(host.voicevox?.manualAssignTarget).toBe("group:2");
    expect(
      preset.directions.outbound.stops[0]!.override?.phases?.arrive_open
        ?.audioTargetId,
    ).toBe("group:2");

    removeEditorAudioGroup(host, "2");
    expect(host.pendingGroupAudioId["2"]).toBeUndefined();
    expect(host.voicevox?.manualAssignTarget).toBe("library");
    expect(preset.directions.outbound.stops[0]!.override?.phases).toEqual({
      depart_close: { enabled: false },
    });
  });

  test("resolveLayerImageHash / resolveAudioSlotTargetId が巨大インデックスでも即時完了する", () => {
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
    expect(hash).toBe("imgMax");
    expect(audio).toBe("aud42");
    expect(performance.now() - start).toBeLessThan(100);
  });

  test("parseClockMinutes と computeScheduleDiff が定刻・早着・遅延・日付またぎを正しく算出する", () => {
    expect(TimetableService.parseClockMinutes("10:32")).toBe(632);
    expect(TimetableService.parseClockMinutes(" 9:05 ")).toBe(545);
    expect(TimetableService.parseClockMinutes("10:32:45")).toBe(632);
    expect(TimetableService.parseClockMinutes("1032")).toBe(632);
    expect(TimetableService.parseClockMinutes("905")).toBe(545);
    expect(TimetableService.parseClockMinutes("25:10")).toBe(70);
    expect(TimetableService.parseClockMinutes("48:00")).toBe(0);
    expect(TimetableService.parseClockMinutes("99:59")).toBe(239);
    expect(TimetableService.parseClockMinutes("100:00")).toBeNull();
    expect(TimetableService.parseClockMinutes("")).toBeNull();
    expect(TimetableService.parseClockMinutes("--")).toBeNull();
    expect(TimetableService.parseClockMinutes("10:75")).toBeNull();

    const makeTime = (h: number, m: number) => new Date(2026, 0, 1, h, m, 0);
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 28), "10:29", "10:31"),
    ).toEqual({ label: "あと 3 分", tone: "info", diffMinutes: -3 });
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 31), null, "10:31"),
    ).toEqual({ label: "定刻", tone: "success", diffMinutes: 0 });
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 34), "10:30", "10:31"),
    ).toEqual({ label: "3 分遅れ", tone: "warning", diffMinutes: 3 });
    expect(
      TimetableService.computeScheduleDiff(makeTime(10, 40), null, "10:31"),
    ).toEqual({ label: "9 分遅れ", tone: "danger", diffMinutes: 9 });
    expect(
      TimetableService.computeScheduleDiff(makeTime(0, 2), null, "23:58"),
    ).toEqual({ label: "4 分遅れ", tone: "warning", diffMinutes: 4 });
  });
});
