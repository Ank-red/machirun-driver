/** v1→v2 マイグレーションおよび次便継続検索の単体テスト */
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { ArchiveService } from "../src/core/archive.ts";
import { PresetService } from "../src/core/preset.ts";
import { TimetableService } from "../src/core/timetable.ts";
import type { BusTrip, ServicePattern } from "../src/core/types.ts";

describe("v1 -> v2 非破壊マイグレーションと開閉サイクル・子階層オーバーライド", () => {
  test("旧 v1 .mchrn アーカイブを非破壊で v2 スキーマ（全画面 image 要素・outbound ダイヤ・子階層上書き）へ自動変換する", () => {
    const v1Preset = {
      meta: {
        name: "旧循環線",
        routeName: "101系統",
        routeColor: "#118822",
      },
      images: {
        bg1: { fileName: "bg1.avif", originalName: "base.png" },
        st0: { fileName: "st0.avif", originalName: "stop0.png" },
      },
      layerSlots: {
        stop: {
          name: "停留所名",
          linkedToCsvStop: true,
          items: { "0": "st0" },
        },
        badge: {
          name: "種別バッジ",
          linkedToCsvStop: false,
          items: { "3": "st0" },
        },
      },
      audios: {
        aud_ann: { fileName: "ann.opus", originalName: "ann.wav" },
        aud_open: { fileName: "open.opus", originalName: "open.wav" },
        aud_ex: { fileName: "ex.opus", originalName: "ex.wav" },
      },
      audioSlots: {
        announce: {
          name: "案内",
          linkedToCsvStop: true,
          items: { "1": "aud_ann" },
        },
        arrive: {
          name: "到着",
          linkedToCsvStop: true,
          defaultItemId: "aud_open",
          items: {},
        },
      },
      lcdGroups: {
        "1": {
          name: "通常",
          loop: true,
          slides: [
            {
              baseImageId: "bg1",
              durationSec: 10,
              visibleLayers: ["stop", "badge"],
              layerOverrides: { badge: 3 },
            },
          ],
        },
        "2": {
          name: "特別",
          loop: false,
          slides: [{ baseImageId: "", durationSec: 5, visibleLayers: [] }],
        },
      },
      stopLcdOverrides: {
        "1": { phase_announce: 2 },
      },
      progressionPhases: [
        { id: "phase_announce", label: "案内", lcdGroupNo: 1 },
        { id: "phase_arrive", label: "到着" },
        { id: "phase_depart", label: "発車", lcdGroupNo: 1 },
      ],
      actions: [
        {
          stepNo: 1,
          label: "始発前案内",
          insertAfterStopIdx: -1,
          playAudioId: "aud_ex",
        },
        {
          stepNo: 2,
          label: "途中特別案内",
          insertAfterStopIdx: 1,
          setLcdGroupNo: 2,
        },
      ],
      interrupts: [],
    };

    const legacyCsv = [
      "列車番号,,101",
      "運転日,,平日",
      "運用番号,,A1",
      "行き先,,港",
      "町林駅,発,08:00",
      "市役所前,着,08:05",
      "市役所前,発,08:06",
      "港,着,08:15",
    ].join("\n");

    const zipBytes = zipSync({
      "preset.json": strToU8(JSON.stringify(v1Preset)),
      "timetable.csv": strToU8(legacyCsv),
      "image/bg1.avif": new Uint8Array([1, 2, 3]),
      "image/st0.avif": new Uint8Array([4, 5, 6]),
      "audio/ann.opus": new Uint8Array([7, 8, 9]),
      "audio/open.opus": new Uint8Array([10, 11, 12]),
      "audio/ex.opus": new Uint8Array([13, 14, 15]),
    });

    const loaded = ArchiveService.importFromBytes(zipBytes);
    try {
      const p = loaded.preset;
      expect(p.schemaVersion).toBe(2);
      expect(p.doorOperationEnabled).toBe(true);
      expect(p.commonAudio.arriveOpenAudioId).toBe("aud_open");

      // v1 スライドが全画面 1280x720 の image 要素配列へ変換される
      const elements = p.lcdGroups["1"].slides[0].elements;
      expect(elements).toHaveLength(3);
      expect(elements[0]).toMatchObject({
        type: "image",
        sourceMode: "static",
        imageId: "bg1",
        x: 0,
        y: 0,
        width: 1280,
        height: 720,
      });
      expect(elements[1]).toMatchObject({
        type: "image",
        sourceMode: "slot",
        layerSlotKey: "stop",
        slotFixedIndex: null,
      });
      expect(elements[2]).toMatchObject({
        type: "image",
        sourceMode: "slot",
        layerSlotKey: "badge",
        slotFixedIndex: 3,
      });

      // CSV が outbound 停留所・運行パターン・便へ自動移行される
      expect(p.directions.outbound.stops.map((s) => s.name)).toEqual([
        "町林駅",
        "市役所前",
        "港",
      ]);
      expect(p.directions.outbound.stops[1].announceAudioId).toBe("aud_ann");
      expect(
        p.directions.outbound.stops[1].override?.phases?.announce?.lcdGroupNo,
      ).toBe(2);
      expect(p.directions.outbound.preStartSteps?.[0]?.label).toBe(
        "始発前案内",
      );
      expect(
        p.directions.outbound.stops[1].override?.afterSteps?.[0]?.label,
      ).toBe("途中特別案内");
      expect(p.trips).toHaveLength(1);
      expect(p.trips[0].direction).toBe("outbound");
    } finally {
      for (const u of Object.values(loaded.imageUrls)) URL.revokeObjectURL(u);
      for (const u of Object.values(loaded.audioUrls)) URL.revokeObjectURL(u);
    }
  });

  test("doorOperationEnabled の ON/OFF と停留所子階層オーバーライドがステップ構築へ正確に反映される", () => {
    const preset = PresetService.createDefault();
    preset.commonAudio.arriveOpenAudioId = "aud_open";
    preset.commonAudio.departCloseAudioId = "aud_close";
    preset.directions.outbound.stops = [
      { id: "s0", name: "始発駅" },
      {
        id: "s1",
        name: "途中駅",
        announceAudioId: "aud_s1",
        override: {
          phases: {
            arrive_open: { enabled: false }, // この停留所だけ開扉ステップをスキップ
            depart_close: { audioTargetId: "__NONE__", lcdGroupNo: 2 },
          },
          afterSteps: [
            { id: "ex1", label: "時間調整案内", playAudioId: "aud_wait" },
          ],
        },
      },
      { id: "s2", name: "終点駅", announceAudioId: "aud_s2" },
    ];

    // doorOperationEnabled = true
    const actionsOn = PresetService.buildEffectiveActions(preset, "outbound");
    expect(actionsOn.map((a) => a.label)).toEqual([
      "始発駅（開け）",
      "始発駅（閉め）",
      "途中駅（案内）",
      "途中駅（閉め）",
      "時間調整案内",
      "終点駅（案内）",
      "終点駅（開け）",
    ]);
    expect(actionsOn[0].playAudioId).toBe("aud_open");
    expect(actionsOn[2].playAudioId).toBe("aud_s1");
    expect(actionsOn[3].playAudioId).toBe("__NONE__");
    expect(actionsOn[3].setLcdGroupNo).toBe(2);

    // doorOperationEnabled = false（案内のみのシンプル進行）
    preset.doorOperationEnabled = false;
    const actionsOff = PresetService.buildEffectiveActions(preset, "outbound");
    expect(actionsOff.map((a) => a.label)).toEqual([
      "始発駅（案内）",
      "途中駅（案内）",
      "時間調整案内",
      "終点駅（案内）",
    ]);
  });

  test("resolveDriverControlState は開け・閉めの排他制御と繰り返し往復・次停留所進行を正確に制御する", () => {
    const preset = PresetService.createDefault();
    preset.doorOperationEnabled = true;
    preset.directions.outbound.stops = [
      { id: "s0", name: "中央駅前" },
      { id: "s1", name: "市民病院前" },
      { id: "s2", name: "終点車庫" },
    ];
    const tripStops = [
      { name: "中央駅前", arrival: null, departure: "09:00", masterIndex: 0 },
      {
        name: "市民病院前",
        arrival: "09:05",
        departure: "09:06",
        masterIndex: 1,
      },
      { name: "終点車庫", arrival: "09:12", departure: null, masterIndex: 2 },
    ];
    const actions = PresetService.buildEffectiveActions(
      preset,
      "outbound",
      tripStops,
    );

    // 1. 始発待機中 (-1): 開け有効・閉め無効・次は市民病院前
    const standby = PresetService.resolveDriverControlState({
      preset,
      effectiveActions: actions,
      tripStops,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextContinuousTripShortLabel: "102便 中央駅前",
    });
    expect(standby.canDoorOpen).toBe(true);
    expect(standby.canDoorClose).toBe(false);
    expect(standby.isDoorOpen).toBe(false);
    expect(standby.nextButtonLabel).toBe("市民病院前");
    expect(standby.statusBadgeLabel).toBe("待機中");

    // 2. 始発で開け実行 (idx=0): 開け無効・閉め有効
    const opened0 = PresetService.resolveDriverControlState({
      preset,
      effectiveActions: actions,
      tripStops,
      currentActionIdx: standby.openActionIdx,
      currentStopIdx: 0,
      nextContinuousTripShortLabel: "102便 中央駅前",
    });
    expect(opened0.isDoorOpen).toBe(true);
    expect(opened0.canDoorOpen).toBe(false);
    expect(opened0.canDoorClose).toBe(true);
    expect(opened0.statusBadgeLabel).toBe("開扉中");

    // 3. 始発で閉め実行 (idx=1): 閉め無効・開けが再び有効（何度でも開け直せる）
    const closed0 = PresetService.resolveDriverControlState({
      preset,
      effectiveActions: actions,
      tripStops,
      currentActionIdx: opened0.closeActionIdx,
      currentStopIdx: 0,
      nextContinuousTripShortLabel: "102便 中央駅前",
    });
    expect(closed0.isDoorOpen).toBe(false);
    expect(closed0.canDoorOpen).toBe(true);
    expect(closed0.canDoorClose).toBe(false);
    expect(closed0.openActionIdx).toBe(0);
    expect(closed0.nextButtonLabel).toBe("市民病院前");

    // 4. 次ボタンで市民病院前(案内, idx=2)へ遷移: 開け有効・閉め無効・次は終点車庫
    const atStop1 = PresetService.resolveDriverControlState({
      preset,
      effectiveActions: actions,
      tripStops,
      currentActionIdx: closed0.nextTargetIdx,
      currentStopIdx: 1,
      nextContinuousTripShortLabel: "102便 中央駅前",
    });
    expect(atStop1.canDoorOpen).toBe(true);
    expect(atStop1.canDoorClose).toBe(false);
    expect(atStop1.nextButtonLabel).toBe("終点車庫");

    // 5. 終点車庫の案内中 (idx=5): 開け有効・閉め無効・次ボタンは終点(無効)
    const atTerminalAnnounce = PresetService.resolveDriverControlState({
      preset,
      effectiveActions: actions,
      tripStops,
      currentActionIdx: 5,
      currentStopIdx: 2,
      nextContinuousTripShortLabel: "102便 中央駅前",
    });
    expect(atTerminalAnnounce.canDoorOpen).toBe(true);
    expect(atTerminalAnnounce.canDoorClose).toBe(false);
    expect(atTerminalAnnounce.canPrimaryNext).toBe(false);
    expect(atTerminalAnnounce.nextButtonLabel).toBe("終点");

    // 6. 終点車庫で開け実行 (idx=6): 開け無効・閉め無効・次便継続ボタンが有効化
    const atTerminalOpen = PresetService.resolveDriverControlState({
      preset,
      effectiveActions: actions,
      tripStops,
      currentActionIdx: atTerminalAnnounce.openActionIdx,
      currentStopIdx: 2,
      nextContinuousTripShortLabel: "102便 中央駅前",
    });
    expect(atTerminalOpen.canDoorOpen).toBe(false);
    expect(atTerminalOpen.canDoorClose).toBe(false);
    expect(atTerminalOpen.nextActionKind).toBe("next_trip");
    expect(atTerminalOpen.canPrimaryNext).toBe(true);
    expect(atTerminalOpen.nextButtonLabel).toBe("次便 102便 中央駅前");

    // 7. ドア開閉なし (doorOperationEnabled=false): 単一ボタン進行
    preset.doorOperationEnabled = false;
    const actionsSimple = PresetService.buildEffectiveActions(
      preset,
      "outbound",
      tripStops,
    );
    const simple0 = PresetService.resolveDriverControlState({
      preset,
      effectiveActions: actionsSimple,
      tripStops,
      currentActionIdx: -1,
      currentStopIdx: 0,
      nextContinuousTripShortLabel: "102便 中央駅前",
    });
    expect(simple0.doorOperationEnabled).toBe(false);
    expect(simple0.canDoorOpen).toBe(false);
    expect(simple0.canDoorClose).toBe(false);
    expect(simple0.nextButtonLabel).toBe("開始");

    const simple1 = PresetService.resolveDriverControlState({
      preset,
      effectiveActions: actionsSimple,
      tripStops,
      currentActionIdx: 0,
      currentStopIdx: 0,
      nextContinuousTripShortLabel: "102便 中央駅前",
    });
    expect(simple1.nextButtonLabel).toBe("市民病院前");
  });
});

describe("営業日パターン自動選択と連続次便（折り返し運用）検索", () => {
  test("resolveAutoServicePatternId は午前4時未満を前日営業日として扱う", () => {
    const patterns: ServicePattern[] = [
      { id: "wk", name: "平日", autoMatchDays: [1, 2, 3, 4, 5] },
      { id: "hd", name: "土休日", autoMatchDays: [0, 6] },
      { id: "sp", name: "臨時", autoMatchDays: [] },
    ];

    // 2026-12-19 は土曜日。02:30 は前日（金曜＝平日）扱い
    expect(
      TimetableService.resolveAutoServicePatternId(
        patterns,
        new Date(2026, 11, 19, 2, 30),
      ),
    ).toBe("wk");
    // 同日 05:00 は土曜＝土休日扱い
    expect(
      TimetableService.resolveAutoServicePatternId(
        patterns,
        new Date(2026, 11, 19, 5, 0),
      ),
    ).toBe("hd");
    // 月曜 01:00 は前日（日曜＝土休日）扱い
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

    // 1. nextTripNumber 明示指定（逆方向 102 便）
    expect(TimetableService.findNextContinuousTrip(trips, trips[0])?.id).toBe(
      "t2",
    );

    // 2. 運用番号一致＋終着 09:10 以降で最も早い便（09:20発 t3）
    expect(TimetableService.findNextContinuousTrip(trips, trips[1])?.id).toBe(
      "t3",
    );

    // 3. 深夜またぎ（23:55着 → 00:05発 t5 を営業日基準で正しく次便として検出）
    expect(TimetableService.findNextContinuousTrip(trips, trips[3])?.id).toBe(
      "t5",
    );

    // 4. 最終便の後は該当なし null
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

    const outSeq = PresetService.resolveStepAudios(
      preset,
      audioUrls,
      0,
      undefined,
      "group:1",
      "outbound",
    );
    expect(outSeq.fileNames).toEqual(["chime.opus", "out.opus", "tail.opus"]);
    expect(outSeq.urls).toEqual(["blob:chime", "blob:out", "blob:tail"]);

    const inSeq = PresetService.resolveStepAudios(
      preset,
      audioUrls,
      0,
      undefined,
      "group:1",
      "inbound",
    );
    expect(inSeq.fileNames).toEqual(["chime.opus", "in.opus", "tail.opus"]);
    expect(inSeq.urls).toEqual(["blob:chime", "blob:in", "blob:tail"]);

    // 方向省略時は全件返す
    const allSeq = PresetService.resolveStepAudios(
      preset,
      audioUrls,
      0,
      undefined,
      "group:1",
    );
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
    expect(migrated.audioGroups["1"].items).toEqual([
      { audioId: "aud_a", direction: "both" },
      { audioId: "aud_b", direction: "both" },
    ]);
    expect(migrated.audioGroups["1"].audioIds).toEqual(["aud_a", "aud_b"]);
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

    // 下りは共通設定を使用、上りは arriveOpen と defaultAnnounceLcdGroupNo のみ上書き（departClose は共通継承）
    const outActions = PresetService.buildEffectiveActions(preset, "outbound");
    const inActions = PresetService.buildEffectiveActions(preset, "inbound");
    expect(outActions[0].playAudioId).toBe("aud_open_common");
    expect(outActions[1].playAudioId).toBe("aud_close_common");
    expect(outActions[2].setLcdGroupNo).toBe(1);

    expect(inActions[0].playAudioId).toBe("group:2");
    expect(inActions[1].playAudioId).toBe("aud_close_common");
    expect(inActions[2].setLcdGroupNo).toBe(2);

    // 方向別共通音とグループ items の参照追跡
    preset.commonAudio.byDirection!.outbound = {
      arriveOpenAudioId: "aud_open_in",
    };
    const used = PresetService.collectUsedAudioIds(preset);
    expect(used.has("aud_open_in")).toBe(true);
    expect(used.has("aud_in_only")).toBe(true);
    expect(PresetService.countAudioReferences(preset, "aud_open_in")).toBe(1);

    // グループ並び替え（2 と 1 を入れ替え）で byDirection の group:2 が group:1 へリマップされる
    PresetService.reorderAudioGroups(preset, ["2", "1"]);
    expect(preset.commonAudio.byDirection?.inbound?.arriveOpenAudioId).toBe(
      "group:1",
    );

    // LCD グループ削除で byDirection の参照がクリアされる
    PresetService.removeLcdGroup(preset, "2");
    expect(
      preset.commonAudio.byDirection?.inbound?.defaultAnnounceLcdGroupNo,
    ).toBeUndefined();

    // 音声グループ削除で byDirection の group:1 参照がクリアされる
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
      { id: "o2", name: "途中2" }, // 案内音声未設定 → チャイム空振りなし
      { id: "o3", name: "途中3", announceAudioId: "__NONE__" }, // 明示的無音 → チャイム抑止
      {
        id: "o4",
        name: "途中4",
        announceAudioId: "group:2", // 下りでは本体音声が空 → チャイム空振りなし
      },
      {
        id: "o5",
        name: "途中5",
        announceAudioId: "group:3", // 先頭に同一チャイム内蔵 → 二重チャイム防止
      },
      {
        id: "o6",
        name: "終点駅",
        announceAudioId: "aud_s3",
        override: { phases: { announce: { audioTargetId: "__NONE__" } } }, // 子階層無音 → チャイム抑止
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
      PresetService.resolveStepAudios(
        preset,
        audioUrls,
        step.masterStopIndex ?? 0,
        step.playAudioSlots,
        step.playAudioId,
        dir,
        step.prependAudioId,
      ).fileNames;

    // 1. doorOperationEnabled = true: 開け/閉めには前置されず、案内本体がある停留所のみ前置される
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

    // 2. doorOperationEnabled = false: 始発未設定では空振りチャイムなし、始発音声設定時は前置される
    preset.doorOperationEnabled = false;
    const actionsOffNoStartAudio = PresetService.buildEffectiveActions(
      preset,
      "outbound",
    );
    expect(resolveStep(actionsOffNoStartAudio[0], "outbound")).toEqual([]);
    expect(resolveStep(actionsOffNoStartAudio[1], "outbound")).toEqual([
      "chime.opus",
      "s1.opus",
    ]);

    preset.directions.outbound.stops[0].announceAudioId = "aud_s0";
    const actionsOffWithStartAudio = PresetService.buildEffectiveActions(
      preset,
      "outbound",
    );
    expect(resolveStep(actionsOffWithStartAudio[0], "outbound")).toEqual([
      "chime.opus",
      "s0.opus",
    ]);

    // 3. commonAudio.byDirection による方向別チャイム（別チャイム / 片方向 __NONE__ / 方向別グループ）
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

    // 方向別音声グループを共通チャイムに指定した場合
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
        patternId: preset.servicePatterns[0].id,
        direction: "outbound",
        tripNumber: "101",
        operationNumber: "",
        destination: "空港",
        stops: [
          {
            name: "駅前",
            masterIndex: 0,
            arrival: null,
            departure: "08:00",
          },
          {
            name: "市役所",
            masterIndex: 1,
            arrival: null,
            departure: "08:05",
          },
          {
            name: "空港",
            masterIndex: 2,
            arrival: "08:15",
            departure: null,
          },
        ],
      },
      {
        id: "t_in",
        patternId: preset.servicePatterns[0].id,
        direction: "inbound",
        tripNumber: "102",
        operationNumber: "",
        destination: "駅前",
        stops: [
          {
            name: "空港",
            masterIndex: 0,
            arrival: null,
            departure: "08:30",
          },
          {
            name: "駅前",
            masterIndex: 1,
            arrival: "08:45",
            departure: null,
          },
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

    // 1. audioSlots 参照数が countAudioReferences に反映される
    expect(PresetService.countAudioReferences(preset, "aud_slot")).toBe(2);

    // 2. 下りの 1 番（市役所）と 2 番（空港）を入れ替え → 下り便と連動レイヤーのみ追従、上り便は不変
    expect(PresetService.swapMasterStopOrder(preset, "outbound", 1, 2)).toBe(
      true,
    );
    expect(preset.directions.outbound.stops.map((s) => s.name)).toEqual([
      "駅前",
      "空港",
      "市役所",
    ]);
    expect(preset.trips[0].stops.map((s) => s.masterIndex)).toEqual([0, 2, 1]);
    expect(preset.trips[1].stops.map((s) => s.masterIndex)).toEqual([0, 1]);
    expect(preset.layerSlots.stop_img.items).toEqual({
      "0": "img0",
      "1": "img2",
      "2": "img1",
    });

    // 入れ替え後も「市役所」の案内ステップは引き続き aud_b を鳴らす
    const actionsAfterSwap = PresetService.buildEffectiveActions(
      preset,
      "outbound",
      preset.trips[0].stops,
    );
    const shiyakushoAnn = actionsAfterSwap.find(
      (a) => a.label === "市役所（案内）",
    );
    expect(shiyakushoAnn?.playAudioId).toBe("aud_b");

    // 3. 下りの 1 番（空港）を削除 → 下り便から該当停車が除外され、後続インデックス（2 -> 1）が詰まる
    expect(PresetService.removeMasterStopAt(preset, "outbound", 1)).toBe(true);
    expect(preset.directions.outbound.stops.map((s) => s.name)).toEqual([
      "駅前",
      "市役所",
    ]);
    expect(preset.trips[0].stops.map((s) => [s.name, s.masterIndex])).toEqual([
      ["駅前", 0],
      ["市役所", 1],
    ]);
    expect(preset.layerSlots.stop_img.items).toEqual({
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

    // 1. 上り側が空のときは下り側の始発前設定を共通継承して認識される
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

    // 2. 上り側に個別の始発前ステップを追加した場合は上り専用設定が優先される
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
});
