import { ArchiveService } from "../core/archive";
import { AudioPlayerService } from "../core/audioPlayer";
import type { OptDiaRouteOption } from "../core/optdiaParser";
import {
  clonePlainObject,
  createDefaultLcdElements,
  createShortId,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
  type OutOfRangeStopDataSummary,
  PresetService,
} from "../core/preset";
import { TimetableService } from "../core/timetable";
import type {
  ActionStep,
  AudioDirectionFilter,
  BusTrip,
  DirectionId,
  LcdElement,
  LcdGroup,
  LcdImageElement,
  LcdShapeElement,
  LcdSlide,
  LcdTextElement,
  LcdVariableMap,
  MasterStop,
  ResolvedActionState,
  RoutePreset,
  ServicePattern,
  StandardPhaseId,
  StopExceptionStep,
} from "../core/types";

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
  readonly imageOptions: { value: string; label: string }[];

  /** レイヤースロットのドロップダウン選択肢 */
  readonly layerSlotOptions: { value: string; label: string }[];

  /** 単体音声のみのドロップダウン選択肢（音声グループ構成用） */
  readonly singleAudioOptions: { value: string; label: string }[];

  /** 音声・音声グループ・無音化のドロップダウン選択肢 */
  readonly audioTargetOptions: { value: string; label: string }[];

  /** LCDグループ選択用のドロップダウン選択肢 */
  readonly lcdGroupOptions: { value: string; label: string }[];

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

    this.imageOptions = $derived([
      { value: "", label: "未設定" },
      ...this.sortedImageAssets.map(([id, asset]) => ({
        value: id,
        label: asset.originalName,
      })),
    ]);

    this.layerSlotOptions = $derived([
      { value: "", label: "未選択" },
      ...Object.entries(this.deps.getPreset().layerSlots).map(
        ([key, slot]) => ({
          value: key,
          label: `${slot.name} (${key})`,
        }),
      ),
    ]);

    this.singleAudioOptions = $derived([
      { value: "", label: "音声を選択" },
      ...this.sortedAudioAssets.map(([id, asset]) => ({
        value: id,
        label: asset.originalName,
      })),
    ]);

    this.audioTargetOptions = $derived([
      { value: "", label: "標準（なし）" },
      { value: "__NONE__", label: "無音" },
      ...this.sortedAudioGroups.map(([no, grp]) => ({
        value: `group:${no}`,
        label: `[#${no}] ${grp.name}`,
      })),
      ...this.sortedAudioAssets.map(([id, asset]) => ({
        value: id,
        label: asset.originalName,
      })),
    ]);

    this.lcdGroupOptions = $derived([
      { value: "", label: "変更なし" },
      ...this.sortedLcdGroups.map(([no, grp]) => ({
        value: no,
        label: `#${no} ${grp.name}`,
      })),
    ]);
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
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const preset = this.deps.getPreset();

      const optdiaProject = TimetableService.inspectOptDiaProject(
        bytes,
        file.name,
      );
      if (optdiaProject) {
        if (optdiaProject.routes.length === 0) {
          this.deps.onNotice?.(
            `ダイヤデータを検出できませんでした (${file.name})`,
          );
          return;
        }
        if (optdiaProject.routes.length > 1) {
          this.pendingOptDiaImport = {
            fileName: file.name,
            routes: optdiaProject.routes,
          };
          return;
        }
        this.applyOptDiaRoute(optdiaProject.routes[0], file.name);
        return;
      }

      const imported = TimetableService.importTimetableBytes(bytes, file.name, {
        targetDirection,
        existingPatterns: $state.snapshot(preset.servicePatterns),
      });

      const stopTotal =
        (imported.stopNamesByDirection.outbound?.length ?? 0) +
        (imported.stopNamesByDirection.inbound?.length ?? 0);
      if (stopTotal === 0 && imported.trips.length === 0) {
        this.deps.onNotice?.(
          `ダイヤデータを検出できませんでした (${file.name})`,
        );
        return;
      }

      PresetService.applyImportedTimetable(preset, imported);
      this.previewActionIdx = 0;

      const formatLabel =
        imported.format === "oudia" ? "OuDia / OuDiaSecond" : "OptDia CSV";
      this.deps.onNotice?.(
        `${formatLabel} を読み込みました（パターン ${preset.servicePatterns.length} 件 / 便 ${imported.trips.length} 本）`,
      );
    } catch (err) {
      console.error("Timetable import failed:", err);
      this.deps.onNotice?.(
        `ダイヤの読み込みに失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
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
    this.applyOptDiaRoute(route, pending.fileName);
  }

  /**
   * OptDia 路線選択をキャンセルする
   */
  cancelOptDiaRouteImport(): void {
    this.pendingOptDiaImport = null;
  }

  private applyOptDiaRoute(route: OptDiaRouteOption, fileName: string): void {
    const preset = this.deps.getPreset();
    const imported = TimetableService.toImportedTimetableFromOptDiaRoute(route);
    const stopTotal =
      (imported.stopNamesByDirection.outbound?.length ?? 0) +
      (imported.stopNamesByDirection.inbound?.length ?? 0);
    if (stopTotal === 0 && imported.trips.length === 0) {
      this.deps.onNotice?.(
        `選択した路線にダイヤデータがありませんでした (${fileName})`,
      );
      return;
    }
    PresetService.applyImportedTimetable(preset, imported);
    this.previewActionIdx = 0;
    this.deps.onNotice?.(
      `OptDia「${route.routeName}」を読み込みました（パターン ${preset.servicePatterns.length} 件 / 便 ${imported.trips.length} 本）`,
    );
  }

  addServicePattern(): void {
    const preset = this.deps.getPreset();
    const name =
      this.newPatternName.trim() ||
      `パターン ${preset.servicePatterns.length + 1}`;
    preset.servicePatterns.push({
      id: createShortId("pat"),
      name,
      autoMatchDays: [],
    });
    this.newPatternName = "";
  }

  togglePatternDay(patternId: string, dayOfWeek: number): void {
    const pattern = this.deps
      .getPreset()
      .servicePatterns.find((p) => p.id === patternId);
    if (!pattern) return;
    if (pattern.autoMatchDays.includes(dayOfWeek)) {
      pattern.autoMatchDays = pattern.autoMatchDays.filter(
        (d) => d !== dayOfWeek,
      );
    } else {
      pattern.autoMatchDays = [...pattern.autoMatchDays, dayOfWeek].sort(
        (a, b) => a - b,
      );
    }
  }

  removeServicePattern(patternId: string): void {
    const preset = this.deps.getPreset();
    if (preset.servicePatterns.length <= 1) return;
    preset.servicePatterns = preset.servicePatterns.filter(
      (p) => p.id !== patternId,
    );
    preset.trips = preset.trips.filter((t) => t.patternId !== patternId);
  }

  toggleStopExpanded(stopId: string): void {
    this.expandedStopIds[stopId] = !this.expandedStopIds[stopId];
  }

  addMasterStop(): void {
    const dir = this.deps.getPreset().directions[this.editingDirection];
    const name =
      this.newStopName.trim() || `新規停留所 ${dir.stops.length + 1}`;
    dir.stops.push({
      id: createShortId(`${this.editingDirection}_stop`),
      name,
    });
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
    if (!stop.override) stop.override = {};
    if (!stop.override.phases) stop.override.phases = {};
    const prev = stop.override.phases[phaseId] ?? {};
    const next = { ...prev, ...patch };
    if (next.enabled === undefined) delete next.enabled;
    if (!next.audioTargetId) delete next.audioTargetId;
    if (next.lcdGroupNo === undefined) delete next.lcdGroupNo;

    if (Object.keys(next).length === 0) {
      delete stop.override.phases[phaseId];
    } else {
      stop.override.phases[phaseId] = next;
    }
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
    this.deps.getPreset().interrupts.push({
      id: createShortId("intr"),
      label: "次止まります (降車ボタン)",
      shortcutKey: "Space",
      lcdGroupNo: undefined,
      playAudioSlots: [],
      playAudioId: undefined,
    });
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
    const preset = this.deps.getPreset();
    const nextNo = PresetService.getNextGroupNumber(preset.lcdGroups);
    preset.lcdGroups[nextNo] = {
      name: `LCDグループ ${nextNo}`,
      loop: true,
      slides: [
        {
          durationSec: 8,
          backgroundColor: "#0b1220",
          elements: createDefaultLcdElements(),
        },
      ],
    };
    this.selectedLcdGroupNo = nextNo;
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
    const copy = clonePlainObject($state.snapshot(this.currentSlide));
    for (const el of copy.elements) {
      el.id = createShortId("el");
    }
    this.currentLcdGroup.slides.splice(this.selectedSlideIndex + 1, 0, copy);
    this.selectedSlideIndex += 1;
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
    const trimmed = rawValue.trim();
    if (!trimmed) {
      if (commit) {
        this.currentSlide.durationSec = PresetService.normalizeSlideDurationSec(
          trimmed,
          this.currentSlide.durationSec || 8,
        );
      }
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      if (commit) {
        this.currentSlide.durationSec =
          PresetService.normalizeSlideDurationSec(parsed);
      }
      return;
    }
    this.currentSlide.durationSec =
      PresetService.normalizeSlideDurationSec(parsed);
  }

  addElement(kind: "shape" | "text" | "image"): void {
    if (!this.currentSlide) return;
    const id = createShortId(kind);
    let el: LcdElement;
    if (kind === "shape") {
      const shape: LcdShapeElement = {
        id,
        name: "長方形",
        type: "shape",
        shapeKind: "rect",
        x: 120,
        y: 160,
        width: 400,
        height: 160,
        opacity: 1,
        visible: true,
        locked: false,
        borderRadius: 12,
        fillColor: "{route_color}",
        strokeColor: "transparent",
        strokeWidth: 0,
      };
      el = shape;
    } else if (kind === "text") {
      const text: LcdTextElement = {
        id,
        name: "テキスト",
        type: "text",
        x: 120,
        y: 260,
        width: 800,
        height: 120,
        opacity: 1,
        visible: true,
        locked: false,
        template: "{stop_name}",
        fontSize: 64,
        fontWeight: 700,
        color: "#ffffff",
        strokeColor: "transparent",
        strokeWidth: 0,
        align: "left",
        verticalAlign: "middle",
        overflow: "shrink",
      };
      el = text;
    } else {
      const img: LcdImageElement = {
        id,
        name: "画像",
        type: "image",
        sourceMode: "static",
        imageId: this.sortedImageAssets[0]?.[0] ?? "",
        layerSlotKey: "",
        slotFixedIndex: null,
        fit: "contain",
        x: 0,
        y: 0,
        width: LCD_VIRTUAL_WIDTH,
        height: LCD_VIRTUAL_HEIGHT,
        opacity: 1,
        visible: true,
        locked: false,
      };
      el = img;
    }
    this.currentSlide.elements.push(el);
    this.selectedElementId = id;
  }

  duplicateSelectedElement(): void {
    if (!this.currentSlide || !this.selectedElement) return;
    const copy = clonePlainObject($state.snapshot(this.selectedElement));
    copy.id = createShortId("el");
    copy.name = `${copy.name} コピー`;
    copy.x = Math.min(LCD_VIRTUAL_WIDTH - 40, copy.x + 24);
    copy.y = Math.min(LCD_VIRTUAL_HEIGHT - 40, copy.y + 24);
    this.currentSlide.elements.push(copy);
    this.selectedElementId = copy.id;
  }

  moveElementOrder(elementId: string, delta: -1 | 1): void {
    if (!this.currentSlide) return;
    const list = this.currentSlide.elements;
    const idx = list.findIndex((e) => e.id === elementId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const temp = list[idx];
    list[idx] = list[target];
    list[target] = temp;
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
    if (el.sourceMode === "static") {
      el.imageId = hashId;
    } else if (el.layerSlotKey) {
      const slot = this.deps.getPreset().layerSlots[el.layerSlotKey];
      if (slot) {
        const idx =
          typeof el.slotFixedIndex === "number"
            ? el.slotFixedIndex
            : this.previewResolvedState.masterStopIndex;
        if (!slot.directionItems) slot.directionItems = {};
        if (!slot.directionItems[this.previewDirection]) {
          slot.directionItems[this.previewDirection] = { ...slot.items };
        }
        slot.directionItems[this.previewDirection]![String(idx)] = hashId;
        if (this.previewDirection === "outbound") {
          slot.items[String(idx)] = hashId;
        }
      }
    }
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

  getScopedCommonAudio(
    slot: "arriveOpenAudioId" | "departCloseAudioId" | "chimeAudioId",
  ): string {
    const common = this.deps.getPreset().commonAudio;
    if (this.commonAudioScope === "common") {
      return common[slot] ?? "";
    }
    return common.byDirection?.[this.commonAudioScope]?.[slot] ?? "";
  }

  setScopedCommonAudio(
    slot: "arriveOpenAudioId" | "departCloseAudioId" | "chimeAudioId",
    value: string,
  ): void {
    const common = this.deps.getPreset().commonAudio;
    if (this.commonAudioScope === "common") {
      common[slot] = value;
      return;
    }
    const dir = this.commonAudioScope;
    if (!common.byDirection) common.byDirection = {};
    if (!common.byDirection[dir]) common.byDirection[dir] = {};
    if (value) {
      common.byDirection[dir]![slot] = value;
    } else {
      delete common.byDirection[dir]![slot];
      if (Object.keys(common.byDirection[dir]!).length === 0) {
        delete common.byDirection[dir];
      }
    }
  }

  getScopedCommonLcd(
    slot:
      | "defaultAnnounceLcdGroupNo"
      | "defaultArriveLcdGroupNo"
      | "defaultDepartLcdGroupNo",
  ): string {
    const common = this.deps.getPreset().commonAudio;
    const num =
      this.commonAudioScope === "common"
        ? common[slot]
        : common.byDirection?.[this.commonAudioScope]?.[slot];
    return num !== undefined ? String(num) : "";
  }

  setScopedCommonLcd(
    slot:
      | "defaultAnnounceLcdGroupNo"
      | "defaultArriveLcdGroupNo"
      | "defaultDepartLcdGroupNo",
    rawValue: string,
  ): void {
    const common = this.deps.getPreset().commonAudio;
    const parsed = rawValue ? Number(rawValue) : undefined;
    if (this.commonAudioScope === "common") {
      common[slot] = parsed;
      return;
    }
    const dir = this.commonAudioScope;
    if (!common.byDirection) common.byDirection = {};
    if (!common.byDirection[dir]) common.byDirection[dir] = {};
    if (parsed !== undefined) {
      common.byDirection[dir]![slot] = parsed;
    } else {
      delete common.byDirection[dir]![slot];
      if (Object.keys(common.byDirection[dir]!).length === 0) {
        delete common.byDirection[dir];
      }
    }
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
    const preset = this.deps.getPreset();
    const asset = preset.audios[hashId];
    if (!asset) return;

    const refs = PresetService.countAudioReferences(preset, hashId);
    if (refs > 0) {
      this.deps.onNotice?.(
        `「${asset.originalName}」は ${refs} 箇所で使用中のため削除できません`,
      );
      return;
    }

    delete preset.audios[hashId];
    const nextBlobs = { ...this.deps.getAudioBlobs() };
    const nextUrls = { ...this.deps.getAudioUrls() };
    if (asset.fileName in nextBlobs) {
      delete nextBlobs[asset.fileName];
      this.deps.setAudioBlobs(nextBlobs);
    }
    if (hashId in nextUrls) {
      URL.revokeObjectURL(nextUrls[hashId]);
      delete nextUrls[hashId];
      this.deps.setAudioUrls(nextUrls);
    }
  }

  addAudioGroup(): void {
    const preset = this.deps.getPreset();
    const nextNo = PresetService.getNextGroupNumber(preset.audioGroups);
    preset.audioGroups[nextNo] = {
      name: `音声グループ ${nextNo}`,
      audioIds: [],
      items: [],
    };
  }

  moveAudioGroup(groupNo: string, delta: -1 | 1): void {
    const remap = PresetService.moveAudioGroup(
      this.deps.getPreset(),
      groupNo,
      delta,
    );
    if (!remap) return;
    const nextPending: Record<string, string> = {};
    for (const [oldNo, selectedId] of Object.entries(
      this.pendingGroupAudioId,
    )) {
      nextPending[remap[oldNo] ?? oldNo] = selectedId;
    }
    this.pendingGroupAudioId = nextPending;
  }

  removeAudioGroup(groupNo: string): void {
    PresetService.removeAudioGroup(this.deps.getPreset(), groupNo);
  }

  appendExistingAudioToGroup(groupNo: string): void {
    const audioId = this.pendingGroupAudioId[groupNo];
    const grp = this.deps.getPreset().audioGroups[groupNo];
    if (!audioId || !grp) return;
    const items = PresetService.getAudioGroupItems(grp);
    PresetService.syncAudioGroupItems(grp, [
      ...items,
      { audioId, direction: "both" },
    ]);
    this.pendingGroupAudioId[groupNo] = "";
  }

  async appendFileAudioToGroup(
    groupNo: string,
    files: FileList | null,
  ): Promise<void> {
    if (!files) return;
    const grp = this.deps.getPreset().audioGroups[groupNo];
    if (!grp) return;
    const items = PresetService.getAudioGroupItems(grp);
    for (const file of Array.from(files)) {
      const hashId = await this.registerAudioFile(file);
      if (hashId) {
        items.push({ audioId: hashId, direction: "both" });
      }
    }
    PresetService.syncAudioGroupItems(grp, items);
  }

  setGroupAudioDirection(
    groupNo: string,
    idx: number,
    direction: AudioDirectionFilter,
  ): void {
    const grp = this.deps.getPreset().audioGroups[groupNo];
    if (!grp) return;
    const items = PresetService.getAudioGroupItems(grp);
    if (idx < 0 || idx >= items.length) return;
    items[idx] = { ...items[idx], direction };
    PresetService.syncAudioGroupItems(grp, items);
  }

  moveGroupAudio(groupNo: string, idx: number, delta: -1 | 1): void {
    const grp = this.deps.getPreset().audioGroups[groupNo];
    if (!grp) return;
    const items = PresetService.getAudioGroupItems(grp);
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    [items[idx], items[target]] = [items[target], items[idx]];
    PresetService.syncAudioGroupItems(grp, items);
  }

  removeGroupAudioAt(groupNo: string, idx: number): void {
    const grp = this.deps.getPreset().audioGroups[groupNo];
    if (!grp) return;
    const items = PresetService.getAudioGroupItems(grp).filter(
      (_, i) => i !== idx,
    );
    PresetService.syncAudioGroupItems(grp, items);
  }

  // --- Shared Asset Management ---

  pruneUnusedImages(): number {
    const preset = this.deps.getPreset();
    const usedIds = PresetService.collectUsedImageIds(preset);
    let removed = 0;
    const nextBlobs = { ...this.deps.getImageBlobs() };
    const nextUrls = { ...this.deps.getImageUrls() };

    for (const [hashId, asset] of Object.entries(preset.images)) {
      if (usedIds.has(hashId)) continue;
      delete preset.images[hashId];
      if (asset.fileName in nextBlobs) delete nextBlobs[asset.fileName];
      if (hashId in nextUrls) {
        URL.revokeObjectURL(nextUrls[hashId]);
        delete nextUrls[hashId];
      }
      removed += 1;
    }

    if (removed > 0) {
      this.deps.setImageBlobs(nextBlobs);
      this.deps.setImageUrls(nextUrls);
    }
    return removed;
  }

  pruneUnusedAudios(notify: boolean = false): number {
    const preset = this.deps.getPreset();
    const usedIds = PresetService.collectUsedAudioIds(preset);
    let removed = 0;
    const nextBlobs = { ...this.deps.getAudioBlobs() };
    const nextUrls = { ...this.deps.getAudioUrls() };

    for (const [hashId, asset] of Object.entries(preset.audios)) {
      if (usedIds.has(hashId)) continue;
      delete preset.audios[hashId];
      if (asset.fileName in nextBlobs) delete nextBlobs[asset.fileName];
      if (hashId in nextUrls) {
        URL.revokeObjectURL(nextUrls[hashId]);
        delete nextUrls[hashId];
      }
      removed += 1;
    }

    if (removed > 0) {
      this.deps.setAudioBlobs(nextBlobs);
      this.deps.setAudioUrls(nextUrls);
    }
    if (notify) {
      this.deps.onNotice?.(
        removed > 0
          ? `未使用の音声 ${removed} 件を整理しました`
          : "未使用の音声はありませんでした",
      );
    }
    return removed;
  }

  async registerImageFile(file: File): Promise<string | null> {
    this.convertingCount++;
    try {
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
    } catch (err) {
      console.error("Image conversion failed:", err);
      this.deps.onNotice?.(
        `画像の変換に失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    } finally {
      this.convertingCount = Math.max(0, this.convertingCount - 1);
    }
  }

  async registerAudioFile(file: File): Promise<string | null> {
    this.convertingCount++;
    try {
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
      console.error("Audio conversion failed:", err);
      this.deps.onNotice?.(
        `音声の変換に失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    } finally {
      this.convertingCount = Math.max(0, this.convertingCount - 1);
    }
  }

  handleFileDrop(
    e: DragEvent,
    handler: (files: FileList | null) => void,
  ): void {
    e.preventDefault();
    handler(e.dataTransfer?.files ?? null);
  }
}
