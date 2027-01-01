/** VOICEVOX 連携・クレジット広告連結・LCD クレジット変数の単体テスト */
import { describe, expect, test } from "bun:test";
import { isLcdElementRenderable } from "../src/core/lcdRenderer.ts";
import { createDefaultLcdElements, PresetService } from "../src/core/preset.ts";
import { createDefaultCreditLcdElement } from "../src/core/presetDefaults.ts";
import type { MasterStop } from "../src/core/types.ts";
import {
  AUTO_VOICE_CREDIT_ROLE,
  createVoicevoxAssetCredit,
  DEFAULT_ANNOUNCE_TEMPLATE,
  DEFAULT_CREDIT_AD_TEMPLATE,
  normalizeVoicevoxPort,
  parseManualAssetCredit,
  syncPresetVoiceCredits,
  VOICEVOX_PHONEME_PADDING_SEC,
} from "../src/core/voicevox.ts";
import {
  applySynthesizedStopAnnouncement,
  buildCreditAdOriginalName,
  ensureCreditTextElementOnSlide,
  expandCreditAdTemplate,
  expandStopAnnouncementTemplate,
  findExistingCreditAdHashId,
  removeOrphanedReplacedVoicevoxAssets,
  resolveCreditAdStopIndices,
  resolveStopSpokenText,
  shouldSynthesizeStopByPolicy,
} from "../src/core/voicevoxSynthesis.ts";

describe("VOICEVOX クレジット正規化・自動同期", () => {
  test("parseManualAssetCredit が VOICEVOX 表記を構造化し、空文字を undefined にする", () => {
    expect(parseManualAssetCredit("")).toBeUndefined();
    expect(parseManualAssetCredit("   ")).toBeUndefined();
    expect(parseManualAssetCredit("VOICEVOX:ずんだもん")).toEqual({
      engine: "voicevox",
      speakerName: "ずんだもん",
      label: "VOICEVOX:ずんだもん",
    });
    expect(parseManualAssetCredit("VOICEVOX：四国めたん")).toEqual({
      engine: "voicevox",
      speakerName: "四国めたん",
      label: "VOICEVOX:四国めたん",
    });
    expect(parseManualAssetCredit("車内放送: 町林市交通局")).toEqual({
      engine: "custom",
      label: "車内放送: 町林市交通局",
    });
  });

  test("normalizeVoicevoxPort が許可範囲外ポートを既定値 50021 へ戻し、前後無音パディングが 0.025 秒に設定されている", () => {
    expect(VOICEVOX_PHONEME_PADDING_SEC).toBe(0.025);
    expect(normalizeVoicevoxPort(50021)).toBe(50021);
    expect(normalizeVoicevoxPort(1024)).toBe(1024);
    expect(normalizeVoicevoxPort(65535)).toBe(65535);
    expect(normalizeVoicevoxPort(80)).toBe(50021);
    expect(normalizeVoicevoxPort(70000)).toBe(50021);
    expect(normalizeVoicevoxPort("abc")).toBe(50021);
  });

  test("syncPresetVoiceCredits が手動クレジットを保持しつつ自動クレジットを重複なく同期・削除する", () => {
    const preset = PresetService.createDefault();
    preset.meta.credits = [
      { label: "路線データ: 町林市交通局", role: "route" },
      { label: "VOICEVOX:古い話者", role: AUTO_VOICE_CREDIT_ROLE },
    ];
    preset.audios = {
      a1: {
        fileName: "a1.opus",
        originalName: "stop1.opus",
        credit: createVoicevoxAssetCredit("ずんだもん"),
      },
      a2: {
        fileName: "a2.opus",
        originalName: "stop2.opus",
        credit: createVoicevoxAssetCredit("ずんだもん"),
      },
      a3: {
        fileName: "a3.opus",
        originalName: "manual.opus",
        credit: { engine: "custom", label: "路線データ: 町林市交通局" },
      },
    };

    syncPresetVoiceCredits(preset);
    expect(preset.meta.credits).toEqual([
      { label: "路線データ: 町林市交通局", role: "route" },
      { label: "VOICEVOX:ずんだもん", role: AUTO_VOICE_CREDIT_ROLE },
    ]);

    delete preset.audios["a1"];
    delete preset.audios["a2"];
    syncPresetVoiceCredits(preset);
    expect(preset.meta.credits).toEqual([
      { label: "路線データ: 町林市交通局", role: "route" },
    ]);
  });
});

describe("VOICEVOX テンプレート・上書き保護・クレジット広告連結", () => {
  test("resolveStopSpokenText とテンプレート展開が読み仮名を優先する", () => {
    const stopWithReading = {
      id: "s1",
      name: "町林駅",
      reading: "まちばやしえき",
    };
    const stopWithoutReading = { id: "s2", name: "中央公園" };

    expect(resolveStopSpokenText(stopWithReading)).toBe("まちばやしえき");
    expect(resolveStopSpokenText(stopWithoutReading)).toBe("中央公園");
    expect(
      expandStopAnnouncementTemplate(DEFAULT_ANNOUNCE_TEMPLATE, {
        stop: stopWithReading,
        destinationName: "港ターミナル",
        routeName: "町林線",
      }),
    ).toBe("次は、まちばやしえき、まちばやしえきです。");
    expect(
      expandCreditAdTemplate(DEFAULT_CREDIT_AD_TEMPLATE, {
        speakerName: "ずんだもん",
        routeName: "町林線",
      }),
    ).toBe("車内放送の音声は、ボイスボックス、ずんだもん を使用しています。");
  });

  test("shouldSynthesizeStopByPolicy が手動音声・混在グループ・明示無音を保護する", () => {
    const preset = PresetService.createDefault();
    preset.audios = {
      vv1: {
        fileName: "vv1.opus",
        originalName: "vv1.opus",
        credit: createVoicevoxAssetCredit("ずんだもん"),
      },
      vv2: {
        fileName: "vv2.opus",
        originalName: "vv2.opus",
        credit: createVoicevoxAssetCredit("ずんだもん"),
      },
      manual1: {
        fileName: "m1.opus",
        originalName: "manual.wav",
      },
    };
    preset.audioGroups = {
      "1": { name: "VV専用", audioIds: ["vv1", "vv2"] },
      "2": { name: "手動混在", audioIds: ["vv1", "manual1"] },
    };

    const unassigned = { id: "u", name: "未設定駅" };
    const muted = { id: "mu", name: "無音駅", announceAudioId: "__NONE__" };
    const manual = { id: "ma", name: "手動駅", announceAudioId: "manual1" };
    const vvOnly = { id: "vv", name: "VV駅", announceAudioId: "vv1" };
    const vvGroup = {
      id: "vg",
      name: "VVグループ",
      announceAudioId: "group:1",
    };
    const mixedGroup = {
      id: "mg",
      name: "混在グループ",
      announceAudioId: "group:2",
    };
    const broken = { id: "br", name: "参照切れ駅", announceAudioId: "missing" };

    expect(
      shouldSynthesizeStopByPolicy(preset, unassigned, "unassigned_only"),
    ).toBe(true);
    expect(
      shouldSynthesizeStopByPolicy(preset, broken, "unassigned_only"),
    ).toBe(true);
    expect(
      shouldSynthesizeStopByPolicy(preset, muted, "voicevox_and_unassigned"),
    ).toBe(false);
    expect(
      shouldSynthesizeStopByPolicy(preset, manual, "voicevox_and_unassigned"),
    ).toBe(false);
    expect(
      shouldSynthesizeStopByPolicy(preset, vvOnly, "voicevox_and_unassigned"),
    ).toBe(true);
    expect(
      shouldSynthesizeStopByPolicy(preset, vvGroup, "voicevox_and_unassigned"),
    ).toBe(true);
    expect(
      shouldSynthesizeStopByPolicy(
        preset,
        mixedGroup,
        "voicevox_and_unassigned",
      ),
    ).toBe(false);
    expect(
      shouldSynthesizeStopByPolicy(preset, vvOnly, "unassigned_only"),
    ).toBe(false);
    expect(shouldSynthesizeStopByPolicy(preset, manual, "overwrite_all")).toBe(
      true,
    );
    expect(
      shouldSynthesizeStopByPolicy(preset, mixedGroup, "overwrite_all"),
    ).toBe(true);
  });

  test("resolveCreditAdStopIndices が連結先オプションごとに正しい停留所を返す", () => {
    const preset = PresetService.createDefault();
    preset.doorOperationEnabled = true;
    preset.directions.outbound.stops = [
      { id: "s0", name: "始発" },
      { id: "s1", name: "第2停留所" },
      { id: "s2", name: "第3停留所" },
      { id: "s3", name: "終点" },
    ];

    expect([
      ...resolveCreditAdStopIndices(preset, "outbound", "terminal"),
    ]).toEqual([3]);
    expect([
      ...resolveCreditAdStopIndices(preset, "outbound", "first_announce"),
    ]).toEqual([1]);
    expect([
      ...resolveCreditAdStopIndices(preset, "outbound", "both_ends"),
    ]).toEqual([1, 3]);
    expect([...resolveCreditAdStopIndices(preset, "outbound", "all")]).toEqual([
      0, 1, 2, 3,
    ]);
    expect([
      ...resolveCreditAdStopIndices(preset, "outbound", "asset_only"),
    ]).toEqual([]);
  });

  test("applySynthesizedStopAnnouncement が連続再生グループを作成・再利用・解除し、孤立 VV アセットだけ削除する", () => {
    const preset = PresetService.createDefault();
    const stop: MasterStop = { id: "s_end", name: "港ターミナル" };
    preset.directions.outbound.stops = [stop];
    preset.audios = {
      ann1: {
        fileName: "ann1.opus",
        originalName: "ann1.opus",
        credit: createVoicevoxAssetCredit("ずんだもん"),
      },
      ann2: {
        fileName: "ann2.opus",
        originalName: "ann2.opus",
        credit: createVoicevoxAssetCredit("ずんだもん"),
      },
      ad1: {
        fileName: "ad1.opus",
        originalName: buildCreditAdOriginalName("ずんだもん"),
        credit: createVoicevoxAssetCredit("ずんだもん"),
      },
      manualUnused: {
        fileName: "manual.opus",
        originalName: "manual.wav",
      },
    };

    expect(findExistingCreditAdHashId(preset, "ずんだもん")).toBe("ad1");

    // 1 回目: 案内＋広告グループを新規作成
    const old1 = applySynthesizedStopAnnouncement({
      preset,
      stop,
      announceHashId: "ann1",
      creditAdHashId: "ad1",
      linkCreditAd: true,
    });
    expect(old1).toEqual([]);
    expect(stop.announceAudioId).toBe("group:1");
    expect(preset.audioGroups["1"]?.audioIds).toEqual(["ann1", "ad1"]);

    // 2 回目: 同じ専有グループをインプレース更新し、ann1 を差し替え候補として返す
    const old2 = applySynthesizedStopAnnouncement({
      preset,
      stop,
      announceHashId: "ann2",
      creditAdHashId: "ad1",
      linkCreditAd: true,
    });
    expect(stop.announceAudioId).toBe("group:1");
    expect(preset.audioGroups["1"]?.audioIds).toEqual(["ann2", "ad1"]);
    expect(old2).toContain("ann1");

    const pruned = removeOrphanedReplacedVoicevoxAssets({
      preset,
      candidateHashIds: [...old2, "manualUnused"],
      audioBlobs: {
        "ann1.opus": new Uint8Array([1]),
        "ann2.opus": new Uint8Array([2]),
        "ad1.opus": new Uint8Array([3]),
        "manual.opus": new Uint8Array([4]),
      },
      audioUrls: {},
    });
    expect(pruned.removed).toBe(1);
    expect(preset.audios["ann1"]).toBeUndefined();
    expect(preset.audios["manualUnused"]).toBeDefined();

    // 3 回目: 連結解除で専有グループを自動削除して単体音声へ戻す
    applySynthesizedStopAnnouncement({
      preset,
      stop,
      announceHashId: "ann2",
      linkCreditAd: false,
    });
    expect(stop.announceAudioId).toBe("ann2");
    expect(preset.audioGroups["1"]).toBeUndefined();
  });
});

describe("LCD クレジット専用動的変数と初期配置", () => {
  test("初期 LCD 要素は 48px マージン基準の4要素で構成され、ensureCreditTextElementOnSlide が {credit}（空時自動非表示）を重複なく追加する", () => {
    const defaults = createDefaultLcdElements();
    expect(defaults.map((el) => el.id)).toEqual([
      "el_header_bar",
      "el_clock",
      "el_next_badge",
      "el_stop_name",
    ]);

    const creditTemplate = createDefaultCreditLcdElement();
    expect(creditTemplate.template).toBe("{credit}");
    expect(creditTemplate.hideWhenEmptyVar).toBe("{credit}");

    const slide = {
      durationSec: 8,
      backgroundColor: "#181211",
      elements: [],
    };
    const firstId = ensureCreditTextElementOnSlide(slide);
    const secondId = ensureCreditTextElementOnSlide(slide);
    expect(firstId).toBe(secondId);
    expect(slide.elements).toHaveLength(1);
  });

  test("{credit} と {audio_credit} が使用状態・再生中音声・手動クレジットを正確に解決する", () => {
    const preset = PresetService.createDefault();
    const emptyVars = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      stopIndex: 0,
      masterStopIndex: 0,
    });
    expect(emptyVars.credit).toBe("");
    expect(emptyVars.audio_credit).toBe("");

    const creditEl = createDefaultCreditLcdElement();
    expect(isLcdElementRenderable(creditEl, emptyVars)).toBe(false);

    preset.meta.credits = [
      { label: "路線データ: 町林市交通局", role: "route" },
      { label: "VOICEVOX:古い話者", role: AUTO_VOICE_CREDIT_ROLE },
    ];
    preset.audios = {
      a1: {
        fileName: "a1.opus",
        originalName: "stop1.opus",
        credit: createVoicevoxAssetCredit("ずんだもん"),
      },
      a2: {
        fileName: "a2.opus",
        originalName: "stop2.opus",
        credit: createVoicevoxAssetCredit("四国めたん"),
      },
      unused: {
        fileName: "unused.opus",
        originalName: "unused.opus",
        credit: createVoicevoxAssetCredit("未使用話者"),
      },
    };
    preset.audioGroups = {
      "1": { name: "案内＋広告", audioIds: ["a1", "a2"] },
    };
    preset.directions.outbound.stops = [
      { id: "s0", name: "町林駅", announceAudioId: "group:1" },
    ];

    const varsFromStep = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      stopIndex: 0,
      masterStopIndex: 0,
      activeStep: { playAudioId: "group:1" },
    });
    expect(varsFromStep.credit).toBe(
      "VOICEVOX:ずんだもん / VOICEVOX:四国めたん / 路線データ: 町林市交通局",
    );
    expect(varsFromStep.audio_credit).toBe(
      "VOICEVOX:ずんだもん / VOICEVOX:四国めたん",
    );
    expect(isLcdElementRenderable(creditEl, varsFromStep)).toBe(true);

    const varsFromPlayback = PresetService.resolveLcdVariables({
      preset,
      direction: "outbound",
      stopIndex: 0,
      masterStopIndex: 0,
      playingAudioFileNames: ["a2.opus"],
    });
    expect(varsFromPlayback.audio_credit).toBe("VOICEVOX:四国めたん");
  });
});
