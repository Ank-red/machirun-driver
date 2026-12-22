/** 3 ワークスペース構成エディタの状態管理・アセット変換・Canvas 編集・プレビュー検証 */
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
  addLayerSlotToPreset,
  convertAndRegisterMedia,
  EDITOR_SHORTCUT_KEY_OPTIONS,
  updateElementBoundsInSlide,
} from "../core/editorControllerOps.ts";
import type { MediaRegisterDeps } from "../core/editorControllerOps.ts";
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
  resolvePreferredDirectionForTrips,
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
  ServicePattern,
  StandardPhaseId,
  StopExceptionStep,
} from "../core/types.ts";
import { EditorPreviewState } from "./editorPreviewState.svelte.ts";
import type { LcdMobilePane } from "./editorPreviewState.svelte.ts";

/** エディタの 3 ワークスペース種別 */
export type EditorWorkspaceTab = "route" | "lcd" | "audio";

export type { LcdMobilePane };

/** EditorState 初期化時に親コンポーネントから受け取るリアクティブ依存 */
export type EditorDeps = MediaRegisterDeps;

/**
 * 3 ワークスペース構成エディタ（運行・ダイヤ / LCD Studio / 音声）の
 * 状態管理・アセット変換・Canvas 編集・プレビュー検証を一元管理するクラス
 */
export class EditorState {
  /** エディタ試聴用の音声プレイヤー */
  private readonly previewAudio = new AudioPlayerService();

  /** 親から受け取るリアクティブ依存 */
  private readonly deps: EditorDeps;

  /** LCD Studio 選択・プレビュー検証バー状態スライス */
  readonly preview: EditorPreviewState;

  /** 割り込みアクションで選択可能なショートカットキー一覧 */
  readonly shortcutKeyOptions = EDITOR_SHORTCUT_KEY_OPTIONS;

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

  // --- Workspace 3: Audio Library ---

  /** 音声グループへの既存音声追加用一時選択マップ */
  pendingGroupAudioId = $state<Record<string, string>>({});

  // --- Forwarded LCD Studio State (API 互換) ---

  get lcdMobilePane(): LcdMobilePane {
    return this.preview.lcdMobilePane;
  }
  set lcdMobilePane(value: LcdMobilePane) {
    this.preview.lcdMobilePane = value;
  }
  get selectedLcdGroupNo(): string {
    return this.preview.selectedLcdGroupNo;
  }
  set selectedLcdGroupNo(value: string) {
    this.preview.selectedLcdGroupNo = value;
  }
  get selectedSlideIndex(): number {
    return this.preview.selectedSlideIndex;
  }
  set selectedSlideIndex(value: number) {
    this.preview.selectedSlideIndex = value;
  }
  get selectedElementId(): string {
    return this.preview.selectedElementId;
  }
  set selectedElementId(value: string) {
    this.preview.selectedElementId = value;
  }
  get previewDirection(): DirectionId {
    return this.preview.previewDirection;
  }
  set previewDirection(value: DirectionId) {
    this.preview.previewDirection = value;
  }
  get previewPatternId(): string {
    return this.preview.previewPatternId;
  }
  set previewPatternId(value: string) {
    this.preview.previewPatternId = value;
  }
  get previewTripId(): string {
    return this.preview.previewTripId;
  }
  set previewTripId(value: string) {
    this.preview.previewTripId = value;
  }
  get previewActionIdx(): number {
    return this.preview.previewActionIdx;
  }
  set previewActionIdx(value: number) {
    this.preview.previewActionIdx = value;
  }
  get newLayerSlotName(): string {
    return this.preview.newLayerSlotName;
  }
  set newLayerSlotName(value: string) {
    this.preview.newLayerSlotName = value;
  }
  get sortedLcdGroups(): [string, LcdGroup][] {
    return this.preview.sortedLcdGroups;
  }
  get currentLcdGroup(): LcdGroup | undefined {
    return this.preview.currentLcdGroup;
  }
  get currentSlide(): LcdSlide | undefined {
    return this.preview.currentSlide;
  }
  get selectedElement(): LcdElement | null {
    return this.preview.selectedElement;
  }
  get previewPattern(): ServicePattern | null {
    return this.preview.previewPattern;
  }
  get previewTrips(): BusTrip[] {
    return this.preview.previewTrips;
  }
  get previewTrip(): BusTrip | null {
    return this.preview.previewTrip;
  }
  get previewActions(): ActionStep[] {
    return this.preview.previewActions;
  }
  get previewResolvedState(): ResolvedActionState {
    return this.preview.previewResolvedState;
  }
  get previewVariables(): LcdVariableMap {
    return this.preview.previewVariables;
  }

  // --- Derived ---

  /** メディア変換処理中フラグ */
  readonly isConverting: boolean;

  /** 編集対象方向のマスター停留所配列 */
  readonly editingStops: MasterStop[];

  /** 編集対象方向の総便数 */
  readonly editingDirectionTripCount: number;

  /** 編集対象方向の停留所範囲外データ件数サマリー */
  readonly outOfRangeStopData: OutOfRangeStopDataSummary;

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
    this.preview = new EditorPreviewState(deps.getPreset);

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
    this.lcdGroupOptions = $derived(
      buildLcdGroupOptions(this.preview.sortedLcdGroups),
    );
  }

  // --- Lifecycle & Audio Preview ---

  setMuted(muted: boolean): void {
    this.previewAudio.setMuted(muted);
  }

  clampIndices(): void {
    this.preview.clampIndices();
  }

  destroy(): void {
    this.previewAudio.dispose();
  }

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
    const step = this.preview.previewActions[this.preview.previewActionIdx];
    if (!step) return;
    this.previewAudio.playStepAudios(
      this.deps.getPreset(),
      this.deps.getAudioUrls(),
      this.preview.previewResolvedState.masterStopIndex,
      step.playAudioSlots,
      step.playAudioId,
      this.preview.previewDirection,
      step.prependAudioId,
    );
  }

  stopPreviewAudio(): void {
    this.previewAudio.stop();
  }

  // --- Workspace 1: Route, Timetable, Stops & Interrupts ---

  async importTimetableFiles(files: FileList | null): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    this.pendingOptDiaImport = null;
    const outcome = await importTimetableFileIntoPreset(
      this.deps.getPreset(),
      file,
    );
    if (outcome.kind === "pick-route") {
      this.pendingOptDiaImport = {
        fileName: outcome.fileName,
        routes: outcome.routes,
      };
      return;
    }
    if (outcome.kind === "applied") {
      const presetTrips = this.deps.getPreset().trips;
      this.editingDirection = resolvePreferredDirectionForTrips(
        presetTrips,
        this.editingDirection,
      );
      this.preview.previewDirection = resolvePreferredDirectionForTrips(
        presetTrips,
        this.preview.previewDirection,
      );
      this.preview.previewActionIdx = 0;
    }
    this.deps.onNotice?.(outcome.notice);
  }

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
      const presetTrips = this.deps.getPreset().trips;
      this.editingDirection = resolvePreferredDirectionForTrips(
        presetTrips,
        this.editingDirection,
      );
      this.preview.previewDirection = resolvePreferredDirectionForTrips(
        presetTrips,
        this.preview.previewDirection,
      );
      this.preview.previewActionIdx = 0;
    }
    if (outcome.kind !== "pick-route") {
      this.deps.onNotice?.(outcome.notice);
    }
  }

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
    patch: { enabled?: boolean; audioTargetId?: string; lcdGroupNo?: number },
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
    this.deps
      .getPreset()
      .directions[this.editingDirection].preStartSteps?.splice(stepIdx, 1);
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
    if (hashId) step.playAudioId = hashId;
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
    if (hashId) intr.playAudioId = hashId;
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
    this.preview.selectedLcdGroupNo = addLcdGroupToPreset(
      this.deps.getPreset(),
    );
    this.preview.selectedSlideIndex = 0;
    this.preview.selectedElementId = "";
  }
  moveLcdGroup(groupNo: string, delta: -1 | 1): void {
    const remap = PresetService.moveLcdGroup(
      this.deps.getPreset(),
      groupNo,
      delta,
    );
    if (remap && remap[this.preview.selectedLcdGroupNo])
      this.preview.selectedLcdGroupNo = remap[this.preview.selectedLcdGroupNo];
  }
  removeLcdGroup(groupNo: string): void {
    const preset = this.deps.getPreset();
    if (Object.keys(preset.lcdGroups).length <= 1) return;
    PresetService.removeLcdGroup(preset, groupNo);
    this.pruneUnusedImages();
    this.preview.clampIndices();
  }
  addSlide(): void {
    if (!this.preview.currentLcdGroup) return;
    this.preview.currentLcdGroup.slides.push({
      durationSec: 8,
      backgroundColor: this.preview.currentSlide?.backgroundColor ?? "#0b1220",
      elements: [],
    });
    this.preview.selectedSlideIndex =
      this.preview.currentLcdGroup.slides.length - 1;
    this.preview.selectedElementId = "";
  }
  duplicateCurrentSlide(): void {
    if (!this.preview.currentLcdGroup || !this.preview.currentSlide) return;
    this.preview.selectedSlideIndex = duplicateSlideInGroup(
      this.preview.currentLcdGroup,
      this.preview.selectedSlideIndex,
      $state.snapshot(this.preview.currentSlide),
    );
    this.preview.selectedElementId = "";
  }
  removeCurrentSlide(): void {
    if (
      !this.preview.currentLcdGroup ||
      this.preview.currentLcdGroup.slides.length <= 1
    )
      return;
    this.preview.currentLcdGroup.slides.splice(
      this.preview.selectedSlideIndex,
      1,
    );
    this.preview.selectedSlideIndex = Math.max(
      0,
      this.preview.selectedSlideIndex - 1,
    );
    this.preview.selectedElementId = "";
    this.pruneUnusedImages();
  }
  updateCurrentSlideDuration(rawValue: string, commit: boolean = false): void {
    if (this.preview.currentSlide)
      updateSlideDurationValue(this.preview.currentSlide, rawValue, commit);
  }
  addElement(kind: "shape" | "text" | "image"): void {
    if (!this.preview.currentSlide) return;
    const el = createNewLcdElement(kind, this.sortedImageAssets[0]?.[0] ?? "");
    this.preview.currentSlide.elements.push(el);
    this.preview.selectedElementId = el.id;
  }
  duplicateSelectedElement(): void {
    if (!this.preview.currentSlide || !this.preview.selectedElement) return;
    this.preview.selectedElementId = duplicateElementInSlide(
      this.preview.currentSlide,
      $state.snapshot(this.preview.selectedElement),
    );
  }
  moveElementOrder(elementId: string, delta: -1 | 1): void {
    if (this.preview.currentSlide)
      moveElementOrderInSlide(this.preview.currentSlide, elementId, delta);
  }
  removeElement(elementId: string): void {
    if (!this.preview.currentSlide) return;
    this.preview.currentSlide.elements =
      this.preview.currentSlide.elements.filter((e) => e.id !== elementId);
    if (this.preview.selectedElementId === elementId)
      this.preview.selectedElementId = "";
    this.pruneUnusedImages();
  }
  insertVariableIntoSelectedText(token: string): void {
    const el = this.preview.selectedElement;
    if (el && el.type === "text") el.template = `${el.template}${token}`;
  }
  updateElementBounds(
    elementId: string,
    rect: { x: number; y: number; width: number; height: number },
  ): void {
    updateElementBoundsInSlide(this.preview.currentSlide, elementId, rect);
  }
  async replaceSelectedImageElementFile(files: FileList | null): Promise<void> {
    const file = files?.[0];
    const el = this.preview.selectedElement;
    if (!file || !el || el.type !== "image") return;
    const hashId = await this.registerImageFile(file);
    if (!hashId) return;
    applyImageHashToElement(
      this.deps.getPreset(),
      el,
      hashId,
      this.preview.previewDirection,
      this.preview.previewResolvedState.masterStopIndex,
    );
    this.pruneUnusedImages();
  }
  addLayerSlot(): void {
    addLayerSlotToPreset(this.deps.getPreset(), this.preview.newLayerSlotName);
    this.preview.newLayerSlotName = "";
  }
  removeLayerSlot(slotKey: string): void {
    PresetService.removeLayerSlot(this.deps.getPreset(), slotKey);
    this.pruneUnusedImages();
  }
  stepPreviewAction(delta: -1 | 1): void {
    this.preview.stepPreviewAction(delta);
  }

  // --- Workspace 3: Audio Library & Audio Groups ---

  async importAudioFilesBatch(files: FileList | null): Promise<void> {
    if (!files || files.length === 0) return;
    let success = 0;
    for (const file of Array.from(files)) {
      if (await this.registerAudioFile(file)) success += 1;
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
    slot: CommonAudioSlotKey,
    files: FileList | null,
  ): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    const id = await this.registerAudioFile(file);
    if (id) this.setScopedCommonAudio(slot, id);
  }

  removeAudioAsset(hashId: string): void {
    const res = removeUnusedAudioAsset(
      this.deps.getPreset(),
      hashId,
      this.deps.getAudioBlobs(),
      this.deps.getAudioUrls(),
    );
    if (res.notice) this.deps.onNotice?.(res.notice);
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
    if (remap) {
      this.pendingGroupAudioId = remapPendingGroupAudioMap(
        this.pendingGroupAudioId,
        remap,
      );
    }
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
      return await convertAndRegisterMedia(this.deps, file, kind);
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
