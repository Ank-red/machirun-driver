/** Excel (.xlsx) / OpenDocument (.ods) ダイヤ取込の単体テスト */
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import {
  formatExcelSerialTime,
  isLegacyXlsBytes,
  LEGACY_XLS_UNSUPPORTED_MESSAGE,
} from "../src/core/spreadsheetWorkbook.ts";
import { TimetableService } from "../src/core/timetable.ts";

function buildMinimalXlsxBytes(params: {
  sharedStringsXml: string;
  stylesXml: string;
  sheets: { name: string; xml: string }[];
}): Uint8Array {
  const entries: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>`,
    ),
    "xl/sharedStrings.xml": strToU8(params.sharedStringsXml),
    "xl/styles.xml": strToU8(params.stylesXml),
  };

  const sheetTags = params.sheets
    .map(
      (s, i) =>
        `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join("");
  const relTags = params.sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join("");

  entries["xl/workbook.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetTags}</sheets></workbook>`,
  );
  entries["xl/_rels/workbook.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relTags}</Relationships>`,
  );

  params.sheets.forEach((s, i) => {
    entries[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(s.xml);
  });

  return zipSync(entries);
}

function buildMinimalOdsBytes(contentXml: string): Uint8Array {
  return zipSync({
    mimetype: strToU8("application/vnd.oasis.opendocument.spreadsheet"),
    "content.xml": strToU8(contentXml),
  });
}

describe("Excel (.xlsx) ダイヤ読み込み", () => {
  test("formatExcelSerialTime が浮動小数点誤差と秒切り捨てを正しく処理する", () => {
    expect(formatExcelSerialTime(485 / 1440)).toBe("08:05");
    expect(formatExcelSerialTime((485 * 60 + 45) / 86_400)).toBe("08:05");
    expect(formatExcelSerialTime(46_384 + 9.5 / 24)).toBe("09:30");
  });

  test("OptDia 2列着発形式・ふりがな <rPh> 除外・時刻シリアル値・セル結合・複数シート上下線を読み込む", () => {
    const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>列車番号</t></si>
        <si><t>運転日</t></si>
        <si><t>運用番号</t></si>
        <si><t>連続する列車</t></si>
        <si><t>町林駅</t><rPh sb="0" eb="3"><t>マチバヤシエキ</t></rPh></si>
        <si><t>中央公園</t></si>
        <si><t>港ターミナル</t></si>
        <si><t>発</t></si>
        <si><t>着</t></si>
        <si><t>平日</t></si>
        <si><t>A01</t></si>
        <si><t>102M</t></si>
        <si><t>101M</t></si>
        <si><t>レ</t></si>
      </sst>`;

    const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
      <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <numFmts count="1"><numFmt numFmtId="165" formatCode="h:mm"/></numFmts>
        <cellXfs count="2">
          <xf numFmtId="0"/>
          <xf numFmtId="165"/>
        </cellXfs>
      </styleSheet>`;

    const outboundXml = `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>12</v></c><c r="D1" t="inlineStr"><is><t>103M</t></is></c></row>
          <row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2" t="s"><v>9</v></c><c r="D2" t="s"><v>9</v></c></row>
          <row r="3"><c r="A3" t="s"><v>2</v></c><c r="C3" t="s"><v>10</v></c><c r="D3" t="inlineStr"><is><t>A02</t></is></c></row>
          <row r="4"><c r="A4" t="s"><v>3</v></c><c r="C4" t="s"><v>11</v></c></row>
          <row r="5"><c r="A5" t="s"><v>4</v></c><c r="B5" t="s"><v>7</v></c><c r="C5" s="1"><v>${8 / 24}</v></c><c r="D5" s="1"><v>${9 / 24}</v></c></row>
          <row r="6"><c r="A6" t="s"><v>5</v></c><c r="B6" t="s"><v>8</v></c><c r="C6" s="1"><v>${(8 * 60 + 10) / 1440}</v></c><c r="D6" t="s"><v>13</v></c></row>
          <row r="7"><c r="B7" t="s"><v>7</v></c><c r="C7" s="1"><v>${(8 * 60 + 12) / 1440}</v></c><c r="D7" t="s"><v>13</v></c></row>
          <row r="8"><c r="A8" t="s"><v>6</v></c><c r="B8" t="s"><v>8</v></c><c r="C8" s="1"><v>${(8 * 60 + 25) / 1440}</v></c><c r="D8" s="1"><v>${(9 * 60 + 20) / 1440}</v></c></row>
        </sheetData>
        <mergeCells count="1"><mergeCell ref="A6:A7"/></mergeCells>
      </worksheet>`;

    const inboundHorizontalXml = `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1">
            <c r="A1" t="inlineStr"><is><t>便番号</t></is></c>
            <c r="B1" t="inlineStr"><is><t>運用番号</t></is></c>
            <c r="C1" t="inlineStr"><is><t>港ターミナル[発]</t></is></c>
            <c r="D1" t="inlineStr"><is><t>中央公園</t></is></c>
            <c r="E1" t="inlineStr"><is><t>町林駅[着]</t></is></c>
          </row>
          <row r="2">
            <c r="A2" t="inlineStr"><is><t>102M</t></is></c>
            <c r="B2" t="inlineStr"><is><t>A01</t></is></c>
            <c r="C2" t="inlineStr"><is><t>08:40</t></is></c>
            <c r="D2" t="inlineStr"><is><t>08:52/08:53</t></is></c>
            <c r="E2" t="inlineStr"><is><t>09:05</t></is></c>
          </row>
        </sheetData>
      </worksheet>`;

    const xlsxBytes = buildMinimalXlsxBytes({
      sharedStringsXml,
      stylesXml,
      sheets: [
        { name: "平日_下り", xml: outboundXml },
        { name: "平日_上り", xml: inboundHorizontalXml },
      ],
    });

    const imported = TimetableService.importTimetableBytes(
      xlsxBytes,
      "町林本線_ダイヤ.xlsx",
    );
    expect(imported.format).toBe("xlsx");
    expect(imported.routeName).toBe("町林本線");
    expect(imported.stopNamesByDirection.outbound).toEqual([
      "町林駅",
      "中央公園",
      "港ターミナル",
    ]);
    expect(imported.stopNamesByDirection.inbound).toEqual([
      "港ターミナル",
      "中央公園",
      "町林駅",
    ]);
    expect(imported.trips).toHaveLength(3);

    const trip101 = imported.trips.find((t) => t.tripNumber === "101M")!;
    expect(trip101.direction).toBe("outbound");
    expect(trip101.operationNumber).toBe("A01");
    expect(trip101.nextTripNumber).toBe("102M");
    expect(trip101.destination).toBe("港ターミナル");
    expect(trip101.stops).toEqual([
      { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
      {
        name: "中央公園",
        arrival: "08:10",
        departure: "08:12",
        masterIndex: 1,
      },
      {
        name: "港ターミナル",
        arrival: "08:25",
        departure: null,
        masterIndex: 2,
      },
    ]);

    // 通過便 103M は中央公園（レ）をスキップして停車停留所のみ保持する
    const trip103 = imported.trips.find((t) => t.tripNumber === "103M")!;
    expect(trip103.stops.map((s) => s.name)).toEqual([
      "町林駅",
      "港ターミナル",
    ]);

    // 横持ちシートから自動転置された上り便 102M
    const trip102 = imported.trips.find((t) => t.tripNumber === "102M")!;
    expect(trip102.direction).toBe("inbound");
    expect(trip102.stops[1]).toEqual({
      name: "中央公園",
      arrival: "08:52",
      departure: "08:53",
      masterIndex: 1,
    });
  });
});

describe("OpenDocument (.ods) ダイヤ読み込みと旧 .xls 拒否", () => {
  test("ODS の PT 時刻属性・空セル大量繰り返し抑止・縦横セル結合を正しく解析する", () => {
    const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
      <office:document-content
        xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
        xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
        xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
        <office:body>
          <office:spreadsheet>
            <table:table table:name="土休日">
              <table:table-row>
                <table:table-cell><text:p>列車番号</text:p></table:table-cell>
                <table:table-cell/>
                <table:table-cell><text:p>201B</text:p></table:table-cell>
                <table:table-cell table:number-columns-repeated="1020"/>
              </table:table-row>
              <table:table-row>
                <table:table-cell table:number-rows-spanned="2"><text:p>町林車庫</text:p></table:table-cell>
                <table:table-cell><text:p>着</text:p></table:table-cell>
                <table:table-cell><text:p>-</text:p></table:table-cell>
              </table:table-row>
              <table:table-row>
                <table:covered-table-cell/>
                <table:table-cell><text:p>発</text:p></table:table-cell>
                <table:table-cell office:value-type="time" office:time-value="PT07H15M00S"/>
              </table:table-row>
              <table:table-row>
                <table:table-cell><text:p>町林駅</text:p></table:table-cell>
                <table:table-cell><text:p>着</text:p></table:table-cell>
                <table:table-cell office:value-type="time" office:time-value="PT07H30M00S"><text:p>7:30</text:p></table:table-cell>
              </table:table-row>
              <table:table-row table:number-rows-repeated="1048500">
                <table:table-cell table:number-columns-repeated="1024"/>
              </table:table-row>
            </table:table>
          </office:spreadsheet>
        </office:body>
      </office:document-content>`;

    const odsBytes = buildMinimalOdsBytes(contentXml);
    const imported = TimetableService.importTimetableBytes(
      odsBytes,
      "循環線.ods",
    );
    expect(imported.format).toBe("ods");
    expect(imported.routeName).toBe("循環線");
    expect(imported.servicePatterns[0]?.name).toBe("土休日");
    expect(imported.trips).toHaveLength(1);
    expect(imported.trips[0]?.stops).toEqual([
      {
        name: "町林車庫",
        arrival: null,
        departure: "07:15",
        masterIndex: 0,
      },
      { name: "町林駅", arrival: "07:30", departure: null, masterIndex: 1 },
    ]);
  });

  test("旧バイナリ Excel (.xls / OLE2) を明快なエラーメッセージで拒否する", () => {
    const ole2Bytes = new Uint8Array([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00,
    ]);
    expect(isLegacyXlsBytes(ole2Bytes, "legacy.xls")).toBe(true);
    expect(() =>
      TimetableService.importTimetableBytes(ole2Bytes, "legacy.xls"),
    ).toThrow(LEGACY_XLS_UNSUPPORTED_MESSAGE);
  });
});
