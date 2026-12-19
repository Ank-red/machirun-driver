/** OuDia パーサーの単体テスト */
import { describe, expect, test } from "bun:test";
import {
  decodeTimetableBytes,
  normalizeOuDiaClock,
  parseOuDiaBytes,
  parseOuDiaText,
} from "../src/core/oudiaParser.ts";
import { TimetableService } from "../src/core/timetable.ts";

const SAMPLE_OUD2 = [
  "\uFEFFFileType=OuDiaSecond.1.16",
  "Rosen.",
  "Rosenmei=町林本線",
  "Eki.",
  "Ekimei=町林駅",
  ".",
  "Eki.",
  "Ekimei=市役所前",
  ".",
  "Eki.",
  "Ekimei=中央公園",
  ".",
  "Eki.",
  "Ekimei=港ターミナル",
  ".",
  "Dia.",
  "DiaName=平日ダイヤ",
  "Kudari.",
  "Ressya.",
  "Houkou=Kudari",
  "Ressyabangou=101",
  "OperationNumber0=A1",
  "EkiJikoku=1;800,1;805/806,2;,1;820/",
  "Bikou=快速便",
  ".",
  "Ressya.",
  "Houkou=Kudari",
  "Ressyabangou=103",
  "OperationNumber0=A2",
  "EkiJikoku=,1;91530,3;,1;93045/",
  ".",
  ".",
  "Nobori.",
  "Ressya.",
  "Houkou=Nobori",
  "Ressyabangou=102",
  "OperationNumber0=A1",
  // 上り EkiJikoku は上り進行順（港ターミナル -> 中央公園 -> 市役所前 -> 町林駅）
  "EkiJikoku=1;830,2;,1;842/843,1;850/",
  "Bikou=折り返し急行",
  ".",
  ".",
  ".",
  "Dia.",
  "DiaName=土休日",
  "Kudari.",
  "Ressya.",
  "Ressyabangou=201",
  "EkiJikoku=1;900,1;905,1;910,1;920/",
  ".",
  ".",
  ".",
  ".",
].join("\r\n");

describe("OuDia / OuDiaSecond パーサーと文字コード自動判別", () => {
  test("UTF-8 BOM 付き .oud2 と Shift_JIS (CP932) .oud の双方を自動判別デコードできる", () => {
    const utf8Bytes = new TextEncoder().encode(SAMPLE_OUD2);
    const decodedUtf8 = decodeTimetableBytes(utf8Bytes);
    expect(decodedUtf8.startsWith("FileType=OuDiaSecond")).toBe(true);
    expect(decodedUtf8).toContain("町林本線");

    // Shift_JIS バイト列で最小の .oud データを構築（"町林" = 92 AC 97 D1, "駅" = 89 77, "港" = 8D 60）
    const encAscii = (s: string) => Array.from(new TextEncoder().encode(s));
    const sjisBytes = new Uint8Array([
      ...encAscii("FileType=OuDia.1.02\r\nRosen.\r\nRosenmei="),
      0x92,
      0xac,
      0x97,
      0xd1, // 町林
      ...encAscii("\r\nEki.\r\nEkimei="),
      0x92,
      0xac,
      0x97,
      0xd1,
      0x89,
      0x77, // 町林駅
      ...encAscii("\r\n.\r\nEki.\r\nEkimei="),
      0x8d,
      0x60, // 港
      ...encAscii(
        "\r\n.\r\nDia.\r\nDiaName=Test\r\nKudari.\r\nRessya.\r\nRessyabangou=1\r\nEkiJikoku=1;700,1;715/\r\n.\r\n.\r\n.\r\n.\r\n",
      ),
    ]);

    const parsedSjis = parseOuDiaBytes(sjisBytes);
    expect(parsedSjis.routeName).toBe("町林");
    expect(parsedSjis.outboundStopNames).toEqual(["町林駅", "港"]);
    expect(parsedSjis.inboundStopNames).toEqual(["港", "町林駅"]);
    expect(parsedSjis.trips).toHaveLength(1);
    expect(parsedSjis.trips[0].destination).toBe("港");
  });

  test("normalizeOuDiaClock が HMM / HHMM / HMMSS / HHMMSS を HH:MM へ正規化する", () => {
    expect(normalizeOuDiaClock("800")).toBe("08:00");
    expect(normalizeOuDiaClock("0905")).toBe("09:05");
    expect(normalizeOuDiaClock("91530")).toBe("09:15");
    expect(normalizeOuDiaClock("103245")).toBe("10:32");
    expect(normalizeOuDiaClock("2415")).toBe("24:15");
    expect(normalizeOuDiaClock("")).toBeNull();
  });

  test("上り (Nobori.) の逆順 EkiJikoku が上り進行順マスター停留所と正しい masterIndex へ解決され、通過・非経由が除外される", () => {
    const parsed = parseOuDiaText(SAMPLE_OUD2);

    expect(parsed.routeName).toBe("町林本線");
    expect(parsed.outboundStopNames).toEqual([
      "町林駅",
      "市役所前",
      "中央公園",
      "港ターミナル",
    ]);
    // 上りマスター停留所は下りの完全逆順（上り進行順）
    expect(parsed.inboundStopNames).toEqual([
      "港ターミナル",
      "中央公園",
      "市役所前",
      "町林駅",
    ]);

    // DiaName から曜日自動選択ルールが推定される
    expect(parsed.servicePatterns).toEqual([
      { id: "dia_1", name: "平日ダイヤ", autoMatchDays: [1, 2, 3, 4, 5] },
      { id: "dia_2", name: "土休日", autoMatchDays: [0, 6] },
    ]);

    // 下り 101 便: 中央公園(2;)通過を除外し、masterIndex 0, 1, 3 を保持
    const trip101 = parsed.trips.find((t) => t.tripNumber === "101");
    expect(trip101).toBeDefined();
    expect(trip101?.direction).toBe("outbound");
    expect(trip101?.operationNumber).toBe("A1");
    expect(trip101?.destination).toBe("港ターミナル");
    expect(trip101?.remarks).toBe("快速便");
    expect(trip101?.stops).toEqual([
      { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
      {
        name: "市役所前",
        arrival: "08:05",
        departure: "08:06",
        masterIndex: 1,
      },
      {
        name: "港ターミナル",
        arrival: "08:20",
        departure: null,
        masterIndex: 3,
      },
    ]);

    // 下り 103 便: 始発空欄・中央公園(3;)経由なし除外、秒付き時刻を HH:MM 正規化
    const trip103 = parsed.trips.find((t) => t.tripNumber === "103");
    expect(trip103?.stops).toEqual([
      { name: "市役所前", arrival: null, departure: "09:15", masterIndex: 1 },
      {
        name: "港ターミナル",
        arrival: "09:30",
        departure: null,
        masterIndex: 3,
      },
    ]);

    // 上り 102 便: 上り進行順で 港ターミナル(0) -> [中央公園(1)通過] -> 市役所前(2) -> 町林駅(3)
    const trip102 = parsed.trips.find((t) => t.tripNumber === "102");
    expect(trip102).toBeDefined();
    expect(trip102?.direction).toBe("inbound");
    expect(trip102?.operationNumber).toBe("A1");
    expect(trip102?.destination).toBe("町林駅");
    expect(trip102?.remarks).toBe("折り返し急行");
    expect(trip102?.stops).toEqual([
      {
        name: "港ターミナル",
        arrival: null,
        departure: "08:30",
        masterIndex: 0,
      },
      {
        name: "市役所前",
        arrival: "08:42",
        departure: "08:43",
        masterIndex: 2,
      },
      { name: "町林駅", arrival: "08:50", departure: null, masterIndex: 3 },
    ]);
  });

  test("OptDia CSV で方向指定・運転日パターン振分・通過記号除外・連続する列車フッターを読み取れる", () => {
    const csv = [
      "列車番号,,101,102",
      "運転日,,平日,土休日",
      "運用番号,,U1,U2",
      "行き先,,,",
      "港ターミナル,発,08:00,09:00",
      "中央公園,着,レ,09:05",
      "中央公園,発,レ,09:06",
      "町林駅,着,08:15,09:15",
      "連続する列車,,104,106",
      "備考,,折り返しあり,休日便",
    ].join("\n");

    const imported = TimetableService.importOptDiaCsv(csv, "inbound");
    expect(imported.stopNames).toEqual(["港ターミナル", "中央公園", "町林駅"]);
    expect(
      imported.servicePatterns.map((p) => [p.name, p.autoMatchDays]),
    ).toEqual([
      ["平日", [1, 2, 3, 4, 5]],
      ["土休日", [0, 6]],
    ]);

    expect(imported.trips).toHaveLength(2);
    expect(imported.trips[0].direction).toBe("inbound");
    expect(imported.trips[0].nextTripNumber).toBe("104");
    expect(imported.trips[0].remarks).toBe("折り返しあり");
    expect(imported.trips[0].destination).toBe("町林駅"); // 空欄のため最終停車駅へフォールバック
    expect(imported.trips[0].stops.map((s) => [s.name, s.masterIndex])).toEqual(
      [
        ["港ターミナル", 0],
        ["町林駅", 2],
      ],
    );
  });
});
