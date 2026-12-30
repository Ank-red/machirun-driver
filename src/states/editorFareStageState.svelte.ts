/** エディタ内の運賃表ステージ画像自動生成・一括読込および停留所ごとのステージ移行管理スライス */

import { ArchiveService } from "../core/archive.ts";
import { convertAndRegisterMedia } from "../core/editorSlideBounds.ts";
import type { MediaRegisterDeps } from "../core/editorSlideBounds.ts";
import {
  buildStopStageAssignments,
  clearDirectionStageAssignments,
  createDefaultFareTableConfig,
  distributeStageImagesEvenly,
  distributeStageImagesStepwise,
  ensureSlotImageElementOnSlide,
  mirrorStageTransitionsFromOppositeDirection,
  recalculateStageFaresFromStep,
  renderFareStageOnCanvas,
  resizeFareTableStages,
  setStopStageImage,
} from "../core/lcdFareStage.ts";
import type {
  FareTableBuilderConfig,
  FareTableStyleMode,
  StopStageAssignmentRow,
} from "../core/lcdFareStage.ts";
import {
  createShortId,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
  NATURAL_NAME_COLLATOR,
} from "../core/presetDefaults.ts";
import { sortAssetEntries } from "../core/presetGroups.ts";
import type { DirectionId, LcdSlide, RoutePreset } from "../core/types.ts";

/** ステージ設定ダイアログの表示セクション種別 */
export type FareStageDialogTab = "transitions" | "builder";

/** EditorFareStageState の初期化コールバック依存 */
export interface EditorFareStageHostDeps {
  readonly media: MediaRegisterDeps;
  readonly getCurrentSlide: () => LcdSlide | undefined;
  readonly onSelectElement: (elementId: string) => void;
  readonly onPruneImages: () => number;
  readonly onIncrementConverting: (delta: number) => void;
}

function resolveCandidateStageImageIds(
  preset: RoutePreset,
  slotKey: string,
  direction: DirectionId,
  recentIds: readonly string[],
): string[] {
  const validRecent = recentIds.filter((id) => Boolean(preset.images[id]));
  if (validRecent.length > 0) {
    return validRecent;
  }

  const slot = preset.layerSlots[slotKey];
  const dirMap =
    slot?.directionItems?.[direction] ??
    (direction === "outbound" ? slot?.items : undefined) ??
    {};
  const assignedIds = Object.entries(dirMap)
    .filter(([k, v]) => /^\d+$/.test(k) && Boolean(v && preset.images[v]))
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, v]) => v);
  if (assignedIds.length > 0) {
    return [...new Set(assignedIds)];
  }

  return sortAssetEntries(preset.images).map(([id]) => id);
}

/** 運賃表ステージ画像の自動生成・一括読込・停留所ステージ移行編集を管理する状態クラス */
export class EditorFareStageState {
  private readonly host: EditorFareStageHostDeps;

  /** ダイアログ開閉状態 */
  dialogOpen = $state(false);

  /** ダイアログ内の選択タブ */
  activeTab = $state<FareStageDialogTab>("transitions");

  /** 編集対象の連動画像枠キー */
  targetSlotKey = $state("fare");

  /** ステージ移行を編集中の方向 */
  targetDirection = $state<DirectionId>("outbound");

  /** 運賃表自動生成ビルダー設定 */
  builderConfig = $state<FareTableBuilderConfig>(
    createDefaultFareTableConfig(),
  );

  /** 直近で生成または一括読込したステージ画像 ID リスト */
  recentStageImageIds = $state<string[]>([]);

  /** ステージ画像一括生成処理中フラグ */
  isGenerating = $state(false);

  /** 対象方向・対象スロットにおける停留所ごとのステージ移行一覧 */
  readonly stopAssignments: StopStageAssignmentRow[];

  /** 一括割り振りに使用可能なステージ画像 ID 候補配列 */
  readonly candidateStageIds: string[];

  /** 対象方向に明示設定されているステージ切替件数 */
  readonly transitionCount: number;

  /** 反対方向にコピー元のステージ切替が存在するか */
  readonly hasOppositeTransitions: boolean;

  constructor(host: EditorFareStageHostDeps) {
    this.host = host;

    this.stopAssignments = $derived(
      buildStopStageAssignments({
        preset: this.host.media.getPreset(),
        slotKey: this.targetSlotKey,
        direction: this.targetDirection,
      }),
    );

    this.candidateStageIds = $derived(
      resolveCandidateStageImageIds(
        this.host.media.getPreset(),
        this.targetSlotKey,
        this.targetDirection,
        this.recentStageImageIds,
      ),
    );

    this.transitionCount = $derived(
      this.stopAssignments.filter((r) => r.isTransition).length,
    );

    this.hasOppositeTransitions = $derived.by(() => {
      const preset = this.host.media.getPreset();
      const opposite: DirectionId =
        this.targetDirection === "outbound" ? "inbound" : "outbound";
      const rows = buildStopStageAssignments({
        preset,
        slotKey: this.targetSlotKey,
        direction: opposite,
      });
      return rows.some((r) => r.isTransition);
    });
  }

  /** スロット削除や片方向路線化に合わせて選択状態を安全な値へ補正する */
  clampState(singleDirection: DirectionId | null): void {
    const preset = this.host.media.getPreset();
    if (singleDirection !== null && this.targetDirection !== singleDirection) {
      this.targetDirection = singleDirection;
    }
    const slotKeys = Object.keys(preset.layerSlots);
    if (slotKeys.length > 0 && !(this.targetSlotKey in preset.layerSlots)) {
      this.targetSlotKey =
        "fare" in preset.layerSlots ? "fare" : (slotKeys[0] ?? "fare");
    }
  }

  /** ステージ移行・運賃表生成ダイアログを開く */
  openDialog(options?: {
    slotKey?: string;
    direction?: DirectionId;
    tab?: FareStageDialogTab;
  }): void {
    const preset = this.host.media.getPreset();
    const desiredSlot = options?.slotKey || "fare";
    if (!(desiredSlot in preset.layerSlots)) {
      preset.layerSlots[desiredSlot] = {
        name: desiredSlot === "fare" ? "運賃表レイヤー" : "連動画像レイヤー",
        linkedToCsvStop: true,
        items: {},
      };
    }
    this.targetSlotKey = desiredSlot;
    if (options?.direction) {
      this.targetDirection = options.direction;
    }
    if (options?.tab) {
      this.activeTab = options.tab;
    } else {
      const slot = preset.layerSlots[desiredSlot];
      const hasSlotImages =
        Boolean(slot?.defaultItemId) ||
        Object.values(slot?.items ?? {}).some(Boolean) ||
        Object.values(slot?.directionItems ?? {}).some((dirMap) =>
          Object.values(dirMap ?? {}).some(Boolean),
        );
      this.activeTab =
        desiredSlot === "fare" &&
        !hasSlotImages &&
        this.recentStageImageIds.length === 0
          ? "builder"
          : "transitions";
    }
    this.dialogOpen = true;
  }

  /** ダイアログを閉じる */
  closeDialog(): void {
    this.dialogOpen = false;
  }

  /** ステージ総数を変更する（空欄・非数値時は現在のステージ数を維持） */
  setStageCount(rawCount: string | number): void {
    const trimmed = String(rawCount).trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    this.builderConfig = resizeFareTableStages(this.builderConfig, parsed);
  }

  /** 1段あたりの横並び列数を変更する */
  setColumns(cols: number): void {
    this.builderConfig.columns = Math.min(4, Math.max(2, Math.round(cols)));
  }

  /** 描画スタイル（文字のみ透過 / 整理券番号・枠付き）を変更する */
  setStyleMode(mode: FareTableStyleMode): void {
    this.builderConfig.styleMode = mode;
  }

  /** 初乗り運賃＋加算額から全ステージ金額を一括再計算する */
  recalculateFromStep(): void {
    this.builderConfig = recalculateStageFaresFromStep(this.builderConfig);
  }

  /** 運賃区分（行）を末尾に追加する（最大4区分） */
  addCategory(): void {
    if (this.builderConfig.categories.length >= 4) return;
    const count = this.builderConfig.stageCount;
    this.builderConfig.categories.push({
      id: createShortId("cat"),
      label: `区分${this.builderConfig.categories.length + 1}`,
      baseFare: 100,
      stepFare: 20,
      stageFares: Array.from({ length: count }, (_, idx) => 100 + 20 * idx),
    });
  }

  /** 指定インデックスの運賃区分を削除する（最低1区分は残す） */
  removeCategory(catIdx: number): void {
    if (this.builderConfig.categories.length <= 1) return;
    this.builderConfig.categories.splice(catIdx, 1);
  }

  /** 指定区分の初乗りまたは加算額を更新し、全ステージ金額へ即時反映する */
  setCategoryLinearFare(
    catIdx: number,
    field: "baseFare" | "stepFare",
    rawValue: string,
  ): void {
    const cat = this.builderConfig.categories[catIdx];
    if (!cat) return;
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    const maxVal = field === "baseFare" ? 999_999 : 99_999;
    const clamped = Math.min(maxVal, Math.max(0, Math.round(parsed)));
    cat[field] = clamped;
    const count = this.builderConfig.stageCount;
    cat.stageFares = Array.from(
      { length: count },
      (_, idx) => cat.baseFare + cat.stepFare * idx,
    );
  }

  /** 個別ステージセルの金額を更新する */
  setCategoryStageFare(
    catIdx: number,
    stageIdx: number,
    rawValue: string,
  ): void {
    const cat = this.builderConfig.categories[catIdx];
    if (!cat) return;
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    cat.stageFares[stageIdx] = Math.min(
      999_999,
      Math.max(0, Math.round(parsed)),
    );
  }

  /** 現在のビルダー設定から全ステージの透過 AVIF 画像を生成し、スライド配置とステージ割当を行う */
  async generateAndApplyFareStages(): Promise<void> {
    if (this.isGenerating || typeof document === "undefined") return;
    const preset = this.host.media.getPreset();
    if (!("fare" in preset.layerSlots)) {
      preset.layerSlots["fare"] = {
        name: "運賃表レイヤー",
        linkedToCsvStop: true,
        items: {},
      };
    }
    this.targetSlotKey = "fare";

    const configSnapshot = $state.snapshot(this.builderConfig);
    const total = configSnapshot.stageCount;
    this.isGenerating = true;
    this.host.onIncrementConverting(total);

    try {
      const canvas = document.createElement("canvas");
      canvas.width = LCD_VIRTUAL_WIDTH;
      canvas.height = LCD_VIRTUAL_HEIGHT;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        throw new Error("Canvas 2D コンテキストを初期化できませんでした");
      }

      const nextBlobs = { ...this.host.media.getImageBlobs() };
      const nextUrls = { ...this.host.media.getImageUrls() };
      const generatedIds: string[] = [];
      const createdUrls: string[] = [];

      for (let stageNo = 1; stageNo <= total; stageNo++) {
        if (this.host.media.isDisposed?.()) {
          for (const url of createdUrls) URL.revokeObjectURL(url);
          return;
        }
        renderFareStageOnCanvas(ctx, configSnapshot, stageNo);
        const imageData = ctx.getImageData(
          0,
          0,
          LCD_VIRTUAL_WIDTH,
          LCD_VIRTUAL_HEIGHT,
        );
        const label = `運賃ステージ ${stageNo}`;
        const converted = await ArchiveService.encodeImageDataToAvif(
          imageData,
          label,
        );
        createdUrls.push(converted.objectUrl);
        if (this.host.media.isDisposed?.()) {
          for (const url of createdUrls) URL.revokeObjectURL(url);
          return;
        }
        preset.images[converted.hashId] = converted.asset;
        nextBlobs[converted.asset.fileName] = converted.binary;
        nextUrls[converted.hashId] = converted.objectUrl;
        generatedIds.push(converted.hashId);
      }

      this.host.media.setImageBlobs(nextBlobs);
      this.host.media.setImageUrls(nextUrls);
      this.recentStageImageIds = generatedIds;

      const slide = this.host.getCurrentSlide();
      if (slide) {
        const elId = ensureSlotImageElementOnSlide(
          slide,
          "fare",
          preset.layerSlots["fare"]?.name ?? "運賃表レイヤー",
        );
        this.host.onSelectElement(elId);
      }

      const assignedCount = distributeStageImagesEvenly({
        preset,
        slotKey: "fare",
        direction: this.targetDirection,
        imageIds: generatedIds,
      });
      this.host.onPruneImages();
      this.activeTab = "transitions";

      const assignSuffix =
        assignedCount > 0
          ? `（${preset.directions[this.targetDirection].label}の ${assignedCount} 箇所へ初期配置しました）`
          : "（停留所を追加するとステージ移行を設定できます）";
      this.host.media.onNotice?.(
        `運賃表ステージ画像を ${total} 枚生成し、LCD へ配置しました${assignSuffix}`,
      );
    } catch (err) {
      this.host.media.onNotice?.(
        `運賃表画像の生成に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.host.onIncrementConverting(-total);
      this.isGenerating = false;
    }
  }

  /** 複数枚の外部画像ファイルを自然順で一括読込し、対象連動画像枠のステージ候補へ登録する */
  async importStageImageFiles(files: ArrayLike<File> | null): Promise<void> {
    if (!files || files.length === 0) return;
    const preset = this.host.media.getPreset();
    const sortedFiles = Array.from(files).sort((a, b) =>
      NATURAL_NAME_COLLATOR.compare(a.name, b.name),
    );
    this.host.onIncrementConverting(sortedFiles.length);
    const importedIds: string[] = [];

    try {
      for (const file of sortedFiles) {
        if (this.host.media.isDisposed?.()) return;
        const hashId = await convertAndRegisterMedia(
          this.host.media,
          file,
          "image",
        );
        if (hashId) importedIds.push(hashId);
      }
      if (importedIds.length === 0 || this.host.media.isDisposed?.()) return;
      this.recentStageImageIds = importedIds;

      const slide = this.host.getCurrentSlide();
      const slot = preset.layerSlots[this.targetSlotKey];
      if (slide && slot) {
        const elId = ensureSlotImageElementOnSlide(
          slide,
          this.targetSlotKey,
          slot.name,
        );
        this.host.onSelectElement(elId);
      }

      if (this.transitionCount === 0) {
        distributeStageImagesEvenly({
          preset,
          slotKey: this.targetSlotKey,
          direction: this.targetDirection,
          imageIds: importedIds,
        });
      }
      this.activeTab = "transitions";
      this.host.media.onNotice?.(
        `ステージ画像を ${importedIds.length} 枚読み込みました`,
      );
    } finally {
      this.host.onIncrementConverting(-sortedFiles.length);
    }
  }

  /** 個別停留所のステージ移行画像を設定（空文字で前停留所からの引き継ぎへ変更）する */
  assignStopStage(stopIndex: number, imageId: string): void {
    setStopStageImage({
      preset: this.host.media.getPreset(),
      slotKey: this.targetSlotKey,
      direction: this.targetDirection,
      stopIndex,
      imageId,
    });
    this.host.onPruneImages();
  }

  /** 候補ステージ画像を全停留所へ均等間隔で割り振る */
  applyEvenDistribution(): void {
    const count = distributeStageImagesEvenly({
      preset: this.host.media.getPreset(),
      slotKey: this.targetSlotKey,
      direction: this.targetDirection,
      imageIds: this.candidateStageIds,
    });
    if (count > 0) {
      this.host.media.onNotice?.(
        `${count} 箇所の停留所へステージ移行を均等配置しました`,
      );
    }
  }

  /** 候補ステージ画像を始発から 1 停留所ずつ順番に割り振る */
  applyStepwiseDistribution(): void {
    const count = distributeStageImagesStepwise({
      preset: this.host.media.getPreset(),
      slotKey: this.targetSlotKey,
      direction: this.targetDirection,
      imageIds: this.candidateStageIds,
    });
    if (count > 0) {
      this.host.media.onNotice?.(
        `始発から ${count} 停留所へ順番にステージを配置しました`,
      );
    }
  }

  /** 反対方向のステージ切替区間から逆順に対称配置する */
  applyMirrorFromOpposite(): void {
    const preset = this.host.media.getPreset();
    const count = mirrorStageTransitionsFromOppositeDirection({
      preset,
      slotKey: this.targetSlotKey,
      targetDirection: this.targetDirection,
    });
    if (count > 0) {
      const opp: DirectionId =
        this.targetDirection === "outbound" ? "inbound" : "outbound";
      this.host.media.onNotice?.(
        `${preset.directions[opp].label}のステージ切替区間をもとに ${count} 箇所へ逆順設定しました`,
      );
    }
  }

  /** 現在編集中の方向のステージ移行設定をすべて解除する */
  clearCurrentDirectionAssignments(): void {
    clearDirectionStageAssignments({
      preset: this.host.media.getPreset(),
      slotKey: this.targetSlotKey,
      direction: this.targetDirection,
    });
    this.host.onPruneImages();
  }
}
