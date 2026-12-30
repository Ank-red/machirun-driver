import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { ArchiveService } from "../src/core/archive.ts";
import { isShortcutBlockedByUi } from "../src/core/driverFiles.ts";
import {
  clampDriverOperationState,
  saveDriverActivePreset,
} from "../src/core/driverPresetActions.ts";
import type { DriverPresetHost } from "../src/core/driverPresetActions.ts";
import {
  buildDirectionOptions,
  buildPatternOptions,
} from "../src/core/driverViewModels.ts";
import { importLcdFromArchiveBytes } from "../src/core/editorLcdStudio.ts";
import { updateElementBoundsInSlide } from "../src/core/editorSlideBounds.ts";
import {
  buildFareStageCells,
  resizeFareTableStages,
} from "../src/core/lcdFareStage.ts";
import { isLcdElementRenderable } from "../src/core/lcdRenderer.ts";
import {
  isOptDiaProjectBytes,
  parseOptDiaProjectBytes,
  SUPPORTED_OPTDIA_SCHEMA_VERSION,
} from "../src/core/optdiaParser.ts";
import { parseOuDiaText } from "../src/core/oudiaParser.ts";
import { PresetService } from "../src/core/preset.ts";
import { normalizeLcdElement } from "../src/core/presetDefaults.ts";
import type { LcdSlide, RoutePreset } from "../src/core/types.ts";
import { parseKanjiumAccentTsv } from "../src/core/voicevoxAccentDict.ts";
import { refineVoicevoxAudioQuery } from "../src/core/voicevoxProsody.ts";

describe("想定外操作・意地悪操作に対する堅牢性検証", () => {
  test("PNG画像やテキストや無関係なZIP（preset.json不在）を .mchrn として読み込ませた場合は明確にエラーで拒否する", () => {
    const fakePng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(() => ArchiveService.importFromBytes(fakePng)).toThrow();

    const plainText = strToU8("FileType=OuDiaSecond.1.09\nRosen.");
    expect(() => ArchiveService.importFromBytes(plainText)).toThrow();

    const unrelatedZip = zipSync({
      "xl/workbook.xml": [strToU8("<workbook/>"), { level: 6 }],
    });
    expect(() => ArchiveService.importFromBytes(unrelatedZip)).toThrow();
  });

  test("数値入力欄を空欄にした際の null / 空文字混入でも normalizeLcdElement と isLcdElementRenderable が要素を消失・縮小させない", () => {
    const corruptedText = normalizeLcdElement(
      {
        id: "el_t",
        name: "テスト",
        type: "text",
        x: null,
        y: "",
        width: null,
        height: undefined,
        opacity: null,
        template: "{stop_name}",
        fontSize: null,
        strokeWidth: null,
      },
      0,
    );
    expect(corruptedText).not.toBeNull();
    expect(corruptedText?.opacity).toBe(1);
    expect(corruptedText?.width).toBe(320);
    expect(corruptedText?.height).toBe(120);
    if (corruptedText?.type === "text") {
      expect(corruptedText.fontSize).toBe(48);
    }

    const vars = PresetService.resolveLcdVariables({
      preset: PresetService.createDefault(),
      direction: "outbound",
      pattern: null,
      trip: null,
      stopIndex: 0,
      masterStopIndex: 0,
      currentTime: "12:00",
    });
    const runtimeNullOpacity = {
      ...corruptedText!,
      opacity: null as unknown as number,
    };
    expect(isLcdElementRenderable(runtimeNullOpacity, vars)).toBe(true);
  });

  test("計算式での極端値クランプと、線分 (line) 図形の完全水平線 (height=0) / 完全垂直線 (width=0) が両立する", () => {
    const slide: LcdSlide = {
      durationSec: 8,
      backgroundColor: "#181211",
      elements: [
        {
          id: "rect_1",
          name: "箱",
          type: "shape",
          shapeKind: "rect",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          opacity: 1,
          visible: true,
          locked: false,
          fillColor: "#ffffff",
          strokeColor: "transparent",
          strokeWidth: 0,
        },
        {
          id: "line_1",
          name: "水平線",
          type: "shape",
          shapeKind: "line",
          x: 48,
          y: 192,
          width: 1184,
          height: 20,
          opacity: 1,
          visible: true,
          locked: false,
          fillColor: "#ffffff",
          strokeColor: "#ffffff",
          strokeWidth: 4,
        },
      ],
    };

    // 1000000*1000000 のような巨大座標・サイズもスキーマ上限内に安全に丸まる
    updateElementBoundsInSlide(slide, "rect_1", {
      x: 1_000_000_000_000,
      y: -9_999_999,
      width: 9_999_999,
      height: -50,
    });
    expect(slide.elements[0]?.x).toBe(2560);
    expect(slide.elements[0]?.y).toBe(-1440);
    expect(slide.elements[0]?.width).toBe(3840);
    expect(slide.elements[0]?.height).toBe(8);

    // 線分は高さ 0 の完全水平線を許容し、かつ描画対象 (isLcdElementRenderable=true) になる
    updateElementBoundsInSlide(slide, "line_1", {
      x: 48,
      y: 192,
      width: 1184,
      height: 0,
    });
    expect(slide.elements[1]?.height).toBe(0);
    expect(slide.elements[1]?.width).toBe(1184);
    const vars = PresetService.resolveLcdVariables({
      preset: PresetService.createDefault(),
      direction: "outbound",
      pattern: null,
      trip: null,
      stopIndex: 0,
      masterStopIndex: 0,
      currentTime: "12:00",
    });
    expect(isLcdElementRenderable(slide.elements[1]!, vars)).toBe(true);
  });

  test("運行途中にドア開閉設定を切り替えた際、clampDriverOperationState が停留所・LCD・レイヤー状態を矛盾なく再同期する", () => {
    const preset: RoutePreset = PresetService.createDefault();
    preset.doorOperationEnabled = true;
    preset.directions.outbound.stops = [
      { id: "s0", name: "始発" },
      { id: "s1", name: "途中1" },
      { id: "s2", name: "途中2" },
      { id: "s3", name: "終点" },
    ];
    preset.trips = [
      {
        id: "t1",
        patternId: preset.servicePatterns[0]!.id,
        direction: "outbound",
        tripNumber: "1",
        operationNumber: "1",
        destination: "終点",
        stops: preset.directions.outbound.stops.map((s, i) => ({
          name: s.name,
          arrival: null,
          departure: `10:0${i}`,
          masterIndex: i,
        })),
      },
    ];

    // ドア開閉 ON 時は全 10 ステップ。idx=6 で途中2にいた状態から、エディタでドア開閉 OFF（全 4 ステップ: idx 0..3）へ変更したケース
    preset.doorOperationEnabled = false;
    const effectiveActions = PresetService.buildEffectiveActions(
      preset,
      "outbound",
      preset.trips[0]!.stops,
    );
    expect(effectiveActions).toHaveLength(4);

    const host: DriverPresetHost = {
      currentView: "driver",
      loadedPresets: [],
      activePresetId: "p1",
      isLoadingPresets: false,
      isReloading: false,
      patternSelectionMode: "auto",
      selectedDirection: "outbound",
      selectedTripIdx: 0,
      currentActionIdx: 6,
      currentStopIdx: 1,
      currentMasterStopIdx: 1,
      activeLcdGroupNo: "1",
      activeLcdSlideIdx: 0,
      activeLayerIndices: {},
      activeItem: null,
      preset,
      activePatternId: preset.servicePatterns[0]!.id,
      activeTrips: preset.trips,
      currentTrip: preset.trips[0]!,
      effectiveActions,
      isDirty: false,
      hasAnyDirtyPreset: false,
      stopBroadcastAudio() {},
      showNotice() {},
    };

    clampDriverOperationState(host);
    expect(host.currentActionIdx).toBe(3);
    expect(host.currentStopIdx).toBe(3);
    expect(host.currentMasterStopIdx).toBe(3);
  });

  test("停留所削除で便の停車数が 0 になった場合は空便を自動除去し、ダイヤ再読込時は運賃ステージ切替位置を停留所名に追従させる", () => {
    const preset = PresetService.createDefault();
    preset.directions.outbound.stops = [
      { id: "s0", name: "町林駅" },
      { id: "s1", name: "病院前" },
    ];
    preset.layerSlots["fare"]!.items = { "0": "img_1", "1": "img_2" };
    preset.layerSlots["fare"]!.directionItems = {
      outbound: { "0": "img_1", "1": "img_2" },
    };
    preset.trips = [
      {
        id: "short_trip",
        patternId: preset.servicePatterns[0]!.id,
        direction: "outbound",
        tripNumber: "99",
        operationNumber: "1",
        destination: "町林駅",
        stops: [
          { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
        ],
      },
    ];

    // 唯一の経由停留所「町林駅」を削除すると、空になった便自体も除去される
    PresetService.removeMasterStopAt(preset, "outbound", 0);
    expect(preset.trips).toHaveLength(0);
    expect(preset.layerSlots["fare"]?.items).toEqual({ "0": "img_2" });

    // 途中に新停留所が挿入されたダイヤを再インポートすると、「病院前」に設定していた img_2 が新インデックス "2" へ自動追従する
    PresetService.applyImportedTimetable(preset, {
      format: "oudia",
      routeName: "テスト線",
      directions: ["outbound", "inbound"],
      stopNamesByDirection: {
        outbound: ["町林駅", "新設モール", "病院前"],
        inbound: [],
      },
      servicePatterns: preset.servicePatterns,
      trips: [],
    });
    expect(preset.layerSlots["fare"]?.items).toEqual({ "2": "img_2" });
    expect(preset.layerSlots["fare"]?.directionItems?.outbound).toEqual({
      "2": "img_2",
    });
  });

  test("運賃表ステージビルダーで区分ラベルを空欄にしても金額セルが生成され、NaN や null でも数値配列が破損しない", () => {
    const resized = resizeFareTableStages(
      {
        stageCount: 2,
        columns: 3,
        styleMode: "text-only",
        unitSuffix: "円",
        textColor: "#ffffff",
        topOffsetPx: 192,
        marginPx: 48,
        categories: [
          {
            id: "c1",
            label: "",
            baseFare: null as unknown as number,
            stepFare: Number.NaN,
            stageFares: [240],
          },
        ],
      },
      4,
    );
    expect(
      resized.categories[0]?.stageFares.every((n) => Number.isFinite(n)),
    ).toBe(true);
    const cells = buildFareStageCells(resized, 2);
    expect(cells).toHaveLength(2);
    expect(cells[0]?.entries[0]?.fareText).toBe("240円");
  });

  test("偽装拡張子 (.xlsx や .oud2 を .optd に改名) を isOptDiaProjectBytes が誤認しない", () => {
    const fakeZipAsOptd = zipSync({
      "content.xml": [strToU8("<office/>"), { level: 0 }],
    });
    expect(isOptDiaProjectBytes(fakeZipAsOptd, "timetable.optd")).toBe(false);

    const fakeOudAsOptd = strToU8("FileType=OuDiaSecond.1.09\nRosen.\n");
    expect(isOptDiaProjectBytes(fakeOudAsOptd, "timetable.optd")).toBe(false);
  });

  test("VOICEVOX プロソディ補正が文頭の「次は」に影響されて「みのわ」の末尾「ワ」を助詞と誤認・切断しない", () => {
    const publicDict = parseKanjiumAccentTsv("箕\tみの\t1\n");
    const rawQuery: Record<string, unknown> = {
      accent_phrases: [
        {
          moras: [
            {
              text: "ツ",
              consonant: "ts",
              consonant_length: 0.05,
              vowel: "u",
              vowel_length: 0.06,
              pitch: 5.7,
            },
            {
              text: "ギ",
              consonant: "g",
              consonant_length: 0.05,
              vowel: "i",
              vowel_length: 0.06,
              pitch: 5.8,
            },
            {
              text: "ワ",
              consonant: "w",
              consonant_length: 0.05,
              vowel: "a",
              vowel_length: 0.06,
              pitch: 5.6,
            },
          ],
          accent: 2,
          pause_mora: null,
          is_interrogative: false,
        },
        {
          moras: [
            {
              text: "ミ",
              consonant: "m",
              consonant_length: 0.05,
              vowel: "i",
              vowel_length: 0.06,
              pitch: 5.7,
            },
            {
              text: "ノ",
              consonant: "n",
              consonant_length: 0.05,
              vowel: "o",
              vowel_length: 0.06,
              pitch: 5.8,
            },
            {
              text: "ワ",
              consonant: "w",
              consonant_length: 0.05,
              vowel: "a",
              vowel_length: 0.06,
              pitch: 5.8,
            },
          ],
          accent: 3,
          pause_mora: null,
          is_interrogative: false,
        },
      ],
    };

    const refined = refineVoicevoxAudioQuery(rawQuery, {
      originalText: "次は、みのわ、みのわです。",
      stopHints: [{ surface: "三ノ輪", reading: "みのわ" }],
      publicDict,
    });
    const phrases = refined.audioQuery["accent_phrases"] as {
      accent: number;
    }[];
    // もし「ワ」を助詞「は」と誤切断していたら「箕(みの)=頭高1」に化けてしまうが、誤切断せず元の平板 3 を保つ
    expect(phrases[1]?.accent).toBe(3);
  });

  test("他 .mchrn から LCD のみインポートする際、取り込み先の有効な既定 LCD グループ番号設定を維持する", () => {
    const target = PresetService.createDefault();
    target.commonAudio.defaultAnnounceLcdGroupNo = 2;

    const source = PresetService.createDefault();
    source.commonAudio.defaultAnnounceLcdGroupNo = 1;
    source.lcdGroups["2"] = {
      name: "グループ2",
      loop: true,
      slides: [{ durationSec: 5, backgroundColor: "#181211", elements: [] }],
    };

    const bytes = zipSync({
      "preset.json": [strToU8(JSON.stringify(source)), { level: 6 }],
    });

    importLcdFromArchiveBytes({
      targetPreset: target,
      targetImageBlobs: {},
      targetImageUrls: {},
      sourceBytes: bytes,
    });

    // グループ #2 は取り込み後にも存在するため、ターゲット側の設定値 2 が勝手に 1 へ上書きされないこと
    expect(target.commonAudio.defaultAnnounceLcdGroupNo).toBe(2);
    expect(typeof isShortcutBlockedByUi()).toBe("boolean");
  });

  test("運行パターン名や方向名を空白のみへ消去した場合でも車載器選択肢が空ラベルにならない", () => {
    const preset = PresetService.createDefault();
    preset.servicePatterns[0]!.name = "   ";
    preset.directions.outbound.label = "   ";
    preset.directions.outbound.stops = [{ id: "s1", name: "駅前" }];

    const patOptions = buildPatternOptions(
      preset.servicePatterns,
      preset.servicePatterns[0]!.id,
    );
    expect(patOptions[0]?.label).toBe("自動");
    expect(patOptions[1]?.label).toBe("パターン 1");

    const dirOptions = buildDirectionOptions(
      preset,
      preset.servicePatterns[0]!.id,
    );
    expect(dirOptions[0]?.label).toBe("下り");
  });

  test("保存実行後は normalizeElement によるキー順序差異があっても savedSnapshot が一致し isDirty が確実に解除される", async () => {
    const preset = PresetService.createDefault();
    const firstSlide = preset.lcdGroups["1"]!.slides[0]!;
    // 要素生成時と normalizeElement 時でプロパティ順序が異なる要素を追加
    firstSlide.elements.push({
      id: "custom_shape",
      name: "帯",
      type: "shape",
      shapeKind: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 40,
      opacity: 1,
      visible: true,
      locked: false,
      fillColor: "#ffffff",
      strokeColor: "transparent",
      strokeWidth: 0,
      borderRadius: 4,
    });
    const item = {
      id: "item1",
      fileName: "test.mchrn",
      preset,
      timetableCsv: "",
      imageBlobs: {},
      imageUrls: {},
      audioBlobs: {},
      audioUrls: {},
      savedSnapshot: "initial",
    };

    const archiveMutable = ArchiveService as unknown as Record<string, unknown>;
    const origSave = archiveMutable["saveMchrn"];
    archiveMutable["saveMchrn"] = async (
      data: Parameters<typeof ArchiveService.saveMchrn>[0],
    ) => {
      for (const grp of Object.values(data.preset.lcdGroups ?? {})) {
        for (const s of grp.slides ?? []) {
          s.durationSec = PresetService.normalizeSlideDurationSec(
            s.durationSec,
          );
          s.elements = s.elements.map(
            (el, idx) => PresetService.normalizeElement(el, idx) ?? el,
          );
        }
      }
      return "test.mchrn";
    };
    try {
      const host: DriverPresetHost = {
        currentView: "editor",
        loadedPresets: [item],
        activePresetId: item.id,
        isLoadingPresets: false,
        isReloading: false,
        patternSelectionMode: "auto",
        selectedDirection: "outbound",
        selectedTripIdx: 0,
        currentActionIdx: -1,
        currentStopIdx: 0,
        currentMasterStopIdx: 0,
        activeLcdGroupNo: "1",
        activeLcdSlideIdx: 0,
        activeLayerIndices: {},
        activeItem: item,
        preset: item.preset,
        activePatternId: item.preset.servicePatterns[0]!.id,
        activeTrips: [],
        currentTrip: null,
        effectiveActions: [],
        isDirty: true,
        hasAnyDirtyPreset: true,
        stopBroadcastAudio() {},
        showNotice() {},
      };
      await saveDriverActivePreset(
        host,
        JSON.parse(JSON.stringify(item.preset)) as RoutePreset,
      );
      expect(
        ArchiveService.createSnapshot(item.preset, item.timetableCsv),
      ).toBe(item.savedSnapshot);
    } finally {
      archiveMutable["saveMchrn"] = origSave;
    }
  });

  test("片方向のみ便が存在する OuDiaSecond (.oud2) や OptDia (.optd) を取り込んだ際、空の反対方向へ停留所を生成せず片方向路線として判定される", () => {
    const oud2SingleDir = [
      "FileType=OuDiaSecond.1.18",
      "Rosen.",
      "Rosenmei=片方向循環線",
      "Eki.",
      "Ekimei=起点",
      ".",
      "Eki.",
      "Ekimei=終点",
      ".",
      "Ressyasyubetsu.",
      "Syubetsumei=普通",
      ".",
      "Dia.",
      "DiaName=全日",
      "Kudari.",
      "Ressya.",
      "Houkou=Kudari",
      "Ressyabangou=1",
      "EkiJikoku=1;0900,1;0915/",
      ".",
      ".",
      "Nobori.",
      ".",
      ".",
      ".",
    ].join("\n");
    const parsedOud = parseOuDiaText(oud2SingleDir);
    expect(parsedOud.outboundStopNames).toEqual(["起点", "終点"]);
    expect(parsedOud.inboundStopNames).toEqual([]);

    const preset = PresetService.createDefault();
    PresetService.applyImportedTimetable(preset, {
      format: "oudia",
      routeName: parsedOud.routeName,
      directions: ["outbound", "inbound"],
      stopNamesByDirection: {
        outbound: parsedOud.outboundStopNames,
        inbound: parsedOud.inboundStopNames,
      },
      servicePatterns: parsedOud.servicePatterns,
      trips: parsedOud.trips,
    });
    expect(
      buildDirectionOptions(preset, preset.servicePatterns[0]!.id),
    ).toHaveLength(1);

    const optdInboundOnly = {
      metadata: {
        project_schema_version: SUPPORTED_OPTDIA_SCHEMA_VERSION,
      },
      entities: {
        lines: [
          {
            line_id: "l1",
            station_entries: [
              { station_entry_id: "e1", station_id: "s1" },
              { station_entry_id: "e2", station_id: "s2" },
            ],
          },
        ],
        stations: {
          s1: { station_name: "A" },
          s2: { station_name: "B" },
        },
        diagrams: [{ diagram_id: "d1", diagram_name: "全日" }],
        routes: [
          {
            route_id: "r1",
            route_name: "上り単独線",
            line_segments: [
              {
                segment_id: "seg1",
                line_id: "l1",
                start_station_entry: "e1",
                end_station_entry: "e2",
              },
            ],
            outbound_trains: {},
            inbound_trains: {
              t1: {
                train_number: "2",
                stops: [
                  {
                    segment_id: "seg1",
                    station_entry_id: "e2",
                    departure_time: "10:00:00",
                    stop_type: 1,
                  },
                  {
                    segment_id: "seg1",
                    station_entry_id: "e1",
                    arrival_time: "10:10:00",
                    stop_type: 1,
                  },
                ],
              },
            },
            trains_by_diagram: {
              d1: {
                outbound_trains: [],
                inbound_trains: [{ train_id: "t1", operations: [] }],
              },
            },
          },
        ],
      },
    };
    const parsedOptd = parseOptDiaProjectBytes(
      strToU8(JSON.stringify(optdInboundOnly)),
    );
    expect(parsedOptd.routes[0]?.outboundStopNames).toEqual([]);
    expect(parsedOptd.routes[0]?.inboundStopNames).toEqual(["B", "A"]);
  });
});
