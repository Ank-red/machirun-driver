/** 公開日本語ピッチアクセント辞書（Kanjium CC BY-SA 4.0）の取得・解析・IndexedDB キャッシュ管理 */

/** 取得元の公開アクセント辞書 URL（Kanjium raw accents.txt, CORS 許可済み固定 HTTPS エンドポイント） */
const PUBLIC_ACCENT_DICT_URL =
  "https://raw.githubusercontent.com/mifunetoshiro/kanjium/master/data/source_files/raw/accents.txt";

/** 公開アクセント辞書のライセンス・出典表記（GPL-3.0 互換の CC BY-SA 4.0） */
export const PUBLIC_ACCENT_DICT_CREDIT =
  "Kanjium Pitch Accent Dictionary (CC BY-SA 4.0)";

/** 公開辞書ダウンロード時の最大許容バイト数（16 MiB） */
const MAX_ACCENT_DICT_BYTES = 16 * 1024 * 1024;

/** IndexedDB データベース名 */
const ACCENT_CACHE_DB_NAME = "machirun_driver_voicevox_cache";

/** IndexedDB オブジェクトストア名 */
const ACCENT_CACHE_STORE_NAME = "accent_dicts";

/** IndexedDB レコードキー */
const ACCENT_CACHE_RECORD_KEY = "kanjium_accents_v1";

/** 表層形単体インデックスの保持値 */
export interface SurfaceAccentEntry {
  /** カタカナ正規化済みの読み */
  readonly readingKata: string;
  /** 辞書アクセント核（0 = 平板型、1..N = 下がり目のモーラ位置） */
  readonly accent: number;
}

/** メモリ上に展開された公開ピッチアクセント辞書 */
export interface PublicAccentDictionary {
  /** `"表層形\tカタカナ読み"` をキーとする厳密一致マップ */
  readonly bySurfaceReading: ReadonlyMap<string, number>;
  /** `"表層形"` をキーとする代表読み・アクセントマップ */
  readonly bySurface: ReadonlyMap<string, SurfaceAccentEntry>;
  /** `"カタカナ読み"` をキーとする読み単体フォールバックマップ */
  readonly byReading: ReadonlyMap<string, number>;
  /** 登録された有効エントリ総数 */
  readonly entryCount: number;
  /** 取得またはキャッシュ更新日時（ISO 8601） */
  readonly updatedAt: string;
}

/** UI 表示用の公開アクセント辞書ロード状態 */
export interface AccentDictStatus {
  /** 現在の状態 */
  state: "idle" | "loading" | "ready" | "error";
  /** 読込済みエントリ数 */
  entryCount: number;
  /** 最終取得日時（ISO 8601 または null） */
  updatedAt: string | null;
  /** ローカルキャッシュからの復元かどうか */
  fromCache: boolean;
  /** 取得失敗時のエラーメッセージ */
  error: string | null;
}

interface CachedAccentRecord {
  rawTsv: string;
  updatedAt: string;
}

let loadedDictionary: PublicAccentDictionary | null = null;
let inflightFetch: Promise<{
  dict: PublicAccentDictionary;
  fromCache: boolean;
}> | null = null;

/**
 * ひらがな（ぁ〜ゖ）をカタカナ（ァ〜ヶ）へ正規化する
 */
export function hiraganaToKatakana(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x3041 && code <= 0x3096) {
      out += String.fromCharCode(code + 0x60);
    } else {
      out += text[i];
    }
  }
  return out;
}

/**
 * Kanjium アクセント列（例: `"0"`, `"4,0"`, `"(副)0,(名)3"`）から代表アクセント核番号を抽出する
 * 車内放送の名詞・固有名詞用途に合わせ、`(名)` 注記がある場合はそれを優先する
 */
export function parseAccentSpecNumber(spec: string): number | null {
  const trimmed = spec.trim();
  if (!trimmed) return null;
  const nounMatch = /\(名\)(\d+)/.exec(trimmed);
  if (nounMatch?.[1] !== undefined) {
    const parsed = Number.parseInt(nounMatch[1], 10);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  const firstMatch = /(\d+)/.exec(trimmed);
  if (firstMatch?.[1] === undefined) return null;
  const parsed = Number.parseInt(firstMatch[1], 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function registerParsedLine(
  line: string,
  bySurfaceReading: Map<string, number>,
  bySurface: Map<string, SurfaceAccentEntry>,
  byReading: Map<string, number>,
): boolean {
  const tab1 = line.indexOf("\t");
  if (tab1 <= 0) return false;
  const tab2 = line.indexOf("\t", tab1 + 1);
  if (tab2 <= tab1 + 1) return false;

  const surface = line.slice(0, tab1).trim();
  const rawReading = line.slice(tab1 + 1, tab2).trim();
  const accentSpec = line.slice(tab2 + 1).trim();
  if (!surface || !rawReading || !accentSpec) return false;

  const accent = parseAccentSpecNumber(accentSpec);
  if (accent === null) return false;

  const readingKata = hiraganaToKatakana(rawReading);
  const pairKey = `${surface}\t${readingKata}`;
  if (!bySurfaceReading.has(pairKey)) {
    bySurfaceReading.set(pairKey, accent);
  }
  if (!bySurface.has(surface)) {
    bySurface.set(surface, { readingKata, accent });
  }
  if (!byReading.has(readingKata)) {
    byReading.set(readingKata, accent);
  }
  return true;
}

/**
 * Kanjium の 3 列 TSV（`表層形\t読み\tアクセント`）を解析してメモリ辞書を構築する
 */
export function parseKanjiumAccentTsv(
  tsvText: string,
  updatedAt: string = new Date().toISOString(),
): PublicAccentDictionary {
  const bySurfaceReading = new Map<string, number>();
  const bySurface = new Map<string, SurfaceAccentEntry>();
  const byReading = new Map<string, number>();
  let entryCount = 0;

  let start = 0;
  const len = tsvText.length;
  while (start < len) {
    let end = tsvText.indexOf("\n", start);
    if (end === -1) end = len;
    const rawLine =
      end > start && tsvText.charCodeAt(end - 1) === 13
        ? tsvText.slice(start, end - 1)
        : tsvText.slice(start, end);
    if (
      rawLine.length > 0 &&
      registerParsedLine(rawLine, bySurfaceReading, bySurface, byReading)
    ) {
      entryCount += 1;
    }
    start = end + 1;
  }

  return {
    bySurfaceReading,
    bySurface,
    byReading,
    entryCount,
    updatedAt,
  };
}

function openAccentCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(ACCENT_CACHE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ACCENT_CACHE_STORE_NAME)) {
          db.createObjectStore(ACCENT_CACHE_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readCachedRecordFromIdb(): Promise<CachedAccentRecord | null> {
  const db = await openAccentCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ACCENT_CACHE_STORE_NAME, "readonly");
      const store = tx.objectStore(ACCENT_CACHE_STORE_NAME);
      const req = store.get(ACCENT_CACHE_RECORD_KEY);
      req.onsuccess = () => {
        db.close();
        const val = req.result as Partial<CachedAccentRecord> | undefined;
        if (
          val &&
          typeof val.rawTsv === "string" &&
          val.rawTsv.length > 0 &&
          typeof val.updatedAt === "string"
        ) {
          resolve({ rawTsv: val.rawTsv, updatedAt: val.updatedAt });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeCachedRecordToIdb(
  record: CachedAccentRecord,
): Promise<void> {
  const db = await openAccentCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(ACCENT_CACHE_STORE_NAME, "readwrite");
      const store = tx.objectStore(ACCENT_CACHE_STORE_NAME);
      store.put(record, ACCENT_CACHE_RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * メモリ上にロード済みの公開アクセント辞書を同期取得する（未ロード時は null）
 */
export function getLoadedPublicAccentDict(): PublicAccentDictionary | null {
  return loadedDictionary;
}

/**
 * IndexedDB に永続キャッシュ済みの公開アクセント辞書があればメモリへ展開して返す
 */
export async function loadCachedPublicAccentDict(): Promise<PublicAccentDictionary | null> {
  if (loadedDictionary) return loadedDictionary;
  const cached = await readCachedRecordFromIdb();
  if (!cached) return null;
  const parsed = parseKanjiumAccentTsv(cached.rawTsv, cached.updatedAt);
  if (parsed.entryCount === 0) return null;
  loadedDictionary = parsed;
  return parsed;
}

async function downloadAccentTsvText(): Promise<string> {
  const res = await fetch(PUBLIC_ACCENT_DICT_URL, {
    method: "GET",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    throw new Error(
      `公開アクセント辞書の取得に失敗しました (HTTP ${res.status})`,
    );
  }
  const declaredLen = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLen) && declaredLen > MAX_ACCENT_DICT_BYTES) {
    throw new Error("公開アクセント辞書の応答サイズが許容上限を超えています");
  }
  const text = await res.text();
  if (text.length === 0 || text.length > MAX_ACCENT_DICT_BYTES) {
    throw new Error("公開アクセント辞書データのサイズが不正です");
  }
  return text;
}

/**
 * 公開アクセント辞書をキャッシュ復元または HTTPS 取得してメモリと IndexedDB へ保存する
 */
export async function fetchAndCachePublicAccentDict(
  forceNetwork: boolean = false,
): Promise<{ dict: PublicAccentDictionary; fromCache: boolean }> {
  if (!forceNetwork) {
    const cached = await loadCachedPublicAccentDict();
    if (cached) {
      return { dict: cached, fromCache: true };
    }
  }
  if (inflightFetch) {
    return inflightFetch;
  }

  inflightFetch = (async () => {
    try {
      const rawTsv = await downloadAccentTsvText();
      const updatedAt = new Date().toISOString();
      const parsed = parseKanjiumAccentTsv(rawTsv, updatedAt);
      if (parsed.entryCount === 0) {
        throw new Error(
          "公開アクセント辞書から有効な語彙を解析できませんでした",
        );
      }
      loadedDictionary = parsed;
      await writeCachedRecordToIdb({ rawTsv, updatedAt });
      return { dict: parsed, fromCache: false };
    } finally {
      inflightFetch = null;
    }
  })();

  return inflightFetch;
}
