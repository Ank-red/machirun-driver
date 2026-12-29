import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import type { Zippable } from "fflate";
import { importLcdFromArchiveBytes } from "../src/core/editorLcdStudio.ts";
import { PresetService } from "../src/core/preset.ts";
import type { RoutePreset } from "../src/core/types.ts";

function buildMchrnBytes(params: {
  preset: unknown;
  timetableCsv?: string;
  images?: Record<string, Uint8Array>;
  audios?: Record<string, Uint8Array>;
}): Uint8Array {
  const files: Zippable = {
    "preset.json": [strToU8(JSON.stringify(params.preset)), { level: 6 }],
  };
  if (params.timetableCsv) {
    files["timetable.csv"] = [strToU8(params.timetableCsv), { level: 6 }];
  }
  for (const [fileName, bytes] of Object.entries(params.images ?? {})) {
    files[`image/${fileName}`] = [bytes, { level: 0 }];
  }
  for (const [fileName, bytes] of Object.entries(params.audios ?? {})) {
    files[`audio/${fileName}`] = [bytes, { level: 0 }];
  }
  return zipSync(files);
}

describe("他の .mchrn から LCD デザインのみを取り込む機能", () => {
  test("路線・停留所・時刻表・音声・既存の運賃ステージ割り当てを保持したまま LCD と参照画像を取り込み、旧未使用画像を整理する", () => {
    // 取り込み先（現在編集中の路線）を構築
    const target: RoutePreset = PresetService.createDefault();
    target.meta.name = "町林02系統";
    target.meta.routeName = "町林南北線";
    target.meta.routeColor = "#1d4ed8";
    target.directions.outbound.stops = [
      {
        id: "st_1",
        name: "町林駅",
        announceAudioId: "aud_stop_1",
        override: {
          phases: {
            arrive_open: { lcdGroupNo: 3, audioTargetId: "aud_arr_1" },
            depart_close: { lcdGroupNo: 99 },
          },
          afterSteps: [
            {
              id: "ex_1",
              label: "案内",
              setLcdGroupNo: 99,
              playAudioId: "aud_stop_1",
            },
          ],
        },
      },
      { id: "st_2", name: "中央公園", announceAudioId: "aud_stop_2" },
    ];
    target.trips = [
      {
        id: "trip_1",
        patternId: "pat_default",
        direction: "outbound",
        tripNumber: "201",
        operationNumber: "1",
        destination: "中央公園",
        stops: [
          { name: "町林駅", arrival: null, departure: "09:00", masterIndex: 0 },
          {
            name: "中央公園",
            arrival: "09:10",
            departure: null,
            masterIndex: 1,
          },
        ],
      },
    ];
    target.audios = {
      aud_stop_1: { fileName: "aud_stop_1.opus", originalName: "町林駅.wav" },
      aud_stop_2: { fileName: "aud_stop_2.opus", originalName: "中央公園.wav" },
      aud_arr_1: { fileName: "aud_arr_1.opus", originalName: "開扉.wav" },
    };
    target.commonAudio.chimeAudioId = "aud_arr_1";
    target.commonAudio.byDirection = {
      outbound: { defaultArriveLcdGroupNo: 99, chimeAudioId: "aud_arr_1" },
      inbound: { defaultArriveLcdGroupNo: 99 },
    };
    target.interrupts = [
      {
        id: "intr_1",
        label: "次止まります",
        shortcutKey: "Space",
        lcdGroupNo: 2,
        playAudioSlots: [],
        playAudioId: "aud_arr_1",
      },
      {
        id: "intr_2",
        label: "回送",
        shortcutKey: "KeyK",
        lcdGroupNo: 88,
        playAudioSlots: [],
      },
    ];

    // 取り込み先に旧 LCD 専用画像（整理対象）と運賃ステージ画像（保持対象）を登録
    target.images = {
      img_old_bg: { fileName: "img_old_bg.avif", originalName: "旧背景.png" },
      img_fare_1: {
        fileName: "img_fare_1.avif",
        originalName: "運賃ステージ1.avif",
      },
    };
    target.layerSlots["fare"]!.items = { "0": "img_fare_1" };
    target.layerSlots["fare"]!.directionItems = {
      outbound: { "0": "img_fare_1" },
    };
    target.lcdGroups["1"]!.slides[0]!.elements.push({
      id: "el_old_static",
      name: "旧背景",
      type: "image",
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
      opacity: 1,
      visible: true,
      locked: false,
      sourceMode: "static",
      imageId: "img_old_bg",
      fit: "contain",
    });

    const targetBlobs: Record<string, Uint8Array> = {
      "img_old_bg.avif": new Uint8Array([1, 2, 3]),
      "img_fare_1.avif": new Uint8Array([10, 20, 30]),
    };
    const targetUrls: Record<string, string> = {
      img_old_bg: "blob:old-bg",
      img_fare_1: "blob:fare-1",
    };

    // 取り込み元（テンプレート用 .mchrn）を構築
    const source: RoutePreset = PresetService.createDefault();
    source.meta.name = "標準2画面テンプレート";
    source.meta.routeName = "別路線ダミー";
    source.directions.outbound.stops = [{ id: "other_1", name: "別地域の駅" }];
    source.audios = {
      aud_other: { fileName: "aud_other.opus", originalName: "別路線音声.wav" },
    };
    source.images = {
      img_tpl_frame: {
        fileName: "img_tpl_frame.avif",
        originalName: "外枠フレーム.png",
      },
      img_tpl_banner: {
        fileName: "img_tpl_banner.avif",
        originalName: "案内バナー.png",
      },
      img_unused_in_src: {
        fileName: "img_unused_in_src.avif",
        originalName: "未使用画像.png",
      },
      img_other_fare: {
        fileName: "img_other_fare.avif",
        originalName: "別路線運賃.avif",
      },
    };
    // 取り込み元には別路線の運賃画像が入っているが、取り込み先の運賃ステージを潰してはならない
    source.layerSlots["fare"]!.items = { "0": "img_other_fare" };
    // 取り込み元独自のカスタム非連動スロット
    source.layerSlots["custom_banner"] = {
      name: "下部広告バナー枠",
      linkedToCsvStop: false,
      defaultItemId: "img_tpl_banner",
      items: { "0": "img_tpl_banner" },
    };
    source.commonAudio.defaultAnnounceLcdGroupNo = 1;
    source.commonAudio.defaultArriveLcdGroupNo = 2;
    source.commonAudio.defaultDepartLcdGroupNo = 1;
    source.lcdGroups = {
      "1": {
        name: "走行中デザイン",
        loop: true,
        slides: [
          {
            durationSec: 10,
            backgroundColor: "#181211",
            elements: [
              {
                id: "el_tpl_frame",
                name: "外枠",
                type: "image",
                x: 0,
                y: 0,
                width: 1280,
                height: 720,
                opacity: 1,
                visible: true,
                locked: true,
                sourceMode: "static",
                imageId: "img_tpl_frame",
                fit: "contain",
              },
              {
                id: "el_tpl_fare",
                name: "運賃表枠",
                type: "image",
                x: 0,
                y: 0,
                width: 1280,
                height: 720,
                opacity: 1,
                visible: true,
                locked: false,
                sourceMode: "slot",
                layerSlotKey: "fare",
                slotFixedIndex: null,
                fit: "contain",
              },
              {
                id: "el_tpl_banner",
                name: "広告バナー",
                type: "image",
                x: 48,
                y: 600,
                width: 400,
                height: 72,
                opacity: 1,
                visible: true,
                locked: false,
                sourceMode: "slot",
                layerSlotKey: "custom_banner",
                slotFixedIndex: 0,
                fit: "contain",
              },
            ],
          },
        ],
      },
      "2": {
        name: "次止まります画面",
        loop: false,
        slides: [
          {
            durationSec: 6,
            backgroundColor: "#7f1d1d",
            elements: [],
          },
        ],
      },
    };

    const sourceBytes = buildMchrnBytes({
      preset: source,
      images: {
        "img_tpl_frame.avif": new Uint8Array([101, 102, 103]),
        "img_tpl_banner.avif": new Uint8Array([111, 112, 113]),
        "img_unused_in_src.avif": new Uint8Array([201, 202]),
        "img_other_fare.avif": new Uint8Array([250, 251]),
      },
      audios: {
        "aud_other.opus": new Uint8Array([77, 88]),
      },
    });

    const result = importLcdFromArchiveBytes({
      targetPreset: target,
      targetImageBlobs: targetBlobs,
      targetImageUrls: targetUrls,
      sourceBytes,
    });

    // 集計値の検証
    expect(result.importedGroupCount).toBe(2);
    expect(result.importedSlideCount).toBe(2);
    expect(result.importedImageCount).toBe(2);
    expect(result.addedSlotCount).toBe(1);
    expect(result.sourcePresetName).toBe("標準2画面テンプレート");

    // 路線・停留所・便・音声は完全に保持されていること
    expect(target.meta.name).toBe("町林02系統");
    expect(target.meta.routeName).toBe("町林南北線");
    expect(target.meta.routeColor).toBe("#1d4ed8");
    expect(target.directions.outbound.stops.map((s) => s.name)).toEqual([
      "町林駅",
      "中央公園",
    ]);
    expect(target.trips).toHaveLength(1);
    expect(Object.keys(target.audios).sort()).toEqual([
      "aud_arr_1",
      "aud_stop_1",
      "aud_stop_2",
    ]);
    expect(target.commonAudio.chimeAudioId).toBe("aud_arr_1");

    // 取り込み先の既存運賃ステージ画像は保持され、別路線の運賃画像は混入しないこと
    expect(target.layerSlots["fare"]?.items).toEqual({ "0": "img_fare_1" });
    expect(target.images["img_other_fare"]).toBeUndefined();
    expect(target.images["img_unused_in_src"]).toBeUndefined();

    // 旧 LCD でのみ使われていた画像は自動整理されていること
    expect(target.images["img_old_bg"]).toBeUndefined();
    expect(result.nextImageBlobs["img_old_bg.avif"]).toBeUndefined();
    expect(result.nextImageUrls["img_old_bg"]).toBeUndefined();

    // 新 LCD と参照画像・カスタムスロットが正しく登録されていること
    expect(Object.keys(target.lcdGroups)).toEqual(["1", "2"]);
    expect(target.lcdGroups["1"]?.name).toBe("走行中デザイン");
    expect(target.images["img_tpl_frame"]?.originalName).toBe(
      "外枠フレーム.png",
    );
    expect(target.images["img_tpl_banner"]?.originalName).toBe(
      "案内バナー.png",
    );
    expect(result.nextImageBlobs["img_tpl_frame.avif"]).toEqual(
      new Uint8Array([101, 102, 103]),
    );
    expect(target.layerSlots["custom_banner"]?.name).toBe("下部広告バナー枠");

    // 既定 LCD グループ番号が取り込み元の設計（1 / 2 / 1）へ同期され、存在しないグループ番号参照（3, 88, 99）のみ安全に解除されていること
    expect(target.commonAudio.defaultAnnounceLcdGroupNo).toBe(1);
    expect(target.commonAudio.defaultArriveLcdGroupNo).toBe(2);
    expect(target.commonAudio.defaultDepartLcdGroupNo).toBe(1);
    expect(target.commonAudio.byDirection?.outbound).toEqual({
      chimeAudioId: "aud_arr_1",
    });
    expect(target.commonAudio.byDirection?.inbound).toBeUndefined();
    expect(
      target.directions.outbound.stops[0]?.override?.phases?.arrive_open,
    ).toEqual({ audioTargetId: "aud_arr_1" });
    expect(
      target.directions.outbound.stops[0]?.override?.phases?.depart_close,
    ).toBeUndefined();
    expect(
      target.directions.outbound.stops[0]?.override?.afterSteps?.[0]
        ?.setLcdGroupNo,
    ).toBeUndefined();
    expect(target.interrupts[0]?.lcdGroupNo).toBe(2);
    expect(target.interrupts[1]?.lcdGroupNo).toBeUndefined();
  });

  test("同一画像IDで中身が異なる画像が衝突した場合は新しいIDを再採番し既存ステージ画像を破壊しない", () => {
    const target: RoutePreset = PresetService.createDefault();
    target.images = {
      shared_id: {
        fileName: "shared_id.avif",
        originalName: "現在路線の運賃.avif",
      },
    };
    target.layerSlots["fare"]!.items = { "0": "shared_id" };
    const targetBlobs: Record<string, Uint8Array> = {
      "shared_id.avif": new Uint8Array([1, 1, 1]),
    };
    const targetUrls: Record<string, string> = {
      shared_id: "blob:target-fare",
    };

    const source: RoutePreset = PresetService.createDefault();
    source.images = {
      shared_id: {
        fileName: "shared_id.avif",
        originalName: "テンプレ背景.avif",
      },
    };
    source.lcdGroups["1"]!.slides[0]!.elements = [
      {
        id: "el_img",
        name: "背景",
        type: "image",
        x: 0,
        y: 0,
        width: 1280,
        height: 720,
        opacity: 1,
        visible: true,
        locked: false,
        sourceMode: "static",
        imageId: "shared_id",
        fit: "contain",
      },
    ];

    const sourceBytes = buildMchrnBytes({
      preset: source,
      images: {
        "shared_id.avif": new Uint8Array([9, 9, 9]),
      },
    });

    const res = importLcdFromArchiveBytes({
      targetPreset: target,
      targetImageBlobs: targetBlobs,
      targetImageUrls: targetUrls,
      sourceBytes,
    });

    // 既存の運賃ステージ画像は元のまま保持
    expect(target.layerSlots["fare"]?.items["0"]).toBe("shared_id");
    expect(res.nextImageBlobs["shared_id.avif"]).toEqual(
      new Uint8Array([1, 1, 1]),
    );

    // 取り込まれた LCD 要素には衝突回避された新しい画像 ID が割り当てられる
    const importedEl = target.lcdGroups["1"]?.slides[0]?.elements[0];
    expect(importedEl?.type).toBe("image");
    if (importedEl?.type === "image") {
      expect(importedEl.imageId).toBeTruthy();
      expect(importedEl.imageId).not.toBe("shared_id");
      const newAsset = target.images[importedEl.imageId!];
      expect(newAsset?.originalName).toBe("テンプレ背景.avif");
      expect(res.nextImageBlobs[newAsset!.fileName]).toEqual(
        new Uint8Array([9, 9, 9]),
      );
    }
  });

  test("v1 形式の旧 .mchrn からも自動マイグレーション経由で LCD を取り込め、不正 ZIP パスは拒否する", () => {
    const target: RoutePreset = PresetService.createDefault();
    const v1Preset = {
      meta: { name: "旧v1デザイン" },
      images: {
        v1_base: { fileName: "v1_base.avif", originalName: "旧ベース背景.png" },
      },
      layerSlots: {
        fare: { name: "運賃表レイヤー", linkedToCsvStop: true, items: {} },
      },
      lcdGroups: {
        "1": {
          name: "旧通常ループ",
          loop: true,
          slides: [
            {
              baseImageId: "v1_base",
              durationSec: 7,
              visibleLayers: ["fare"],
            },
          ],
        },
      },
    };
    const v1Bytes = buildMchrnBytes({
      preset: v1Preset,
      images: { "v1_base.avif": new Uint8Array([42, 43]) },
    });

    const res = importLcdFromArchiveBytes({
      targetPreset: target,
      targetImageBlobs: {},
      targetImageUrls: {},
      sourceBytes: v1Bytes,
    });

    expect(res.importedGroupCount).toBe(1);
    expect(res.importedImageCount).toBe(1);
    expect(target.lcdGroups["1"]?.name).toBe("旧通常ループ");
    expect(target.images["v1_base"]?.originalName).toBe("旧ベース背景.png");
    expect(res.nextImageBlobs["v1_base.avif"]).toEqual(
      new Uint8Array([42, 43]),
    );

    // パストラバーサルを含む不正アーカイブは ArchiveService 経由で拒否されること
    const maliciousBytes = zipSync({
      "../evil.txt": [strToU8("bad"), { level: 0 }],
    });
    expect(() =>
      importLcdFromArchiveBytes({
        targetPreset: target,
        targetImageBlobs: {},
        targetImageUrls: {},
        sourceBytes: maliciousBytes,
      }),
    ).toThrow();
  });
});
