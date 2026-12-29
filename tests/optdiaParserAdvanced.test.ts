/** OptDia (.optd) 環状線・複数路線・方向解決の単体テスト */
import { describe, expect, test } from "bun:test";
import { gzipSync, strToU8 } from "fflate";
import {
  applyOptDiaRouteIntoPreset,
  resolvePreferredDirectionForTrips,
} from "../src/core/editorRouteModel.ts";
import {
  gunzipWithLimit,
  isOptDiaProjectBytes,
  parseOptDiaProjectBytes,
  SUPPORTED_OPTDIA_SCHEMA_VERSION,
} from "../src/core/optdiaParser.ts";
import { PresetService } from "../src/core/preset.ts";
import { TimetableService } from "../src/core/timetable.ts";
import type { BusTrip } from "../src/core/types.ts";

describe("OptDia 拡張パーサー・環状線・方向解決", () => {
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
    const route = parsed.routes[0]!;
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
    const route = parsed.routes[0]!;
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
    const r1 = parsed.routes[0]!;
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
