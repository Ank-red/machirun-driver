/** 新既定 LCD レイアウト・運賃表ステージセル算出・停留所ステージ移行管理の単体テスト */
import { describe, expect, test } from "bun:test";
import {
  buildFareStageCells,
  buildStopStageAssignments,
  clearDirectionStageAssignments,
  createDefaultFareTableConfig,
  distributeStageImagesEvenly,
  distributeStageImagesStepwise,
  ensureSlotImageElementOnSlide,
  mirrorStageTransitionsFromOppositeDirection,
  recalculateStageFaresFromStep,
  resizeFareTableStages,
  setStopStageImage,
} from "../src/core/lcdFareStage.ts";
import { loadLcdLayoutAssistPrefs } from "../src/core/lcdLayoutAssist.ts";
import { PresetService } from "../src/core/preset.ts";
import { DEFAULT_SLIDE_BACKGROUND_COLOR } from "../src/core/presetDefaults.ts";

describe("新既定 LCD 配置と 48px 端マージン", () => {
  test("新規プリセットの既定スライドが背景 #181211・上部帯 1280x192・中央揃え停留所名・48px 余白で構成される", () => {
    const preset = PresetService.createDefault();
    const slide = preset.lcdGroups["1"]!.slides[0]!;
    expect(slide.backgroundColor).toBe(DEFAULT_SLIDE_BACKGROUND_COLOR);
    expect(slide.backgroundColor).toBe("#181211");
    expect(slide.durationSec).toBe(8);
    expect(slide.elements).toHaveLength(4);

    const [headerBar, clock, nextBadge, stopName] = slide.elements;
    expect(headerBar).toMatchObject({
      id: "el_header_bar",
      type: "shape",
      x: 0,
      y: 0,
      width: 1280,
      height: 192,
      fillColor: "{route_color}",
    });
    expect(nextBadge).toMatchObject({
      id: "el_next_badge",
      type: "text",
      x: 48,
      y: 48,
      width: 192,
      height: 96,
      template: "つぎは",
      fontSize: 56,
      fontWeight: 700,
    });
    expect(stopName).toMatchObject({
      id: "el_stop_name",
      type: "text",
      x: 240,
      y: 48,
      width: 800,
      height: 96,
      template: "{stop_name}",
      fontSize: 96,
      fontWeight: 900,
      align: "center",
    });
    expect(clock).toMatchObject({
      id: "el_clock",
      type: "text",
      x: 1040,
      y: 48,
      width: 192,
      height: 96,
      template: "{current_time}",
      fontSize: 64,
      fontWeight: 900,
      align: "right",
    });

    const layoutPrefs = loadLcdLayoutAssistPrefs();
    expect(layoutPrefs.margins).toEqual({
      top: 48,
      right: 48,
      bottom: 48,
      left: 48,
    });
  });
});

describe("運賃表ステージセル算出 (buildFareStageCells)", () => {
  test("整理券式運賃表の法則に従い、ステージ1〜6で整理券1番が最高額・最新整理券が初乗り額になる", () => {
    const config = createDefaultFareTableConfig();

    const stage1 = buildFareStageCells(config, 1);
    expect(stage1).toHaveLength(1);
    expect(stage1[0]!.ticketNo).toBe(1);
    expect(stage1[0]!.entries.map((e) => `${e.label}:${e.fareText}`)).toEqual([
      "大人:240円",
      "子供:120円",
      "まめ:60円",
    ]);

    const stage6 = buildFareStageCells(config, 6);
    expect(stage6).toHaveLength(6);
    // 整理券1番（左上 col=0, row=0）はステージ6運賃
    expect(stage6[0]!.col).toBe(0);
    expect(stage6[0]!.row).toBe(0);
    expect(stage6[0]!.entries.map((e) => `${e.label}:${e.fareText}`)).toEqual([
      "大人:440円",
      "子供:220円",
      "まめ:110円",
    ]);
    // 整理券6番（右下 col=2, row=1）は初乗り運賃
    expect(stage6[5]!.col).toBe(2);
    expect(stage6[5]!.row).toBe(1);
    expect(stage6[5]!.entries.map((e) => `${e.label}:${e.fareText}`)).toEqual([
      "大人:240円",
      "子供:120円",
      "まめ:60円",
    ]);
    // すべてのセルが上部路線カラー帯 (y < 192) と重ならない下側エリアに配置される
    expect(stage6.every((c) => c.y >= 192 && c.y + c.height <= 720)).toBe(true);
  });

  test("resizeFareTableStages が個別金額を維持したまま伸縮し、recalculateStageFaresFromStep が再計算する", () => {
    let config = createDefaultFareTableConfig();
    config.categories[0]!.stageFares[2] = 350;
    config = resizeFareTableStages(config, 8);
    expect(config.stageCount).toBe(8);
    expect(config.categories[0]!.stageFares[2]).toBe(350);
    expect(config.categories[0]!.stageFares).toHaveLength(8);

    const recalculated = recalculateStageFaresFromStep(config);
    expect(recalculated.categories[0]!.stageFares[2]).toBe(320);
  });
});

describe("停留所ごとのステージ移行管理と反対方向からの逆順対称コピー", () => {
  function createSixStopRoundTripPreset() {
    const preset = PresetService.createDefault();
    preset.images = {
      st1: { fileName: "st1.avif", originalName: "運賃ステージ 1" },
      st2: { fileName: "st2.avif", originalName: "運賃ステージ 2" },
      st3: { fileName: "st3.avif", originalName: "運賃ステージ 3" },
    };
    const outNames = ["町林駅", "市役所", "公園", "高校前", "病院", "鴨飼"];
    preset.directions.outbound.stops = outNames.map((name, i) => ({
      id: `o_${i}`,
      name,
    }));
    preset.directions.inbound.stops = [...outNames]
      .reverse()
      .map((name, i) => ({
        id: `i_${i}`,
        name,
      }));
    return preset;
  }

  test("均等割当・個別変更・引き継ぎ解決・反対方向への逆順対称コピーが一貫して動作する", () => {
    const preset = createSixStopRoundTripPreset();

    // 6停留所に3ステージを均等割当 -> idx 0, 2, 4 に st1, st2, st3 が配置される
    const count = distributeStageImagesEvenly({
      preset,
      slotKey: "fare",
      direction: "outbound",
      imageIds: ["st1", "st2", "st3"],
    });
    expect(count).toBe(3);

    const outRows = buildStopStageAssignments({
      preset,
      slotKey: "fare",
      direction: "outbound",
    });
    expect(outRows.map((r) => [r.isTransition, r.effectiveImageId])).toEqual([
      [true, "st1"], // #1 町林駅 (移行)
      [false, "st1"], // #2 市役所 (継続)
      [true, "st2"], // #3 公園 (移行)
      [false, "st2"], // #4 高校前 (継続)
      [true, "st3"], // #5 病院 (移行)
      [false, "st3"], // #6 鴨飼 (継続)
    ]);

    // 上りへ逆順対称コピー -> [鴨飼, 病院]=st1, [高校前, 公園]=st2, [市役所, 町林駅]=st3
    const mirrored = mirrorStageTransitionsFromOppositeDirection({
      preset,
      slotKey: "fare",
      targetDirection: "inbound",
    });
    expect(mirrored).toBe(3);

    const inRows = buildStopStageAssignments({
      preset,
      slotKey: "fare",
      direction: "inbound",
    });
    expect(
      inRows.map((r) => [r.stopName, r.isTransition, r.effectiveImageId]),
    ).toEqual([
      ["鴨飼", true, "st1"],
      ["病院", false, "st1"],
      ["高校前", true, "st2"],
      ["公園", false, "st2"],
      ["市役所", true, "st3"],
      ["町林駅", false, "st3"],
    ]);

    // 個別解除・上書き・1停留所順配置・全解除
    setStopStageImage({
      preset,
      slotKey: "fare",
      direction: "outbound",
      stopIndex: 2,
      imageId: "",
    });
    setStopStageImage({
      preset,
      slotKey: "fare",
      direction: "outbound",
      stopIndex: 3,
      imageId: "st2",
    });
    const updatedOut = buildStopStageAssignments({
      preset,
      slotKey: "fare",
      direction: "outbound",
    });
    expect(updatedOut[2]!.effectiveImageId).toBe("st1");
    expect(updatedOut[3]!.effectiveImageId).toBe("st2");

    expect(
      distributeStageImagesStepwise({
        preset,
        slotKey: "fare",
        direction: "outbound",
        imageIds: ["st1", "st2", "st3"],
      }),
    ).toBe(3);
    expect(
      buildStopStageAssignments({
        preset,
        slotKey: "fare",
        direction: "outbound",
      }).map((r) => r.effectiveImageId),
    ).toEqual(["st1", "st2", "st3", "st3", "st3", "st3"]);

    clearDirectionStageAssignments({
      preset,
      slotKey: "fare",
      direction: "outbound",
    });
    expect(
      buildStopStageAssignments({
        preset,
        slotKey: "fare",
        direction: "outbound",
      }).every((r) => !r.isTransition && r.effectiveImageId === ""),
    ).toBe(true);
  });

  test("ensureSlotImageElementOnSlide が連動画像レイヤーを重複なくスライドへ追加する", () => {
    const preset = PresetService.createDefault();
    const slide = preset.lcdGroups["1"]!.slides[0]!;
    const firstId = ensureSlotImageElementOnSlide(
      slide,
      "fare",
      "運賃表レイヤー",
    );
    const secondId = ensureSlotImageElementOnSlide(
      slide,
      "fare",
      "運賃表レイヤー",
    );
    expect(firstId).toBe(secondId);
    expect(slide.elements).toHaveLength(5);
  });
});
