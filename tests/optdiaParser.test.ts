/** OptDia (.optd) バージョン分岐アダプタパーサーの単体テスト */
import { describe, expect, test } from "bun:test";
import { gzipSync, strToU8 } from "fflate";
import {
  isGzipBytes,
  isOptDiaProjectBytes,
  OPTDIA_SCHEMA_ADAPTERS,
  parseOptDiaProjectBytes,
  SUPPORTED_OPTDIA_SCHEMA_VERSION,
} from "../src/core/optdiaParser.ts";
import { DEFAULT_ROUTE_COLOR, PresetService } from "../src/core/preset.ts";
import { TimetableService } from "../src/core/timetable.ts";

function buildSampleProject(
  schemaVersion: unknown = SUPPORTED_OPTDIA_SCHEMA_VERSION,
) {
  return {
    metadata:
      schemaVersion === undefined
        ? { railroad_name: "サンプル市営バス" }
        : {
            project_schema_version: schemaVersion,
            railroad_name: "サンプル市営バス",
          },
    entities: {
      agencies: [
        {
          agency_id: "ag_sample",
          agency_name: "サンプル市交通局",
          agency_short_name: "サンプル市",
          agency_url: "https://example.invalid",
        },
      ],
      lines: [
        {
          line_id: "line_main",
          line_color: "#C06060",
          clockwise_is_inbound: true,
          station_entries: [
            {
              station_entry_id: "e_start",
              station_id: "s_station",
              station_number: "A01",
            },
            {
              station_entry_id: "e_mid",
              station_id: "s_onsen",
              station_number: "A02",
            },
            {
              station_entry_id: "e_pass",
              station_id: "s_park",
              station_number: "A03",
            },
            // 同一駅名（温泉前）を別 station_entry_id で重複配置
            {
              station_entry_id: "e_end",
              station_id: "s_onsen",
              station_number: "A04",
            },
          ],
        },
        {
          line_id: "line_sub",
          line_color: "invalid",
          clockwise_is_inbound: null,
          station_entries: [
            { station_entry_id: "e_s1", station_id: "s_station" },
            { station_entry_id: "e_s2", station_id: "s_park" },
          ],
        },
      ],
      stations: {
        s_station: {
          station_name: "中央駅",
          station_name_kana: "ちゅうおうえき",
          latitude: 35.1,
          longitude: 139.1,
        },
        s_onsen: {
          station_name: "温泉前",
          station_name_kana: "おんせんまえ",
          latitude: null,
          longitude: null,
        },
        s_park: {
          station_name: "中央公園",
          station_name_kana: "ちゅうおうこうえん",
          latitude: null,
          longitude: null,
        },
      },
      diagrams: [
        {
          diagram_id: "diag_weekday",
          diagram_name: "平日",
          operations: {
            op_1: { operation_number: "11S" },
            op_2: { operation_number: "12A" },
          },
        },
        {
          diagram_id: "diag_holiday",
          diagram_name: "土休日",
          operations: {},
        },
      ],
      calendar_periods: [
        {
          sunday: "diag_holiday",
          monday: "diag_weekday",
          tuesday: "diag_weekday",
          wednesday: "diag_weekday",
          thursday: "diag_weekday",
          friday: "diag_weekday",
          saturday: "diag_holiday",
        },
      ],
      routes: [
        {
          route_id: "route_a",
          route_name: "温泉循環線",
          line_segments: [
            {
              segment_id: "seg_1",
              line_id: "line_main",
              start_station_entry: "e_start",
              end_station_entry: "e_end",
            },
          ],
          outbound_trains: {
            t_out_1: {
              train_number: "101",
              note: "始発便",
              stops: [
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_start",
                  departure_time: "07:05:30",
                  stop_type: 1,
                },
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_mid",
                  arrival_time: "INVALID", // 生文字列混入廃止 → null
                  departure_time: "07:11:00",
                  stop_type: 1,
                },
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_pass",
                  departure_time: "07:14:00",
                  stop_type: 0, // 通過
                },
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_end",
                  arrival_time: "07:20:45",
                  stop_type: 1,
                },
              ],
            },
            t_empty_stub: {
              train_number: "199",
              note: "",
              stops: [], // 空スタブ列車 → 除外
            },
          },
          inbound_trains: {
            t_in_1: {
              train_number: "102",
              note: "行先表記:中央車庫",
              stops: [
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_end",
                  departure_time: "07:30:00",
                  stop_type: 1,
                },
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_pass",
                  arrival_time: "07:35:00",
                  departure_time: "07:36:00",
                  stop_type: -1, // 運転停車
                },
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_mid",
                  arrival_time: "07:38:00",
                  departure_time: "07:39:00",
                  stop_type: 1,
                },
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_start",
                  arrival_time: "07:45:00",
                  stop_type: 1,
                },
              ],
            },
          },
          trains_by_diagram: {
            diag_weekday: {
              outbound_trains: [
                {
                  train_id: "t_out_1",
                  operations: [
                    { operation_id: "op_1" },
                    { operation_id: "op_2" },
                    { operation_id: "op_1" },
                  ],
                  destination: "温泉前（終点）",
                  subsequent_trains: [{ train_id: "t_in_1" }],
                },
                {
                  train_id: "t_empty_stub",
                  operations: [],
                },
              ],
              inbound_trains: [
                {
                  train_id: "t_in_1",
                  operations: [{ operation_id: "op_1" }],
                  subsequent_trains: ["t_sub_1"],
                },
              ],
            },
            diag_holiday: {
              outbound_trains: [],
              inbound_trains: [],
            },
          },
        },
        {
          route_id: "route_b",
          route_name: "公園シャトル",
          line_segments: [
            {
              segment_id: "seg_2",
              line_id: "line_sub",
              start_station_entry: "e_s1",
              end_station_entry: "e_s2",
            },
          ],
          outbound_trains: {
            t_sub_1: {
              train_number: "201",
              stops: [
                {
                  segment_id: "seg_2",
                  station_entry_id: "e_s1",
                  departure_time: "08:00:00",
                  stop_type: 1,
                },
                {
                  segment_id: "seg_2",
                  station_entry_id: "e_s2",
                  arrival_time: "08:10:00",
                  stop_type: 1,
                },
              ],
            },
          },
          inbound_trains: {},
          trains_by_diagram: {
            diag_weekday: {
              outbound_trains: [{ train_id: "t_sub_1", operations: [] }],
              inbound_trains: [],
            },
          },
        },
      ],
    },
  };
}

describe("OptDia プロジェクト (.optd / JSON) アダプタパーサー", () => {
  test("バージョン分岐アダプタレジストリに現行スキーマが登録され、未対応バージョンは拒否される", () => {
    expect(Object.keys(OPTDIA_SCHEMA_ADAPTERS)).toContain(
      SUPPORTED_OPTDIA_SCHEMA_VERSION,
    );

    for (const invalid of ["2026.12.001", "2026.10.001", "", null, 202611001]) {
      const bytes = strToU8(JSON.stringify(buildSampleProject(invalid)));
      expect(() => parseOptDiaProjectBytes(bytes)).toThrow(
        "未対応の OptDia スキーマバージョン",
      );
    }

    const missingProject = buildSampleProject();
    delete (missingProject.metadata as Record<string, unknown>)[
      "project_schema_version"
    ];
    expect(() =>
      parseOptDiaProjectBytes(strToU8(JSON.stringify(missingProject))),
    ).toThrow("未対応の OptDia スキーマバージョン");
  });

  test("gzip 圧縮 .optd と未圧縮 UTF-8 JSON（BOM 付き）の双方を読み込める", () => {
    const jsonText = JSON.stringify(buildSampleProject());
    const rawBytes = strToU8(`\uFEFF${jsonText}`);
    const gzBytes = gzipSync(strToU8(jsonText));

    expect(isGzipBytes(rawBytes)).toBe(false);
    expect(isGzipBytes(gzBytes)).toBe(true);
    expect(isOptDiaProjectBytes(rawBytes, "sample")).toBe(true);
    expect(isOptDiaProjectBytes(gzBytes, "sample.optd")).toBe(true);
    expect(isOptDiaProjectBytes(strToU8("列車番号,101\n"), "dia.csv")).toBe(
      false,
    );

    const parsedRaw = parseOptDiaProjectBytes(rawBytes);
    const parsedGz = parseOptDiaProjectBytes(gzBytes);
    expect(parsedRaw.schemaVersion).toBe(SUPPORTED_OPTDIA_SCHEMA_VERSION);
    expect(parsedGz).toEqual(parsedRaw);
    expect(parsedRaw.routes).toHaveLength(2);
  });

  test("複数路線・reading 反映・空スタブ除外・stop_type(0/-1) 除外・厳格時刻正規化・行先表記解決を正しく処理する", () => {
    const gzBytes = gzipSync(strToU8(JSON.stringify(buildSampleProject())));

    const importedA = TimetableService.importTimetableBytes(
      gzBytes,
      "bus.optd",
      {
        routeId: "route_a",
      },
    );
    expect(importedA.format).toBe("optdia_project");
    expect(importedA.routeName).toBe("温泉循環線");
    expect(importedA.routeColor).toBe("#c06060");
    expect(importedA.agencyName).toBe("サンプル市交通局");
    expect(importedA.agencyUrl).toBe("https://example.invalid");
    expect(importedA.clockwise).toBe(true);
    expect(importedA.stopMetaByDirection?.outbound?.[0]).toEqual({
      name: "中央駅",
      reading: "ちゅうおうえき",
      stationNumber: "A01",
      location: { x: 0, z: 0, lat: 35.1, lon: 139.1 },
    });

    // 空スタブ列車 199 は除外され、101 / 102 の 2 便のみ
    expect(importedA.trips.map((t) => t.tripNumber)).toEqual(["101", "102"]);

    const outTrip = importedA.trips.find((t) => t.tripNumber === "101");
    expect(outTrip?.operationNumber).toBe("11S/12A");
    expect(outTrip?.destination).toBe("温泉前（終点）");
    expect(outTrip?.nextTripNumber).toBe("102");
    expect(outTrip?.stops).toEqual([
      { name: "中央駅", arrival: null, departure: "07:05", masterIndex: 0 },
      // 不正時刻 "INVALID" は生文字列混入せず null になる
      { name: "温泉前", arrival: null, departure: "07:11", masterIndex: 1 },
      { name: "温泉前", arrival: "07:20", departure: null, masterIndex: 3 },
    ]);

    const inTrip = importedA.trips.find((t) => t.tripNumber === "102");
    // train.note の 行先表記: が解決される
    expect(inTrip?.destination).toBe("中央車庫");
    expect(inTrip?.nextTripNumber).toBe("201");
    // stop_type === -1（運転停車）は除外される
    expect(inTrip?.stops).toEqual([
      { name: "温泉前", arrival: null, departure: "07:30", masterIndex: 0 },
      { name: "温泉前", arrival: "07:38", departure: "07:39", masterIndex: 2 },
      { name: "中央駅", arrival: "07:45", departure: null, masterIndex: 3 },
    ]);
  });

  test("calendar_periods が全 null の場合はダイヤ名から自動曜日推定へフォールバックする", () => {
    const project = buildSampleProject();
    project.entities.calendar_periods = [
      {
        sunday: null,
        monday: null,
        tuesday: null,
        wednesday: null,
        thursday: null,
        friday: null,
        saturday: null,
      },
    ] as unknown as typeof project.entities.calendar_periods;

    const parsed = parseOptDiaProjectBytes(strToU8(JSON.stringify(project)));
    const patterns = parsed.routes[0]?.servicePatterns ?? [];
    expect(patterns[0]?.autoMatchDays).toEqual([1, 2, 3, 4, 5]);
    expect(patterns[1]?.autoMatchDays).toEqual([0, 6]);
  });

  test("applyImportedTimetable で既定色のときのみ路線カラーが補完され、reading / stationNumber / agency が反映される", () => {
    const gzBytes = gzipSync(strToU8(JSON.stringify(buildSampleProject())));
    const imported = TimetableService.importTimetableBytes(
      gzBytes,
      "bus.optd",
      {
        routeId: "route_a",
      },
    );

    const presetDefault = PresetService.createDefault();
    expect(presetDefault.meta.routeColor).toBe(DEFAULT_ROUTE_COLOR);
    PresetService.applyImportedTimetable(presetDefault, imported);
    expect(presetDefault.meta.routeColor).toBe("#c06060");
    expect(presetDefault.meta.agencyName).toBe("サンプル市交通局");
    expect(presetDefault.directions.outbound.stops[0]!.reading).toBe(
      "ちゅうおうえき",
    );
    expect(presetDefault.directions.outbound.stops[0]!.stationNumber).toBe(
      "A01",
    );

    const presetCustom = PresetService.createDefault();
    presetCustom.meta.routeColor = "#112233";
    PresetService.applyImportedTimetable(presetCustom, imported);
    expect(presetCustom.meta.routeColor).toBe("#112233");
  });

  test("applyImportedTimetable で既存の非ゼロワールド座標を (0, 0) プレースホルダで上書きせず lat/lon のみマージする", () => {
    const gzBytes = gzipSync(strToU8(JSON.stringify(buildSampleProject())));
    const imported = TimetableService.importTimetableBytes(
      gzBytes,
      "bus.optd",
      {
        routeId: "route_a",
      },
    );

    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = [
      {
        id: "existing_station",
        name: "中央駅",
        location: { x: 120.5, y: 4.2, z: -88.3, lat: 35.0, lon: 139.0 },
      },
    ];
    PresetService.applyImportedTimetable(preset, imported);
    expect(preset.directions.outbound.stops[0]!.location).toEqual({
      x: 120.5,
      y: 4.2,
      z: -88.3,
      lat: 35.1,
      lon: 139.1,
    });

    // 既存座標が (0, 0) かつ新座標が非ゼロの場合は新座標を採用する
    const presetZero = PresetService.createDefault();
    presetZero.directions.outbound.stops = [
      {
        id: "zero_station",
        name: "中央駅",
        location: { x: 0, z: 0 },
      },
    ];
    const withWorld = {
      ...imported,
      stopMetaByDirection: {
        ...imported.stopMetaByDirection,
        outbound: [
          {
            name: "中央駅",
            location: { x: 25, y: 1, z: 50, lat: 35.2, lon: 139.2 },
          },
        ],
      },
    };
    PresetService.applyImportedTimetable(presetZero, withWorld);
    expect(presetZero.directions.outbound.stops[0]!.location).toEqual({
      x: 25,
      y: 1,
      z: 50,
      lat: 35.2,
      lon: 139.2,
    });
  });
});
