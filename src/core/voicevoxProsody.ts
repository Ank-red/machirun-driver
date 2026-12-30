/** 公開アクセント辞書・車内放送語彙・複合停留所名規則を用いた VOICEVOX AudioQuery プロソディ補正 */
import { hiraganaToKatakana } from "./voicevoxAccentDict.ts";
import type { PublicAccentDictionary } from "./voicevoxAccentDict.ts";

/** 停留所や路線名などの固有名詞読みヒント */
export interface StopPronunciationHint {
  /** 漢字を含む表示表記（例: "町林駅前"） */
  readonly surface: string;
  /** 任意の読み仮名（例: "まちばやしえきまえ"） */
  readonly reading?: string;
}

/** VOICEVOX AudioQuery 内の単一モーラ構造 */
export interface VoicevoxMora {
  text: string;
  consonant?: string | null;
  consonant_length?: number | null;
  vowel: string;
  vowel_length: number;
  pitch: number;
  [key: string]: unknown;
}

/** VOICEVOX AudioQuery 内のアクセント句構造 */
export interface VoicevoxAccentPhrase {
  moras: VoicevoxMora[];
  accent: number;
  pause_mora?: VoicevoxMora | null;
  is_interrogative?: boolean;
  [key: string]: unknown;
}

/** AudioQuery プロソディ補正の入力オプション */
export interface RefineAudioQueryOptions {
  /** 合成元の原文テキスト */
  readonly originalText: string;
  /** 路線内の停留所・路線名ヒント一覧 */
  readonly stopHints?: readonly StopPronunciationHint[];
  /** ロード済みの公開ピッチアクセント辞書（未取得時は null） */
  readonly publicDict?: PublicAccentDictionary | null;
}

/** AudioQuery プロソディ補正の結果 */
export interface RefineAudioQueryResult {
  /** 補正後の AudioQuery JSON オブジェクト */
  readonly audioQuery: Record<string, unknown>;
  /** アクセント核・句結合・疑問調・ポーズのいずれかを変更したかどうか */
  readonly modified: boolean;
  /** アクセントまたはフレーズ結合を補正した句数 */
  readonly appliedCount: number;
}

type ParticleKind = "none" | "single" | "desu" | "made" | "kara";

interface CompoundSuffixRule {
  readonly suffixKey: string;
  readonly suffixMoras: number;
  readonly minPrefixMoras: number;
  readonly mode: "pre_boundary" | "suffix_offset" | "flat";
  readonly offset?: number;
}

interface NormalizedHint {
  readonly surface: string;
  readonly readingKey: string;
  readonly moraCount: number;
}

/** 小書き拗音・外来語合拗音（直前カナと結合して 1 モーラを成す文字集合） */
const SMALL_COMBINING_KANA = new Set([
  "ァ",
  "ィ",
  "ゥ",
  "ェ",
  "ォ",
  "ャ",
  "ュ",
  "ョ",
  "ヮ",
]);

/** 車内放送の頻出定型語彙アクセント辞書（長音正規化キー → 辞書アクセント核; 0 = 平板） */
const BROADCAST_LEXICON = new Map<string, number>([
  ["ツギ", 2],
  ["マモナク", 2],
  ["タダイマ", 2],
  ["シューテン", 0],
  ["ハッシャ", 0],
  ["トーチャク", 0],
  ["テーシャ", 0],
  ["ツーカ", 0],
  ["ノリツギ", 0],
  ["オノリカエ", 0],
  ["ゴジョーシャ", 0],
  ["オデグチ", 2],
  ["ヒダリガワ", 0],
  ["ミギガワ", 0],
  ["オワスレモノ", 0],
  ["シャナイ", 1],
  ["シャナイホーソー", 5],
  ["ホーソー", 0],
  ["オンセー", 1],
  ["ボイスボックス", 4],
  ["シヨー", 0],
  ["オーライ", 1],
  ["セイリケン", 3],
  ["ウンチン", 1],
  ["キケン", 0],
  ["ゴチューイ", 2],
]);

/** 複合駅名・停留所名・施設名の接尾辞アクセント結合規則（長い接尾辞を優先） */
const COMPOUND_SUFFIX_RULES: readonly CompoundSuffixRule[] = [
  {
    suffixKey: "ユービンキョク",
    suffixMoras: 6,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 3,
  },
  {
    suffixKey: "ショーガッコー",
    suffixMoras: 6,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 3,
  },
  {
    suffixKey: "チューガッコー",
    suffixMoras: 6,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 3,
  },
  {
    suffixKey: "テーリュージョ",
    suffixMoras: 5,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "エーギョーショ",
    suffixMoras: 5,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "ケーサツショ",
    suffixMoras: 5,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "ショーボーショ",
    suffixMoras: 5,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 3,
  },
  {
    suffixKey: "ターミナル",
    suffixMoras: 5,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "コーサテン",
    suffixMoras: 5,
    minPrefixMoras: 2,
    mode: "flat",
  },
  {
    suffixKey: "バステー",
    suffixMoras: 4,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "シヤクショ",
    suffixMoras: 4,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 2,
  },
  {
    suffixKey: "クヤクショ",
    suffixMoras: 4,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 2,
  },
  {
    suffixKey: "センター",
    suffixMoras: 4,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "ダイガク",
    suffixMoras: 4,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "コーコー",
    suffixMoras: 4,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  { suffixKey: "コーエン", suffixMoras: 4, minPrefixMoras: 2, mode: "flat" },
  { suffixKey: "ビョーイン", suffixMoras: 4, minPrefixMoras: 2, mode: "flat" },
  { suffixKey: "クーコー", suffixMoras: 4, minPrefixMoras: 2, mode: "flat" },
  { suffixKey: "イリグチ", suffixMoras: 4, minPrefixMoras: 2, mode: "flat" },
  { suffixKey: "オーハシ", suffixMoras: 4, minPrefixMoras: 2, mode: "flat" },
  {
    suffixKey: "チョーメ",
    suffixMoras: 3,
    minPrefixMoras: 1,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "ダンチ",
    suffixMoras: 3,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  { suffixKey: "ジンジャ", suffixMoras: 3, minPrefixMoras: 2, mode: "flat" },
  {
    suffixKey: "マエ",
    suffixMoras: 2,
    minPrefixMoras: 3,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "シャコ",
    suffixMoras: 2,
    minPrefixMoras: 2,
    mode: "suffix_offset",
    offset: 1,
  },
  {
    suffixKey: "エキ",
    suffixMoras: 2,
    minPrefixMoras: 2,
    mode: "pre_boundary",
  },
  {
    suffixKey: "グチ",
    suffixMoras: 2,
    minPrefixMoras: 2,
    mode: "pre_boundary",
  },
  {
    suffixKey: "クチ",
    suffixMoras: 2,
    minPrefixMoras: 2,
    mode: "pre_boundary",
  },
  {
    suffixKey: "セン",
    suffixMoras: 2,
    minPrefixMoras: 2,
    mode: "pre_boundary",
  },
  { suffixKey: "ユキ", suffixMoras: 2, minPrefixMoras: 2, mode: "flat" },
  { suffixKey: "イキ", suffixMoras: 2, minPrefixMoras: 2, mode: "flat" },
];

const VOWEL_ROW_BY_LAST_KANA = new Map<string, "a" | "i" | "u" | "e" | "o">([
  ..."アカサタナハマヤラワガザダバパァャヮ"
    .split("")
    .map((c): [string, "a"] => [c, "a"]),
  ..."イキシチニヒミリギジヂビピィ"
    .split("")
    .map((c): [string, "i"] => [c, "i"]),
  ..."ウクスツヌフムユルグズヅブプヴゥュ"
    .split("")
    .map((c): [string, "u"] => [c, "u"]),
  ..."エケセテネヘメレゲゼデベペェ"
    .split("")
    .map((c): [string, "e"] => [c, "e"]),
  ..."オコソトノホモヨロゴゾドボポォョ"
    .split("")
    .map((c): [string, "o"] => [c, "o"]),
]);

/** ひらがな・カタカナ文字列をモーラ単位のカタカナ配列へ分割する */
export function splitKatakanaMoras(text: string): string[] {
  const kata = hiraganaToKatakana(text);
  const moras: string[] = [];
  for (let i = 0; i < kata.length; i += 1) {
    const ch = kata[i]!;
    const code = ch.charCodeAt(0);
    const isKata = (code >= 0x30a1 && code <= 0x30f6) || ch === "ー";
    if (!isKata) continue;
    const prev = moras[moras.length - 1];
    if (
      SMALL_COMBINING_KANA.has(ch) &&
      prev !== undefined &&
      prev !== "ッ" &&
      prev !== "ン" &&
      prev !== "ー"
    ) {
      moras[moras.length - 1] = prev + ch;
    } else {
      moras.push(ch);
    }
  }
  return moras;
}

function getMoraVowelRow(mora: string): "a" | "i" | "u" | "e" | "o" | null {
  const lastChar = mora[mora.length - 1];
  if (!lastChar) return null;
  return VOWEL_ROW_BY_LAST_KANA.get(lastChar) ?? null;
}

function isLongVowelContinuation(
  prevRow: "a" | "i" | "u" | "e" | "o" | null,
  currentMora: string,
): boolean {
  if (!prevRow) return false;
  if (currentMora === "ー") return true;
  if (currentMora === "ア" && prevRow === "a") return true;
  if (currentMora === "イ" && (prevRow === "i" || prevRow === "e")) return true;
  if (currentMora === "ウ" && (prevRow === "u" || prevRow === "o")) return true;
  if (currentMora === "エ" && prevRow === "e") return true;
  return currentMora === "オ" && prevRow === "o";
}

function normalizeSingleMoraConfusable(mora: string): string {
  if (mora === "ヂ") return "ジ";
  if (mora === "ヅ") return "ズ";
  return mora;
}

/** モーラ配列または読み文字列を、連母音（`オウ` / `エイ` 等）と長音 `ー` の揺れを吸収した照合キーへ変換する */
export function toLongVowelKey(
  kataOrMoras: string | readonly string[],
): string {
  const moras =
    typeof kataOrMoras === "string"
      ? splitKatakanaMoras(kataOrMoras)
      : kataOrMoras;
  let out = "";
  let prevRow: "a" | "i" | "u" | "e" | "o" | null = null;
  for (const rawMora of moras) {
    const mora = normalizeSingleMoraConfusable(rawMora);
    if (isLongVowelContinuation(prevRow, mora)) {
      out += "ー";
      continue;
    }
    out += mora;
    prevRow = getMoraVowelRow(mora);
  }
  return out;
}

function isSpecialMoraAt(moras: readonly string[], index: number): boolean {
  const mora = moras[index];
  if (!mora) return false;
  if (mora === "ー" || mora === "ン" || mora === "ッ") return true;
  if (index === 0) return false;
  const prevRow = getMoraVowelRow(moras[index - 1]!);
  return isLongVowelContinuation(prevRow, mora);
}

function shiftOffSpecialMora(
  moras: readonly string[],
  pos1Based: number,
): number {
  const clamped = Math.min(moras.length, Math.max(1, pos1Based));
  if (clamped >= 2 && isSpecialMoraAt(moras, clamped - 1)) {
    return clamped - 1;
  }
  return clamped;
}

/** 複合駅名・停留所名・施設名のモーラ列から標準的な日本語複合語アクセント核（0 = 平板、1..N = 核位置）を推定する */
export function inferCompoundStopAccent(
  moras: readonly string[],
): number | null {
  if (moras.length < 3) return null;
  for (const rule of COMPOUND_SUFFIX_RULES) {
    const prefixLen = moras.length - rule.suffixMoras;
    if (prefixLen < rule.minPrefixMoras) continue;
    const tailKey = toLongVowelKey(moras.slice(prefixLen));
    if (tailKey !== rule.suffixKey) continue;

    if (rule.mode === "flat") {
      return 0;
    }
    if (rule.mode === "pre_boundary") {
      return shiftOffSpecialMora(moras, prefixLen);
    }
    return shiftOffSpecialMora(moras, prefixLen + (rule.offset ?? 1));
  }
  return null;
}

/**
 * 辞書アクセント値（0 = 平板、1..N = 起伏核）を VOICEVOX
 * AccentPhrase.accent（1..=totalMoras）へ変換する
 */
export function resolveVoicevoxPhraseAccent(
  dictAccent: number,
  totalMoras: number,
  particleKind: ParticleKind,
): number {
  const safeTotal = Math.max(1, totalMoras);
  if (dictAccent === 0) {
    if (
      (particleKind === "desu" || particleKind === "made") &&
      safeTotal >= 2
    ) {
      return safeTotal - 1;
    }
    return safeTotal;
  }
  return Math.min(safeTotal, Math.max(1, dictAccent));
}

function isKanaOnlyText(text: string): boolean {
  return /^[\u3040-\u309F\u30A0-\u30FFー]+$/.test(text);
}

function normalizeStopHints(
  hints: readonly StopPronunciationHint[] | undefined,
): NormalizedHint[] {
  if (!hints || hints.length === 0) return [];
  const result: NormalizedHint[] = [];
  const seen = new Set<string>();
  for (const hint of hints) {
    const surface = hint.surface.trim();
    const rawReading =
      hint.reading?.trim() || (isKanaOnlyText(surface) ? surface : "");
    if (!surface || !rawReading) continue;
    const moras = splitKatakanaMoras(rawReading);
    if (moras.length < 2) continue;
    const readingKey = toLongVowelKey(moras);
    if (seen.has(readingKey)) continue;
    seen.add(readingKey);
    result.push({ surface, readingKey, moraCount: moras.length });
  }
  return result;
}

function extractPhraseMoraTexts(phrase: VoicevoxAccentPhrase): string[] {
  return phrase.moras.map((m) => hiraganaToKatakana(String(m.text ?? "")));
}

function hasAdjacentParticleInOriginalText(
  originalText: string,
  particleChars: readonly string[],
): boolean {
  // 助詞の直前が読点・句点・空白・先頭ではなく語幹文字に隣接している箇所が原文にあるか検証する
  for (const ch of particleChars) {
    let idx = originalText.indexOf(ch);
    while (idx !== -1) {
      if (idx > 0) {
        const prev = originalText[idx - 1]!;
        if (!/[\s、。,.・「」『』()（）]/.test(prev)) {
          return true;
        }
      }
      idx = originalText.indexOf(ch, idx + 1);
    }
  }
  return false;
}

function isOnlyFixedPrefixParticle(
  originalText: string,
  particleChar: string,
): boolean {
  // 「次は、みのわ、みのわです。」のように文中に「次は」しか「は」が存在しない場合は他の名詞末尾の「ワ」を助詞「は」とみなさない
  if (particleChar !== "は") return false;
  const withoutTsugiwa = originalText.replace(/次は/g, "");
  return !withoutTsugiwa.includes("は");
}

function stripTrailingParticleMoras(
  moraTexts: readonly string[],
  originalText: string,
): { stemMoras: string[]; particleKind: ParticleKind } | null {
  const len = moraTexts.length;
  if (len >= 3) {
    const last2 = `${moraTexts[len - 2]}${moraTexts[len - 1]}`;
    if (last2 === "デス" && originalText.includes("です")) {
      return { stemMoras: moraTexts.slice(0, len - 2), particleKind: "desu" };
    }
    if (last2 === "マデ" && originalText.includes("まで")) {
      return { stemMoras: moraTexts.slice(0, len - 2), particleKind: "made" };
    }
    if (last2 === "カラ" && originalText.includes("から")) {
      return { stemMoras: moraTexts.slice(0, len - 2), particleKind: "kara" };
    }
  }
  if (len < 2) return null;
  const last1 = moraTexts[len - 1]!;
  const particleCharMap: Record<string, readonly string[]> = {
    ワ: ["は"],
    ハ: ["は"],
    ガ: ["が"],
    オ: ["を"],
    ヲ: ["を"],
    ニ: ["に"],
    エ: ["へ"],
    ヘ: ["へ"],
    デ: ["で"],
    ノ: ["の"],
    ト: ["と"],
    モ: ["も"],
  };
  const candidates = particleCharMap[last1];
  if (
    candidates &&
    hasAdjacentParticleInOriginalText(originalText, candidates) &&
    !(
      candidates.length === 1 &&
      candidates[0] === "は" &&
      toLongVowelKey(moraTexts) !== "ツギワ" &&
      isOnlyFixedPrefixParticle(originalText, "は")
    )
  ) {
    return { stemMoras: moraTexts.slice(0, len - 1), particleKind: "single" };
  }
  return null;
}

function matchesHintWithOptionalParticle(
  moraTexts: readonly string[],
  hintKeys: ReadonlySet<string>,
  originalText: string,
): boolean {
  if (hintKeys.has(toLongVowelKey(moraTexts))) return true;
  const stripped = stripTrailingParticleMoras(moraTexts, originalText);
  return stripped !== null && hintKeys.has(toLongVowelKey(stripped.stemMoras));
}

function mergePhraseRange(
  phrases: readonly VoicevoxAccentPhrase[],
  startIdx: number,
  endIdx: number,
): VoicevoxAccentPhrase {
  const mergedMoras: VoicevoxMora[] = [];
  for (let k = startIdx; k <= endIdx; k += 1) {
    for (const mora of phrases[k]!.moras) {
      mergedMoras.push({ ...mora });
    }
  }
  const head = phrases[startIdx]!;
  const tail = phrases[endIdx]!;
  return {
    ...head,
    moras: mergedMoras,
    accent: Math.min(mergedMoras.length, Math.max(1, head.accent)),
    pause_mora: tail.pause_mora ? { ...tail.pause_mora } : tail.pause_mora,
    is_interrogative: tail.is_interrogative ?? false,
  };
}

/** ひらがな読み展開等によって複数フレーズに分断された停留所名・路線名を 1 つのアクセント句へ結合する */
function mergeSplitHintPhrases(
  phrases: readonly VoicevoxAccentPhrase[],
  hints: readonly NormalizedHint[],
  originalText: string,
): { phrases: VoicevoxAccentPhrase[]; mergedCount: number } {
  const multiMoraHintKeys = new Set(
    hints.filter((h) => h.moraCount >= 3).map((h) => h.readingKey),
  );
  if (multiMoraHintKeys.size === 0 || phrases.length < 2) {
    return {
      phrases: phrases.map((p) => ({
        ...p,
        moras: p.moras.map((m) => ({ ...m })),
        pause_mora: p.pause_mora ? { ...p.pause_mora } : p.pause_mora,
      })),
      mergedCount: 0,
    };
  }

  const out: VoicevoxAccentPhrase[] = [];
  let mergedCount = 0;
  let i = 0;
  while (i < phrases.length) {
    let matchedEnd = -1;
    const maxEnd = Math.min(phrases.length - 1, i + 4);
    const headPhrase = phrases[i]!;
    const combinedTexts = [...extractPhraseMoraTexts(headPhrase)];

    if (!headPhrase.pause_mora) {
      for (let j = i + 1; j <= maxEnd; j += 1) {
        const nextPhrase = phrases[j]!;
        combinedTexts.push(...extractPhraseMoraTexts(nextPhrase));
        if (
          matchesHintWithOptionalParticle(
            combinedTexts,
            multiMoraHintKeys,
            originalText,
          )
        ) {
          matchedEnd = j;
        }
        if (nextPhrase.pause_mora) break;
      }
    }

    if (matchedEnd > i) {
      out.push(mergePhraseRange(phrases, i, matchedEnd));
      mergedCount += 1;
      i = matchedEnd + 1;
    } else {
      const cur = headPhrase;
      out.push({
        ...cur,
        moras: cur.moras.map((m) => ({ ...m })),
        pause_mora: cur.pause_mora ? { ...cur.pause_mora } : cur.pause_mora,
      });
      i += 1;
    }
  }

  return { phrases: out, mergedCount };
}

function collectOriginalTextSurfaceCandidates(
  originalText: string,
  publicDict: PublicAccentDictionary | null | undefined,
): Map<string, number> {
  const readingKeyToAccent = new Map<string, number>();
  if (!publicDict || !originalText) return readingKeyToAccent;

  const maxWordLen = Math.min(12, originalText.length);
  for (let start = 0; start < originalText.length; start += 1) {
    for (
      let len = Math.min(maxWordLen, originalText.length - start);
      len >= 1;
      len -= 1
    ) {
      const sub = originalText.slice(start, start + len);
      const entry = publicDict.bySurface.get(sub);
      if (!entry) continue;
      const key = toLongVowelKey(entry.readingKata);
      if (!readingKeyToAccent.has(key)) {
        readingKeyToAccent.set(key, entry.accent);
      }
    }
  }
  return readingKeyToAccent;
}

function lookupStemDictAccent(params: {
  stemMoras: readonly string[];
  hintByKey: ReadonlyMap<string, NormalizedHint>;
  surfaceReadingAccents: ReadonlyMap<string, number>;
  publicDict: PublicAccentDictionary | null | undefined;
}): number | null {
  const { stemMoras, hintByKey, surfaceReadingAccents, publicDict } = params;
  const stemKey = toLongVowelKey(stemMoras);
  const rawStemKata = stemMoras.join("");

  const broadcastHit = BROADCAST_LEXICON.get(stemKey);
  if (broadcastHit !== undefined) return broadcastHit;

  const surfaceHit = surfaceReadingAccents.get(stemKey);
  if (surfaceHit !== undefined) return surfaceHit;

  const hint = hintByKey.get(stemKey);
  if (hint && publicDict) {
    const exactPair = publicDict.bySurface.get(hint.surface);
    if (exactPair && toLongVowelKey(exactPair.readingKata) === stemKey) {
      return exactPair.accent;
    }
  }

  const compoundAccent = inferCompoundStopAccent(stemMoras);
  if (compoundAccent !== null) return compoundAccent;

  if (hint && publicDict) {
    const byRead = publicDict.byReading.get(rawStemKata);
    if (byRead !== undefined) return byRead;
  }

  if (publicDict && stemMoras.length >= 4) {
    const byRead = publicDict.byReading.get(rawStemKata);
    if (byRead !== undefined) return byRead;
  }
  return null;
}

function normalizeBroadcastPause(phrase: VoicevoxAccentPhrase): boolean {
  const pause = phrase.pause_mora;
  if (!pause || typeof pause.vowel_length !== "number") return false;
  const clamped = Math.min(0.42, Math.max(0.24, pause.vowel_length));
  if (Math.abs(clamped - pause.vowel_length) < 0.02) return false;
  pause.vowel_length = Number(clamped.toFixed(3));
  return true;
}

function isValidAccentPhraseArray(
  raw: unknown,
): raw is readonly VoicevoxAccentPhrase[] {
  return (
    Array.isArray(raw) &&
    raw.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        Array.isArray((item as { moras?: unknown }).moras) &&
        (item as { moras: unknown[] }).moras.length > 0,
    )
  );
}

/**
 * VOICEVOX の `AudioQuery` に対し、公開アクセント辞書・車内放送語彙・複合停留所名規則を適用して
 * 自然なアクセント核・フレーズ結合・平叙文イントネーション・句間ポーズへ補正する
 */
export function refineVoicevoxAudioQuery(
  rawQuery: Record<string, unknown>,
  options: RefineAudioQueryOptions,
): RefineAudioQueryResult {
  const rawAccentPhrases = rawQuery["accent_phrases"];
  if (!isValidAccentPhraseArray(rawAccentPhrases)) {
    return { audioQuery: rawQuery, modified: false, appliedCount: 0 };
  }

  const originalText = options.originalText.trim();
  const isQuestion = /[?？]\s*$/.test(originalText);
  const hints = normalizeStopHints(options.stopHints);
  const hintByKey = new Map(hints.map((h) => [h.readingKey, h]));
  const surfaceReadingAccents = collectOriginalTextSurfaceCandidates(
    originalText,
    options.publicDict,
  );

  const merged = mergeSplitHintPhrases(rawAccentPhrases, hints, originalText);
  const phrases = merged.phrases;
  let modified = merged.mergedCount > 0;
  let appliedCount = merged.mergedCount;

  for (const phrase of phrases) {
    const moraTexts = extractPhraseMoraTexts(phrase);
    const totalMoras = moraTexts.length;
    if (totalMoras === 0) continue;

    let dictAccent = lookupStemDictAccent({
      stemMoras: moraTexts,
      hintByKey,
      surfaceReadingAccents,
      publicDict: options.publicDict,
    });
    let particleKind: ParticleKind = "none";

    if (dictAccent === null) {
      const stripped = stripTrailingParticleMoras(moraTexts, originalText);
      if (stripped) {
        const stemKey = toLongVowelKey(stripped.stemMoras);
        // 「みのわ」「ひので」等の停留所名単体フレーズ（hint に登録済み）の末尾拍を文中の別箇所にある「は」「で」と誤認して切断しない
        if (
          !hintByKey.has(toLongVowelKey(moraTexts)) ||
          hintByKey.has(stemKey)
        ) {
          dictAccent = lookupStemDictAccent({
            stemMoras: stripped.stemMoras,
            hintByKey,
            surfaceReadingAccents,
            publicDict: options.publicDict,
          });
          particleKind = stripped.particleKind;
        }
      }
    }

    if (dictAccent !== null) {
      const nextAccent = resolveVoicevoxPhraseAccent(
        dictAccent,
        totalMoras,
        particleKind,
      );
      if (phrase.accent !== nextAccent) {
        phrase.accent = nextAccent;
        modified = true;
        appliedCount += 1;
      }
    }

    if (!isQuestion && phrase.is_interrogative === true) {
      phrase.is_interrogative = false;
      modified = true;
    }
    if (normalizeBroadcastPause(phrase)) {
      modified = true;
    }
  }

  if (!modified) {
    return { audioQuery: rawQuery, modified: false, appliedCount: 0 };
  }

  return {
    audioQuery: {
      ...rawQuery,
      accent_phrases: phrases,
    },
    modified: true,
    appliedCount,
  };
}
