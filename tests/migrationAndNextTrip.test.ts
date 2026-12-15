import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { ArchiveService } from "../src/core/archive";
import { PresetService } from "../src/core/preset";
import { TimetableService } from "../src/core/timetable";
import type { BusTrip, ServicePattern } from "../src/core/types";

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
      "始発駅 - 到着・開扉",
      "始発駅 - 発車・閉扉",
      "途中駅 - 次停留所案内",
      "途中駅 - 発車・閉扉",
      "時間調整案内",
      "終点駅 - 次停留所案内",
      "終点駅 - 到着・開扉",
    ]);
    expect(actionsOn[0].playAudioId).toBe("aud_open");
    expect(actionsOn[2].playAudioId).toBe("aud_s1");
    expect(actionsOn[3].playAudioId).toBe("__NONE__");
    expect(actionsOn[3].setLcdGroupNo).toBe(2);

    // doorOperationEnabled = false（案内のみのシンプル進行）
    preset.doorOperationEnabled = false;
    const actionsOff = PresetService.buildEffectiveActions(preset, "outbound");
    expect(actionsOff.map((a) => a.label)).toEqual([
      "始発駅 - 案内",
      "途中駅 - 案内",
      "時間調整案内",
      "終点駅 - 案内",
    ]);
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
