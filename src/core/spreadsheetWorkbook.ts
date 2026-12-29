/** Excel (.xlsx) および OpenDocument Spreadsheet (.ods) ワークブックの安全な展開・シート復元パーサー */

import { streamUnzipWithLimits } from "./archiveValidation.ts";

/** スプレッドシート展開時の 1 エントリ最大サイズ (32 MiB) */
const MAX_SHEET_ENTRY_BYTES = 32 * 1024 * 1024;

/** スプレッドシート展開時の合計最大サイズ (96 MiB) */
const MAX_SHEET_TOTAL_BYTES = 96 * 1024 * 1024;

/** スプレッドシート展開時の最大エントリ数 */
const MAX_SHEET_ENTRIES = 500;

/** XML ツリーの最大ネスト深度 */
const MAX_XML_DEPTH = 64;

/** XML ツリーの最大要素ノード数 */
const MAX_XML_NODES = 400_000;

/** 1 シートあたりの最大行数上限 */
const MAX_SHEET_ROWS = 4_096;

/** 1 シートあたりの最大列数上限 */
const MAX_SHEET_COLS = 1_024;

/** 旧バイナリ Excel (.xls) 非対応エラーメッセージ */
export const LEGACY_XLS_UNSUPPORTED_MESSAGE =
  "旧 Excel（.xls）形式は読み込みに対応していません。Excel（.xlsx）または OpenDocument（.ods）形式で保存し直してから読み込んでください。";

/** スプレッドシート形式種別 */
export type SpreadsheetFormat = "xlsx" | "ods";

/** 復元された 1 シート分の表データ */
export interface SpreadsheetSheet {
  /** シート名 */
  name: string;
  /** セル文字列の 2 次元配列（行 × 列） */
  rows: string[][];
}

/** 復元されたワークブック全体 */
export interface ParsedSpreadsheetWorkbook {
  /** 検出されたファイル形式 */
  format: SpreadsheetFormat;
  /** シート配列（ワークブック定義順） */
  sheets: SpreadsheetSheet[];
}

/** 軽量 XML 要素ノード */
interface XmlNode {
  /** 名前空間接頭辞を除いたローカル要素名 */
  name: string;
  /** 属性マップ（ローカル属性名 -> 復号済み文字列） */
  attrs: Record<string, string>;
  /** 子ノード（要素またはテキスト文字列） */
  children: (XmlNode | string)[];
}

/** Excel ビルトイン時刻・日時フォーマット ID セット */
const BUILTIN_TIME_NUM_FMT_IDS = new Set([18, 19, 20, 21, 22, 45, 46, 47]);

/** バイト列が ZIP アーカイブのマジックバイト (`PK\x03\x04`) で始まるか判定する */
function isZipArchiveBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

/** バイト列またはファイル名が旧バイナリ Excel (`.xls` / OLE2 Compound Document) か判定する */
export function isLegacyXlsBytes(
  bytes: Uint8Array,
  fileName: string = "",
): boolean {
  const hasOle2Magic =
    bytes.byteLength >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1;
  if (hasOle2Magic) return true;
  const lower = fileName.toLowerCase();
  return lower.endsWith(".xls") && !isZipArchiveBytes(bytes);
}

function stripXmlPrefix(rawName: string): string {
  const colonIdx = rawName.indexOf(":");
  return colonIdx >= 0 ? rawName.slice(colonIdx + 1) : rawName;
}

function decodeXmlEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (full, entity: string) => {
      if (entity === "amp") return "&";
      if (entity === "lt") return "<";
      if (entity === "gt") return ">";
      if (entity === "quot") return '"';
      if (entity === "apos") return "'";
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const cp = Number.parseInt(entity.slice(2), 16);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
      }
      if (entity.startsWith("#")) {
        const cp = Number.parseInt(entity.slice(1), 10);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
      }
      return full;
    },
  );
}

function parseXmlAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match = attrRe.exec(attrText);
  while (match !== null) {
    const rawKey = match[1] ?? "";
    const rawVal = match[2] ?? match[3] ?? "";
    const localKey = stripXmlPrefix(rawKey);
    attrs[localKey] = decodeXmlEntities(rawVal);
    attrs[rawKey] = attrs[localKey] ?? "";
    match = attrRe.exec(attrText);
  }
  return attrs;
}

function findTagCloseIndex(xml: string, startIdx: number): number {
  let quote: string | null = null;
  for (let i = startIdx; i < xml.length; i++) {
    const ch = xml[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function consumeSpecialXmlBlock(
  xml: string,
  ltIdx: number,
): {
  nextPos: number;
  cdataText: string | null;
} | null {
  if (xml.startsWith("<!--", ltIdx)) {
    const end = xml.indexOf("-->", ltIdx + 4);
    return { nextPos: end >= 0 ? end + 3 : xml.length, cdataText: null };
  }
  if (xml.startsWith("<![CDATA[", ltIdx)) {
    const end = xml.indexOf("]]>", ltIdx + 9);
    const text = end >= 0 ? xml.slice(ltIdx + 9, end) : xml.slice(ltIdx + 9);
    return { nextPos: end >= 0 ? end + 3 : xml.length, cdataText: text };
  }
  if (xml.startsWith("<?", ltIdx)) {
    const end = xml.indexOf("?>", ltIdx + 2);
    return { nextPos: end >= 0 ? end + 2 : xml.length, cdataText: null };
  }
  if (xml.startsWith("<!", ltIdx)) {
    const end = findTagCloseIndex(xml, ltIdx + 2);
    return { nextPos: end >= 0 ? end + 1 : xml.length, cdataText: null };
  }
  return null;
}

function parseOpeningOrClosingTag(
  tagBody: string,
  stack: XmlNode[],
  nodeCount: { value: number },
): void {
  const trimmed = tagBody.trim();
  if (!trimmed) return;
  if (trimmed.startsWith("/")) {
    if (stack.length > 1) stack.pop();
    return;
  }
  const selfClosing = trimmed.endsWith("/");
  const core = selfClosing ? trimmed.slice(0, -1).trim() : trimmed;
  const spaceMatch = /\s/.exec(core);
  const rawTagName = spaceMatch ? core.slice(0, spaceMatch.index) : core;
  const attrPart = spaceMatch ? core.slice(spaceMatch.index + 1) : "";

  nodeCount.value += 1;
  if (nodeCount.value > MAX_XML_NODES) {
    throw new Error("スプレッドシート XML の要素数が上限を超えています");
  }
  if (stack.length >= MAX_XML_DEPTH) {
    throw new Error("スプレッドシート XML の階層が深すぎます");
  }

  const node: XmlNode = {
    name: stripXmlPrefix(rawTagName),
    attrs: attrPart ? parseXmlAttributes(attrPart) : {},
    children: [],
  };
  const parent = stack[stack.length - 1];
  parent?.children.push(node);
  if (!selfClosing) {
    stack.push(node);
  }
}

function parseXmlDocument(xmlText: string): XmlNode {
  const root: XmlNode = { name: "#document", attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  const nodeCount = { value: 0 };
  let pos = 0;

  while (pos < xmlText.length) {
    const ltIdx = xmlText.indexOf("<", pos);
    if (ltIdx < 0) {
      const tail = xmlText.slice(pos);
      if (tail) stack[stack.length - 1]?.children.push(decodeXmlEntities(tail));
      break;
    }
    if (ltIdx > pos) {
      const text = xmlText.slice(pos, ltIdx);
      stack[stack.length - 1]?.children.push(decodeXmlEntities(text));
    }
    const special = consumeSpecialXmlBlock(xmlText, ltIdx);
    if (special) {
      if (special.cdataText !== null) {
        stack[stack.length - 1]?.children.push(special.cdataText);
      }
      pos = special.nextPos;
      continue;
    }
    const gtIdx = findTagCloseIndex(xmlText, ltIdx + 1);
    if (gtIdx < 0) break;
    parseOpeningOrClosingTag(xmlText.slice(ltIdx + 1, gtIdx), stack, nodeCount);
    pos = gtIdx + 1;
  }

  return root;
}

function childElements(node: XmlNode, targetName?: string): XmlNode[] {
  const out: XmlNode[] = [];
  for (const ch of node.children) {
    if (typeof ch !== "string" && (!targetName || ch.name === targetName)) {
      out.push(ch);
    }
  }
  return out;
}

function findFirstElement(node: XmlNode, targetName: string): XmlNode | null {
  for (const ch of node.children) {
    if (typeof ch === "string") continue;
    if (ch.name === targetName) return ch;
    const found = findFirstElement(ch, targetName);
    if (found) return found;
  }
  return null;
}

function decodeUtf8Entry(
  entries: Record<string, Uint8Array>,
  pathKey: string,
): string | null {
  const raw = entries[pathKey];
  if (!raw) return null;
  return new TextDecoder("utf-8").decode(raw).replace(/^\uFEFF/, "");
}

// --- XLSX 解析 ---

/** Excel 文字列アイテム (`<si>` / `<is>`) からふりがな `<rPh>` を除外してテキストを結合する */
function extractXlsxRichText(itemNode: XmlNode): string {
  const parts: string[] = [];
  const walk = (n: XmlNode): void => {
    if (n.name === "rPh" || n.name === "phoneticPr") return;
    if (n.name === "t") {
      for (const ch of n.children) {
        if (typeof ch === "string") parts.push(ch);
      }
      return;
    }
    for (const ch of n.children) {
      if (typeof ch !== "string") walk(ch);
    }
  };
  walk(itemNode);
  return parts.join("");
}

function parseXlsxSharedStrings(entries: Record<string, Uint8Array>): string[] {
  const xml = decodeUtf8Entry(entries, "xl/sharedStrings.xml");
  if (!xml) return [];
  const doc = parseXmlDocument(xml);
  const sst = findFirstElement(doc, "sst");
  if (!sst) return [];
  return childElements(sst, "si").map(extractXlsxRichText);
}

function isTimeFormatCode(formatCode: string): boolean {
  const cleaned = formatCode
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[[^\]]*\]/g, (bracket) =>
      /^\[[hmsHMS]+\]$/.test(bracket) ? "h" : "",
    )
    .toLowerCase();
  if (!cleaned || cleaned.includes("#") || cleaned.includes("0.0")) {
    return false;
  }
  const hasHourOrMin = cleaned.includes("h") || cleaned.includes("s");
  const hasColonMin = cleaned.includes(":m") || cleaned.includes("m:");
  return hasHourOrMin || hasColonMin;
}

function parseXlsxTimeStyleIndices(
  entries: Record<string, Uint8Array>,
): Set<number> {
  const timeStyles = new Set<number>();
  const xml = decodeUtf8Entry(entries, "xl/styles.xml");
  if (!xml) return timeStyles;
  const doc = parseXmlDocument(xml);
  const customFmtMap = new Map<number, string>();
  const numFmts = findFirstElement(doc, "numFmts");
  if (numFmts) {
    for (const fmt of childElements(numFmts, "numFmt")) {
      const id = Number.parseInt(fmt.attrs["numFmtId"] ?? "", 10);
      if (Number.isFinite(id)) {
        customFmtMap.set(id, fmt.attrs["formatCode"] ?? "");
      }
    }
  }
  const cellXfs = findFirstElement(doc, "cellXfs");
  if (!cellXfs) return timeStyles;
  const xfs = childElements(cellXfs, "xf");
  xfs.forEach((xf, idx) => {
    const fmtId = Number.parseInt(xf.attrs["numFmtId"] ?? "", 10);
    if (!Number.isFinite(fmtId)) return;
    if (BUILTIN_TIME_NUM_FMT_IDS.has(fmtId)) {
      timeStyles.add(idx);
      return;
    }
    const customCode = customFmtMap.get(fmtId);
    if (customCode && isTimeFormatCode(customCode)) {
      timeStyles.add(idx);
    }
  });
  return timeStyles;
}

function resolveXlsxSheetDefs(
  entries: Record<string, Uint8Array>,
): { name: string; path: string }[] {
  const wbXml = decodeUtf8Entry(entries, "xl/workbook.xml");
  if (!wbXml) return [];
  const wbDoc = parseXmlDocument(wbXml);
  const sheetsNode = findFirstElement(wbDoc, "sheets");
  if (!sheetsNode) return [];

  const relMap = new Map<string, string>();
  const relsXml = decodeUtf8Entry(entries, "xl/_rels/workbook.xml.rels");
  if (relsXml) {
    const relsDoc = parseXmlDocument(relsXml);
    const relRoot = findFirstElement(relsDoc, "Relationships");
    for (const rel of relRoot ? childElements(relRoot, "Relationship") : []) {
      const id = rel.attrs["Id"];
      const target = rel.attrs["Target"];
      if (id && target) {
        const normalized = target.startsWith("/")
          ? target.replace(/^\/+/, "")
          : `xl/${target.replace(/^\.\//, "")}`;
        relMap.set(id, normalized);
      }
    }
  }

  return childElements(sheetsNode, "sheet").map((sheet, idx) => {
    const name = sheet.attrs["name"]?.trim() || `Sheet${idx + 1}`;
    const rId = sheet.attrs["r:id"] ?? sheet.attrs["id"] ?? "";
    const resolved = relMap.get(rId) ?? `xl/worksheets/sheet${idx + 1}.xml`;
    return { name, path: resolved };
  });
}

function parseA1CellRef(ref: string): { row: number; col: number } | null {
  const match = /^([A-Za-z]+)(\d+)$/.exec(ref.trim());
  if (!match) return null;
  const letters = (match[1] ?? "").toUpperCase();
  const rowNum = Number.parseInt(match[2] ?? "", 10);
  if (!Number.isFinite(rowNum) || rowNum < 1) return null;
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return { row: rowNum - 1, col: col - 1 };
}

/** Excel の時刻シリアル値（1日 = 1.0）を秒切り捨て・誤差補正付きで `HH:MM` 文字列へ変換する */
export function formatExcelSerialTime(serial: number): string {
  const dayFraction = serial >= 2 ? serial - Math.floor(serial) : serial;
  const totalSeconds = Math.max(0, Math.round(dayFraction * 86_400));
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function decodeXlsxCellValue(
  cell: XmlNode,
  sharedStrings: readonly string[],
  timeStyles: ReadonlySet<number>,
): string {
  const cellType = cell.attrs["t"] ?? "";
  if (cellType === "inlineStr") {
    const isNode = findFirstElement(cell, "is");
    return isNode ? extractXlsxRichText(isNode) : "";
  }
  const vNode = findFirstElement(cell, "v");
  const rawVal = vNode
    ? vNode.children.filter((c): c is string => typeof c === "string").join("")
    : "";
  if (!rawVal) return "";
  if (cellType === "s") {
    const idx = Number.parseInt(rawVal, 10);
    return Number.isFinite(idx) ? (sharedStrings[idx] ?? "") : "";
  }
  if (cellType === "str" || cellType === "e") return rawVal;
  if (cellType === "b") return rawVal === "1" ? "TRUE" : "FALSE";

  const num = Number(rawVal);
  if (!Number.isFinite(num)) return rawVal;
  const styleIdx = Number.parseInt(cell.attrs["s"] ?? "", 10);
  if (Number.isFinite(styleIdx) && timeStyles.has(styleIdx) && num >= 0) {
    return formatExcelSerialTime(num);
  }
  return rawVal;
}

function applyXlsxMergedCells(doc: XmlNode, grid: string[][]): void {
  const mergeCellsNode = findFirstElement(doc, "mergeCells");
  if (!mergeCellsNode) return;
  for (const mc of childElements(mergeCellsNode, "mergeCell")) {
    const ref = mc.attrs["ref"] ?? "";
    const [startRef, endRef] = ref.split(":");
    if (!startRef || !endRef) continue;
    const start = parseA1CellRef(startRef);
    const end = parseA1CellRef(endRef);
    if (!start || !end) continue;
    const originVal = grid[start.row]?.[start.col] ?? "";
    if (!originVal) continue;
    const maxR = Math.min(end.row, MAX_SHEET_ROWS - 1, start.row + 64);
    const maxC = Math.min(end.col, MAX_SHEET_COLS - 1, start.col + 16);
    for (let r = start.row; r <= maxR; r++) {
      let rowArr = grid[r];
      if (!rowArr) {
        rowArr = [];
        grid[r] = rowArr;
      }
      for (let c = start.col; c <= maxC; c++) {
        if (!rowArr[c]) rowArr[c] = originVal;
      }
    }
  }
}

function parseXlsxWorksheet(
  xml: string,
  sharedStrings: readonly string[],
  timeStyles: ReadonlySet<number>,
): string[][] {
  const doc = parseXmlDocument(xml);
  const sheetData = findFirstElement(doc, "sheetData");
  if (!sheetData) return [];

  const grid: string[][] = [];
  let nextRowIdx = 0;

  for (const rowNode of childElements(sheetData, "row")) {
    const explicitRow = Number.parseInt(rowNode.attrs["r"] ?? "", 10);
    const rowIdx =
      Number.isFinite(explicitRow) && explicitRow >= 1
        ? explicitRow - 1
        : nextRowIdx;
    nextRowIdx = rowIdx + 1;
    if (rowIdx >= MAX_SHEET_ROWS) break;

    const rowArr: string[] = grid[rowIdx] ?? [];
    let nextColIdx = 0;
    for (const cell of childElements(rowNode, "c")) {
      const cellRef = cell.attrs["r"];
      const parsedRef = cellRef ? parseA1CellRef(cellRef) : null;
      const colIdx = parsedRef ? parsedRef.col : nextColIdx;
      nextColIdx = colIdx + 1;
      if (colIdx >= MAX_SHEET_COLS) continue;
      const val = decodeXlsxCellValue(cell, sharedStrings, timeStyles);
      while (rowArr.length <= colIdx) rowArr.push("");
      rowArr[colIdx] = val;
    }
    while (grid.length <= rowIdx) grid.push([]);
    grid[rowIdx] = rowArr;
  }

  applyXlsxMergedCells(doc, grid);
  return trimTrailingEmptyGrid(grid);
}

// --- ODS 解析 ---

function extractOdsTextNode(node: XmlNode): string {
  const parts: string[] = [];
  const walk = (n: XmlNode): void => {
    if (n.name === "annotation") return;
    if (n.name === "s") {
      const count = Math.min(32, Math.max(1, Number(n.attrs["c"] ?? "1") || 1));
      parts.push(" ".repeat(count));
      return;
    }
    if (n.name === "tab") {
      parts.push("\t");
      return;
    }
    if (n.name === "line-break") {
      parts.push("\n");
      return;
    }
    for (const ch of n.children) {
      if (typeof ch === "string") parts.push(ch);
      else walk(ch);
    }
  };
  walk(node);
  return parts.join("");
}

function parseIsoDurationTime(iso: string): string | null {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(
    iso.trim(),
  );
  if (!match) return null;
  const h = Number.parseInt(match[1] ?? "0", 10);
  const m = Number.parseInt(match[2] ?? "0", 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function decodeOdsCellText(cell: XmlNode): string {
  const pNodes = childElements(cell, "p");
  const visibleText = pNodes.map(extractOdsTextNode).join("\n").trim();
  if (cell.attrs["value-type"] === "time" && cell.attrs["time-value"]) {
    const parsedTime = parseIsoDurationTime(cell.attrs["time-value"]);
    if (parsedTime) return visibleText || parsedTime;
  }
  if (visibleText) return visibleText;
  return cell.attrs["value"] ?? "";
}

function applyOdsCoveredOrSpannedCell(params: {
  isCovered: boolean;
  col: number;
  baseVal: string;
  rowSpan: number;
  colSpan: number;
  isFirstRepeat: boolean;
  carrySpanByCol: Map<number, { remain: number; value: string }>;
  carryColSpan: { remain: number; value: string };
}): string {
  const {
    isCovered,
    col,
    baseVal,
    rowSpan,
    colSpan,
    isFirstRepeat,
    carrySpanByCol,
    carryColSpan,
  } = params;
  const carriedRow = carrySpanByCol.get(col);
  if (isCovered) {
    if (carryColSpan.remain > 0) {
      carryColSpan.remain -= 1;
      if (carriedRow) {
        if (carriedRow.remain <= 1) carrySpanByCol.delete(col);
        else carriedRow.remain -= 1;
      }
      return carryColSpan.value;
    }
    if (carriedRow) {
      if (carriedRow.remain <= 1) carrySpanByCol.delete(col);
      else carriedRow.remain -= 1;
      return carriedRow.value;
    }
    return "";
  }

  if (baseVal) {
    if (rowSpan > 1) {
      carrySpanByCol.set(col, { remain: rowSpan - 1, value: baseVal });
    }
    if (isFirstRepeat && colSpan > 1) {
      carryColSpan.remain = colSpan - 1;
      carryColSpan.value = baseVal;
      if (rowSpan > 1) {
        for (let offset = 1; offset < colSpan; offset += 1) {
          carrySpanByCol.set(col + offset, {
            remain: rowSpan - 1,
            value: baseVal,
          });
        }
      }
    }
  }
  return baseVal;
}

function expandOdsRowCells(
  rowNode: XmlNode,
  carrySpanByCol: Map<number, { remain: number; value: string }>,
): string[] {
  const rowValues: string[] = [];
  let colCursor = 0;
  const carryColSpan = { remain: 0, value: "" };

  for (const ch of rowNode.children) {
    if (typeof ch === "string") continue;
    if (ch.name !== "table-cell" && ch.name !== "covered-table-cell") continue;
    const rawRepeat = Number.parseInt(
      ch.attrs["number-columns-repeated"] ?? "1",
      10,
    );
    const repeat = Number.isFinite(rawRepeat) && rawRepeat > 0 ? rawRepeat : 1;
    const val = ch.name === "table-cell" ? decodeOdsCellText(ch) : "";
    const rowSpan = Number.parseInt(ch.attrs["number-rows-spanned"] ?? "1", 10);
    const colSpan = Number.parseInt(
      ch.attrs["number-columns-spanned"] ?? "1",
      10,
    );

    // Calc 末尾の 1024 列空セル繰り返しは展開しない
    if (!val && ch.name === "table-cell" && repeat > 64) {
      colCursor += repeat;
      continue;
    }

    const cappedRepeat = Math.min(repeat, MAX_SHEET_COLS - colCursor);
    for (let i = 0; i < cappedRepeat; i++) {
      const col = colCursor + i;
      const cellVal = applyOdsCoveredOrSpannedCell({
        isCovered: ch.name === "covered-table-cell",
        col,
        baseVal: val,
        rowSpan,
        colSpan,
        isFirstRepeat: i === 0,
        carrySpanByCol,
        carryColSpan,
      });
      if (cellVal) {
        while (rowValues.length <= col) rowValues.push("");
        rowValues[col] = cellVal;
      }
    }
    colCursor += repeat;
    if (colCursor >= MAX_SHEET_COLS) break;
  }

  return rowValues;
}

function parseOdsTable(tableNode: XmlNode): SpreadsheetSheet {
  const name = tableNode.attrs["name"]?.trim() || "Sheet1";
  const rows: string[][] = [];
  const carrySpanByCol = new Map<number, { remain: number; value: string }>();

  const collectRowNodes = (parent: XmlNode): XmlNode[] => {
    const list: XmlNode[] = [];
    for (const ch of parent.children) {
      if (typeof ch === "string") continue;
      if (ch.name === "table-row") list.push(ch);
      else if (
        ch.name === "table-header-rows" ||
        ch.name === "table-rows" ||
        ch.name === "table-row-group"
      ) {
        list.push(...collectRowNodes(ch));
      }
    }
    return list;
  };

  for (const rowNode of collectRowNodes(tableNode)) {
    if (rows.length >= MAX_SHEET_ROWS) break;
    const rawRepeat = Number.parseInt(
      rowNode.attrs["number-rows-repeated"] ?? "1",
      10,
    );
    const repeat = Number.isFinite(rawRepeat) && rawRepeat > 0 ? rawRepeat : 1;
    const cells = expandOdsRowCells(rowNode, carrySpanByCol);
    const isEmpty = cells.every((c) => !c.trim());
    if (isEmpty && repeat > 32) {
      continue;
    }
    const capped = Math.min(
      repeat,
      isEmpty ? 4 : 64,
      MAX_SHEET_ROWS - rows.length,
    );
    for (let i = 0; i < capped; i++) {
      rows.push(i === 0 ? cells : [...cells]);
    }
  }

  return { name, rows: trimTrailingEmptyGrid(rows) };
}

function trimTrailingEmptyGrid(grid: string[][]): string[][] {
  const trimmedRows = grid.map((row) => {
    let lastNonEmpty = row.length - 1;
    while (lastNonEmpty >= 0 && !row[lastNonEmpty]?.trim()) {
      lastNonEmpty -= 1;
    }
    return lastNonEmpty >= 0 ? row.slice(0, lastNonEmpty + 1) : [];
  });
  let lastRow = trimmedRows.length - 1;
  while (lastRow >= 0 && (trimmedRows[lastRow]?.length ?? 0) === 0) {
    lastRow -= 1;
  }
  return lastRow >= 0 ? trimmedRows.slice(0, lastRow + 1) : [];
}

/**
 * バイト列が `.xlsx` または `.ods` ワークブックであればシート群を復元して返す。 非スプレッドシート ZIP やテキスト形式の場合は
 * `null` を返す。
 */
export function parseSpreadsheetWorkbookBytes(
  bytes: Uint8Array,
  fileName: string = "",
): ParsedSpreadsheetWorkbook | null {
  if (isLegacyXlsBytes(bytes, fileName)) {
    throw new Error(LEGACY_XLS_UNSUPPORTED_MESSAGE);
  }
  if (!isZipArchiveBytes(bytes)) {
    return null;
  }

  let entries: Record<string, Uint8Array>;
  try {
    entries = streamUnzipWithLimits(
      bytes,
      MAX_SHEET_ENTRY_BYTES,
      MAX_SHEET_TOTAL_BYTES,
      MAX_SHEET_ENTRIES,
    );
  } catch (err) {
    const lower = fileName.toLowerCase();
    if (lower.endsWith(".xlsx") || lower.endsWith(".ods")) {
      throw err;
    }
    return null;
  }

  if ("xl/workbook.xml" in entries) {
    const sharedStrings = parseXlsxSharedStrings(entries);
    const timeStyles = parseXlsxTimeStyleIndices(entries);
    const sheetDefs = resolveXlsxSheetDefs(entries);
    const sheets: SpreadsheetSheet[] = [];
    for (const def of sheetDefs) {
      const sheetXml = decodeUtf8Entry(entries, def.path);
      if (!sheetXml) continue;
      sheets.push({
        name: def.name,
        rows: parseXlsxWorksheet(sheetXml, sharedStrings, timeStyles),
      });
    }
    return { format: "xlsx", sheets };
  }

  if ("content.xml" in entries) {
    const mime = decodeUtf8Entry(entries, "mimetype")?.trim() ?? "";
    const contentXml = decodeUtf8Entry(entries, "content.xml") ?? "";
    const isOds =
      mime.includes("opendocument.spreadsheet") ||
      contentXml.includes(":spreadsheet") ||
      fileName.toLowerCase().endsWith(".ods");
    if (!isOds) return null;

    const doc = parseXmlDocument(contentXml);
    const spreadsheetNode = findFirstElement(doc, "spreadsheet");
    if (!spreadsheetNode) {
      return { format: "ods", sheets: [] };
    }
    const tables = childElements(spreadsheetNode, "table");
    return {
      format: "ods",
      sheets: tables.map(parseOdsTable),
    };
  }

  return null;
}
