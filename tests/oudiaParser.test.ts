/** OuDiaSecond (.oud2 / 1.18) パーサーの単体テスト */
import { describe, expect, test } from "bun:test";
import {
  convertWin32ColorToHex,
  decodeTimetableBytes,
  extractDestinationFromRemarks,
  LEGACY_OUDIA_UNSUPPORTED_MESSAGE,
  normalizeOuDiaClock,
  parseOuDiaBytes,
  parseOuDiaText,
} from "../src/core/oudiaParser.ts";
import {
  LEGACY_CSV_UNSUPPORTED_MESSAGE,
  TimetableService,
} from "../src/core/timetable.ts";

const SAMPLE_OUD2_118 = [
  "\uFEFFFileType=OuDiaSecond.1.18",
  "Rosen.",
  "Rosenmei=サンプル幹線",
  "KitenJikoku=400",
  "Eki.",
  "Ekimei=起点駅",
  "EkiTrack2Cont.",
  "EkiTrack2.",
  "TrackName=1番",
  "JikokuhyouBackColor=00112233",
  ".",
  ".",
  "OuterTerminal.",
  "OuterTerminalEkimei=空港連絡",
  ".",
  ".",
  "Eki.",
  "Ekimei=市役所前",
  ".",
  "Eki.",
  "Ekimei=公園前",
  ".",
  "Eki.",
  "Ekimei=終点港",
  "OuterTerminal.",
  "OuterTerminalEkimei=フェリー埠頭",
  ".",
  ".",
  "Ressyasyubetsu.",
  "Syubetsumei=普通",
  "DiagramSenColor=00CC6622",
  "JikokuhyouBackColor=00FFFFFF",
  ".",
  "Dia.",
  "DiaName=平日ダイヤ",
  "Kudari.",
  "Ressya.",
  "Houkou=Kudari",
  "Ressyabangou=101",
  "Operation0B=5/$",
  "Operation3A=5/$0",
  "EkiJikoku=1;730$0,1;735/737$1,2;,1;745/$0",
  "Bikou=行先表記:特別港",
  ".",
  "Ressya.",
  "Houkou=Kudari",
  "Ressyabangou=103",
  "OperationNumber0=OP-7",
  "OuterShuchaku=0$805",
  "EkiJikoku=,1;2355$0,3;,1;005/$0",
  ".",
  ".",
  "Nobori.",
  "Ressya.",
  "Houkou=Nobori",
  "Ressyabangou=102",
  "OperationNumber0=OP-7",
  "EkiJikoku=1;830$0,2;,1;842/843$0,1;850/$0",
  "Bikou=折り返し急行",
  ".",
  ".",
  ".",
  "DispProp.",
  "OperationTableFont=10;MS Gothic",
  "JikokuhyouBackColor=00ABCDEF",
  ".",
  "Dia.",
  "DiaName=土休日",
  "Kudari.",
  "Ressya.",
  "Ressyabangou=201",
  "EkiJikoku=1;900$0,1;905$0,1;910$0,1;920/$0",
  ".",
  ".",
  ".",
  ".",
].join("\r\n");

describe("OuDiaSecond 1.18 パーサーと旧形式拒否", () => {
  test("UTF-8 BOM 付き .oud2 をデコードし、旧 FileType=OuDia. (.oud) と新規 .csv を明快に拒否する", () => {
    const utf8Bytes = new TextEncoder().encode(SAMPLE_OUD2_118);
    const decoded = decodeTimetableBytes(utf8Bytes);
    expect(decoded.startsWith("FileType=OuDiaSecond.1.18")).toBe(true);

    // UTF-8 の旧 .oud
    const legacyUtf8 = "FileType=OuDia.1.02\r\nRosen.\r\n.\r\n";
    expect(() => parseOuDiaText(legacyUtf8)).toThrow(
      LEGACY_OUDIA_UNSUPPORTED_MESSAGE,
    );

    // Shift_JIS バイト列の旧 .oud
    const encAscii = (s: string) => Array.from(new TextEncoder().encode(s));
    const legacySjis = new Uint8Array([
      ...encAscii("FileType=OuDia.1.02\r\nRosen.\r\nRosenmei="),
      0x92,
      0xac,
      0x97,
      0xd1,
      ...encAscii("\r\n.\r\n"),
    ]);
    expect(() => parseOuDiaBytes(legacySjis)).toThrow(
      LEGACY_OUDIA_UNSUPPORTED_MESSAGE,
    );

    // 新規 .csv 読込の拒否
    expect(() =>
      TimetableService.importTimetableBytes(
        new TextEncoder().encode("列車番号,,101\n"),
        "timetable.csv",
      ),
    ).toThrow(LEGACY_CSV_UNSUPPORTED_MESSAGE);
  });

  test("convertWin32ColorToHex が 00BBGGRR を小文字 #rrggbb へ変換し、備考から行先表記を抽出する", () => {
    expect(convertWin32ColorToHex("00CC6622")).toBe("#2266cc");
    expect(convertWin32ColorToHex("0000FF00")).toBe("#00ff00");
    expect(convertWin32ColorToHex("FFFFFF")).toBe("#ffffff");
    expect(convertWin32ColorToHex("invalid")).toBeUndefined();

    expect(extractDestinationFromRemarks("行先表記:特別港")).toBe("特別港");
    expect(extractDestinationFromRemarks("注意\\n行先表記：中央車庫")).toBe(
      "中央車庫",
    );
    expect(extractDestinationFromRemarks("通常の備考")).toBe("");
  });

  test("番線指定先行除去・Operation0B/A誤爆防止・OuterTerminal/行先表記解決・深夜越え時刻整合・階層分離を正確に処理する", () => {
    const parsed = parseOuDiaText(SAMPLE_OUD2_118);

    expect(parsed.fileTypeVersion).toBe("1.18");
    expect(parsed.kitenJikoku).toBe("04:00");
    expect(parsed.routeName).toBe("サンプル幹線");
    // Ressyasyubetsu. の DiagramSenColor のみが抽出され、EkiTrack2 / DispProp の BackColor と混同されない
    expect(parsed.trainTypeColors).toEqual({ "0": "#2266cc" });

    expect(parsed.outboundStopNames).toEqual([
      "起点駅",
      "市役所前",
      "公園前",
      "終点港",
    ]);
    expect(parsed.inboundStopNames).toEqual([
      "終点港",
      "公園前",
      "市役所前",
      "起点駅",
    ]);

    // 101 便: 始発 1;730$0 / 途中着発 1;735/737$1 / 通過 2; / 終着 1;745/$0
    const t101 = parsed.trips.find((t) => t.tripNumber === "101");
    expect(t101).toBeDefined();
    // Operation0B / Operation3A は運用番号として誤抽出されない
    expect(t101?.operationNumber).toBe("");
    // Bikou の 行先表記: が最優先
    expect(t101?.destination).toBe("特別港");
    expect(t101?.stops).toEqual([
      { name: "起点駅", arrival: null, departure: "07:30", masterIndex: 0 },
      {
        name: "市役所前",
        arrival: "07:35",
        departure: "07:37",
        masterIndex: 1,
      },
      { name: "終点港", arrival: "07:45", departure: null, masterIndex: 3 },
    ]);

    // 103 便: 明示 OperationNumber0、OuterShuchaku 解決、深夜越え (23:55 -> 00:05)
    const t103 = parsed.trips.find((t) => t.tripNumber === "103");
    expect(t103?.operationNumber).toBe("OP-7");
    expect(t103?.destination).toBe("フェリー埠頭");
    expect(t103?.stops).toEqual([
      { name: "市役所前", arrival: null, departure: "23:55", masterIndex: 1 },
      { name: "終点港", arrival: "00:05", departure: null, masterIndex: 3 },
    ]);

    // 上り 102 便: 上り進行順で正しい masterIndex
    const t102 = parsed.trips.find((t) => t.tripNumber === "102");
    expect(t102?.direction).toBe("inbound");
    expect(t102?.destination).toBe("起点駅");
    expect(t102?.stops).toEqual([
      { name: "終点港", arrival: null, departure: "08:30", masterIndex: 0 },
      {
        name: "市役所前",
        arrival: "08:42",
        departure: "08:43",
        masterIndex: 2,
      },
      { name: "起点駅", arrival: "08:50", departure: null, masterIndex: 3 },
    ]);

    // 便 ID の全パターン・全方向一意性
    expect(new Set(parsed.trips.map((t) => t.id)).size).toBe(
      parsed.trips.length,
    );
  });

  test("EkiJikoku のトークン数と Eki. 駅数が不一致の場合はエラーを送出する", () => {
    const broken = [
      "FileType=OuDiaSecond.1.18",
      "Rosen.",
      "Rosenmei=駅数不一致テスト",
      "Eki.",
      "Ekimei=A",
      ".",
      "Eki.",
      "Ekimei=B",
      ".",
      "Dia.",
      "DiaName=毎日",
      "Kudari.",
      "Ressya.",
      "Ressyabangou=999",
      "EkiJikoku=1;800$0", // 2駅に対して1トークン
      ".",
      ".",
      ".",
      ".",
    ].join("\r\n");
    expect(() => parseOuDiaText(broken)).toThrow("一致しません");
  });

  test("normalizeOuDiaClock が HMM / HHMM / HMMSS / HHMMSS を HH:MM へ正規化する", () => {
    expect(normalizeOuDiaClock("000")).toBe("00:00");
    expect(normalizeOuDiaClock("800")).toBe("08:00");
    expect(normalizeOuDiaClock("0905")).toBe("09:05");
    expect(normalizeOuDiaClock("91530")).toBe("09:15");
    expect(normalizeOuDiaClock("103245")).toBe("10:32");
    expect(normalizeOuDiaClock("2415")).toBe("24:15");
    expect(normalizeOuDiaClock("36:00")).toBe("36:00");
    expect(normalizeOuDiaClock("99:59")).toBe("99:59");
    expect(normalizeOuDiaClock("100:00")).toBeNull();
    expect(normalizeOuDiaClock("-1:00")).toBeNull();
    expect(normalizeOuDiaClock("bad")).toBeNull();
    expect(normalizeOuDiaClock("")).toBeNull();
  });
});
