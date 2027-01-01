import type { PositionSnapshot, WorldBounds3D } from "@ankred/toolkit-machirun";
import type { AvailableUpdateCandidate, UpdateProgressPayload } from "aquarim";
import { ToastState } from "aquarim/svelte";
/** 車載器アプリケーション全体の状態管理・運行ロジック・Canvas LCD フレーム同期・Tauri 連携 */
import { ArchiveService } from "../core/archive.ts";
import type { ConfirmDialogRequest } from "../core/archive.ts";
import { AudioPlayerService } from "../core/audioPlayer.ts";
import {
  applyDriverStepAt,
  cycleDriverPreset,
  playDriverStepAudio,
  skipDriverToNextStop,
  stopDriverBroadcastAudio,
  triggerDriverInterruptByKey,
  triggerDriverPrimaryNext,
} from "../core/driverPlaybackActions.ts";
import {
  changeDriverPreset,
  changeDriverView,
  clampDriverLcdSlideIndex,
  clampDriverOperationState,
  createNewDriverPreset,
  openDriverBrowserFiles,
  openDriverNativeFiles,
  registerDriverRawFiles,
  reloadDriverApp,
  resetDriverOperationState,
  restoreDriverRecentPresets,
  saveDriverActivePreset,
  trashDriverActivePreset,
} from "../core/driverPresetActions.ts";
import {
  createEmptyRouteGuideSnapshot,
  DriverRouteGuide,
  extractDirectionRouteAnchors,
} from "../core/driverRouteGuide.ts";
import type { DriverRouteGuideSnapshot } from "../core/driverRouteGuide.ts";
import {
  applyDriverOscConfig,
  buildDriverVrPanelStateFromHost,
  continueDriverToNextTrip,
  GLOBAL_KEYS_STORAGE_KEY,
  mountDriverRuntime,
  resetDriverOscConfig,
  selectDriverOscBindMode,
  selectDriverServicePattern,
  syncDriverGlobalKeysToRust,
  syncDriverRouteGuide,
  toggleDriverOscEnabled,
} from "../core/driverRuntimeActions.ts";
import { resolvePreviousStopTransition } from "../core/driverStepEngine.ts";
import {
  buildDirectionOptions,
  buildPatternOptions,
  buildPresetOptions,
  buildTripOptions,
  computeBusinessDateKey,
  formatClockHHMM,
  formatNextContinuousTripLabels,
} from "../core/driverViewModels.ts";
import {
  computeLcdRenderStateKey,
  LcdImageCache,
  OffscreenLcdRasterizer,
} from "../core/lcdRenderer.ts";
import { LcdSyncService } from "../core/lcdSync.ts";
import {
  createStoppedOscPoseStatus,
  DriverLocalPoseService,
} from "../core/oscPose.ts";
import type {
  OscBindMode,
  OscConnectionConfigInput,
  OscPoseStatus,
} from "../core/oscPose.ts";
import { readStorageBoolean, writeStorageBoolean } from "../core/platform.ts";
import { PresetService } from "../core/preset.ts";
import { TimetableService } from "../core/timetable.ts";
import type {
  DirectionId,
  DriverVrPanelState,
  LayerOperationValue,
  LoadedPresetItem,
} from "../core/types.ts";
import type {
  MicInjectDeviceOption,
  MicInjectSettings,
  MicInjectStatus,
  StreamSettings,
  StreamStatus,
} from "../core/typesRuntime.ts";
import { DriverBroadcastState } from "./driverBroadcastState.svelte.ts";
import { DriverUpdateState } from "./driverUpdateState.svelte.ts";

/** 車載器アプリの表示ビュー種別 */
export type DriverViewMode = "driver" | "editor";

/** LocalStorage からグローバルキー監視の初期設定を読み込む（未設定時は ON） */
function loadGlobalKeysEnabled(): boolean {
  return readStorageBoolean(GLOBAL_KEYS_STORAGE_KEY, true);
}

/** 指定プリセットに未保存の変更があるか判定する */
function isPresetItemDirty(item: LoadedPresetItem): boolean {
  return (
    ArchiveService.createSnapshot(item.preset, item.timetableCsv) !==
    item.savedSnapshot
  );
}

/** 車載器アプリケーション全体の状態管理・運行ロジック・Canvas LCD フレーム同期・Tauri 連携を担うクラス */
export class DriverState {
  readonly driverAudioPlayer = new AudioPlayerService();
  private readonly lcdImageCache = new LcdImageCache(() => {
    this.lcdImageCacheRev = this.lcdImageCache.getRevision();
  });
  private readonly offscreenRasterizer = new OffscreenLcdRasterizer();
  readonly localPose = new DriverLocalPoseService({
    onStatusChange: (status) => {
      const prevMode = this.oscPoseStatus.mode;
      this.oscPoseStatus = status;
      this.oscBindMode = status.bindMode;
      this.oscHost = status.host;
      this.oscPosePort = status.port;
      this.localPoseError = status.error ?? "";
      if (
        status.mode === "conflict" &&
        status.error &&
        prevMode !== "conflict"
      ) {
        this.showNotice(`OSC ポート競合: ${status.error}`, "error");
      }
    },
    onError: (err) => {
      this.localPoseError = err instanceof Error ? err.message : String(err);
    },
  });
  readonly routeGuide = new DriverRouteGuide();
  onTelemetryValidBounds?: ((bounds: WorldBounds3D | null) => void) | null;
  isReloading = false;

  /** Top Layer トースト通知キュー */
  readonly toasts = new ToastState();

  /** アプリ内統一確認モーダル `<Dialog>` の開閉状態・表示要求 */
  confirmDialogOpen = $state<boolean>(false);
  confirmDialogRequest = $state<ConfirmDialogRequest | null>(null);
  private confirmDialogResolver: ((confirmed: boolean) => void) | null = null;

  /** 自動アップデート状態スライス */
  readonly update = new DriverUpdateState({
    hasAnyDirtyPreset: () => this.hasAnyDirtyPreset,
    onNotice: (msg) => this.showNotice(msg),
  });

  /** RTMP 配信・マイク割り込み放送状態スライス */
  readonly broadcast = new DriverBroadcastState({
    getAudioBlobs: () => this.audioBlobs,
    syncLcdFrameForce: () => this.syncLcdFrame(true),
    onNotice: (msg) => this.showNotice(msg),
  });

  // --- View & Operation State ---

  currentView = $state<DriverViewMode>("driver");
  loadedPresets = $state<LoadedPresetItem[]>([]);
  activePresetId = $state<string>("");
  isLoadingPresets = $state<boolean>(false);
  isSavingPreset = false;
  patternSelectionMode = $state<"auto" | "manual">("auto");
  manualPatternId = $state<string>("");
  selectedDirection = $state<DirectionId>("outbound");
  selectedTripIdx = $state<number>(0);
  currentStopIdx = $state<number>(0);
  currentMasterStopIdx = $state<number>(0);
  currentActionIdx = $state<number>(-1);
  currentPlayingAudioFiles = $state<string[]>([]);
  audioNonce = $state<number>(0);
  activeLcdGroupNo = $state<string>("1");
  activeLcdSlideIdx = $state<number>(0);
  activeLayerIndices = $state<Record<string, LayerOperationValue>>({
    stop: 0,
    fare: 0,
  });
  lcdImageCacheRev = $state<number>(1);
  now = $state<Date>(new Date());
  globalKeysEnabled = $state<boolean>(loadGlobalKeysEnabled());
  currentPose = $state<PositionSnapshot | null>(null);
  oscEnabled = $state<boolean>(DriverLocalPoseService.loadEnabled());
  oscBindMode = $state<OscBindMode>(DriverLocalPoseService.loadBindMode());
  oscHost = $state<string>(DriverLocalPoseService.loadHost());
  oscPosePort = $state<number>(DriverLocalPoseService.loadPort());
  oscPoseStatus = $state<OscPoseStatus>(
    createStoppedOscPoseStatus({
      bindMode: DriverLocalPoseService.loadBindMode(),
      host: DriverLocalPoseService.loadHost(),
      port: DriverLocalPoseService.loadPort(),
    }),
  );
  isApplyingOscPort = $state<boolean>(false);
  localPoseError = $state<string>("");
  routeGuideSnapshot = $state<DriverRouteGuideSnapshot>(
    createEmptyRouteGuideSnapshot(),
  );

  // --- Forwarded Slice State (API 互換) ---

  get availableUpdate(): AvailableUpdateCandidate | null {
    return this.update.availableUpdate;
  }
  set availableUpdate(v: AvailableUpdateCandidate | null) {
    this.update.availableUpdate = v;
  }
  get availableMajorUpdate(): AvailableUpdateCandidate | null {
    return this.update.availableMajorUpdate;
  }
  set availableMajorUpdate(v: AvailableUpdateCandidate | null) {
    this.update.availableMajorUpdate = v;
  }
  get isUpdating(): boolean {
    return this.update.isUpdating;
  }
  set isUpdating(v: boolean) {
    this.update.isUpdating = v;
  }
  get updateProgress(): number {
    return this.update.updateProgress;
  }
  set updateProgress(v: number) {
    this.update.updateProgress = v;
  }
  get updateProgressEvent(): UpdateProgressPayload | null {
    return this.update.updateProgressEvent;
  }
  set updateProgressEvent(v: UpdateProgressPayload | null) {
    this.update.updateProgressEvent = v;
  }
  get streamSettings(): StreamSettings {
    return this.broadcast.streamSettings;
  }
  set streamSettings(v: StreamSettings) {
    this.broadcast.streamSettings = v;
  }
  get streamStatus(): StreamStatus {
    return this.broadcast.streamStatus;
  }
  set streamStatus(v: StreamStatus) {
    this.broadcast.streamStatus = v;
  }
  get isTogglingStream(): boolean {
    return this.broadcast.isTogglingStream;
  }
  get micInjectSettings(): MicInjectSettings {
    return this.broadcast.micInjectSettings;
  }
  set micInjectSettings(v: MicInjectSettings) {
    this.broadcast.micInjectSettings = v;
  }
  get micInjectStatus(): MicInjectStatus {
    return this.broadcast.micInjectStatus;
  }
  get micInjectTargets(): MicInjectDeviceOption[] {
    return this.broadcast.micInjectTargets;
  }
  get isTogglingMicInject(): boolean {
    return this.broadcast.isTogglingMicInject;
  }
  get isRefreshingMicInject(): boolean {
    return this.broadcast.isRefreshingMicInject;
  }

  // --- Derived ---

  readonly activeItem = $derived(
    this.loadedPresets.find((p) => p.id === this.activePresetId) ??
      this.loadedPresets[0] ??
      null,
  );
  readonly preset = $derived(
    this.activeItem?.preset ?? PresetService.createDefault(),
  );
  readonly imageUrls = $derived(this.activeItem?.imageUrls ?? {});
  readonly audioBlobs = $derived(this.activeItem?.audioBlobs ?? {});
  readonly audioUrls = $derived(this.activeItem?.audioUrls ?? {});
  private readonly businessDateKey = $derived(computeBusinessDateKey(this.now));
  readonly autoPatternId = $derived.by(() => {
    const [y = 2026, m = 1, d = 1] = this.businessDateKey
      .split("-")
      .map(Number);
    return TimetableService.resolveAutoServicePatternId(
      this.preset.servicePatterns,
      new Date(y, m, d, 12, 0, 0),
    );
  });
  readonly activePatternId = $derived(
    this.patternSelectionMode === "manual" &&
      this.preset.servicePatterns.some((p) => p.id === this.manualPatternId)
      ? this.manualPatternId
      : this.autoPatternId,
  );
  readonly activePattern = $derived(
    this.preset.servicePatterns.find((p) => p.id === this.activePatternId) ??
      this.preset.servicePatterns[0] ??
      null,
  );
  readonly patternSelectValue = $derived(
    this.patternSelectionMode === "auto" ? "__AUTO__" : this.activePatternId,
  );
  readonly patternOptions = $derived(
    buildPatternOptions(this.preset.servicePatterns, this.autoPatternId),
  );
  readonly directionOptions = $derived(
    buildDirectionOptions(this.preset, this.activePatternId),
  );
  readonly masterStops = $derived(
    this.preset.directions[this.selectedDirection]?.stops ?? [],
  );
  readonly activeTrips = $derived(
    this.preset.trips.filter(
      (t) =>
        t.patternId === this.activePatternId &&
        t.direction === this.selectedDirection,
    ),
  );
  readonly currentTrip = $derived(
    this.activeTrips[this.selectedTripIdx] ?? null,
  );
  readonly currentStop = $derived(
    this.currentTrip?.stops[this.currentStopIdx] ?? null,
  );
  readonly effectiveActions = $derived(
    PresetService.buildEffectiveActions(
      this.preset,
      this.selectedDirection,
      this.currentTrip ? this.currentTrip.stops : [],
    ),
  );
  readonly hasPresetActions = $derived(this.effectiveActions.length > 0);
  readonly isAtTerminalComplete = $derived(
    this.currentTrip !== null &&
      this.hasPresetActions &&
      this.currentActionIdx >= this.effectiveActions.length - 1,
  );
  readonly nextContinuousTrip = $derived(
    this.isAtTerminalComplete && this.currentTrip
      ? TimetableService.findNextContinuousTrip(
          this.preset.trips,
          this.currentTrip,
        )
      : null,
  );
  readonly nextContinuousTripLabel = $derived(
    formatNextContinuousTripLabels(this.preset, this.nextContinuousTrip)
      .fullLabel,
  );
  readonly nextContinuousTripShortLabel = $derived(
    formatNextContinuousTripLabels(this.preset, this.nextContinuousTrip)
      .shortLabel,
  );
  readonly controlState = $derived(
    PresetService.resolveDriverControlState({
      preset: this.preset,
      effectiveActions: this.effectiveActions,
      tripStops: this.currentTrip?.stops ?? [],
      currentActionIdx: this.currentActionIdx,
      currentStopIdx: this.currentStopIdx,
      nextContinuousTripShortLabel: this.nextContinuousTripShortLabel,
    }),
  );
  readonly currentClockLabel = $derived(formatClockHHMM(this.now));
  readonly lcdVariables = $derived(
    PresetService.resolveLcdVariables({
      preset: this.preset,
      direction: this.selectedDirection,
      pattern: this.activePattern,
      trip: this.currentTrip,
      stopIndex: this.currentStopIdx,
      masterStopIndex: this.currentMasterStopIdx,
      currentTime: this.currentClockLabel,
      playingAudioFileNames: this.currentPlayingAudioFiles,
    }),
  );
  readonly isDirty = $derived(
    this.activeItem ? isPresetItemDirty(this.activeItem) : false,
  );
  readonly hasAnyDirtyPreset = $derived(
    this.isDirty ||
      this.loadedPresets.some(
        (item) => item.id !== this.activePresetId && isPresetItemDirty(item),
      ),
  );
  readonly tripOptions = $derived(buildTripOptions(this.activeTrips));
  readonly presetOptions = $derived(
    buildPresetOptions(this.loadedPresets, isPresetItemDirty),
  );
  readonly nextSkipStopIdx = $derived(
    this.currentTrip && this.hasPresetActions
      ? PresetService.findNextStopIndex({
          preset: this.preset,
          effectiveActions: this.effectiveActions,
          currentActionIdx: this.currentActionIdx,
          currentStopIdx: this.currentStopIdx,
          totalStops: this.currentTrip.stops.length,
        })
      : null,
  );
  readonly canSkipNextStop = $derived(this.nextSkipStopIdx !== null);
  readonly nextSkipStopName = $derived(
    this.nextSkipStopIdx !== null
      ? (this.currentTrip?.stops[this.nextSkipStopIdx]?.name ?? "")
      : "",
  );
  readonly prevStopTransition = $derived(
    this.currentTrip && this.hasPresetActions
      ? resolvePreviousStopTransition({
          preset: this.preset,
          effectiveActions: this.effectiveActions,
          tripStopCount: this.currentTrip.stops.length,
          currentActionIdx: this.currentActionIdx,
          currentStopIdx: this.currentStopIdx,
        })
      : null,
  );
  readonly canRetreatStop = $derived(this.prevStopTransition !== null);
  readonly prevStopLabel = $derived.by(() => {
    const tr = this.prevStopTransition;
    if (!tr) return "前の停留所";
    if (tr.targetActionIdx < 0) return "待機へ戻る";
    const stopName = this.currentTrip?.stops[tr.targetStopIdx]?.name?.trim();
    return stopName ? `前: ${stopName}` : "前の停留所";
  });
  readonly canCyclePreset = $derived(
    this.currentView === "driver" &&
      !this.isDirty &&
      this.loadedPresets.length > 1,
  );
  readonly routeGuideDirection = $derived(
    extractDirectionRouteAnchors(
      this.activePresetId,
      this.preset,
      this.selectedDirection,
    ),
  );
  readonly routeGuideTrip = $derived.by(() => {
    const trip = this.currentTrip;
    if (!trip) return null;
    return {
      id: trip.id,
      stops: trip.stops.map((stop) => ({
        name: stop.name,
        arrival: stop.arrival,
        departure: stop.departure,
        masterIndex: stop.masterIndex,
      })),
    };
  });
  readonly vrPanelState: DriverVrPanelState = $derived.by(
    (): DriverVrPanelState => buildDriverVrPanelStateFromHost(this),
  );

  // --- Lifecycle ---

  setTelemetrySampleSink(
    handler?: ((snapshot: PositionSnapshot) => void) | null,
  ): void {
    this.localPose.setSnapshotHandler(handler);
  }
  setTelemetryBoundsSink(
    handler?: ((bounds: WorldBounds3D | null) => void) | null,
  ): void {
    this.onTelemetryValidBounds = handler ?? null;
  }
  syncRouteGuide(): void {
    syncDriverRouteGuide(this);
  }
  mount(): () => void {
    ArchiveService.setConfirmHandler((req) => this.openConfirmDialog(req));
    const cleanupRuntime = mountDriverRuntime(this);
    return () => {
      ArchiveService.setConfirmHandler(null);
      this.settleConfirmDialog(false);
      cleanupRuntime();
    };
  }

  /** アプリ内確認 `<Dialog>` を開いてユーザー選択を待機する */
  openConfirmDialog(request: ConfirmDialogRequest): Promise<boolean> {
    this.settleConfirmDialog(false);
    this.confirmDialogRequest = request;
    this.confirmDialogOpen = true;
    return new Promise<boolean>((resolve) => {
      this.confirmDialogResolver = resolve;
    });
  }

  /** アプリ内確認 `<Dialog>` の確定・キャンセル応答を解決する */
  settleConfirmDialog(confirmed: boolean): void {
    const resolver = this.confirmDialogResolver;
    this.confirmDialogResolver = null;
    this.confirmDialogOpen = false;
    if (resolver) {
      resolver(confirmed);
    }
  }
  disposeMedia(): void {
    this.lcdImageCache.dispose();
    this.driverAudioPlayer.dispose();
  }
  restoreRecentPresets(): void {
    restoreDriverRecentPresets(this);
  }

  syncImageCache(): void {
    this.lcdImageCache.syncUrls(this.imageUrls);
  }

  syncLcdFrame(force: boolean = false): Promise<void> {
    if (!force && !this.broadcast.streamStatus.isStreaming)
      return Promise.resolve();
    const isStandby =
      !this.activeItem || (this.hasPresetActions && this.currentActionIdx < 0);
    const group = this.preset.lcdGroups[this.activeLcdGroupNo];
    const slide = isStandby
      ? undefined
      : (group?.slides[this.activeLcdSlideIdx] ?? group?.slides[0]);
    const layerSlots = $state.snapshot(this.preset.layerSlots);
    const activeLayerIndices = $state.snapshot(this.activeLayerIndices);
    const slideSnapshot = slide ? $state.snapshot(slide) : undefined;
    const variables = $state.snapshot(this.lcdVariables);
    const direction = this.selectedDirection;
    const renderKey = computeLcdRenderStateKey({
      isStandby,
      slide: slideSnapshot,
      variables,
      layerSlots,
      activeLayerIndices,
      direction,
      imageCacheRevision: this.lcdImageCacheRev,
    });
    return LcdSyncService.pushFrameIfChanged(
      renderKey,
      () =>
        this.offscreenRasterizer.rasterize(slideSnapshot, {
          variables,
          layerSlots,
          activeLayerIndices,
          direction,
          getImage: (hashId) => this.lcdImageCache.get(hashId),
        }),
      force,
    );
  }

  dispatchAudioToRust(): void {
    if (this.hasPresetActions && this.currentActionIdx < 0) return;
    void LcdSyncService.registerAudioBlobs(this.audioBlobs);
    void LcdSyncService.dispatchBroadcastAudio({
      playingAudioFiles: $state.snapshot(this.currentPlayingAudioFiles),
      audioNonce: this.audioNonce,
    });
  }

  // --- Pattern / Direction / Trip Selection ---

  selectServicePattern(value: string): void {
    selectDriverServicePattern(this, value);
  }
  selectDirection(direction: DirectionId): void {
    if (this.selectedDirection === direction) return;
    this.selectedDirection = direction;
    this.selectedTripIdx = 0;
    this.applyStepAt(-1, false);
  }
  continueToNextTrip(): void {
    continueDriverToNextTrip(this);
  }

  // --- General Handlers ---

  showNotice(message: string, tone: "info" | "error" = "info"): void {
    this.toasts.push({
      message,
      tone,
      durationMs: tone === "error" ? 8000 : 5000,
    });
  }
  toggleOscEnabled(enabled: boolean): Promise<boolean> {
    return toggleDriverOscEnabled(this, enabled);
  }
  selectOscBindMode(bindMode: OscBindMode): Promise<boolean> {
    return selectDriverOscBindMode(this, bindMode);
  }
  applyOscConfig(input: OscConnectionConfigInput): Promise<boolean> {
    return applyDriverOscConfig(this, input);
  }
  resetOscConfig(): Promise<boolean> {
    return resetDriverOscConfig(this);
  }
  handleApplyUpdate(): Promise<void> {
    return this.update.applySameMajorUpdate();
  }
  handleApplyMajorUpdate(): Promise<void> {
    return this.update.applyMajorUpdate();
  }
  handleReloadApp(): Promise<void> {
    return reloadDriverApp(this);
  }
  setGlobalKeysEnabled(enabled: boolean): void {
    this.globalKeysEnabled = enabled;
    writeStorageBoolean(GLOBAL_KEYS_STORAGE_KEY, enabled);
    void syncDriverGlobalKeysToRust(enabled);
  }

  // --- Preset Lifecycle ---

  handleCreateNewPreset(): Promise<void> {
    return createNewDriverPreset(this);
  }
  stopBroadcastAudio(): void {
    stopDriverBroadcastAudio(this);
  }
  resetOperationState(): void {
    resetDriverOperationState(this);
  }
  clampLcdSlideIndex(): void {
    clampDriverLcdSlideIndex(this);
  }
  clampOperationState(): void {
    clampDriverOperationState(this);
  }
  registerRawFiles(
    rawFiles: { path: string; fileName: string; data: Uint8Array | number[] }[],
    replaceActive: boolean = false,
  ): void {
    registerDriverRawFiles(this, rawFiles, replaceActive);
  }
  handleOpenNativeFiles(replaceActive: boolean = false): Promise<void> {
    return openDriverNativeFiles(this, replaceActive);
  }
  handleOpenBrowserFiles(
    files: ArrayLike<File>,
    replaceActive: boolean = false,
  ): Promise<void> {
    return openDriverBrowserFiles(this, files, replaceActive);
  }
  handleSaveActivePreset(forceSaveAs: boolean = false): Promise<void> {
    if (!this.activeItem) return Promise.resolve();
    return saveDriverActivePreset(
      this,
      $state.snapshot(this.activeItem.preset),
      forceSaveAs,
    );
  }
  handleViewChange(nextView: DriverViewMode): Promise<void> {
    return changeDriverView(this, nextView);
  }
  handlePresetChange(nextId: string): Promise<void> {
    return changeDriverPreset(this, nextId);
  }
  handleTrashActivePreset(): Promise<boolean> {
    return trashDriverActivePreset(this);
  }

  // --- Audio & Operation Step Methods ---

  playStepAudio(
    playAudioSlots?: string[],
    directAudioId?: string,
    prependAudioId?: string,
  ): void {
    playDriverStepAudio(this, playAudioSlots, directAudioId, prependAudioId);
  }
  applyStepAt(
    targetIdx: number,
    shouldPlayAudio: boolean,
    forceResetSlide: boolean = false,
  ): void {
    applyDriverStepAt(this, targetIdx, shouldPlayAudio, forceResetSlide);
  }
  triggerDoorOpen(): void {
    if (this.controlState.canDoorOpen && this.controlState.openActionIdx >= 0) {
      this.applyStepAt(this.controlState.openActionIdx, true);
    }
  }
  triggerDoorClose(): void {
    if (
      this.controlState.canDoorClose &&
      this.controlState.closeActionIdx >= 0
    ) {
      this.applyStepAt(this.controlState.closeActionIdx, true);
    }
  }
  triggerPrimaryNext(): void {
    triggerDriverPrimaryNext(this);
  }
  advanceStep(): void {
    if (!this.currentTrip || !this.hasPresetActions) return;
    if (this.currentActionIdx < this.effectiveActions.length - 1) {
      this.applyStepAt(this.currentActionIdx + 1, true);
    } else if (this.nextContinuousTrip) {
      this.continueToNextTrip();
    }
  }
  retreatToPreviousStop(): void {
    const transition = this.prevStopTransition;
    if (!transition) return;
    this.applyStepAt(
      transition.targetActionIdx,
      transition.shouldPlayAudio,
      true,
    );
  }
  skipToNextStop(): void {
    skipDriverToNextStop(this);
  }
  cyclePreset(): void {
    cycleDriverPreset(this);
  }
  triggerInterruptByKey(keyCode: string): void {
    triggerDriverInterruptByKey(this, keyCode);
  }

  // --- Forwarded Broadcast Methods (API 互換) ---

  handleSaveStreamSettings(): void {
    this.broadcast.saveStreamSettings();
  }
  handleUpdateStreamVolume(): void {
    this.broadcast.updateStreamVolume();
  }
  handleToggleStream(): Promise<void> {
    return this.broadcast.toggleStream();
  }
  handleCopyWatchUrl(): Promise<void> {
    return this.broadcast.copyWatchUrl();
  }
  refreshMicInjectInfo(): Promise<void> {
    return this.broadcast.refreshMicInjectInfo();
  }
  handleSaveMicInjectSettings(reconnectIfActive = false): Promise<void> {
    return this.broadcast.saveMicInjectSettings(reconnectIfActive);
  }
  handleUpdateMicInjectVolumes(): void {
    this.broadcast.updateMicInjectVolumes();
  }
  handleToggleMicInject(): Promise<void> {
    return this.broadcast.toggleMicInject();
  }
  handlePlayMicInjectTestTone(): Promise<void> {
    return this.broadcast.playMicInjectTestTone();
  }
}
