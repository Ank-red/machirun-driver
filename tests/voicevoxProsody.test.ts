/** 公開ピッチアクセント辞書解析と VOICEVOX プロソディ自然化補正の単体テスト */
import { describe, expect, test } from "bun:test";
import {
  hiraganaToKatakana,
  parseAccentSpecNumber,
  parseKanjiumAccentTsv,
} from "../src/core/voicevoxAccentDict.ts";
import {
  inferCompoundStopAccent,
  refineVoicevoxAudioQuery,
  resolveVoicevoxPhraseAccent,
  splitKatakanaMoras,
  toLongVowelKey,
} from "../src/core/voicevoxProsody.ts";
import type { VoicevoxAccentPhrase } from "../src/core/voicevoxProsody.ts";

function makePhrase(
  moraTexts: readonly string[],
  accent: number,
  options: { pauseLen?: number; interrogative?: boolean } = {},
): VoicevoxAccentPhrase {
  return {
    moras: moraTexts.map((text) => ({
      text,
      consonant: "k",
      consonant_length: 0.05,
      vowel: "a",
      vowel_length: 0.07,
      pitch: 5.7,
    })),
    accent,
    pause_mora:
      options.pauseLen !== undefined
        ? {
            text: "、",
            consonant: null,
            consonant_length: null,
            vowel: "pau",
            vowel_length: options.pauseLen,
            pitch: 0,
          }
        : null,
    is_interrogative: options.interrogative ?? false,
  };
}

describe("公開アクセント辞書 (Kanjium TSV) の解析", () => {
  test("parseAccentSpecNumber が (名) 注記を優先し、複数候補の先頭整数を抽出する", () => {
    expect(parseAccentSpecNumber("0")).toBe(0);
    expect(parseAccentSpecNumber("4,0")).toBe(4);
    expect(parseAccentSpecNumber("(副)0,(名)3")).toBe(3);
    expect(parseAccentSpecNumber("")).toBeNull();
  });

  test("parseKanjiumAccentTsv が表層形＋読み・表層形単体・読み単体の3インデックスを構築する", () => {
    const sampleTsv = [
      "橋\tはし\t2",
      "箸\tはし\t1",
      "２つ\tふたつ\t(副)0,(名)3",
      "中央公園\tちゅうおうこうえん\t0",
      "",
    ].join("\r\n");

    const dict = parseKanjiumAccentTsv(sampleTsv, "2026-12-28T00:00:00.000Z");
    expect(dict.entryCount).toBe(4);
    expect(dict.bySurfaceReading.get("橋\tハシ")).toBe(2);
    expect(dict.bySurfaceReading.get("箸\tハシ")).toBe(1);
    expect(dict.bySurface.get("２つ")?.accent).toBe(3);
    expect(dict.bySurface.get("中央公園")?.accent).toBe(0);
    expect(hiraganaToKatakana("まちばやしえき")).toBe("マチバヤシエキ");
  });
});

describe("モーラ分割・長音正規化・複合駅名アクセント規則", () => {
  test("splitKatakanaMoras と toLongVowelKey が拗音・促音・長音・連母音を正確に扱う", () => {
    expect(splitKatakanaMoras("ちゅうおうこうえん")).toEqual([
      "チュ",
      "ウ",
      "オ",
      "ウ",
      "コ",
      "ウ",
      "エ",
      "ン",
    ]);
    expect(splitKatakanaMoras("ティファニー")).toEqual([
      "ティ",
      "ファ",
      "ニ",
      "ー",
    ]);
    expect(toLongVowelKey("とうきょうえき")).toBe("トーキョーエキ");
    expect(toLongVowelKey("トーキョーエキ")).toBe("トーキョーエキ");
    expect(toLongVowelKey("けいさつしょ")).toBe("ケーサツショ");
  });

  test("inferCompoundStopAccent が駅・駅前・ターミナル・市役所・公園等の複合アクセント核と特殊拍移動を計算する", () => {
    // 町林駅: マ(1) チ(2) バ(3) ヤ(4) シ(5) エ(6) キ(7) -> 前部末尾 シ = 5
    expect(inferCompoundStopAccent(splitKatakanaMoras("まちばやしえき"))).toBe(
      5,
    );
    // 東京駅: ト(1) ウ(2) キョ(3) ウ(4) エ(5) キ(6) -> 前部末尾4拍目が連母音特殊拍のため 3 (キョ)
    expect(inferCompoundStopAccent(splitKatakanaMoras("とうきょうえき"))).toBe(
      3,
    );
    // 港ターミナル: ミ(1) ナ(2) ト(3) タ(4) ー(5) ミ(6) ナ(7) ル(8) -> タ = 4
    expect(
      inferCompoundStopAccent(splitKatakanaMoras("みなとターミナル")),
    ).toBe(4);
    // 町林市役所: マ(1) チ(2) バ(3) ヤ(4) シ(5) シ(6) ヤ(7) ク(8) ショ(9) -> ヤ = 7
    expect(
      inferCompoundStopAccent(splitKatakanaMoras("まちばやししやくしょ")),
    ).toBe(7);
    // 町林駅前: マ(1) チ(2) バ(3) ヤ(4) シ(5) エ(6) キ(7) マ(8) エ(9) -> マ = 8
    expect(
      inferCompoundStopAccent(splitKatakanaMoras("まちばやしえきまえ")),
    ).toBe(8);
    // 中央公園: 平板 0
    expect(
      inferCompoundStopAccent(splitKatakanaMoras("ちゅうおうこうえん")),
    ).toBe(0);
  });

  test("resolveVoicevoxPhraseAccent が VOICEVOX ge=1 制約を満たし「平板＋です」の下がり目を再現する", () => {
    expect(resolveVoicevoxPhraseAccent(0, 4, "none")).toBe(4);
    expect(resolveVoicevoxPhraseAccent(0, 5, "single")).toBe(5);
    expect(resolveVoicevoxPhraseAccent(0, 6, "desu")).toBe(5);
    expect(resolveVoicevoxPhraseAccent(2, 3, "single")).toBe(2);
  });
});

describe("AudioQuery プロソディ自然化 (refineVoicevoxAudioQuery)", () => {
  test("分断された停留所読み仮名フレーズを1句へ結合し、放送定型句・公開辞書・複合駅名アクセントを適用する", () => {
    const publicDict = parseKanjiumAccentTsv(
      ["感謝\tかんしゃ\t1", "公園\tこうえん\t0"].join("\n"),
    );

    const rawQuery: Record<string, unknown> = {
      accent_phrases: [
        // 「次は、」が誤って頭高 1 かつ短すぎるポーズ 0.08s になっているケース
        makePhrase(["ツ", "ギ", "ワ"], 1, { pauseLen: 0.08 }),
        // 「まちばやしえき」が 3 フレーズに分断されているケース
        makePhrase(["マ", "チ"], 1),
        makePhrase(["バ", "ヤ", "シ"], 1),
        makePhrase(["エ", "キ", "デ", "ス"], 1, { interrogative: true }),
      ],
      speedScale: 1.0,
    };

    const refined = refineVoicevoxAudioQuery(rawQuery, {
      originalText: "次は、まちばやしえきです。",
      stopHints: [{ surface: "町林駅", reading: "まちばやしえき" }],
      publicDict,
    });

    expect(refined.modified).toBe(true);
    const phrases = refined.audioQuery[
      "accent_phrases"
    ] as VoicevoxAccentPhrase[];
    // 4 フレーズ -> 「ツギワ」と「マチバヤシエキデス」の 2 フレーズへ統合される
    expect(phrases).toHaveLength(2);
    // 「次は」: ツギ↘ワ (accent = 2)、ポーズも 0.24s 以上へ適正化
    expect(phrases[0]?.accent).toBe(2);
    expect(phrases[0]?.pause_mora?.vowel_length).toBe(0.24);
    // 「まちばやしえきです」: マチバヤシ↘エキデス (accent = 5)、平叙文なので is_interrogative = false
    expect(phrases[1]?.moras.map((m) => m.text).join("")).toBe(
      "マチバヤシエキデス",
    );
    expect(phrases[1]?.accent).toBe(5);
    expect(phrases[1]?.is_interrogative).toBe(false);
  });

  test("原文中の漢字表層形と公開アクセント辞書を照合して同音異義語のアクセントを正確に補正する", () => {
    const publicDict = parseKanjiumAccentTsv(
      ["橋\tはし\t2", "箸\tはし\t1"].join("\n"),
    );

    const rawQuery: Record<string, unknown> = {
      accent_phrases: [makePhrase(["ハ", "シ", "デ", "ス"], 1)],
    };

    const refined = refineVoicevoxAudioQuery(rawQuery, {
      originalText: "次は橋です。",
      publicDict,
    });

    expect(refined.modified).toBe(true);
    const phrases = refined.audioQuery[
      "accent_phrases"
    ] as VoicevoxAccentPhrase[];
    // 「橋」(尾高2型) + 「です」 -> ハシ↘デス (accent = 2)
    expect(phrases[0]?.accent).toBe(2);
  });
});
