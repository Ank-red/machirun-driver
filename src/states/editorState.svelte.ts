/** 3 ワークスペース構成エディタの状態管理・アセット変換・Canvas 編集・プレビュー検証 */
import { ArchiveService } from "../core/archive.ts";
import { AudioPlayerService } from "../core/audioPlayer.ts";
import {
  addAudioGroupToPreset,
  appendAudiosToGroupInPreset,
  applyImageHashToElement,
  buildAudioTargetOptions,
  buildImageOptions,
  buildLayerSlotOptions,
  buildLcdGroupOptions,
  buildSingleAudioOptions,
  remapPendingGroupAudioMap,
  removeAudioGroupItemAt,
  removeUnusedAudioAsset,
  setAudioGroupItemDirection,
} from "../core/editorAudioOps.ts";
import type { SelectOption } from "../core/editorAudioOps.ts";
import {
  addLcdGroupToPreset,
  duplicateElementInSlide,
  duplicateSlideInGroup,
  moveAudioGroupItem,
  moveElementOrderInSlide,
  updateSlideDurationValue,
} from "../core/editorLcdOps.ts";
import {
  applyStopPhaseOverride,
  createNewLcdElement,
  pruneUnusedAssets,
  readScopedCommonField,
  writeScopedCommonField,
} from "../core/editorPresetOps.ts";
import type {
  CommonAudioSlotKey,
  CommonLcdSlotKey,
} from "../core/editorPresetOps.ts";
import {
  addInterruptToPreset,
  addMasterStopToPreset,
  addServicePatternToPreset,
  applyOptDiaRouteIntoPreset,
  importTimetableFileIntoPreset,
  removeServicePatternFromPreset,
  togglePatternDayInPreset,
} from "../core/editorRouteOps.ts";
import type { OptDiaRouteOption } from "../core/optdiaParser.ts";
import { createShortId, PresetService } from "../core/preset.ts";
import type { OutOfRangeStopDataSummary } from "../core/preset.ts";
import type {
  ActionStep,
  AudioDirectionFilter,
  BusTrip,
  DirectionId,
  LcdElement,
  LcdGroup,
  LcdSlide,
  LcdVariableMap,
  MasterStop,
  ResolvedActionState,
  RoutePreset,
  ServicePattern,
  StandardPhaseId,
  StopExceptionStep,
} from "../core/types.ts";

/** エディタの 3 ワークスペース種別 */
export type EditorWorkspaceTab = "route" | "lcd" | "audio";

/** モバイル幅時の LCD Studio ペイン切替種別 */
export type LcdMobilePane = "layers" | "canvas" | "inspector";

/** EditorState 初期化時に親コンポーネントから受け取るリアクティブ依存 */
export interface EditorDeps {
  getPreset: () => RoutePreset;
  getImageBlobs: () => Record<string, Uint8Array>;
  setImageBlobs: (val: Record<string, Uint8Array>) => void;
  getImageUrls: () => Record<string, string>;
  setImageUrls: (val: Record<string, string>) => void;
  getAudioBlobs: () => Record<string, Uint8Array>;
  setAudioBlobs: (val: Record<string, Uint8Array>) => void;
  getAudioUrls: () => Record<string, string>;
  setAudioUrls: (val: Record<string, string>) => void;
  onNotice?: (message: string) => void;
}

/**
 * 3 ワークスペース構成エディタ（運行・ダイヤ / LCD Studio / 音声）の
 * 状態管理・アセット変換・Canvas 編集・プレビュー検証を一元管理するクラス
 */
export class EditorState {
  /** エディタ試聴用の音声プレイヤー */
  private readonly previewAudio = new AudioPlayerService();

  private readonly deps: EditorDeps;

  /** 割り込みアクションで選択可能なショートカットキー一覧 */
  readonly shortcutKeyOptions = [
    { value: "Space", label: "Space" },
    { value: "Enter", label: "Enter" },
    { value: "ArrowUp", label: "↑ (上矢印)" },
    { value: "ArrowDown", label: "↓ (下矢印)" },
    { value: "Digit1", label: "1" },
    { value: "Digit2", label: "2" },
    { value: "Digit3", label: "3" },
    { value: "Digit4", label: "4" },
    { value: "Digit5", label: "5" },
    { value: "Digit6", label: "6" },
    { value: "Digit7", label: "7" },
    { value: "Digit8", label: "8" },
    { value: "Digit9", label: "9" },
  ];

  // --- Global Editor State ---

  /** 選択中のワークスペース */
  activeWorkspace = $state<EditorWorkspaceTab>("route");

  /** 実行中のメディア変換件数 */
  convertingCount = $state(0);

  // --- Workspace 1: Route & Timetable ---

  /** 編集中の方向（下り / 上り） */
  editingDirection = $state<DirectionId>("outbound");

  /** 共通音・既定LCD の編集対象スコープ（共通 / 下り / 上り） */
  commonAudioScope = $state<"common" | DirectionId>("common");

  /** 子階層を展開表示している停留所 ID マップ */
  expandedStopIds = $state<Record<string, boolean>>({});

  /** 新規停留所名入力欄 */
  newStopName = $state("");

  /** 新規運行パターン名入力欄 */
  newPatternName = $state("");

  /** 複数路線を含む OptDia (.optd) 読込時の路線選択待ち状態 */
  pendingOptDiaImport = $state<{
    fileName: string;
    routes: OptDiaRouteOption[];
  } | null>(null);

  // --- Workspace 2: LCD Studio ---

  /** モバイル表示時のアクティブペイン */
  lcdMobilePane = $state<LcdMobilePane>("canvas");

  /** 編集中の LCD グループ番号 */
  selectedLcdGroupNo = $state<string>("1");

  /** 編集中のスライドインデックス */
  selectedSlideIndex = $state<number>(0);

  /** キャンバス上で選択中の要素 ID */
  selectedElementId = $state<string>("");

  /** プレビュー検証バー：方向 */
  previewDirection = $state<DirectionId>("outbound");

  /** プレビュー検証バー：運行パターン ID */
  previewPatternId = $state<string>("");

  /** プレビュー検証バー：運行便 ID（空文字でマスター停留所全停車扱い） */
  previewTripId = $state<string>("");

  /** プレビュー検証バー：ステップインデックス */
  previewActionIdx = $state<number>(0);

  /** 新規画像レイヤースロット名入力欄 */
  newLayerSlotName = $state("");

  // --- Workspace 3: Audio Library ---

  /** 音声グループへの既存音声追加用一時選択マップ */
  pendingGroupAudioId = $state<Record<string, string>>({});

  // --- Derived ---

  /** メディア変換処理中フラグ */
  readonly isConverting: boolean;

  /** 編集対象方向のマスター停留所配列 */
  readonly editingStops: MasterStop[];

  /** 編集対象方向の総便数 */
  readonly editingDirectionTripCount: number;

  /** 編集対象方向の停留所範囲外データ件数サマリー */
  readonly outOfRangeStopData: OutOfRangeStopDataSummary;

  /** 数値昇順にソートされた LCD グループ一覧 */
  readonly sortedLcdGroups: [string, LcdGroup][];

  /** 選択中の LCD グループ */
  readonly currentLcdGroup: LcdGroup | undefined;

  /** 選択中の LCD スライド */
  readonly currentSlide: LcdSlide | undefined;

  /** 選択中の LCD キャンバス要素 */
  readonly selectedElement: LcdElement | null;

  /** プレビュー検証バー：有効な運行パターン */
  readonly previewPattern: ServicePattern | null;

  /** プレビュー検証バー：該当方向・パターンの便一覧 */
  readonly previewTrips: BusTrip[];

  /** プレビュー検証バー：選択中の便 */
  readonly previewTrip: BusTrip | null;

  /** プレビュー検証バー：構築済みアクションステップ配列 */
  readonly previewActions: ActionStep[];

  /** プレビュー検証バー：現在ステップの解決済み状態 */
  readonly previewResolvedState: ResolvedActionState;

  /** プレビュー検証バー：解決済みの動的変数マップ */
  readonly previewVariables: LcdVariableMap;

  /** 登録済み画像のドロップダウン選択肢 */
  readonly imageOptions: SelectOption[];

  /** レイヤースロットのドロップダウン選択肢 */
  readonly layerSlotOptions: SelectOption[];

  /** 単体音声のみのドロップダウン選択肢（音声グループ構成用） */
  readonly singleAudioOptions: SelectOption[];

  /** 音声・音声グループ・無音化のドロップダウン選択肢 */
  readonly audioTargetOptions: SelectOption[];

  /** LCDグループ選択用のドロップダウン選択肢 */
  readonly lcdGroupOptions: SelectOption[];

  /** 数値昇順にソートされた音声グループ一覧 */
  readonly sortedAudioGroups: [string, { name: string; audioIds: string[] }][];

  /** 自然順ソートされた音声アセット一覧 */
  readonly sortedAudioAssets: [
    string,
    { fileName: string; originalName: string },
  ][];

  /** 自然順ソートされた画像アセット一覧 */
  readonly sortedImageAssets: [
    string,
    { fileName: string; originalName: string },
  ][];

  constructor(deps: EditorDeps) {
    this.deps = deps;

    this.isConverting = $derived(this.convertingCount > 0);

    this.editingStops = $derived(
      this.deps.getPreset().directions[this.editingDirection]?.stops ?? [],
    );

    this.editingDirectionTripCount = $derived(
      this.deps
        .getPreset()
        .trips.filter((t) => t.direction === this.editingDirection).length,
    );

    this.outOfRangeStopData = $derived(
      PresetService.countOutOfRangeStopData(
        this.deps.getPreset(),
        this.editingDirection,
      ),
    );

    this.sortedLcdGroups = $derived(
      PresetService.getSortedGroupEntries(this.deps.getPreset().lcdGroups),
    );

    this.currentLcdGroup = $derived(
      this.deps.getPreset().lcdGroups[this.selectedLcdGroupNo] ??
        this.sortedLcdGroups[0]?.[1],
    );

    this.currentSlide = $derived(
      this.currentLcdGroup?.slides[this.selectedSlideIndex] ??
        this.currentLcdGroup?.slides[0],
    );

    this.selectedElement = $derived(
      this.currentSlide?.elements.find(
        (el) => el.id === this.selectedElementId,
      ) ?? null,
    );

    this.previewPattern = $derived.by(() => {
      const patterns = this.deps.getPreset().servicePatterns;
      return (
        patterns.find((p) => p.id === this.previewPatternId) ??
        patterns[0] ??
        null
      );
    });

    this.previewTrips = $derived.by(() => {
      const patId = this.previewPattern?.id;
      return this.deps
        .getPreset()
        .trips.filter(
          (t) =>
            t.direction === this.previewDirection &&
            (!patId || t.patternId === patId),
        );
    });

    this.previewTrip = $derived(
      this.previewTrips.find((t) => t.id === this.previewTripId) ??
        this.previewTrips[0] ??
        null,
    );

    this.previewActions = $derived(
      PresetService.buildEffectiveActions(
        this.deps.getPreset(),
        this.previewDirection,
        this.previewTrip?.stops,
      ),
    );

    this.previewResolvedState = $derived(
      PresetService.resolveStateUpTo(
        this.deps.getPreset(),
        this.previewActionIdx,
        Infinity,
        this.previewActions,
      ),
    );

    this.previewVariables = $derived(
      PresetService.resolveLcdVariables({
        preset: this.deps.getPreset(),
        direction: this.previewDirection,
        pattern: this.previewPattern,
        trip: this.previewTrip,
        stopIndex: this.previewResolvedState.stopIndex,
        masterStopIndex: this.previewResolvedState.masterStopIndex,
        now: new Date(),
      }),
    );

    this.sortedImageAssets = $derived(
      PresetService.sortAssetEntries(this.deps.getPreset().images),
    );

    this.sortedAudioAssets = $derived(
      PresetService.sortAssetEntries(this.deps.getPreset().audios),
    );

    this.sortedAudioGroups = $derived(
      PresetService.getSortedGroupEntries(this.deps.getPreset().audioGroups),
    );

    this.imageOptions = $derived(buildImageOptions(this.sortedImageAssets));
    this.layerSlotOptions = $derived(
      buildLayerSlotOptions(this.deps.getPreset()),
    );
    this.singleAudioOptions = $derived(
      buildSingleAudioOptions(this.sortedAudioAssets),
    );
    this.audioTargetOptions = $derived(
      buildAudioTargetOptions(this.sortedAudioGroups, this.sortedAudioAssets),
    );
    this.lcdGroupOptions = $derived(buildLcdGroupOptions(this.sortedLcdGroups));
  }

  // --- Lifecycle ---

  setMuted(muted: boolean): void {
    this.previewAudio.setMuted(muted);
  }

  clampIndices(): void {
    const preset = this.deps.getPreset();
    const groupKeys = this.sortedLcdGroups.map(([no]) => no);
    if (
      groupKeys.length > 0 &&
      !(this.selectedLcdGroupNo in preset.lcdGroups)
    ) {
      this.selectedLcdGroupNo = groupKeys[0];
      this.selectedSlideIndex = 0;
    }

    const slideCount = this.currentLcdGroup?.slides.length ?? 0;
    if (slideCount === 0) {
      this.selectedSlideIndex = 0;
    } else if (this.selectedSlideIndex < 0) {
      this.selectedSlideIndex = 0;
    } else if (this.selectedSlideIndex >= slideCount) {
      this.selectedSlideIndex = slideCount - 1;
    }

    if (
      this.selectedElementId &&
      !this.currentSlide?.elements.some((e) => e.id === this.selectedElementId)
    ) {
      this.selectedElementId = "";
    }

    const actionCount = this.previewActions.length;
    if (actionCount === 0) {
      this.previewActionIdx = 0;
    } else if (this.previewActionIdx < 0) {
      this.previewActionIdx = 0;
    } else if (this.previewActionIdx >= actionCount) {
      this.previewActionIdx = actionCount - 1;
    }
  }

  destroy(): void {
    this.previewAudio.stop();
  }

  // --- Audio Preview ---

  playTargetAudio(targetId?: string, direction?: DirectionId): void {
    if (!targetId || targetId === "__NONE__") {
      this.previewAudio.stop();
      return;
    }
    this.previewAudio.playStepAudios(
      this.deps.getPreset(),
      this.deps.getAudioUrls(),
      0,
      [],
      targetId,
      direction,
    );
  }

  playPreviewActionAudio(): void {
    const step = this.previewActions[this.previewActionIdx];
    if (!step) return;
    this.previewAudio.playStepAudios(
      this.deps.getPreset(),
      this.deps.getAudioUrls(),
      this.previewResolvedState.masterStopIndex,
      step.playAudioSlots,
      step.playAudioId,
      this.previewDirection,
      step.prependAudioId,
    );
  }

  stopPreviewAudio(): void {
    this.previewAudio.stop();
  }

  // --- Workspace 1: Route, Timetable, Stops & Interrupts ---

  /**
   * ダイヤファイル（.optd / .oud / .oud2 / OptDia .csv）を自動判別して取り込む
   */
  async importTimetableFiles(
    files: FileList | null,
    targetDirection: DirectionId = this.editingDirection,
  ): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    this.pendingOptDiaImport = null;
    const outcome = await importTimetableFileIntoPreset(
      this.deps.getPreset(),
      file,
      targetDirection,
      $state.snapshot(this.deps.getPreset().servicePatterns),
    );
    if (outcome.kind === "pick-route") {
      this.pendingOptDiaImport = {
        fileName: outcome.fileName,
        routes: outcome.routes,
      };
      return;
    }
    if (outcome.kind === "applied") {
      this.previewActionIdx = 0;
    }
    this.deps.onNotice?.(outcome.notice);
  }

  /**
   * 複数路線を持つ OptDia プロジェクトから選択した 1 路線を取り込む
   */
  confirmOptDiaRouteImport(routeId: string): void {
    const pending = this.pendingOptDiaImport;
    if (!pending) return;
    const route = pending.routes.find((r) => r.routeId === routeId);
    if (!route) return;
    this.pendingOptDiaImport = null;
    const outcome = applyOptDiaRouteIntoPreset(
      this.deps.getPreset(),
      route,
      pending.fileName,
    );
    if (outcome.kind === "applied") {
      this.previewActionIdx = 0;
    }
    if (outcome.kind !== "pick-route") {
      this.deps.onNotice?.(outcome.notice);
    }
  }

  /**
   * OptDia 路線選択をキャンセルする
   */
  cancelOptDiaRouteImport(): void {
    this.pendingOptDiaImport = null;
  }

  addServicePattern(): void {
    addServicePatternToPreset(this.deps.getPreset(), this.newPatternName);
    this.newPatternName = "";
  }

  togglePatternDay(patternId: string, dayOfWeek: number): void {
    togglePatternDayInPreset(this.deps.getPreset(), patternId, dayOfWeek);
  }

  removeServicePattern(patternId: string): void {
    removeServicePatternFromPreset(this.deps.getPreset(), patternId);
  }

  toggleStopExpanded(stopId: string): void {
    this.expandedStopIds[stopId] = !this.expandedStopIds[stopId];
  }

  addMasterStop(): void {
    addMasterStopToPreset(
      this.deps.getPreset(),
      this.editingDirection,
      this.newStopName,
    );
    this.newStopName = "";
  }

  moveMasterStop(idx: number, delta: -1 | 1): void {
    PresetService.swapMasterStopOrder(
      this.deps.getPreset(),
      this.editingDirection,
      idx,
      idx + delta,
    );
  }

  removeMasterStop(idx: number): void {
    PresetService.removeMasterStopAt(
      this.deps.getPreset(),
      this.editingDirection,
      idx,
    );
  }

  setStopPhaseOverride(
    stop: MasterStop,
    phaseId: StandardPhaseId,
    patch: {
      enabled?: boolean;
      audioTargetId?: string;
      lcdGroupNo?: number;
    },
  ): void {
    applyStopPhaseOverride(stop, phaseId, patch);
  }

  addStopAfterStep(stop: MasterStop): void {
    if (!stop.override) stop.override = {};
    if (!stop.override.afterSteps) stop.override.afterSteps = [];
    stop.override.afterSteps.push({
      id: createShortId("ex"),
      label: "業務放送・特別案内",
    });
  }

  removeStopAfterStep(stop: MasterStop, stepIdx: number): void {
    stop.override?.afterSteps?.splice(stepIdx, 1);
  }

  addPreStartStep(): void {
    const dir = this.deps.getPreset().directions[this.editingDirection];
    if (!dir.preStartSteps) dir.preStartSteps = [];
    dir.preStartSteps.push({
      id: createShortId("pre"),
      label: "始発前 業務放送",
    });
  }

  removePreStartStep(stepIdx: number): void {
    const dir = this.deps.getPreset().directions[this.editingDirection];
    dir.preStartSteps?.splice(stepIdx, 1);
  }

  async assignAudioFileToStop(
    stop: MasterStop,
    files: FileList | null,
    phaseId?: StandardPhaseId,
  ): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    const hashId = await this.registerAudioFile(file);
    if (!hashId) return;
    if (phaseId) {
      this.setStopPhaseOverride(stop, phaseId, { audioTargetId: hashId });
    } else {
      stop.announceAudioId = hashId;
    }
  }

  async assignAudioFileToExceptionStep(
    step: StopExceptionStep,
    files: FileList | null,
  ): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    const hashId = await this.registerAudioFile(file);
    if (!hashId) return;
    step.playAudioId = hashId;
  }

  addInterrupt(): void {
    addInterruptToPreset(this.deps.getPreset());
  }

  removeInterrupt(idx: number): void {
    this.deps.getPreset().interrupts.splice(idx, 1);
  }

  async replaceInterruptAudio(
    idx: number,
    files: FileList | null,
  ): Promise<void> {
    const file = files?.[0];
    const intr = this.deps.getPreset().interrupts[idx];
    if (!file || !intr) return;
    const hashId = await this.registerAudioFile(file);
    if (!hashId) return;
    intr.playAudioId = hashId;
  }

  cleanupOutOfRangeStopData(): void {
    const removed = PresetService.cleanupOutOfRangeStopData(
      this.deps.getPreset(),
      this.editingDirection,
    );
    if (removed.totalCount === 0) {
      this.deps.onNotice?.("範囲外の孤立データはありませんでした");
      return;
    }
    this.pruneUnusedImages();
    this.deps.onNotice?.(`範囲外データ ${removed.totalCount} 件を整理しました`);
  }

  // --- Workspace 2: LCD Studio ---

  addLcdGroup(): void {
    this.selectedLcdGroupNo = addLcdGroupToPreset(this.deps.getPreset());
    this.selectedSlideIndex = 0;
    this.selectedElementId = "";
  }

  moveLcdGroup(groupNo: string, delta: -1 | 1): void {
    const remap = PresetService.moveLcdGroup(
      this.deps.getPreset(),
      groupNo,
      delta,
    );
    if (remap && remap[this.selectedLcdGroupNo]) {
      this.selectedLcdGroupNo = remap[this.selectedLcdGroupNo];
    }
  }

  removeLcdGroup(groupNo: string): void {
    const preset = this.deps.getPreset();
    if (Object.keys(preset.lcdGroups).length <= 1) return;
    PresetService.removeLcdGroup(preset, groupNo);
    this.pruneUnusedImages();
    this.clampIndices();
  }

  addSlide(): void {
    if (!this.currentLcdGroup) return;
    this.currentLcdGroup.slides.push({
      durationSec: 8,
      backgroundColor: this.currentSlide?.backgroundColor ?? "#0b1220",
      elements: [],
    });
    this.selectedSlideIndex = this.currentLcdGroup.slides.length - 1;
    this.selectedElementId = "";
  }

  duplicateCurrentSlide(): void {
    if (!this.currentLcdGroup || !this.currentSlide) return;
    this.selectedSlideIndex = duplicateSlideInGroup(
      this.currentLcdGroup,
      this.selectedSlideIndex,
      $state.snapshot(this.currentSlide),
    );
    this.selectedElementId = "";
  }

  removeCurrentSlide(): void {
    if (!this.currentLcdGroup || this.currentLcdGroup.slides.length <= 1)
      return;
    this.currentLcdGroup.slides.splice(this.selectedSlideIndex, 1);
    this.selectedSlideIndex = Math.max(0, this.selectedSlideIndex - 1);
    this.selectedElementId = "";
    this.pruneUnusedImages();
  }

  updateCurrentSlideDuration(rawValue: string, commit: boolean = false): void {
    if (!this.currentSlide) return;
    updateSlideDurationValue(this.currentSlide, rawValue, commit);
  }

  addElement(kind: "shape" | "text" | "image"): void {
    if (!this.currentSlide) return;
    const el = createNewLcdElement(kind, this.sortedImageAssets[0]?.[0] ?? "");
    this.currentSlide.elements.push(el);
    this.selectedElementId = el.id;
  }

  duplicateSelectedElement(): void {
    if (!this.currentSlide || !this.selectedElement) return;
    this.selectedElementId = duplicateElementInSlide(
      this.currentSlide,
      $state.snapshot(this.selectedElement),
    );
  }

  moveElementOrder(elementId: string, delta: -1 | 1): void {
    if (!this.currentSlide) return;
    moveElementOrderInSlide(this.currentSlide, elementId, delta);
  }

  removeElement(elementId: string): void {
    if (!this.currentSlide) return;
    this.currentSlide.elements = this.currentSlide.elements.filter(
      (e) => e.id !== elementId,
    );
    if (this.selectedElementId === elementId) {
      this.selectedElementId = "";
    }
    this.pruneUnusedImages();
  }

  insertVariableIntoSelectedText(token: string): void {
    const el = this.selectedElement;
    if (!el || el.type !== "text") return;
    el.template = `${el.template}${token}`;
  }

  updateElementBounds(
    elementId: string,
    rect: { x: number; y: number; width: number; height: number },
  ): void {
    const el = this.currentSlide?.elements.find((e) => e.id === elementId);
    if (!el || el.locked) return;
    el.x = Math.round(rect.x);
    el.y = Math.round(rect.y);
    el.width = Math.max(8, Math.round(rect.width));
    el.height = Math.max(8, Math.round(rect.height));
  }

  async replaceSelectedImageElementFile(files: FileList | null): Promise<void> {
    const file = files?.[0];
    const el = this.selectedElement;
    if (!file || !el || el.type !== "image") return;
    const hashId = await this.registerImageFile(file);
    if (!hashId) return;
    applyImageHashToElement(
      this.deps.getPreset(),
      el,
      hashId,
      this.previewDirection,
      this.previewResolvedState.masterStopIndex,
    );
    this.pruneUnusedImages();
  }

  addLayerSlot(): void {
    const preset = this.deps.getPreset();
    const label =
      this.newLayerSlotName.trim() ||
      `画像枠 ${Object.keys(preset.layerSlots).length + 1}`;
    const key = createShortId("layer");
    preset.layerSlots[key] = {
      name: label,
      linkedToCsvStop: true,
      defaultItemId: "",
      items: {},
    };
    this.newLayerSlotName = "";
  }

  removeLayerSlot(slotKey: string): void {
    PresetService.removeLayerSlot(this.deps.getPreset(), slotKey);
    this.pruneUnusedImages();
  }

  stepPreviewAction(delta: -1 | 1): void {
    const next = this.previewActionIdx + delta;
    if (next < 0 || next >= this.previewActions.length) return;
    this.previewActionIdx = next;
    const resolved = PresetService.resolveStateUpTo(
      this.deps.getPreset(),
      next,
      Infinity,
      this.previewActions,
    );
    if (resolved.lcdGroupNo in this.deps.getPreset().lcdGroups) {
      this.selectedLcdGroupNo = resolved.lcdGroupNo;
      this.selectedSlideIndex = 0;
    }
  }

  // --- Workspace 3: Audio Library & Audio Groups ---

  async importAudioFilesBatch(files: FileList | null): Promise<void> {
    if (!files || files.length === 0) return;
    let success = 0;
    for (const file of Array.from(files)) {
      const id = await this.registerAudioFile(file);
      if (id) success += 1;
    }
    if (success > 0) {
      this.deps.onNotice?.(
        `${success} 件の音声を 48kHz Opus へ変換登録しました`,
      );
    }
  }

  getScopedCommonAudio(slot: CommonAudioSlotKey): string {
    return (
      readScopedCommonField(
        this.deps.getPreset(),
        this.commonAudioScope,
        slot,
      ) ?? ""
    );
  }

  setScopedCommonAudio(slot: CommonAudioSlotKey, value: string): void {
    writeScopedCommonField(
      this.deps.getPreset(),
      this.commonAudioScope,
      slot,
      value,
    );
  }

  getScopedCommonLcd(slot: CommonLcdSlotKey): string {
    const num = readScopedCommonField(
      this.deps.getPreset(),
      this.commonAudioScope,
      slot,
    );
    return num !== undefined ? String(num) : "";
  }

  setScopedCommonLcd(slot: CommonLcdSlotKey, rawValue: string): void {
    const parsed = rawValue ? Number(rawValue) : undefined;
    writeScopedCommonField(
      this.deps.getPreset(),
      this.commonAudioScope,
      slot,
      parsed,
    );
  }

  hasDirectionalCommonOverride(dir: DirectionId): boolean {
    const ov = this.deps.getPreset().commonAudio.byDirection?.[dir];
    return Boolean(ov && Object.keys(ov).length > 0);
  }

  async assignCommonAudioFile(
    slot: "arriveOpenAudioId" | "departCloseAudioId" | "chimeAudioId",
    files: FileList | null,
  ): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    const id = await this.registerAudioFile(file);
    if (!id) return;
    this.setScopedCommonAudio(slot, id);
  }

  removeAudioAsset(hashId: string): void {
    const res = removeUnusedAudioAsset(
      this.deps.getPreset(),
      hashId,
      this.deps.getAudioBlobs(),
      this.deps.getAudioUrls(),
    );
    if (res.notice) {
      this.deps.onNotice?.(res.notice);
    }
    if (res.deleted && res.nextBlobs && res.nextUrls) {
      this.deps.setAudioBlobs(res.nextBlobs);
      this.deps.setAudioUrls(res.nextUrls);
    }
  }

  addAudioGroup(): void {
    addAudioGroupToPreset(this.deps.getPreset());
  }

  moveAudioGroup(groupNo: string, delta: -1 | 1): void {
    const remap = PresetService.moveAudioGroup(
      this.deps.getPreset(),
      groupNo,
      delta,
    );
    if (!remap) return;
    this.pendingGroupAudioId = remapPendingGroupAudioMap(
      this.pendingGroupAudioId,
      remap,
    );
  }

  removeAudioGroup(groupNo: string): void {
    PresetService.removeAudioGroup(this.deps.getPreset(), groupNo);
  }

  appendExistingAudioToGroup(groupNo: string): void {
    const audioId = this.pendingGroupAudioId[groupNo];
    if (!audioId) return;
    appendAudiosToGroupInPreset(this.deps.getPreset(), groupNo, [audioId]);
    this.pendingGroupAudioId[groupNo] = "";
  }

  async appendFileAudioToGroup(
    groupNo: string,
    files: FileList | null,
  ): Promise<void> {
    if (!files) return;
    const addedIds: string[] = [];
    for (const file of Array.from(files)) {
      const hashId = await this.registerAudioFile(file);
      if (hashId) addedIds.push(hashId);
    }
    appendAudiosToGroupInPreset(this.deps.getPreset(), groupNo, addedIds);
  }

  setGroupAudioDirection(
    groupNo: string,
    idx: number,
    direction: AudioDirectionFilter,
  ): void {
    setAudioGroupItemDirection(this.deps.getPreset(), groupNo, idx, direction);
  }

  moveGroupAudio(groupNo: string, idx: number, delta: -1 | 1): void {
    moveAudioGroupItem(this.deps.getPreset(), groupNo, idx, delta);
  }

  removeGroupAudioAt(groupNo: string, idx: number): void {
    removeAudioGroupItemAt(this.deps.getPreset(), groupNo, idx);
  }

  // --- Shared Asset Management ---

  pruneUnusedImages(): number {
    const preset = this.deps.getPreset();
    const res = pruneUnusedAssets(
      preset.images,
      PresetService.collectUsedImageIds(preset),
      this.deps.getImageBlobs(),
      this.deps.getImageUrls(),
    );
    if (res.removed > 0) {
      this.deps.setImageBlobs(res.nextBlobs);
      this.deps.setImageUrls(res.nextUrls);
    }
    return res.removed;
  }

  pruneUnusedAudios(notify: boolean = false): number {
    const preset = this.deps.getPreset();
    const res = pruneUnusedAssets(
      preset.audios,
      PresetService.collectUsedAudioIds(preset),
      this.deps.getAudioBlobs(),
      this.deps.getAudioUrls(),
    );
    if (res.removed > 0) {
      this.deps.setAudioBlobs(res.nextBlobs);
      this.deps.setAudioUrls(res.nextUrls);
    }
    if (notify) {
      this.deps.onNotice?.(
        res.removed > 0
          ? `未使用の音声 ${res.removed} 件を整理しました`
          : "未使用の音声はありませんでした",
      );
    }
    return res.removed;
  }

  private async registerMediaFile(
    file: File,
    kind: "image" | "audio",
  ): Promise<string | null> {
    this.convertingCount++;
    try {
      if (kind === "image") {
        const res = await ArchiveService.convertImageToAvif(file);
        this.deps.getPreset().images[res.hashId] = res.asset;
        this.deps.setImageBlobs({
          ...this.deps.getImageBlobs(),
          [res.asset.fileName]: res.binary,
        });
        this.deps.setImageUrls({
          ...this.deps.getImageUrls(),
          [res.hashId]: res.objectUrl,
        });
        return res.hashId;
      }
      const res = await ArchiveService.convertAudioToOpus(file);
      this.deps.getPreset().audios[res.hashId] = res.asset;
      this.deps.setAudioBlobs({
        ...this.deps.getAudioBlobs(),
        [res.asset.fileName]: res.binary,
      });
      this.deps.setAudioUrls({
        ...this.deps.getAudioUrls(),
        [res.hashId]: res.objectUrl,
      });
      return res.hashId;
    } catch (err) {
      console.error(`${kind} conversion failed:`, err);
      const label = kind === "image" ? "画像" : "音声";
      this.deps.onNotice?.(
        `${label}の変換に失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    } finally {
      this.convertingCount = Math.max(0, this.convertingCount - 1);
    }
  }

  registerImageFile(file: File): Promise<string | null> {
    return this.registerMediaFile(file, "image");
  }

  registerAudioFile(file: File): Promise<string | null> {
    return this.registerMediaFile(file, "audio");
  }

  handleFileDrop(
    e: DragEvent,
    handler: (files: FileList | null) => void,
  ): void {
    e.preventDefault();
    handler(e.dataTransfer?.files ?? null);
  }
}
