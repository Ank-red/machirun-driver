/** OptDia パーサーの単体テスト */
import { describe, expect, test } from "bun:test";
import { gzipSync, strToU8 } from "fflate";
import {
  gunzipWithLimit,
  isGzipBytes,
  isOptDiaProjectBytes,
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
        ? { title: "町林サンプル" }
        : {
            project_schema_version: schemaVersion,
            title: "町林サンプル",
          },
    entities: {
      lines: [
        {
          line_id: "line_main",
          line_color: "#C06060",
          station_entries: [
            { station_entry_id: "e_start", station_id: "s_station" },
            { station_entry_id: "e_mid", station_id: "s_onsen" },
            { station_entry_id: "e_pass", station_id: "s_park" },
            // 同一駅名（熱凪温泉）を別 station_entry_id で重複配置
            { station_entry_id: "e_end", station_id: "s_onsen" },
          ],
        },
        {
          line_id: "line_sub",
          line_color: "invalid",
          station_entries: [
            { station_entry_id: "e_s1", station_id: "s_station" },
            { station_entry_id: "e_s2", station_id: "s_park" },
          ],
        },
      ],
      stations: {
        s_station: { station_name: "町林駅" },
        s_onsen: { station_name: "熱凪温泉" },
        s_park: { station_name: "中央公園" },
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
          route_name: "熱凪線（循環）",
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
                  arrival_time: "07:10:00",
                  departure_time: "07:11:00",
                  stop_type: 1,
                },
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_pass",
                  departure_time: "07:14:00",
                  stop_type: 2, // 通過
                },
                {
                  segment_id: "seg_1",
                  station_entry_id: "e_end",
                  arrival_time: "07:20:45",
                  stop_type: 1,
                },
              ],
            },
          },
          inbound_trains: {
            t_in_1: {
              train_number: "102",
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
                  stop_type: 3, // 経由なし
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
                    { operation_id: "op_1" }, // 重複は除外
                  ],
                  destination: "熱凪温泉（終点）",
                  subsequent_trains: [{ train_id: "t_in_1" }],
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

describe("OptDia プロジェクト (.optd / JSON) パーサー", () => {
  test("gzip 圧縮 .optd と未圧縮 UTF-8 JSON（BOM 付き）の双方を読み込める", () => {
    const jsonText = JSON.stringify(buildSampleProject());
    const rawBytes = strToU8(`\uFEFF${jsonText}`);
    const gzBytes = gzipSync(strToU8(jsonText));

    expect(isGzipBytes(rawBytes)).toBe(false);
    expect(isGzipBytes(gzBytes)).toBe(true);
    expect(isOptDiaProjectBytes(rawBytes, "町林市営バス")).toBe(true);
    expect(isOptDiaProjectBytes(gzBytes, "町林市営バス.optd")).toBe(true);
    expect(isOptDiaProjectBytes(strToU8("列車番号,101\n"), "dia.csv")).toBe(
      false,
    );

    const parsedRaw = parseOptDiaProjectBytes(rawBytes);
    const parsedGz = parseOptDiaProjectBytes(gzBytes);

    expect(parsedRaw.schemaVersion).toBe(SUPPORTED_OPTDIA_SCHEMA_VERSION);
    expect(parsedGz).toEqual(parsedRaw);
    expect(parsedRaw.routes).toHaveLength(2);
  });

  test("project_schema_version が 2026.11.001 以外の場合は拒否する", () => {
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

  test("複数路線・同一駅名重複・上り反転・通過除外・時刻正規化・運用/連続便・曜日を正しく解析する", () => {
    const gzBytes = gzipSync(strToU8(JSON.stringify(buildSampleProject())));

    const importedA = TimetableService.importTimetableBytes(
      gzBytes,
      "bus.optd",
      {
        routeId: "route_a",
      },
    );
    expect(importedA.format).toBe("optdia_project");
    expect(importedA.routeName).toBe("熱凪線（循環）");
    expect(importedA.routeColor).toBe("#c06060");
    expect(importedA.directions).toEqual(["outbound", "inbound"]);
    expect(importedA.stopNamesByDirection.outbound).toEqual([
      "町林駅",
      "熱凪温泉",
      "中央公園",
      "熱凪温泉",
    ]);
    expect(importedA.stopNamesByDirection.inbound).toEqual([
      "熱凪温泉",
      "中央公園",
      "熱凪温泉",
      "町林駅",
    ]);
    expect(importedA.servicePatterns).toEqual([
      { id: "diag_weekday", name: "平日", autoMatchDays: [1, 2, 3, 4, 5] },
      { id: "diag_holiday", name: "土休日", autoMatchDays: [0, 6] },
    ]);

    const outTrip = importedA.trips.find((t) => t.tripNumber === "101");
    expect(outTrip).toBeDefined();
    expect(outTrip?.operationNumber).toBe("11S/12A");
    expect(outTrip?.destination).toBe("熱凪温泉（終点）");
    expect(outTrip?.nextTripNumber).toBe("102");
    expect(outTrip?.remarks).toBe("始発便");
    expect(outTrip?.stops).toEqual([
      { name: "町林駅", arrival: null, departure: "07:05", masterIndex: 0 },
      {
        name: "熱凪温泉",
        arrival: "07:10",
        departure: "07:11",
        masterIndex: 1,
      },
      { name: "熱凪温泉", arrival: "07:20", departure: null, masterIndex: 3 },
    ]);

    const inTrip = importedA.trips.find((t) => t.tripNumber === "102");
    expect(inTrip).toBeDefined();
    expect(inTrip?.operationNumber).toBe("11S");
    // destination 未指定時は最終停車駅名へフォールバック
    expect(inTrip?.destination).toBe("町林駅");
    // 別路線を跨ぐ subsequent_trains（文字列形式）も解決
    expect(inTrip?.nextTripNumber).toBe("201");
    expect(inTrip?.stops).toEqual([
      { name: "熱凪温泉", arrival: null, departure: "07:30", masterIndex: 0 },
      {
        name: "熱凪温泉",
        arrival: "07:38",
        departure: "07:39",
        masterIndex: 2,
      },
      { name: "町林駅", arrival: "07:45", departure: null, masterIndex: 3 },
    ]);

    const importedB = TimetableService.importTimetableBytes(
      gzBytes,
      "bus.optd",
      {
        routeId: "route_b",
      },
    );
    expect(importedB.routeName).toBe("公園シャトル");
    expect(importedB.routeColor).toBeUndefined();
    expect(importedB.trips).toHaveLength(1);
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

  test("applyImportedTimetable で既定色のときのみ路線カラーが補完される", () => {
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

    const presetCustom = PresetService.createDefault();
    presetCustom.meta.routeColor = "#112233";
    PresetService.applyImportedTimetable(presetCustom, imported);
    expect(presetCustom.meta.routeColor).toBe("#112233");
  });

  test("gunzipWithLimit が展開サイズ上限を超えたデータを拒否する", () => {
    const payload = strToU8("a".repeat(2048));
    const compressed = gzipSync(payload);
    expect(gunzipWithLimit(compressed, 4096).byteLength).toBe(2048);
    expect(() => gunzipWithLimit(compressed, 1024)).toThrow("展開サイズが上限");
  });
});
