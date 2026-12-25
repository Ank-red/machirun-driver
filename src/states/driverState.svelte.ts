/** 車載器アプリケーション全体の状態管理・運行ロジック・Canvas LCD フレーム同期・Tauri 連携 */
import { ArchiveService } from "../core/archive.ts";
import { AudioPlayerService } from "../core/audioPlayer.ts";
import {
  createEmptyRouteGuideSnapshot,
  DriverRouteGuide,
  extractDirectionRouteAnchors,
} from "../core/driverRouteGuide.ts";
import { resolvePreviousStopTransition } from "../core/driverStepEngine.ts";
import type { PreviousStopTransition } from "../core/driverStepEngine.ts";
import {
  buildDirectionOptions,
  buildGlobalKeysHeaderBadge,
  buildMicInjectHeaderBadge,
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
import { readStorageBoolean, writeStorageBoolean } from "../core/platform.ts";
import { PresetService } from "../core/preset.ts";
import {
  DEFAULT_OSC_POSE_PORT,
  DriverLocalPoseService,
} from "../core/telemetry.ts";
import type { OscPoseStatus } from "../core/telemetry.ts";
import { TimetableService } from "../core/timetable.ts";
import type { PositionSnapshot, WorldBounds3D } from "@ankred/toolkit-machirun";
import type {
  CachedDirectionRouteData,
  DriverRouteGuideSnapshot,
} from "../core/driverRouteGuide.ts";
import type {
  ActionStep,
  AvailableUpdateInfo,
  BusTrip,
  DirectionId,
  DriverVrPanelState,
  LayerOperationValue,
  LcdVariableMap,
  LoadedPresetItem,
  MasterStop,
  RoutePreset,
  ServicePattern,
  StopSchedule,
  UpdateProgressEvent,
} from "../core/types.ts";
import type {
  DriverControlState,
  MicInjectDeviceOption,
  MicInjectSettings,
  MicInjectStatus,
  StreamSettings,
  StreamStatus,
} from "../core/typesRuntime.ts";
import { DriverBroadcastState } from "./driverBroadcastState.svelte.ts";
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
} from "../core/driverPresetActions.ts";
import {
  applyDriverOscPosePort,
  buildDriverVrPanelStateFromHost,
  continueDriverToNextTrip,
  GLOBAL_KEYS_STORAGE_KEY,
  mountDriverRuntime,
  selectDriverServicePattern,
  showDriverNotice,
  syncDriverGlobalKeysToRust,
  syncDriverRouteGuide,
  toggleDriverGlobalKeys,
} from "../core/driverRuntimeActions.ts";
import { DriverUpdateState } from "./driverUpdateState.svelte.ts";

/** 車載器アプリの表示ビュー種別 */
export type DriverViewMode = "driver" | "editor";

/** localStorage からグローバルキー監視の初期設定を読み込む（未設定時は ON） */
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

/**
 * 車載器アプリケーション全体の状態管理・運行ロジック・Canvas LCD フレーム同期・Tauri 連携を担うクラス
 */
export class DriverState {
  readonly driverAudioPlayer = new AudioPlayerService();
  private readonly lcdImageCache: LcdImageCache;
  private readonly offscreenRasterizer = new OffscreenLcdRasterizer();
  readonly localPose = new DriverLocalPoseService({
    onStatusChange: (status) => {
      const prevMode = this.oscPoseStatus.mode;
      this.oscPoseStatus = status;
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

  /** 自動アップデート状態スライス */
  readonly update: DriverUpdateState;

  /** RTMP 配信・マイク割り込み放送状態スライス */
  readonly broadcast: DriverBroadcastState;

  // --- View & Operation State ---

  currentView = $state<DriverViewMode>("driver");
  loadedPresets = $state<LoadedPresetItem[]>([]);
  activePresetId = $state<string>("");
  isLoadingPresets = $state<boolean>(false);
  missingFilesNotice = $state<string>("");
  noticeTone = $state<"info" | "error">("info");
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
  isMuted = $state<boolean>(false);
  globalKeysEnabled = $state<boolean>(loadGlobalKeysEnabled());
  currentPose = $state<PositionSnapshot | null>(null);
  oscPosePort = $state<number>(DriverLocalPoseService.loadPort());
  oscPoseStatus = $state<OscPoseStatus>({
    mode: "stopped",
    port: DriverLocalPoseService.loadPort(),
    leaderPort: null,
    subscriberCount: 0,
    error: null,
  });
  isApplyingOscPort = $state<boolean>(false);
  localPoseError = $state<string>("");
  routeGuideSnapshot = $state<DriverRouteGuideSnapshot>(
    createEmptyRouteGuideSnapshot(),
  );

  // --- Forwarded Slice State (API 互換) ---

  get availableUpdate(): AvailableUpdateInfo | null {
    return this.update.availableUpdate;
  }
  set availableUpdate(v: AvailableUpdateInfo | null) {
    this.update.availableUpdate = v;
  }
  get availableMajorUpdate(): AvailableUpdateInfo | null {
    return this.update.availableMajorUpdate;
  }
  set availableMajorUpdate(v: AvailableUpdateInfo | null) {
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
  get updateProgressEvent(): UpdateProgressEvent | null {
    return this.update.updateProgressEvent;
  }
  set updateProgressEvent(v: UpdateProgressEvent | null) {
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

  readonly activeItem: LoadedPresetItem | null;
  readonly preset: RoutePreset;
  readonly imageUrls: Record<string, string>;
  readonly audioBlobs: Record<string, Uint8Array>;
  readonly audioUrls: Record<string, string>;
  readonly autoPatternId: string;
  readonly activePatternId: string;
  readonly activePattern: ServicePattern | null;
  readonly patternOptions: { value: string; label: string }[];
  readonly patternSelectValue: string;
  readonly directionOptions: {
    id: DirectionId;
    label: string;
    tripCount: number;
  }[];
  readonly masterStops: MasterStop[];
  readonly activeTrips: BusTrip[];
  readonly currentTrip: BusTrip | null;
  readonly currentStop: StopSchedule | null;
  readonly effectiveActions: ActionStep[];
  readonly hasPresetActions: boolean;
  readonly isAtTerminalComplete: boolean;
  readonly nextContinuousTrip: BusTrip | null;
  readonly nextContinuousTripLabel: string;
  readonly nextContinuousTripShortLabel: string;
  readonly controlState: DriverControlState;
  readonly lcdVariables: LcdVariableMap;
  readonly isDirty: boolean;
  readonly hasAnyDirtyPreset: boolean;
  readonly globalKeysHeaderBadge: {
    buttonClass: string;
    icon: string;
    tooltip: string;
  };
  readonly micInjectHeaderBadge: {
    buttonClass: string;
    icon: string;
    tooltip: string;
  };
  readonly tripOptions: { value: number; label: string }[];
  readonly presetOptions: { value: string; label: string }[];
  readonly nextSkipStopIdx: number | null;
  readonly canSkipNextStop: boolean;
  readonly nextSkipStopName: string;
  readonly prevStopTransition: PreviousStopTransition | null;
  readonly canRetreatStop: boolean;
  readonly prevStopLabel: string;
  readonly canCyclePreset: boolean;
  readonly currentClockLabel: string;
  readonly routeGuideDirection: CachedDirectionRouteData;
  readonly routeGuideTrip: Pick<BusTrip, "id" | "stops"> | null;
  readonly vrPanelState: DriverVrPanelState;

  constructor() {
    this.update = new DriverUpdateState({
      hasAnyDirtyPreset: () => this.hasAnyDirtyPreset,
      onNotice: (msg) => this.showNotice(msg),
    });
    this.broadcast = new DriverBroadcastState({
      getAudioBlobs: () => this.audioBlobs,
      syncLcdFrameForce: () => this.syncLcdFrame(true),
      onNotice: (msg) => this.showNotice(msg),
    });
    this.lcdImageCache = new LcdImageCache(() => {
      this.lcdImageCacheRev = this.lcdImageCache.getRevision();
    });

    this.activeItem = $derived(
      this.loadedPresets.find((p) => p.id === this.activePresetId) ??
        this.loadedPresets[0] ??
        null,
    );
    this.preset = $derived(
      this.activeItem?.preset ?? PresetService.createDefault(),
    );
    this.imageUrls = $derived(this.activeItem?.imageUrls ?? {});
    this.audioBlobs = $derived(this.activeItem?.audioBlobs ?? {});
    this.audioUrls = $derived(this.activeItem?.audioUrls ?? {});

    const businessDateKey = $derived(computeBusinessDateKey(this.now));
    this.autoPatternId = $derived.by(() => {
      const [y, m, d] = businessDateKey.split("-").map(Number);
      return TimetableService.resolveAutoServicePatternId(
        this.preset.servicePatterns,
        new Date(y, m, d, 12, 0, 0),
      );
    });
    this.activePatternId = $derived.by(() => {
      if (
        this.patternSelectionMode === "manual" &&
        this.preset.servicePatterns.some((p) => p.id === this.manualPatternId)
      ) {
        return this.manualPatternId;
      }
      return this.autoPatternId;
    });
    this.activePattern = $derived(
      this.preset.servicePatterns.find((p) => p.id === this.activePatternId) ??
        this.preset.servicePatterns[0] ??
        null,
    );
    this.patternSelectValue = $derived(
      this.patternSelectionMode === "auto" ? "__AUTO__" : this.activePatternId,
    );
    this.patternOptions = $derived(
      buildPatternOptions(this.preset.servicePatterns, this.autoPatternId),
    );
    this.directionOptions = $derived(
      buildDirectionOptions(this.preset, this.activePatternId),
    );
    this.masterStops = $derived(
      this.preset.directions[this.selectedDirection]?.stops ?? [],
    );
    this.activeTrips = $derived(
      this.preset.trips.filter(
        (t) =>
          t.patternId === this.activePatternId &&
          t.direction === this.selectedDirection,
      ),
    );
    this.currentTrip = $derived(this.activeTrips[this.selectedTripIdx] ?? null);
    this.currentStop = $derived(
      this.currentTrip?.stops[this.currentStopIdx] ?? null,
    );
    this.effectiveActions = $derived(
      PresetService.buildEffectiveActions(
        this.preset,
        this.selectedDirection,
        this.currentTrip?.stops,
      ),
    );
    this.hasPresetActions = $derived(this.effectiveActions.length > 0);
    this.isAtTerminalComplete = $derived(
      this.currentTrip !== null &&
        this.hasPresetActions &&
        this.currentActionIdx >= this.effectiveActions.length - 1,
    );
    this.nextContinuousTrip = $derived(
      this.isAtTerminalComplete && this.currentTrip
        ? TimetableService.findNextContinuousTrip(
            this.preset.trips,
            this.currentTrip,
          )
        : null,
    );
    this.nextContinuousTripLabel = $derived(
      formatNextContinuousTripLabels(this.preset, this.nextContinuousTrip)
        .fullLabel,
    );
    this.nextContinuousTripShortLabel = $derived(
      formatNextContinuousTripLabels(this.preset, this.nextContinuousTrip)
        .shortLabel,
    );
    this.controlState = $derived(
      PresetService.resolveDriverControlState({
        preset: this.preset,
        effectiveActions: this.effectiveActions,
        tripStops: this.currentTrip?.stops ?? [],
        currentActionIdx: this.currentActionIdx,
        currentStopIdx: this.currentStopIdx,
        nextContinuousTripShortLabel: this.nextContinuousTripShortLabel,
      }),
    );
    this.currentClockLabel = $derived(formatClockHHMM(this.now));
    this.lcdVariables = $derived(
      PresetService.resolveLcdVariables({
        preset: this.preset,
        direction: this.selectedDirection,
        pattern: this.activePattern,
        trip: this.currentTrip,
        stopIndex: this.currentStopIdx,
        masterStopIndex: this.currentMasterStopIdx,
        currentTime: this.currentClockLabel,
      }),
    );
    this.isDirty = $derived(
      this.activeItem ? isPresetItemDirty(this.activeItem) : false,
    );
    this.hasAnyDirtyPreset = $derived(
      this.isDirty ||
        this.loadedPresets.some(
          (item) => item.id !== this.activePresetId && isPresetItemDirty(item),
        ),
    );
    this.globalKeysHeaderBadge = $derived(
      buildGlobalKeysHeaderBadge(this.globalKeysEnabled),
    );
    this.micInjectHeaderBadge = $derived(
      buildMicInjectHeaderBadge(this.broadcast.micInjectStatus),
    );
    this.tripOptions = $derived(buildTripOptions(this.activeTrips));
    this.presetOptions = $derived(
      buildPresetOptions(this.loadedPresets, isPresetItemDirty),
    );
    this.nextSkipStopIdx = $derived(
      this.currentTrip && this.hasPresetActions
        ? PresetService.findNextStopIndex(
            this.preset,
            this.effectiveActions,
            this.currentActionIdx,
            this.currentStopIdx,
            this.currentTrip.stops.length,
          )
        : null,
    );
    this.canSkipNextStop = $derived(this.nextSkipStopIdx !== null);
    this.nextSkipStopName = $derived(
      this.nextSkipStopIdx !== null
        ? (this.currentTrip?.stops[this.nextSkipStopIdx]?.name ?? "")
        : "",
    );
    this.prevStopTransition = $derived(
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
    this.canRetreatStop = $derived(this.prevStopTransition !== null);
    this.prevStopLabel = $derived.by(() => {
      const tr = this.prevStopTransition;
      if (!tr) return "前の停留所";
      if (tr.targetActionIdx < 0) return "待機へ戻る";
      const stopName = this.currentTrip?.stops[tr.targetStopIdx]?.name?.trim();
      return stopName ? `前: ${stopName}` : "前の停留所";
    });
    this.canCyclePreset = $derived(
      this.currentView === "driver" &&
        !this.isDirty &&
        this.loadedPresets.length > 1,
    );
    this.routeGuideDirection = $derived(
      extractDirectionRouteAnchors(
        this.activePresetId,
        this.preset,
        this.selectedDirection,
      ),
    );
    this.routeGuideTrip = $derived.by(() => {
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
    this.vrPanelState = $derived.by((): DriverVrPanelState =>
      buildDriverVrPanelStateFromHost(this),
    );
  }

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
    return mountDriverRuntime(this);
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
    showDriverNotice(this, message, tone);
  }
  applyOscPosePort(port: number): Promise<boolean> {
    return applyDriverOscPosePort(this, port);
  }
  resetOscPosePort(): Promise<boolean> {
    return this.applyOscPosePort(DEFAULT_OSC_POSE_PORT);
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
  toggleGlobalKeys(): void {
    toggleDriverGlobalKeys(this);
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
    files: FileList,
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

  // --- Audio & Operation Step Methods ---

  toggleMute(): void {
    this.isMuted = !this.isMuted;
    this.driverAudioPlayer.setMuted(this.isMuted);
  }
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
  retreatStep(): void {
    this.retreatToPreviousStop();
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
