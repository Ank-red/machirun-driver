/** V1→v2/v2.0 非破壊マイグレーション・開閉サイクル・rebuildStops 一意性の単体テスト */
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { ArchiveService } from "../src/core/archive.ts";
import { PresetService } from "../src/core/preset.ts";
import type { ImportedTimetableData } from "../src/core/timetable.ts";

describe("v1 -> v2.0 非破壊マイグレーションと開閉サイクル・子階層オーバーライド", () => {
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

      const elements = p.lcdGroups["1"]!.slides[0]!.elements;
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

      expect(p.directions.outbound.stops.map((s) => s.name)).toEqual([
        "町林駅",
        "市役所前",
        "港",
      ]);
      expect(p.directions.outbound.stops[1]!.announceAudioId).toBe("aud_ann");
      expect(
        p.directions.outbound.stops[1]!.override?.phases?.announce?.lcdGroupNo,
      ).toBe(2);
      expect(p.directions.outbound.preStartSteps?.[0]?.label).toBe(
        "始発前案内",
      );
      expect(
        p.directions.outbound.stops[1]!.override?.afterSteps?.[0]?.label,
      ).toBe("途中特別案内");
      expect(p.trips).toHaveLength(1);
      expect(p.trips[0]!.direction).toBe("outbound");
    } finally {
      for (const u of Object.values(loaded.imageUrls)) URL.revokeObjectURL(u);
      for (const u of Object.values(loaded.audioUrls)) URL.revokeObjectURL(u);
    }
  });

  test("v2.0 新オプショナル枠（reading / location / stationNumber / routeMap / credit / meta.credits・agency）を非破壊で保持する", () => {
    const preset = PresetService.createDefault();
    preset.meta.agencyName = "サンプル交通局";
    preset.meta.agencyUrl = "https://example.invalid";
    preset.meta.credits = [
      {
        label: "VOICEVOX:テスト話者",
        role: "audio",
        url: "https://example.invalid/credit",
      },
    ];
    preset.directions.outbound.routeMap = {
      polyline: [
        [0, 0],
        [100, 200],
      ],
      roadNodeRefs: ["n1", "n2"],
      clockwise: true,
    };
    preset.directions.outbound.stops = [
      {
        id: "st_a",
        name: "中央駅前",
        reading: "ちゅうおうえきまえ",
        stationNumber: "S01",
        location: { x: 10, y: 2, z: 20, lon: 139.1, lat: 35.1 },
      },
    ];
    preset.audios = {
      a1: {
        fileName: "a1.opus",
        originalName: "a1.wav",
        credit: {
          engine: "voicevox",
          speakerName: "テスト話者",
          label: "VOICEVOX:テスト話者",
        },
      },
    };

    const migrated = PresetService.ensureMigrated(preset);
    expect(migrated.meta.agencyName).toBe("サンプル交通局");
    expect(migrated.meta.agencyUrl).toBe("https://example.invalid");
    expect(migrated.meta.credits).toEqual([
      {
        label: "VOICEVOX:テスト話者",
        role: "audio",
        url: "https://example.invalid/credit",
      },
    ]);
    expect(migrated.directions.outbound.routeMap).toEqual({
      polyline: [
        [0, 0],
        [100, 200],
      ],
      roadNodeRefs: ["n1", "n2"],
      clockwise: true,
    });
    expect(migrated.directions.outbound.stops[0]).toMatchObject({
      id: "st_a",
      name: "中央駅前",
      reading: "ちゅうおうえきまえ",
      stationNumber: "S01",
      location: { x: 10, y: 2, z: 20, lon: 139.1, lat: 35.1 },
    });
    expect(migrated.audios["a1"]!.credit).toEqual({
      engine: "voicevox",
      speakerName: "テスト話者",
      label: "VOICEVOX:テスト話者",
    });
  });

  test("rebuildStops が循環・ラケット路線の同名複数停留所で ID を重複させず、既存設定をキュー先頭から 1 回ずつ引き継ぐ", () => {
    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = [
      { id: "orig_start", name: "市役所前", announceAudioId: "aud_start" },
      { id: "orig_mid", name: "公園前", announceAudioId: "aud_mid" },
    ];

    const circularImport: ImportedTimetableData = {
      format: "optdia_project",
      routeName: "循環テスト線",
      agencyName: "テストバス",
      clockwise: true,
      directions: ["outbound", "inbound"],
      stopNamesByDirection: {
        outbound: ["市役所前", "公園前", "モール前", "公園前", "市役所前"],
        inbound: ["市役所前", "公園前", "モール前", "公園前", "市役所前"],
      },
      stopMetaByDirection: {
        outbound: [
          { name: "市役所前", reading: "しやくしょまえ" },
          { name: "公園前", reading: "こうえんまえ" },
          { name: "モール前", reading: "もーるまえ" },
          { name: "公園前", reading: "こうえんまえ" },
          { name: "市役所前", reading: "しやくしょまえ" },
        ],
      },
      servicePatterns: [
        { id: "p1", name: "毎日", autoMatchDays: [0, 1, 2, 3, 4, 5, 6] },
      ],
      trips: [
        {
          id: "dup_id",
          patternId: "p1",
          direction: "outbound",
          tripNumber: "1",
          operationNumber: "",
          destination: "市役所前",
          stops: [
            {
              name: "市役所前",
              arrival: null,
              departure: "08:00",
              masterIndex: 0,
            },
            {
              name: "市役所前",
              arrival: "08:30",
              departure: null,
              masterIndex: 4,
            },
          ],
        },
        {
          id: "dup_id", // 意図的な重複 ID → 反映時に一意化される
          patternId: "p1",
          direction: "inbound",
          tripNumber: "2",
          operationNumber: "",
          destination: "市役所前",
          stops: [
            {
              name: "市役所前",
              arrival: null,
              departure: "09:00",
              masterIndex: 0,
            },
            {
              name: "市役所前",
              arrival: "09:30",
              departure: null,
              masterIndex: 99,
            }, // 範囲外 → クランプされる
          ],
        },
      ],
    };

    PresetService.applyImportedTimetable(preset, circularImport);

    const outStops = preset.directions.outbound.stops;
    expect(outStops).toHaveLength(5);
    // 1 回目の出現だけ既存 ID & 音声を引き継ぎ、2 回目は新規 ID 採番
    expect(outStops[0]!.id).toBe("orig_start");
    expect(outStops[0]!.announceAudioId).toBe("aud_start");
    expect(outStops[0]!.reading).toBe("しやくしょまえ");
    expect(outStops[1]!.id).toBe("orig_mid");
    expect(outStops[1]!.announceAudioId).toBe("aud_mid");
    expect(outStops[3]!.id).not.toBe("orig_mid");
    expect(outStops[3]!.announceAudioId).toBeUndefined();
    expect(outStops[4]!.id).not.toBe("orig_start");
    expect(outStops[4]!.announceAudioId).toBeUndefined();

    // MasterStop.id が方向内で完全に一意
    expect(new Set(outStops.map((s) => s.id)).size).toBe(5);
    expect(new Set(preset.directions.inbound.stops.map((s) => s.id)).size).toBe(
      5,
    );

    // 便 ID も全パターン・全方向で一意、masterIndex も配列範囲内
    expect(new Set(preset.trips.map((t) => t.id)).size).toBe(2);
    expect(preset.trips[1]!.stops[1]!.masterIndex).toBe(4);
    expect(preset.meta.agencyName).toBe("テストバス");
    expect(preset.directions.inbound.routeMap?.clockwise).toBe(true);
    expect(preset.directions.outbound.routeMap?.clockwise).toBe(false);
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
            arrive_open: { enabled: false },
            depart_close: { audioTargetId: "__NONE__", lcdGroupNo: 2 },
          },
          afterSteps: [
            { id: "ex1", label: "時間調整案内", playAudioId: "aud_wait" },
          ],
        },
      },
      { id: "s2", name: "終点駅", announceAudioId: "aud_s2" },
    ];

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
    expect(actionsOn[0]!.playAudioId).toBe("aud_open");
    expect(actionsOn[2]!.playAudioId).toBe("aud_s1");
    expect(actionsOn[3]!.playAudioId).toBe("__NONE__");
    expect(actionsOn[3]!.setLcdGroupNo).toBe(2);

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
