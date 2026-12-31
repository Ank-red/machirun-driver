/** 3 ワークスペース構成エディタの状態管理・アセット変換・Canvas 編集・プレビュー検証 */
import { ArchiveService } from "../core/archive.ts";
import { AudioPlayerService } from "../core/audioPlayer.ts";
import {
  addEditorAudioGroup,
  appendExistingEditorAudioToGroup,
  appendFileEditorAudioToGroup,
  assignEditorCommonAudioFile,
  getEditorScopedCommonAudio,
  getEditorScopedCommonLcd,
  hasEditorDirectionalCommonOverride,
  importEditorAudioFilesBatch,
  moveEditorAudioGroup,
  moveEditorGroupAudio,
  pruneEditorUnusedAudios,
  pruneEditorUnusedImages,
  removeEditorAudioAsset,
  removeEditorAudioGroup,
  removeEditorGroupAudioAt,
  setEditorGroupAudioDirection,
  setEditorScopedCommonAudio,
  setEditorScopedCommonLcd,
} from "../core/editorAudioActions.ts";
import {
  applyImageHashToElement,
  buildAudioTargetOptions,
  buildImageOptions,
  buildLayerSlotOptions,
  buildLcdGroupOptions,
  buildSingleAudioOptions,
} from "../core/editorAudioCatalog.ts";
import type { SelectOption } from "../core/editorAudioCatalog.ts";
import {
  addLcdGroupToPreset,
  duplicateElementInSlide,
  duplicateSlideInGroup,
  importLcdFromArchiveBytes,
  moveElementOrderInSlide,
  updateSlideDurationValue,
} from "../core/editorLcdStudio.ts";
import {
  applyStopPhaseOverride,
  createNewLcdElement,
} from "../core/editorPresetModel.ts";
import type {
  CommonAudioSlotKey,
  CommonLcdSlotKey,
} from "../core/editorPresetModel.ts";
import {
  addInterruptToPreset,
  addMasterStopToPreset,
  addServicePatternToPreset,
  applyOptDiaRouteIntoPreset,
  importTimetableFileIntoPreset,
  removeServicePatternFromPreset,
  resolvePreferredDirectionForTrips,
  resolveSingleRegisteredDirection,
  togglePatternDayInPreset,
} from "../core/editorRouteModel.ts";
import {
  addLayerSlotToPreset,
  convertAndRegisterMedia,
  EDITOR_SHORTCUT_KEY_OPTIONS,
  updateElementBoundsInSlide,
} from "../core/editorSlideBounds.ts";
import type { MediaRegisterDeps } from "../core/editorSlideBounds.ts";
import {
  computeAlignedElementBounds,
  normalizeLcdMarginValue,
} from "../core/lcdLayoutAssist.ts";
import type {
  LcdAlignMargins,
  LcdElementAlignAction,
} from "../core/lcdLayoutAssist.ts";
import type { OptDiaRouteOption } from "../core/optdiaParser.ts";
import { createShortId, PresetService } from "../core/preset.ts";
import type { OutOfRangeStopDataSummary } from "../core/preset.ts";
import { DEFAULT_SLIDE_BACKGROUND_COLOR } from "../core/presetDefaults.ts";
import type {
  ActionStep,
  AssetCredit,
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
import { ensureCreditTextElementOnSlide } from "../core/voicevoxSynthesis.ts";
import { EditorFareStageState } from "./editorFareStageState.svelte.ts";
import { EditorPreviewState } from "./editorPreviewState.svelte.ts";
import { EditorVoicevoxState } from "./editorVoicevoxState.svelte.ts";

/** エディタの 3 ワークスペース種別 */
export type EditorWorkspaceTab = "route" | "lcd" | "audio";

/** EditorState 初期化時に親コンポーネントから受け取るリアクティブ依存 */
export type EditorDeps = MediaRegisterDeps;

/**
 * 3 ワークスペース構成エディタ（運行・ダイヤ / LCD Studio / 音声）の 状態管理・アセット変換・Canvas
 * 編集・プレビュー検証を一元管理するクラス
 */
export class EditorState {
  /** エディタ試聴用の音声プレイヤー */
  private readonly previewAudio = new AudioPlayerService();

  /** 停留所フェーズ上書き適用ハンドラ */
  private readonly phaseOverrideApplier = applyStopPhaseOverride;

  /** 追加業務放送ステップの既定ラベル */
  private readonly defaultAfterStepLabel = "業務放送・特別案内";

  /** 単一要素削除件数 */
  private readonly singleItemDeleteCount = 1;

  /** 親から受け取るリアクティブ依存 */
  readonly deps: EditorDeps;

  /** LCD Studio 選択・プレビュー検証バー状態スライス */
  readonly preview: EditorPreviewState;

  /** VOICEVOX 連携・クレジット合成状態スライス */
  readonly voicevox: EditorVoicevoxState;

  /** 運賃表ステージ画像自動生成・停留所ステージ移行管理スライス */
  readonly fareStage: EditorFareStageState;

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

  /** 片方向のみ登録された路線で反対方向の編集欄を一時解放しているか */
  oppositeDirectionUnlocked = $state(false);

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

  /** 片方向のみ登録されている路線の当該方向 ID（往復または空プリセット時は `null`） */
  readonly singleRegisteredDirection: DirectionId | null;

  /** 片方向のみ登録されている路線かどうか */
  readonly isSingleDirectionRoute: boolean;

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
    { fileName: string; originalName: string; credit?: AssetCredit },
  ][];

  /** 自然順ソートされた画像アセット一覧 */
  readonly sortedImageAssets: [
    string,
    { fileName: string; originalName: string },
  ][];

  constructor(deps: EditorDeps) {
    this.deps = deps;
    this.preview = new EditorPreviewState(deps.getPreset);
    this.voicevox = new EditorVoicevoxState(deps, this.previewAudio);
    this.fareStage = new EditorFareStageState({
      media: deps,
      getCurrentSlide: () => this.preview.currentSlide,
      onSelectElement: (id) => {
        this.preview.selectedElementId = id;
      },
      onPruneImages: () => this.pruneUnusedImages(),
      onIncrementConverting: (delta) => {
        this.convertingCount = Math.max(0, this.convertingCount + delta);
      },
    });

    this.isConverting = $derived(this.convertingCount > 0);
    this.singleRegisteredDirection = $derived(
      resolveSingleRegisteredDirection(this.deps.getPreset()),
    );
    this.isSingleDirectionRoute = $derived(
      this.singleRegisteredDirection !== null &&
        !this.oppositeDirectionUnlocked,
    );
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

  clampIndices(): void {
    const singleDir = this.singleRegisteredDirection;
    if (singleDir === null) {
      this.oppositeDirectionUnlocked = false;
    } else if (!this.oppositeDirectionUnlocked) {
      if (this.editingDirection !== singleDir) {
        this.editingDirection = singleDir;
      }
      if (this.preview.previewDirection !== singleDir) {
        this.preview.previewDirection = singleDir;
      }
      if (
        this.commonAudioScope !== "common" &&
        this.commonAudioScope !== singleDir &&
        !this.hasDirectionalCommonOverride(this.commonAudioScope)
      ) {
        this.commonAudioScope = "common";
      }
      if (
        this.voicevox.batchDirection !== "both" &&
        this.voicevox.batchDirection !== singleDir
      ) {
        this.voicevox.batchDirection = singleDir;
      }
    }
    this.fareStage.clampState(
      this.oppositeDirectionUnlocked ? null : singleDir,
    );
    this.preview.clampIndices();
  }

  /** 編集対象の方向を切り替える（反対方向が空のまま元の方向へ戻した場合は一時解放を閉じる） */
  selectEditingDirection(direction: DirectionId): void {
    this.editingDirection = direction;
    if (this.singleRegisteredDirection === direction) {
      this.oppositeDirectionUnlocked = false;
    }
  }

  /** 片方向のみ登録された路線で、反対方向の停留所登録欄を解放して切り替える */
  unlockOppositeDirection(): void {
    const singleDir = this.singleRegisteredDirection;
    if (!singleDir) return;
    this.oppositeDirectionUnlocked = true;
    this.editingDirection = singleDir === "outbound" ? "inbound" : "outbound";
  }

  destroy(): void {
    this.previewAudio.dispose();
    this.voicevox.dispose();
  }

  playTargetAudio(targetId?: string, direction?: DirectionId): void {
    if (!targetId || targetId === "__NONE__") {
      this.previewAudio.stop();
      return;
    }
    this.previewAudio.playStepAudios({
      preset: this.deps.getPreset(),
      audioUrls: this.deps.getAudioUrls(),
      stopIndex: 0,
      playAudioSlots: [],
      directAudioId: targetId,
      direction,
    });
  }

  playPreviewActionAudio(): void {
    const step = this.preview.previewActions[this.preview.previewActionIdx];
    if (!step) return;
    this.previewAudio.playStepAudios({
      preset: this.deps.getPreset(),
      audioUrls: this.deps.getAudioUrls(),
      stopIndex: this.preview.previewResolvedState.masterStopIndex,
      playAudioSlots: step.playAudioSlots,
      directAudioId: step.playAudioId,
      direction: this.preview.previewDirection,
      prependAudioId: step.prependAudioId,
    });
  }

  stopPreviewAudio(): void {
    this.previewAudio.stop();
  }

  // --- Workspace 1: Route, Timetable, Stops & Interrupts ---

  async importTimetableFiles(files: ArrayLike<File> | null): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    this.pendingOptDiaImport = null;
    const targetPreset = this.deps.getPreset();
    const outcome = await importTimetableFileIntoPreset(targetPreset, file);
    if (this.deps.isDisposed?.()) return;
    if (outcome.kind === "pick-route") {
      this.pendingOptDiaImport = {
        fileName: outcome.fileName,
        routes: outcome.routes,
      };
      return;
    }
    if (outcome.kind === "applied") {
      this.oppositeDirectionUnlocked = false;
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
      this.oppositeDirectionUnlocked = false;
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
    this.phaseOverrideApplier(stop, phaseId, patch);
  }

  addStopAfterStep(stop: MasterStop): void {
    if (!stop.override) stop.override = {};
    if (!stop.override.afterSteps) stop.override.afterSteps = [];
    stop.override.afterSteps.push({
      id: createShortId("ex"),
      label: this.defaultAfterStepLabel,
    });
  }

  removeStopAfterStep(stop: MasterStop, stepIdx: number): void {
    stop.override?.afterSteps?.splice(stepIdx, this.singleItemDeleteCount);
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
    files: ArrayLike<File> | null,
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
    files: ArrayLike<File> | null,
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
    const removed = this.deps.getPreset().interrupts[idx];
    this.deps.getPreset().interrupts.splice(idx, 1);
    if (
      removed &&
      this.voicevox.manualAssignTarget === `interrupt:${removed.id}`
    ) {
      this.voicevox.manualAssignTarget = "library";
    }
  }

  async replaceInterruptAudio(
    idx: number,
    files: ArrayLike<File> | null,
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

  /** 他の `.mchrn` バイト列から LCD 構成のみを取り込んで反映する */
  importLcdFromMchrnBytes(bytes: Uint8Array, sourceFileName?: string): boolean {
    try {
      const res = importLcdFromArchiveBytes({
        targetPreset: this.deps.getPreset(),
        targetImageBlobs: this.deps.getImageBlobs(),
        targetImageUrls: this.deps.getImageUrls(),
        sourceBytes: bytes,
      });
      this.deps.setImageBlobs(res.nextImageBlobs);
      this.deps.setImageUrls(res.nextImageUrls);
      const firstGroupNo =
        PresetService.getSortedGroupEntries(
          this.deps.getPreset().lcdGroups,
        )[0]?.[0] ?? "1";
      this.preview.selectedLcdGroupNo = firstGroupNo;
      this.preview.selectedSlideIndex = 0;
      this.preview.selectedElementId = "";
      this.clampIndices();
      const label =
        res.sourcePresetName || sourceFileName || "選択したファイル";
      this.deps.onNotice?.(
        `「${label}」から LCD デザインを取り込みました（${res.importedGroupCount} グループ / ${res.importedSlideCount} スライド）`,
      );
      return true;
    } catch (err) {
      this.deps.onNotice?.(
        `LCD デザインの取り込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }

  /** ネイティブファイル選択ダイアログから他の `.mchrn` の LCD 構成のみを取り込む */
  async importLcdFromNativeDialog(): Promise<void> {
    this.convertingCount++;
    try {
      const files = await ArchiveService.openFilesNative();
      if (this.deps.isDisposed?.()) return;
      const picked = files[0];
      if (!picked) return;
      const bytes =
        picked.data instanceof Uint8Array
          ? picked.data
          : new Uint8Array(picked.data);
      this.importLcdFromMchrnBytes(bytes, picked.fileName);
    } catch (err) {
      if (this.deps.isDisposed?.()) return;
      this.deps.onNotice?.(
        `ファイルの読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.convertingCount = Math.max(0, this.convertingCount - 1);
    }
  }

  /** ブラウザのファイル入力から他の `.mchrn` の LCD 構成のみを取り込む */
  async importLcdFromBrowserFiles(
    files: ArrayLike<File> | null,
  ): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    this.convertingCount++;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (this.deps.isDisposed?.()) return;
      this.importLcdFromMchrnBytes(bytes, file.name);
    } catch (err) {
      if (this.deps.isDisposed?.()) return;
      this.deps.onNotice?.(
        `ファイルの読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.convertingCount = Math.max(0, this.convertingCount - 1);
    }
  }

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
    const remappedGroup = remap?.[this.preview.selectedLcdGroupNo];
    if (remappedGroup !== undefined) {
      this.preview.selectedLcdGroupNo = remappedGroup;
    }
  }
  removeLcdGroup(groupNo: string): void {
    const preset = this.deps.getPreset();
    if (Object.keys(preset.lcdGroups).length <= 1) return;
    PresetService.removeLcdGroup(preset, groupNo);
    this.pruneUnusedImages();
    this.fareStage.clampState(this.singleRegisteredDirection);
    this.preview.clampIndices();
  }
  addSlide(): void {
    if (!this.preview.currentLcdGroup) return;
    this.preview.currentLcdGroup.slides.push({
      durationSec: 8,
      backgroundColor:
        this.preview.currentSlide?.backgroundColor ??
        DEFAULT_SLIDE_BACKGROUND_COLOR,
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
  /** 選択中スライドへ `{credit}` 表示要素を配置（配置済みなら選択）する */
  addCreditTextElement(): void {
    if (!this.preview.currentSlide) return;
    this.preview.selectedElementId = ensureCreditTextElementOnSlide(
      this.preview.currentSlide,
    );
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
  /** 選択中要素を画面端マージン基準で整列・フィット配置する */
  alignSelectedElement(action: LcdElementAlignAction): void {
    const el = this.preview.selectedElement;
    if (!el || el.locked) return;
    const aligned = computeAlignedElementBounds(
      { x: el.x, y: el.y, width: el.width, height: el.height },
      action,
      this.preview.layoutPrefs.margins,
      { isLine: el.type === "shape" && el.shapeKind === "line" },
    );
    this.updateElementBounds(el.id, aligned);
  }
  /** LCD キャンバスのスナップ有効／無効を切り替える */
  toggleLcdSnapEnabled(): void {
    this.preview.layoutPrefs.snapEnabled =
      !this.preview.layoutPrefs.snapEnabled;
    this.preview.saveLayoutPrefs();
  }
  /** LCD キャンバスのマージンガイド枠常時表示を切り替える */
  toggleLcdMarginGuide(): void {
    this.preview.layoutPrefs.showMarginGuide =
      !this.preview.layoutPrefs.showMarginGuide;
    this.preview.saveLayoutPrefs();
  }
  /** 上下左右マージンの 4 辺連動／個別編集を切り替える */
  toggleLcdUniformMargin(): void {
    const prefs = this.preview.layoutPrefs;
    prefs.uniformMargin = !prefs.uniformMargin;
    if (prefs.uniformMargin) {
      const v = normalizeLcdMarginValue(prefs.margins.left, 48);
      prefs.margins = { top: v, right: v, bottom: v, left: v };
    }
    this.preview.saveLayoutPrefs();
  }
  /** 画面端マージン（4辺一括または個別辺）を更新して保存する */
  setLcdMargin(side: "all" | keyof LcdAlignMargins, rawValue: number): void {
    const val = normalizeLcdMarginValue(rawValue, 0);
    const prefs = this.preview.layoutPrefs;
    if (side === "all" || prefs.uniformMargin) {
      prefs.margins = { top: val, right: val, bottom: val, left: val };
    } else {
      prefs.margins = { ...prefs.margins, [side]: val };
    }
    this.preview.saveLayoutPrefs();
  }
  async replaceSelectedImageElementFile(
    files: ArrayLike<File> | null,
  ): Promise<void> {
    const file = files?.[0];
    const el = this.preview.selectedElement;
    if (!file || !el || el.type !== "image") return;
    const hashId = await this.registerImageFile(file);
    if (!hashId) return;
    applyImageHashToElement({
      preset: this.deps.getPreset(),
      el,
      hashId,
      previewDirection: this.preview.previewDirection,
      previewMasterStopIndex: this.preview.previewResolvedState.masterStopIndex,
    });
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

  importAudioFilesBatch(files: ArrayLike<File> | null): Promise<void> {
    return importEditorAudioFilesBatch(this, files);
  }
  getScopedCommonAudio(slot: CommonAudioSlotKey): string {
    return getEditorScopedCommonAudio(this, slot);
  }
  setScopedCommonAudio(slot: CommonAudioSlotKey, value: string): void {
    setEditorScopedCommonAudio(this, slot, value);
  }
  getScopedCommonLcd(slot: CommonLcdSlotKey): string {
    return getEditorScopedCommonLcd(this, slot);
  }
  setScopedCommonLcd(slot: CommonLcdSlotKey, rawValue: string): void {
    setEditorScopedCommonLcd(this, slot, rawValue);
  }
  hasDirectionalCommonOverride(dir: DirectionId): boolean {
    return hasEditorDirectionalCommonOverride(this, dir);
  }
  assignCommonAudioFile(
    slot: CommonAudioSlotKey,
    files: ArrayLike<File> | null,
  ): Promise<void> {
    return assignEditorCommonAudioFile(this, slot, files);
  }
  removeAudioAsset(hashId: string): void {
    this.previewAudio.stop();
    removeEditorAudioAsset(this, hashId);
  }
  addAudioGroup(): void {
    addEditorAudioGroup(this);
  }
  moveAudioGroup(groupNo: string, delta: -1 | 1): void {
    moveEditorAudioGroup(this, groupNo, delta);
  }
  removeAudioGroup(groupNo: string): void {
    removeEditorAudioGroup(this, groupNo);
  }
  appendExistingAudioToGroup(groupNo: string): void {
    appendExistingEditorAudioToGroup(this, groupNo);
  }
  appendFileAudioToGroup(
    groupNo: string,
    files: ArrayLike<File> | null,
  ): Promise<void> {
    return appendFileEditorAudioToGroup(this, groupNo, files);
  }
  setGroupAudioDirection(
    groupNo: string,
    idx: number,
    direction: AudioDirectionFilter,
  ): void {
    setEditorGroupAudioDirection(this, groupNo, idx, direction);
  }
  moveGroupAudio(groupNo: string, idx: number, delta: -1 | 1): void {
    moveEditorGroupAudio(this, groupNo, idx, delta);
  }
  removeGroupAudioAt(groupNo: string, idx: number): void {
    removeEditorGroupAudioAt(this, groupNo, idx);
  }

  // --- Shared Asset Management ---

  pruneUnusedImages(): number {
    return pruneEditorUnusedImages(this);
  }
  pruneUnusedAudios(notify: boolean = false): number {
    return pruneEditorUnusedAudios(this, notify);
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
    handler: (files: ArrayLike<File> | null) => void,
  ): void {
    e.preventDefault();
    if (this.convertingCount < 0) return;
    handler(e.dataTransfer?.files ?? null);
  }
}
