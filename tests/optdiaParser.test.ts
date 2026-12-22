/** OptDia (.optd) バージョン分岐アダプタパーサーの単体テスト */
import { describe, expect, test } from "bun:test";
import { gzipSync, strToU8 } from "fflate";
import {
  applyOptDiaRouteIntoPreset,
  resolvePreferredDirectionForTrips,
} from "../src/core/editorRouteOps.ts";
import {
  gunzipWithLimit,
  isGzipBytes,
  isOptDiaProjectBytes,
  OPTDIA_SCHEMA_ADAPTERS,
  parseOptDiaProjectBytes,
  SUPPORTED_OPTDIA_SCHEMA_VERSION,
} from "../src/core/optdiaParser.ts";
import { DEFAULT_ROUTE_COLOR, PresetService } from "../src/core/preset.ts";
import { TimetableService } from "../src/core/timetable.ts";
import type { BusTrip } from "../src/core/types.ts";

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
    delete (missingProject.metadata as Record<string, unknown>)
      .project_schema_version;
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
    expect(presetDefault.directions.outbound.stops[0].reading).toBe(
      "ちゅうおうえき",
    );
    expect(presetDefault.directions.outbound.stops[0].stationNumber).toBe(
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
    expect(preset.directions.outbound.stops[0].location).toEqual({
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
    expect(presetZero.directions.outbound.stops[0].location).toEqual({
      x: 25,
      y: 1,
      z: 50,
      lat: 35.2,
      lon: 139.2,
    });
  });

  test("複数 line_segments の直列接続境界で連続する同一 (stationId, entryId) の重複が抑止される", () => {
    const project = {
      metadata: {
        project_schema_version: SUPPORTED_OPTDIA_SCHEMA_VERSION,
      },
      entities: {
        lines: [
          {
            line_id: "l1",
            station_entries: [
              { station_entry_id: "e_a", station_id: "s_a" },
              { station_entry_id: "e_b", station_id: "s_b" },
            ],
          },
          {
            line_id: "l2",
            station_entries: [
              { station_entry_id: "e_b", station_id: "s_b" },
              { station_entry_id: "e_c", station_id: "s_c" },
            ],
          },
        ],
        stations: {
          s_a: { station_name: "A駅" },
          s_b: { station_name: "B駅" },
          s_c: { station_name: "C駅" },
        },
        diagrams: [{ diagram_id: "d1", diagram_name: "全日" }],
        routes: [
          {
            route_id: "r_concat",
            route_name: "直通線",
            line_segments: [
              {
                segment_id: "seg_1",
                line_id: "l1",
                start_station_entry: "e_a",
                end_station_entry: "e_b",
              },
              {
                segment_id: "seg_2",
                line_id: "l2",
                start_station_entry: "e_b",
                end_station_entry: "e_c",
              },
            ],
            outbound_trains: {
              t1: {
                train_number: "1",
                stops: [
                  {
                    segment_id: "seg_1",
                    station_entry_id: "e_a",
                    departure_time: "08:00:00",
                    stop_type: 1,
                  },
                  {
                    segment_id: "seg_1",
                    station_entry_id: "e_b",
                    arrival_time: "08:05:00",
                    departure_time: "08:06:00",
                    stop_type: 1,
                  },
                  {
                    segment_id: "seg_2",
                    station_entry_id: "e_c",
                    arrival_time: "08:12:00",
                    stop_type: 1,
                  },
                ],
              },
            },
            inbound_trains: {},
            trains_by_diagram: {
              d1: {
                outbound_trains: [{ train_id: "t1", operations: [] }],
                inbound_trains: [],
              },
            },
          },
        ],
      },
    };

    const parsed = parseOptDiaProjectBytes(strToU8(JSON.stringify(project)));
    const route = parsed.routes[0];
    const imported = TimetableService.toImportedTimetableFromOptDiaRoute(route);
    expect(imported.stopNamesByDirection.outbound).toEqual([
      "A駅",
      "B駅",
      "C駅",
    ]);
    expect(imported.trips[0]?.stops.map((s) => s.masterIndex)).toEqual([
      0, 1, 2,
    ]);
  });

  test("gunzipWithLimit が展開サイズ上限を超えたデータを拒否する", () => {
    const payload = strToU8("a".repeat(2048));
    const compressed = gzipSync(payload);
    expect(gunzipWithLimit(compressed, 4096).byteLength).toBe(2048);
    expect(() => gunzipWithLimit(compressed, 1024)).toThrow("展開サイズが上限");
  });

  test(".optdia 拡張子と 4KB 超〜64KB 以内にメタデータを持つ未圧縮 JSON を判別する", () => {
    expect(isOptDiaProjectBytes(strToU8("{}"), "sample.optdia")).toBe(true);
    const pad = " ".repeat(6000);
    const delayedMetaJson = `{${pad}"metadata":{"project_schema_version":"${SUPPORTED_OPTDIA_SCHEMA_VERSION}"},"entities":{}}`;
    expect(isOptDiaProjectBytes(strToU8(delayedMetaJson), "plain")).toBe(true);
  });

  test("同一停留所再訪の環状線＋segment_id 不整合時に単調進行カーソルで masterIndex を正しく解決し MasterStop.id が一意になる", () => {
    const project = {
      metadata: {
        project_schema_version: SUPPORTED_OPTDIA_SCHEMA_VERSION,
      },
      entities: {
        lines: [
          {
            line_id: "loop",
            clockwise_is_inbound: true,
            station_entries: [
              { station_entry_id: "e0", station_id: "s_city" },
              { station_entry_id: "e1", station_id: "s_mon" },
              { station_entry_id: "e2", station_id: "s_mart" },
              { station_entry_id: "e3", station_id: "s_danchi" },
              { station_entry_id: "e4", station_id: "s_mart" },
              { station_entry_id: "e5", station_id: "s_mon" },
              { station_entry_id: "e6", station_id: "s_city" },
            ],
          },
        ],
        stations: {
          s_city: { station_name: "市役所前" },
          s_mon: { station_name: "門止" },
          s_mart: { station_name: "ドリームマート前" },
          s_danchi: { station_name: "睡蓮団地" },
        },
        diagrams: [{ diagram_id: "d1", diagram_name: "全日" }],
        routes: [
          {
            route_id: "r_loop",
            route_name: "循環線",
            line_segments: [
              {
                segment_id: "seg_loop",
                line_id: "loop",
                start_station_entry: "e6",
                end_station_entry: "e0",
              },
            ],
            outbound_trains: {},
            inbound_trains: {
              t1: {
                train_number: "101",
                stops: [
                  {
                    segment_id: "seg_loop_on_split_segment",
                    station_entry_id: "e0",
                    departure_time: "07:00:00",
                    stop_type: 1,
                  },
                  {
                    segment_id: "seg_loop_on_split_segment",
                    station_entry_id: "e1",
                    arrival_time: "07:03:00",
                    departure_time: "07:03:00",
                  },
                  {
                    segment_id: "seg_loop_on_split_segment",
                    station_id: "s_mart",
                    arrival_time: "07:05:00",
                    departure_time: "07:05:00",
                    stop_type: "1",
                  },
                  {
                    segment_id: "seg_loop_on_split_segment",
                    station_entry_id: "e3",
                    arrival_time: "07:08:00",
                    departure_time: "07:10:00",
                    stop_type: null,
                  },
                  {
                    segment_id: "seg_loop_on_split_segment",
                    station_id: "s_mart",
                    arrival_time: "07:12:00",
                    departure_time: "07:12:00",
                    stop_type: "1",
                  },
                  {
                    segment_id: "seg_loop_on_split_segment",
                    station_id: "s_mon",
                    arrival_time: "07:14:00",
                    departure_time: "07:14:00",
                    stop_type: 1,
                  },
                  {
                    segment_id: "seg_loop_on_split_segment",
                    station_id: "s_city",
                    arrival_time: "07:18:00",
                    stop_type: 1,
                  },
                ],
              },
            },
            trains_by_diagram: {
              d1: {
                outbound_trains: [],
                inbound_trains: [{ train_id: "t1" }],
              },
            },
          },
        ],
      },
    };

    const parsed = parseOptDiaProjectBytes(strToU8(JSON.stringify(project)));
    const route = parsed.routes[0];
    expect(route.outboundTripCount).toBe(0);
    expect(route.inboundTripCount).toBe(1);
    expect(route.trips[0]?.stops.map((s) => s.masterIndex)).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
    expect(route.trips[0]?.stops.map((s) => s.name)).toEqual([
      "市役所前",
      "門止",
      "ドリームマート前",
      "睡蓮団地",
      "ドリームマート前",
      "門止",
      "市役所前",
    ]);

    const preset = PresetService.createDefault();
    PresetService.applyImportedTimetable(
      preset,
      TimetableService.toImportedTimetableFromOptDiaRoute(route),
    );
    const inIds = preset.directions.inbound.stops.map((s) => s.id);
    expect(new Set(inIds).size).toBe(7);
  });

  test("start_station / end_station フォールバック・Record 形式 trains_by_diagram・同一路線 subsequent_trains 優先・droppedTrainCount を処理する", () => {
    const project = {
      metadata: {
        project_schema_version: SUPPORTED_OPTDIA_SCHEMA_VERSION,
      },
      entities: {
        lines: [
          {
            line_id: "line_x",
            station_entries: [
              { station_entry_id: "ea", station_id: "sa" },
              { station_entry_id: "eb", station_id: "sb" },
              { station_entry_id: "ec", station_id: "sc" },
            ],
          },
        ],
        stations: {
          sa: { station_name: "A駅" },
          sb: { station_name: "B駅" },
          sc: { station_name: "C駅" },
        },
        diagrams: [{ diagram_id: "d1", diagram_name: "毎日" }],
        routes: [
          {
            route_id: "r1",
            route_name: "本線",
            line_segments: [
              {
                segment_id: "seg_x",
                line_id: "line_x",
                start_station: "sa",
                end_station: "sc",
              },
            ],
            outbound_trains: {
              t_a: {
                train_number: "1",
                stops: [
                  {
                    station_id: "sa",
                    departure_time: "26:10:00",
                    stop_type: 1,
                  },
                  {
                    station_id: "sc",
                    arrival_time: "36:05:00",
                    stop_type: 1,
                  },
                ],
              },
              t_dropped: {
                train_number: "9",
                stops: [
                  {
                    station_id: "sa",
                    departure_time: "",
                    arrival_time: "",
                    stop_type: 1,
                  },
                ],
              },
              t_next: {
                train_number: "LOCAL-2",
                stops: [
                  {
                    station_id: "sa",
                    departure_time: "08:00:00",
                    stop_type: 1,
                  },
                ],
              },
            },
            inbound_trains: {},
            trains_by_diagram: {
              d1: {
                outbound_train_order: ["t_a", "t_next"],
                outbound_trains: {
                  t_next: { operations: [] },
                  t_a: {
                    subsequent_trains: [{ train_id: "t_next" }],
                  },
                  t_dropped: { train_id: "t_dropped" },
                },
                inbound_trains: {},
              },
            },
          },
          {
            route_id: "r2",
            route_name: "別線",
            line_segments: [
              {
                segment_id: "seg_y",
                line_id: "line_x",
                start_station: "sa",
                end_station: "sc",
              },
            ],
            outbound_trains: {
              // 別路線で同じ train_id が上書きされても r1 の解決では同一路線 LOCAL-2 が優先される
              t_next: {
                train_number: "OTHER-99",
                stops: [
                  {
                    station_id: "sa",
                    departure_time: "09:00:00",
                    stop_type: 1,
                  },
                ],
              },
            },
            inbound_trains: {},
            trains_by_diagram: {
              d1: {
                outbound_trains: {
                  t_next: { operations: [] },
                },
              },
            },
          },
        ],
      },
    };

    const parsed = parseOptDiaProjectBytes(strToU8(JSON.stringify(project)));
    const r1 = parsed.routes[0];
    expect(r1.trips.map((t) => t.tripNumber)).toEqual(["1", "LOCAL-2"]);
    expect(r1.trips[0]?.stops.map((s) => s.departure ?? s.arrival)).toEqual([
      "26:10",
      "36:05",
    ]);
    expect(r1.trips[0]?.nextTripNumber).toBe("LOCAL-2");
    expect(r1.droppedTrainCount).toBe(1);

    const preset = PresetService.createDefault();
    const outcome = applyOptDiaRouteIntoPreset(preset, r1, "test.optdia");
    expect(outcome.kind).toBe("applied");
    if (outcome.kind === "applied") {
      expect(outcome.notice).toContain("（時刻未入力等の 1 便を除外）");
    }
  });

  test("resolvePreferredDirectionForTrips が片方向・両方向・パターン指定で適切な方向を返す", () => {
    const makeTrip = (
      id: string,
      patternId: string,
      direction: "outbound" | "inbound",
    ): BusTrip => ({
      id,
      patternId,
      direction,
      tripNumber: id,
      operationNumber: "",
      destination: "",
      stops: [],
    });

    const inboundOnly = [makeTrip("1", "p1", "inbound")];
    expect(resolvePreferredDirectionForTrips(inboundOnly, "outbound")).toBe(
      "inbound",
    );
    expect(resolvePreferredDirectionForTrips(inboundOnly, "inbound")).toBe(
      "inbound",
    );

    const outboundOnly = [makeTrip("1", "p1", "outbound")];
    expect(resolvePreferredDirectionForTrips(outboundOnly, "inbound")).toBe(
      "outbound",
    );

    const mixed = [
      makeTrip("1", "p1", "outbound"),
      makeTrip("2", "p1", "inbound"),
      makeTrip("3", "p2", "inbound"),
    ];
    expect(resolvePreferredDirectionForTrips(mixed, "outbound", "p1")).toBe(
      "outbound",
    );
    expect(resolvePreferredDirectionForTrips(mixed, "outbound", "p2")).toBe(
      "inbound",
    );
    expect(resolvePreferredDirectionForTrips([], "outbound")).toBe("outbound");
  });
});
