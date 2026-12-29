/** 営業日パターン選択・連続次便検索・方向別音声出し分けの単体テスト */
import { describe, expect, test } from "bun:test";
import { resolveDriverResetState } from "../src/core/driverStepEngine.ts";
import { buildDirectionOptions } from "../src/core/driverViewModels.ts";
import {
  hasRegisteredDirectionData,
  resolveRegisteredDirections,
  resolveSingleRegisteredDirection,
} from "../src/core/editorRouteModel.ts";
import { PresetService } from "../src/core/preset.ts";
import { TimetableService } from "../src/core/timetable.ts";
import type { BusTrip, ServicePattern } from "../src/core/types.ts";

describe("営業日パターン自動選択と連続次便（折り返し運用）検索", () => {
  test("resolveAutoServicePatternId は午前4時未満を前日営業日として扱う", () => {
    const patterns: ServicePattern[] = [
      { id: "wk", name: "平日", autoMatchDays: [1, 2, 3, 4, 5] },
      { id: "hd", name: "土休日", autoMatchDays: [0, 6] },
      { id: "sp", name: "臨時", autoMatchDays: [] },
    ];

    expect(
      TimetableService.resolveAutoServicePatternId(
        patterns,
        new Date(2026, 11, 19, 2, 30),
      ),
    ).toBe("wk");
    expect(
      TimetableService.resolveAutoServicePatternId(
        patterns,
        new Date(2026, 11, 19, 5, 0),
      ),
    ).toBe("hd");
    expect(
      TimetableService.resolveAutoServicePatternId(
        patterns,
        new Date(2026, 11, 21, 1, 0),
      ),
    ).toBe("hd");
  });

  test("findNextContinuousTrip が nextTripNumber 明示指定・同一運用番号・逆方向折り返し・深夜またぎを正確に検索する", () => {
    const trips: BusTrip[] = [
      {
        id: "t1",
        patternId: "wk",
        direction: "outbound",
        tripNumber: "101",
        operationNumber: "OP-1",
        destination: "港",
        nextTripNumber: "102",
        stops: [
          { name: "駅", arrival: null, departure: "08:00", masterIndex: 0 },
          { name: "港", arrival: "08:30", departure: null, masterIndex: 1 },
        ],
      },
      {
        id: "t2",
        patternId: "wk",
        direction: "inbound",
        tripNumber: "102",
        operationNumber: "OP-1",
        destination: "駅",
        stops: [
          { name: "港", arrival: null, departure: "08:40", masterIndex: 0 },
          { name: "駅", arrival: "09:10", departure: null, masterIndex: 1 },
        ],
      },
      {
        id: "t3",
        patternId: "wk",
        direction: "outbound",
        tripNumber: "103",
        operationNumber: "OP-1",
        destination: "港",
        stops: [
          { name: "駅", arrival: null, departure: "09:20", masterIndex: 0 },
          { name: "港", arrival: "09:50", departure: null, masterIndex: 1 },
        ],
      },
      {
        id: "t4",
        patternId: "wk",
        direction: "outbound",
        tripNumber: "105",
        operationNumber: "OP-1",
        destination: "港",
        stops: [
          { name: "駅", arrival: null, departure: "23:40", masterIndex: 0 },
          { name: "港", arrival: "23:55", departure: null, masterIndex: 1 },
        ],
      },
      {
        id: "t5",
        patternId: "wk",
        direction: "inbound",
        tripNumber: "106",
        operationNumber: "OP-1",
        destination: "駅",
        stops: [
          { name: "港", arrival: null, departure: "00:05", masterIndex: 0 },
          { name: "駅", arrival: "00:25", departure: null, masterIndex: 1 },
        ],
      },
      {
        id: "t_other_pat",
        patternId: "hd",
        direction: "inbound",
        tripNumber: "102",
        operationNumber: "OP-1",
        destination: "駅",
        stops: [
          { name: "港", arrival: null, departure: "08:35", masterIndex: 0 },
          { name: "駅", arrival: "09:05", departure: null, masterIndex: 1 },
        ],
      },
    ];

    expect(TimetableService.findNextContinuousTrip(trips, trips[0])?.id).toBe(
      "t2",
    );
    expect(TimetableService.findNextContinuousTrip(trips, trips[1])?.id).toBe(
      "t3",
    );
    expect(TimetableService.findNextContinuousTrip(trips, trips[3])?.id).toBe(
      "t5",
    );
    expect(TimetableService.findNextContinuousTrip(trips, trips[4])).toBeNull();
  });
});

describe("上下方向別の音声グループ・共通音出し分け", () => {
  test("AudioGroup の個別音声ごとに both / outbound / inbound を方向別フィルタできる", () => {
    const preset = PresetService.createDefault();
    preset.audios = {
      aud_chime: { fileName: "chime.opus", originalName: "chime.wav" },
      aud_out: { fileName: "out.opus", originalName: "out.wav" },
      aud_in: { fileName: "in.opus", originalName: "in.wav" },
      aud_tail: { fileName: "tail.opus", originalName: "tail.wav" },
    };
    preset.audioGroups = {
      "1": {
        name: "乗換案内",
        audioIds: ["aud_chime", "aud_out", "aud_in", "aud_tail"],
        items: [
          { audioId: "aud_chime", direction: "both" },
          { audioId: "aud_out", direction: "outbound" },
          { audioId: "aud_in", direction: "inbound" },
          { audioId: "aud_tail", direction: "both" },
        ],
      },
    };

    const audioUrls: Record<string, string> = {
      aud_chime: "blob:chime",
      aud_out: "blob:out",
      aud_in: "blob:in",
      aud_tail: "blob:tail",
    };

    const outSeq = PresetService.resolveStepAudios({
      preset,
      audioUrls,
      stopIndex: 0,
      directAudioId: "group:1",
      direction: "outbound",
    });
    expect(outSeq.fileNames).toEqual(["chime.opus", "out.opus", "tail.opus"]);
    expect(outSeq.urls).toEqual(["blob:chime", "blob:out", "blob:tail"]);

    const inSeq = PresetService.resolveStepAudios({
      preset,
      audioUrls,
      stopIndex: 0,
      directAudioId: "group:1",
      direction: "inbound",
    });
    expect(inSeq.fileNames).toEqual(["chime.opus", "in.opus", "tail.opus"]);
    expect(inSeq.urls).toEqual(["blob:chime", "blob:in", "blob:tail"]);

    const allSeq = PresetService.resolveStepAudios({
      preset,
      audioUrls,
      stopIndex: 0,
      directAudioId: "group:1",
    });
    expect(allSeq.fileNames).toEqual([
      "chime.opus",
      "out.opus",
      "in.opus",
      "tail.opus",
    ]);
  });

  test("旧形式の AudioGroup（audioIds のみ・items 未定義）を ensureMigrated で direction='both' へ正規化する", () => {
    const preset = PresetService.createDefault();
    preset.audioGroups = {
      "1": {
        name: "旧グループ",
        audioIds: ["aud_a", "aud_b"],
      },
    };

    const migrated = PresetService.ensureMigrated(preset);
    expect(migrated.audioGroups["1"]!.items).toEqual([
      { audioId: "aud_a", direction: "both" },
      { audioId: "aud_b", direction: "both" },
    ]);
    expect(migrated.audioGroups["1"]!.audioIds).toEqual(["aud_a", "aud_b"]);
  });

  test("commonAudio.byDirection の方向別上書きと参照追跡・グループ再編が整合する", () => {
    const preset = PresetService.createDefault();
    preset.doorOperationEnabled = true;
    preset.audios = {
      aud_open_common: { fileName: "oc.opus", originalName: "oc.wav" },
      aud_close_common: { fileName: "cc.opus", originalName: "cc.wav" },
      aud_open_in: { fileName: "oi.opus", originalName: "oi.wav" },
      aud_in_only: { fileName: "io.opus", originalName: "io.wav" },
    };
    preset.audioGroups = {
      "1": {
        name: "下り用G",
        audioIds: ["aud_open_common"],
        items: [{ audioId: "aud_open_common", direction: "outbound" }],
      },
      "2": {
        name: "上り用G",
        audioIds: ["aud_in_only"],
        items: [{ audioId: "aud_in_only", direction: "inbound" }],
      },
    };
    preset.lcdGroups["2"] = {
      name: "上り専用LCD",
      loop: true,
      slides: [{ durationSec: 5, backgroundColor: "#000000", elements: [] }],
    };
    preset.commonAudio = {
      arriveOpenAudioId: "aud_open_common",
      departCloseAudioId: "aud_close_common",
      defaultAnnounceLcdGroupNo: 1,
      byDirection: {
        inbound: {
          arriveOpenAudioId: "group:2",
          defaultAnnounceLcdGroupNo: 2,
        },
      },
    };
    preset.directions.outbound.stops = [
      { id: "o0", name: "駅A" },
      { id: "o1", name: "駅B" },
    ];
    preset.directions.inbound.stops = [
      { id: "i0", name: "駅B" },
      { id: "i1", name: "駅A" },
    ];

    const outActions = PresetService.buildEffectiveActions(preset, "outbound");
    const inActions = PresetService.buildEffectiveActions(preset, "inbound");
    expect(outActions[0]!.playAudioId).toBe("aud_open_common");
    expect(outActions[1]!.playAudioId).toBe("aud_close_common");
    expect(outActions[2]!.setLcdGroupNo).toBe(1);

    expect(inActions[0]!.playAudioId).toBe("group:2");
    expect(inActions[1]!.playAudioId).toBe("aud_close_common");
    expect(inActions[2]!.setLcdGroupNo).toBe(2);

    preset.commonAudio.byDirection!.outbound = {
      arriveOpenAudioId: "aud_open_in",
    };
    const used = PresetService.collectUsedAudioIds(preset);
    expect(used.has("aud_open_in")).toBe(true);
    expect(used.has("aud_in_only")).toBe(true);
    expect(PresetService.countAudioReferences(preset, "aud_open_in")).toBe(1);

    PresetService.reorderAudioGroups(preset, ["2", "1"]);
    expect(preset.commonAudio.byDirection?.inbound?.arriveOpenAudioId).toBe(
      "group:1",
    );

    PresetService.removeLcdGroup(preset, "2");
    expect(
      preset.commonAudio.byDirection?.inbound?.defaultAnnounceLcdGroupNo,
    ).toBeUndefined();

    PresetService.removeAudioGroup(preset, "1");
    expect(
      preset.commonAudio.byDirection?.inbound?.arriveOpenAudioId,
    ).toBeUndefined();
  });

  test("commonAudio.chimeAudioId が停留所案内ステップの先頭に自動挿入され、無音指定・始発開閉オフ・方向別上書きと整合する", () => {
    const preset = PresetService.createDefault();
    preset.doorOperationEnabled = true;
    preset.audios = {
      aud_chime: { fileName: "chime.opus", originalName: "chime.wav" },
      aud_chime_in: { fileName: "chime_in.opus", originalName: "chime_in.wav" },
      aud_open: { fileName: "open.opus", originalName: "open.wav" },
      aud_s0: { fileName: "s0.opus", originalName: "s0.wav" },
      aud_s1: { fileName: "s1.opus", originalName: "s1.wav" },
      aud_s3: { fileName: "s3.opus", originalName: "s3.wav" },
    };
    const audioUrls: Record<string, string> = {
      aud_chime: "blob:chime",
      aud_chime_in: "blob:chime_in",
      aud_open: "blob:open",
      aud_s0: "blob:s0",
      aud_s1: "blob:s1",
      aud_s3: "blob:s3",
    };
    preset.audioGroups = {
      "1": {
        name: "方向別チャイムG",
        audioIds: ["aud_chime", "aud_chime_in"],
        items: [
          { audioId: "aud_chime", direction: "outbound" },
          { audioId: "aud_chime_in", direction: "inbound" },
        ],
      },
      "2": {
        name: "上り専用案内G",
        audioIds: ["aud_s1"],
        items: [{ audioId: "aud_s1", direction: "inbound" }],
      },
      "3": {
        name: "チャイム内蔵案内G",
        audioIds: ["aud_chime", "aud_s1"],
        items: [
          { audioId: "aud_chime", direction: "both" },
          { audioId: "aud_s1", direction: "both" },
        ],
      },
    };
    preset.commonAudio.arriveOpenAudioId = "aud_open";
    preset.commonAudio.chimeAudioId = "aud_chime";
    preset.directions.outbound.stops = [
      { id: "o0", name: "始発駅" },
      { id: "o1", name: "途中1", announceAudioId: "aud_s1" },
      { id: "o2", name: "途中2" },
      { id: "o3", name: "途中3", announceAudioId: "__NONE__" },
      { id: "o4", name: "途中4", announceAudioId: "group:2" },
      { id: "o5", name: "途中5", announceAudioId: "group:3" },
      {
        id: "o6",
        name: "終点駅",
        announceAudioId: "aud_s3",
        override: { phases: { announce: { audioTargetId: "__NONE__" } } },
      },
    ];
    preset.directions.inbound.stops = [
      { id: "i0", name: "終点駅" },
      { id: "i1", name: "始発駅", announceAudioId: "aud_s1" },
    ];

    const resolveStep = (
      step: ReturnType<typeof PresetService.buildEffectiveActions>[number],
      dir: "outbound" | "inbound",
    ) =>
      PresetService.resolveStepAudios({
        preset,
        audioUrls,
        stopIndex: step.masterStopIndex ?? 0,
        playAudioSlots: step.playAudioSlots,
        directAudioId: step.playAudioId,
        direction: dir,
        prependAudioId: step.prependAudioId,
      }).fileNames;

    const actionsOn = PresetService.buildEffectiveActions(preset, "outbound");
    const open0 = actionsOn.find((a) => a.label === "始発駅（開け）")!;
    const ann1 = actionsOn.find((a) => a.label === "途中1（案内）")!;
    const ann2 = actionsOn.find((a) => a.label === "途中2（案内）")!;
    const ann3 = actionsOn.find((a) => a.label === "途中3（案内）")!;
    const ann4 = actionsOn.find((a) => a.label === "途中4（案内）")!;
    const ann5 = actionsOn.find((a) => a.label === "途中5（案内）")!;
    const ann6 = actionsOn.find((a) => a.label === "終点駅（案内）")!;

    expect(open0.prependAudioId).toBeUndefined();
    expect(resolveStep(open0, "outbound")).toEqual(["open.opus"]);
    expect(resolveStep(ann1, "outbound")).toEqual(["chime.opus", "s1.opus"]);
    expect(ann2.prependAudioId).toBeUndefined();
    expect(resolveStep(ann2, "outbound")).toEqual([]);
    expect(ann3.prependAudioId).toBeUndefined();
    expect(resolveStep(ann3, "outbound")).toEqual([]);
    expect(resolveStep(ann4, "outbound")).toEqual([]);
    expect(resolveStep(ann5, "outbound")).toEqual(["chime.opus", "s1.opus"]);
    expect(ann6.prependAudioId).toBeUndefined();
    expect(resolveStep(ann6, "outbound")).toEqual([]);

    preset.doorOperationEnabled = false;
    const actionsOffNoStartAudio = PresetService.buildEffectiveActions(
      preset,
      "outbound",
    );
    expect(resolveStep(actionsOffNoStartAudio[0]!, "outbound")).toEqual([]);
    expect(resolveStep(actionsOffNoStartAudio[1]!, "outbound")).toEqual([
      "chime.opus",
      "s1.opus",
    ]);

    preset.directions.outbound.stops[0]!.announceAudioId = "aud_s0";
    const actionsOffWithStartAudio = PresetService.buildEffectiveActions(
      preset,
      "outbound",
    );
    expect(resolveStep(actionsOffWithStartAudio[0]!, "outbound")).toEqual([
      "chime.opus",
      "s0.opus",
    ]);

    preset.doorOperationEnabled = true;
    preset.commonAudio.byDirection = {
      inbound: { chimeAudioId: "__NONE__" },
    };
    const inMuted = PresetService.buildEffectiveActions(preset, "inbound").find(
      (a) => a.label === "始発駅（案内）",
    )!;
    expect(resolveStep(inMuted, "inbound")).toEqual(["s1.opus"]);

    preset.commonAudio.byDirection = {
      inbound: { chimeAudioId: "aud_chime_in" },
    };
    const inCustom = PresetService.buildEffectiveActions(
      preset,
      "inbound",
    ).find((a) => a.label === "始発駅（案内）")!;
    expect(resolveStep(inCustom, "inbound")).toEqual([
      "chime_in.opus",
      "s1.opus",
    ]);

    preset.commonAudio.byDirection = undefined;
    preset.commonAudio.chimeAudioId = "group:1";
    const outGroup = PresetService.buildEffectiveActions(
      preset,
      "outbound",
    ).find((a) => a.label === "途中1（案内）")!;
    const inGroup = PresetService.buildEffectiveActions(preset, "inbound").find(
      (a) => a.label === "始発駅（案内）",
    )!;
    expect(resolveStep(outGroup, "outbound")).toEqual([
      "chime.opus",
      "s1.opus",
    ]);
    expect(resolveStep(inGroup, "inbound")).toEqual([
      "chime_in.opus",
      "s1.opus",
    ]);
  });

  test("マスター停留所の並び替え・削除で運行便 masterIndex と連動レイヤーが追従し、audioSlots も参照数に含まれる", () => {
    const preset = PresetService.createDefault();
    preset.audios = {
      aud_a: { fileName: "a.opus", originalName: "a.wav" },
      aud_b: { fileName: "b.opus", originalName: "b.wav" },
      aud_c: { fileName: "c.opus", originalName: "c.wav" },
      aud_slot: { fileName: "slot.opus", originalName: "slot.wav" },
    };
    preset.directions.outbound.stops = [
      { id: "s0", name: "駅前", announceAudioId: "aud_a" },
      { id: "s1", name: "市役所", announceAudioId: "aud_b" },
      { id: "s2", name: "空港", announceAudioId: "aud_c" },
    ];
    preset.directions.inbound.stops = [
      { id: "i0", name: "空港" },
      { id: "i1", name: "駅前" },
    ];
    preset.trips = [
      {
        id: "t_out",
        patternId: preset.servicePatterns[0]!.id,
        direction: "outbound",
        tripNumber: "101",
        operationNumber: "",
        destination: "空港",
        stops: [
          { name: "駅前", masterIndex: 0, arrival: null, departure: "08:00" },
          { name: "市役所", masterIndex: 1, arrival: null, departure: "08:05" },
          { name: "空港", masterIndex: 2, arrival: "08:15", departure: null },
        ],
      },
      {
        id: "t_in",
        patternId: preset.servicePatterns[0]!.id,
        direction: "inbound",
        tripNumber: "102",
        operationNumber: "",
        destination: "駅前",
        stops: [
          { name: "空港", masterIndex: 0, arrival: null, departure: "08:30" },
          { name: "駅前", masterIndex: 1, arrival: "08:45", departure: null },
        ],
      },
    ];
    preset.layerSlots = {
      stop_img: {
        name: "停留所画像",
        linkedToCsvStop: true,
        items: { "0": "img0", "1": "img1", "2": "img2" },
      },
    };
    preset.audioSlots = {
      legacy: {
        name: "旧互換スロット",
        defaultItemId: "aud_slot",
        items: { "0": "aud_slot" },
      },
    };

    expect(PresetService.countAudioReferences(preset, "aud_slot")).toBe(2);

    expect(PresetService.swapMasterStopOrder(preset, "outbound", 1, 2)).toBe(
      true,
    );
    expect(preset.directions.outbound.stops.map((s) => s.name)).toEqual([
      "駅前",
      "空港",
      "市役所",
    ]);
    expect(preset.trips[0]!.stops.map((s) => s.masterIndex)).toEqual([0, 2, 1]);
    expect(preset.trips[1]!.stops.map((s) => s.masterIndex)).toEqual([0, 1]);
    expect(preset.layerSlots["stop_img"]!.items).toEqual({
      "0": "img0",
      "1": "img2",
      "2": "img1",
    });

    const actionsAfterSwap = PresetService.buildEffectiveActions(
      preset,
      "outbound",
      preset.trips[0]!.stops,
    );
    const shiyakushoAnn = actionsAfterSwap.find(
      (a) => a.label === "市役所（案内）",
    );
    expect(shiyakushoAnn?.playAudioId).toBe("aud_b");

    expect(PresetService.removeMasterStopAt(preset, "outbound", 1)).toBe(true);
    expect(preset.directions.outbound.stops.map((s) => s.name)).toEqual([
      "駅前",
      "市役所",
    ]);
    expect(preset.trips[0]!.stops.map((s) => [s.name, s.masterIndex])).toEqual([
      ["駅前", 0],
      ["市役所", 1],
    ]);
    expect(preset.layerSlots["stop_img"]!.items).toEqual({
      "0": "img0",
      "1": "img1",
    });
  });

  test("下り側に設定した始発前ステップが上り便でも認識され、上り専用設定があればそちらが優先される", () => {
    const preset = PresetService.createDefault();
    preset.doorOperationEnabled = true;
    preset.audios = {
      aud_pre_common: { fileName: "pre_common.opus", originalName: "pre.wav" },
      aud_pre_in: { fileName: "pre_in.opus", originalName: "pre_in.wav" },
    };
    preset.directions.outbound.stops = [
      { id: "o0", name: "駅前" },
      { id: "o1", name: "空港" },
    ];
    preset.directions.inbound.stops = [
      { id: "i0", name: "空港" },
      { id: "i1", name: "駅前" },
    ];
    preset.directions.outbound.preStartSteps = [
      {
        id: "pre_1",
        label: "始発前 業務放送",
        playAudioId: "aud_pre_common",
      },
    ];
    preset.directions.inbound.preStartSteps = [];

    const inboundTripStops = [
      { name: "空港", arrival: null, departure: "09:00", masterIndex: 0 },
      { name: "駅前", arrival: "09:20", departure: null, masterIndex: 1 },
    ];

    const actionsInherited = PresetService.buildEffectiveActions(
      preset,
      "inbound",
      inboundTripStops,
    );
    expect(actionsInherited[0]?.insertAfterStopIdx).toBe(-1);
    expect(actionsInherited[0]?.label).toBe("始発前 業務放送");
    expect(actionsInherited[0]?.playAudioId).toBe("aud_pre_common");

    const ctrlInherited = PresetService.resolveDriverControlState({
      preset,
      effectiveActions: actionsInherited,
      tripStops: inboundTripStops,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextContinuousTripShortLabel: "",
    });
    expect(ctrlInherited.nextActionKind).toBe("step");
    expect(ctrlInherited.nextTargetIdx).toBe(0);
    expect(ctrlInherited.nextButtonLabel).toBe("始発前 業務放送");

    preset.directions.inbound.preStartSteps = [
      {
        id: "pre_in_1",
        label: "上り始発前 業務放送",
        playAudioId: "aud_pre_in",
      },
    ];
    const actionsOverridden = PresetService.buildEffectiveActions(
      preset,
      "inbound",
      inboundTripStops,
    );
    expect(actionsOverridden[0]?.insertAfterStopIdx).toBe(-1);
    expect(actionsOverridden[0]?.label).toBe("上り始発前 業務放送");
    expect(actionsOverridden[0]?.playAudioId).toBe("aud_pre_in");
  });

  test("片方向（下りのみ／上りのみ）登録路線の検出・方向選択肢絞り込み・初期方向自動選択が機能する", () => {
    const emptyPreset = PresetService.createDefault();
    const patternId = emptyPreset.servicePatterns[0]!.id;
    expect(hasRegisteredDirectionData(emptyPreset, "outbound")).toBe(false);
    expect(hasRegisteredDirectionData(emptyPreset, "inbound")).toBe(false);
    expect(resolveRegisteredDirections(emptyPreset)).toEqual([]);
    expect(resolveSingleRegisteredDirection(emptyPreset)).toBeNull();
    expect(buildDirectionOptions(emptyPreset, patternId)).toEqual([]);

    // 下りのみ登録
    const outboundOnly = PresetService.createDefault();
    outboundOnly.directions.outbound.stops = [
      { id: "o1", name: "町林駅" },
      { id: "o2", name: "鴨飼" },
    ];
    expect(resolveRegisteredDirections(outboundOnly)).toEqual(["outbound"]);
    expect(resolveSingleRegisteredDirection(outboundOnly)).toBe("outbound");
    expect(buildDirectionOptions(outboundOnly, patternId)).toEqual([
      { id: "outbound", label: "下り", tripCount: 0 },
    ]);
    expect(resolveDriverResetState(outboundOnly, patternId).direction).toBe(
      "outbound",
    );

    // 上りのみ登録（便はまだ0本で停留所のみの場合でも inbound へ自動選択される）
    const inboundOnly = PresetService.createDefault();
    inboundOnly.directions.inbound.stops = [
      { id: "i1", name: "鴨飼" },
      { id: "i2", name: "町林駅" },
    ];
    expect(resolveRegisteredDirections(inboundOnly)).toEqual(["inbound"]);
    expect(resolveSingleRegisteredDirection(inboundOnly)).toBe("inbound");
    expect(buildDirectionOptions(inboundOnly, patternId)).toEqual([
      { id: "inbound", label: "上り", tripCount: 0 },
    ]);
    expect(resolveDriverResetState(inboundOnly, patternId).direction).toBe(
      "inbound",
    );

    // 上下両方登録（往復路線）
    inboundOnly.directions.outbound.stops = [{ id: "o1", name: "町林駅" }];
    expect(resolveRegisteredDirections(inboundOnly)).toEqual([
      "outbound",
      "inbound",
    ]);
    expect(resolveSingleRegisteredDirection(inboundOnly)).toBeNull();
    expect(buildDirectionOptions(inboundOnly, patternId)).toHaveLength(2);
  });
});
