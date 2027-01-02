/** プリセットゴミ箱移動・一覧遷移・プリセット切替表示モデルの単体テスト */

import { afterEach, describe, expect, test } from "bun:test";
import { ArchiveService } from "../src/core/archive.ts";
import type { ConfirmDialogRequest } from "../src/core/archive.ts";
import { createEmptyLoadedPresetItem } from "../src/core/driverFiles.ts";
import { trashDriverActivePreset } from "../src/core/driverPresetActions.ts";
import type { DriverPresetHost } from "../src/core/driverPresetActions.ts";
import { buildPresetOptions } from "../src/core/driverViewModels.ts";
import { PresetService } from "../src/core/preset.ts";
import type { LoadedPresetItem } from "../src/core/types.ts";

function createMockPresetItem(params: {
  id: string;
  fileName: string;
  filePath?: string;
  name?: string;
  routeName?: string;
  routeColor?: string;
}): LoadedPresetItem {
  const base = createEmptyLoadedPresetItem();
  base.id = params.id;
  base.fileName = params.fileName;
  base.filePath = params.filePath;
  base.preset.meta.name = params.name ?? "";
  base.preset.meta.routeName = params.routeName ?? "";
  if (params.routeColor !== undefined) {
    base.preset.meta.routeColor = params.routeColor;
  }
  base.savedSnapshot = ArchiveService.createSnapshot(base.preset, "");
  return base;
}

function createMockHost(
  items: LoadedPresetItem[],
  activeId: string,
  isDirty = false,
): {
  host: DriverPresetHost;
  notices: { message: string; tone: "info" | "error" }[];
} {
  const notices: { message: string; tone: "info" | "error" }[] = [];
  let loadedPresets = [...items];
  let activePresetId = activeId;

  const host: DriverPresetHost = {
    currentView: "driver",
    get loadedPresets() {
      return loadedPresets;
    },
    set loadedPresets(next) {
      loadedPresets = next;
    },
    get activePresetId() {
      return activePresetId;
    },
    set activePresetId(next) {
      activePresetId = next;
    },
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
    activeLayerIndices: { stop: 0, fare: 0 },
    get activeItem() {
      return (
        loadedPresets.find((p) => p.id === activePresetId) ??
        loadedPresets[0] ??
        null
      );
    },
    get preset() {
      return this.activeItem?.preset ?? PresetService.createDefault();
    },
    get activePatternId() {
      return this.preset.servicePatterns[0]?.id ?? "weekday";
    },
    get activeTrips() {
      return [];
    },
    get currentTrip() {
      return null;
    },
    get effectiveActions() {
      return [];
    },
    isDirty,
    hasAnyDirtyPreset: isDirty,
    stopBroadcastAudio: () => {},
    showNotice: (message, tone = "info") => {
      notices.push({ message, tone });
    },
  };

  return { host, notices };
}

describe("buildPresetOptions プリセット切替メニュー選択肢構築", () => {
  test("路線名（meta.routeName）を最優先し、路線カラー（routeColor）を含め未設定時はプリセット名・ファイル名へフォールバックする", () => {
    const p1 = createMockPresetItem({
      id: "p1",
      fileName: "kamogai.mchrn",
      name: "町林市営 鴨飼営業所",
      routeName: "緑ルート（鴨飼線）",
      routeColor: "#2e7d32",
    });
    const p2 = createMockPresetItem({
      id: "p2",
      fileName: "harbor.mchrn",
      name: "港湾循環",
      routeName: "  ",
    });
    const p3 = createMockPresetItem({
      id: "p3",
      fileName: "draft.mchrn",
      name: "",
      routeName: "",
      routeColor: "   ",
    });

    const options = buildPresetOptions(
      [p1, p2, p3],
      (item) => item.id === "p2",
    );
    expect(options).toEqual([
      {
        id: "p1",
        label: "緑ルート（鴨飼線）",
        fileName: "kamogai.mchrn",
        routeColor: "#2e7d32",
        isDirty: false,
      },
      {
        id: "p2",
        label: "港湾循環",
        fileName: "harbor.mchrn",
        routeColor: "#40804b",
        isDirty: true,
      },
      {
        id: "p3",
        label: "draft.mchrn",
        fileName: "draft.mchrn",
        isDirty: false,
      },
    ]);
  });
});

describe("trashDriverActivePreset ゴミ箱移動・確認キャンセル・一覧遷移", () => {
  afterEach(() => {
    ArchiveService.setConfirmHandler(null);
  });

  test("確認ダイアログでキャンセルした場合はファイルを削除せずプリセット一覧も維持する", async () => {
    const p1 = createMockPresetItem({
      id: "p1",
      fileName: "line1.mchrn",
      filePath: "C:/presets/line1.mchrn",
      routeName: "町01 鴨飼線",
    });
    const { host, notices } = createMockHost([p1], "p1", true);

    const requests: ConfirmDialogRequest[] = [];
    let trashedCount = 0;
    ArchiveService.setConfirmHandler(async (req) => {
      requests.push(req);
      return false;
    });

    const ok = await trashDriverActivePreset(host, {
      isTauri: true,
      trashFileFn: async () => {
        trashedCount += 1;
      },
    });
    expect(ok).toBe(false);
    expect(trashedCount).toBe(0);
    expect(host.loadedPresets).toHaveLength(1);
    expect(notices).toHaveLength(0);
    expect(requests[0]?.tone).toBe("danger");
    expect(requests[0]?.message).toContain("町01 鴨飼線");
    expect(requests[0]?.message).toContain("保存されていない編集内容");
  });

  test("実ファイル付きプリセットをゴミ箱へ移動すると一覧から除外され、隣接プリセットへ自動遷移する", async () => {
    const p1 = createMockPresetItem({
      id: "p1",
      fileName: "line1.mchrn",
      filePath: "C:/presets/line1.mchrn",
      routeName: "町01 鴨飼線",
    });
    const p2 = createMockPresetItem({
      id: "p2",
      fileName: "line2.mchrn",
      filePath: "C:/presets/line2.mchrn",
      routeName: "町02 港線",
    });
    const { host, notices } = createMockHost([p1, p2], "p1");

    const trashedPaths: string[] = [];
    ArchiveService.setConfirmHandler(async () => true);

    const ok = await trashDriverActivePreset(host, {
      isTauri: true,
      trashFileFn: async (filePath) => {
        trashedPaths.push(filePath);
      },
    });
    expect(ok).toBe(true);
    expect(trashedPaths).toEqual(["C:/presets/line1.mchrn"]);
    expect(host.loadedPresets.map((p) => p.id)).toEqual(["p2"]);
    expect(host.activePresetId).toBe("p2");
    expect(notices[0]?.tone).toBe("info");
    expect(notices[0]?.message).toContain("ゴミ箱へ移動しました");
  });

  test("未保存の新規プリセットや最後の 1 件を破棄するとメモリ解放して空状態へ遷移する", async () => {
    const draft = createMockPresetItem({
      id: "draft-1",
      fileName: "新規プリセット.mchrn",
      routeName: "試作ルート",
    });
    const { host, notices } = createMockHost([draft], "draft-1");

    let trashCalled = false;
    ArchiveService.setConfirmHandler(async (req) => {
      expect(req.title).toBe("プリセットを破棄");
      return true;
    });

    const ok = await trashDriverActivePreset(host, {
      isTauri: true,
      trashFileFn: async () => {
        trashCalled = true;
      },
    });
    expect(ok).toBe(true);
    expect(trashCalled).toBe(false);
    expect(host.loadedPresets).toHaveLength(0);
    expect(host.activePresetId).toBe("");
    expect(notices[0]?.message).toContain("破棄しました");
  });
});
