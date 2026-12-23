/** 車載器アプリケーション全体の状態管理・運行ロジック・Canvas LCD フレーム同期・Tauri 連携 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArchiveService } from "../core/archive.ts";
import { AudioPlayerService } from "../core/audioPlayer.ts";
import {
  createEmptyLoadedPresetItem,
  isShortcutBlockedByUi,
  mergeRawFilesIntoPresets,
} from "../core/driverFileOps.ts";
import {
  createEmptyRouteGuideSnapshot,
  DriverRouteGuide,
  extractDirectionRouteAnchors,
  loadDriverCloudMapBundle,
} from "../core/driverRouteGuide.ts";
import {
  resolveDriverResetState,
  resolveInterruptExecution,
  resolveNextCyclePreset,
  resolvePreviousStopTransition,
  resolveStepTransition,
} from "../core/driverStepOps.ts";
import type { PreviousStopTransition } from "../core/driverStepOps.ts";
import {
  buildDirectionOptions,
  buildDriverVrPanelState,
  buildGlobalKeysHeaderBadge,
  buildMicInjectHeaderBadge,
  buildPatternOptions,
  buildPresetOptions,
  buildTripOptions,
  computeBusinessDateKey,
  formatClockHHMM,
  formatNextContinuousTripLabels,
} from "../core/driverViewModels.ts";
import { resolvePreferredDirectionForTrips } from "../core/editorRouteOps.ts";
import {
  computeLcdRenderStateKey,
  LcdImageCache,
  OffscreenLcdRasterizer,
} from "../core/lcdRenderer.ts";
import { LcdSyncService } from "../core/lcdSync.ts";
import {
  IS_TAURI,
  readStorageBoolean,
  writeStorageBoolean,
} from "../core/platform.ts";
import { PresetService } from "../core/preset.ts";
import { buildNextGuidanceText } from "../core/routeMapPreview.ts";
import { StreamService } from "../core/stream.ts";
import {
  DEFAULT_OSC_POSE_PORT,
  DriverLocalPoseService,
} from "../core/telemetry.ts";
import type { OscPoseStatus } from "../core/telemetry.ts";
import { TimetableService } from "../core/timetable.ts";
import type { PositionSnapshot } from "@ankred/toolkit-machirun";
import type {
  CachedDirectionRouteData,
  DriverRouteGuideSnapshot,
} from "../core/driverRouteGuide.ts";
import type {
  ActionStep,
  AvailableUpdateInfo,
  BusTrip,
  DirectionId,
  DriverControlState,
  DriverVrPanelState,
  LayerOperationValue,
  LcdVariableMap,
  LoadedPresetItem,
  MasterStop,
  MicInjectDeviceOption,
  MicInjectSettings,
  MicInjectStatus,
  RoutePreset,
  ServicePattern,
  StopSchedule,
  StreamSettings,
  StreamStatus,
  UpdateProgressEvent,
} from "../core/types.ts";
import { DriverBroadcastState } from "./driverBroadcastState.svelte.ts";
import { DriverUpdateState } from "./driverUpdateState.svelte.ts";

/** 車載器アプリの表示ビュー種別 */
export type DriverViewMode = "driver" | "editor";

/** グローバルキー監視の ON/OFF を保存する localStorage キー */
const GLOBAL_KEYS_STORAGE_KEY = "machirun_driver_global_keys_enabled";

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
  private readonly driverAudioPlayer = new AudioPlayerService();
  private readonly lcdImageCache: LcdImageCache;
  private readonly offscreenRasterizer = new OffscreenLcdRasterizer();
  private readonly localPose = new DriverLocalPoseService({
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
  private readonly routeGuide = new DriverRouteGuide();
  private isReloading = false;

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
    this.vrPanelState = $derived.by((): DriverVrPanelState => {
      const totalActions = this.effectiveActions.length;
      const currentStep =
        this.currentActionIdx >= 0
          ? (this.effectiveActions[this.currentActionIdx] ?? null)
          : null;
      const nextStep = this.effectiveActions[this.currentActionIdx + 1] ?? null;
      const canContinueNext =
        this.isAtTerminalComplete && this.nextContinuousTrip !== null;
      return buildDriverVrPanelState({
        presetName: this.activeItem
          ? this.preset.meta.name || this.activeItem.fileName
          : "",
        stopName: this.currentStop?.name ?? "",
        stopIndex: this.currentStopIdx,
        totalStops: this.currentTrip?.stops.length ?? 0,
        actionIndex: this.currentActionIdx,
        totalActions,
        currentStepLabel: currentStep?.label ?? "",
        nextStepLabel: canContinueNext
          ? `次便 ${this.nextContinuousTripShortLabel}`
          : (nextStep?.label ?? ""),
        nextSkipStopName: this.nextSkipStopName,
        canAdvance:
          this.currentTrip !== null &&
          this.hasPresetActions &&
          (this.currentActionIdx < totalActions - 1 || canContinueNext),
        canRetreat: this.canRetreatStop,
        canSkipStop: this.canSkipNextStop,
        canCyclePreset: this.canCyclePreset,
        ctrl: this.controlState,
        isDirty: this.isDirty,
        isStreaming: this.broadcast.streamStatus.isStreaming,
        isMicActive: this.broadcast.micInjectStatus.isActive,
        isMicConnected: this.broadcast.micInjectStatus.isConnected,
        loadedPresetCount: this.loadedPresets.length,
        inDriverView: this.currentView === "driver",
        scheduledArrival: this.currentStop?.arrival ?? "",
        scheduledDeparture: this.currentStop?.departure ?? "",
        currentTime: this.currentClockLabel,
        nextGuidanceText:
          this.routeGuideSnapshot.nextGuidanceText ||
          buildNextGuidanceText({
            nextStopName: this.nextSkipStopName,
          }),
        mapCaption: this.routeGuideSnapshot.mapCaption || null,
      });
    });
  }

  // --- Lifecycle ---

  /**
   * ローカル OSC 受信の平滑化・速度算出・自動方位補正済みスナップショットのテレメトリ転送先を登録する
   * （送信可否は受け手側のオプトイン同意状態で Fail-Closed 制御される）
   */
  setTelemetrySampleSink(
    handler?: ((snapshot: PositionSnapshot) => void) | null,
  ): void {
    this.localPose.setSnapshotHandler(handler);
  }

  /**
   * 運行進行状態・クラウド地図・現在位置をもとに自動ルート案内スナップショットを更新する
   */
  syncRouteGuide(): void {
    const currentStep =
      this.currentActionIdx >= 0
        ? (this.effectiveActions[this.currentActionIdx] ?? null)
        : null;
    const pose = this.currentPose;
    const dir = this.routeGuideDirection;
    this.routeGuideSnapshot = this.routeGuide.updateContext({
      presetId: dir.presetId,
      directionConfig: dir.directionConfig,
      direction: dir.direction,
      trip: this.routeGuideTrip,
      currentActionIdx: this.currentActionIdx,
      currentStopIdx: this.currentStopIdx,
      nextSkipStopIdx: this.nextSkipStopIdx,
      isAtTerminalComplete: this.isAtTerminalComplete,
      currentStepPhaseId: currentStep?.phaseId,
      doorOperationEnabled: dir.doorOperationEnabled,
      position: pose
        ? {
            timestampMs: pose.timestampMs,
            x: pose.x,
            y: pose.y,
            z: pose.z,
            ...(pose.yawDeg !== undefined ? { yawDeg: pose.yawDeg } : {}),
            speedMps: pose.speedMps,
            source: pose.source,
            sampleCount: pose.sampleCount,
          }
        : null,
    });
  }

  mount(): () => void {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (this.currentView !== "driver" || isShortcutBlockedByUi()) return;
      if (e.code === "ArrowRight" && e.shiftKey) {
        e.preventDefault();
        if (!e.repeat) this.triggerPrimaryNext();
        return;
      }
      if (e.code === "ArrowRight" || e.code === "ArrowLeft") e.preventDefault();
      if ((!IS_TAURI || !this.globalKeysEnabled) && !e.repeat)
        this.dispatchDriverKey(e.code);
    };
    const handleBeforeUnload = (e: BeforeUnloadEvent): void => {
      if (this.hasAnyDirtyPreset && !this.isReloading) {
        e.preventDefault();
        e.returnValue = "";
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    if (!IS_TAURI) window.addEventListener("beforeunload", handleBeforeUnload);
    else void this.syncGlobalKeysToRust();

    this.update.checkOnStartup();
    this.restoreRecentPresets();
    const timer = setInterval(() => {
      this.now = new Date();
    }, 1000);

    let disposed = false;
    let unlistenKey: (() => void) | null = null;
    const unsubscribePose = this.localPose.subscribe((snapshot) => {
      this.currentPose = snapshot;
    }, true);
    if (IS_TAURI) {
      listen<string>("global-key", (ev) => {
        if (this.globalKeysEnabled) this.dispatchDriverKey(ev.payload);
      })
        .then((fn) => {
          if (disposed) fn();
          else unlistenKey = fn;
        })
        .catch(() => {});
      void this.localPose
        .start(this.oscPosePort)
        .then(() => {
          this.localPoseError = "";
        })
        .catch((err) => {
          // 他アプリによるポート占有等は運行操作をブロックせず、設定画面のバナーとトーストで通知する
          this.localPoseError =
            err instanceof Error ? err.message : String(err);
        });
    }
    void loadDriverCloudMapBundle().then((bundle) => {
      if (disposed || !bundle) return;
      this.localPose.setCoordinateTransform(bundle.coordinateTransform);
      this.routeGuide.setCloudMapBundle(bundle);
      this.syncRouteGuide();
    });

    const stopBroadcastPolling = this.broadcast.startPolling();
    return () => {
      disposed = true;
      window.removeEventListener("keydown", handleKeyDown);
      if (!IS_TAURI)
        window.removeEventListener("beforeunload", handleBeforeUnload);
      clearInterval(timer);
      stopBroadcastPolling();
      unlistenKey?.();
      unsubscribePose();
      this.localPose.dispose();
      this.lcdImageCache.dispose();
      this.driverAudioPlayer.dispose();
    };
  }

  private restoreRecentPresets(): void {
    const recentPaths = ArchiveService.loadRecentPaths();
    if (recentPaths.length === 0) return;
    this.isLoadingPresets = true;
    ArchiveService.readFilesByPaths(recentPaths)
      .then(({ loaded, missing }) => {
        this.registerRawFiles(loaded, false);
        if (missing.length > 0) {
          const names = missing
            .map((p) => p.split(/[/\\]/).pop() ?? p)
            .join(", ");
          this.showNotice(
            `移動または削除されたファイルをスキップしました: ${names}`,
          );
          ArchiveService.saveRecentPaths(
            this.loadedPresets.map((p) => p.filePath),
          );
        }
      })
      .finally(() => {
        this.isLoadingPresets = false;
      });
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

  private dispatchAudioToRust(): void {
    if (this.hasPresetActions && this.currentActionIdx < 0) return;
    void LcdSyncService.registerAudioBlobs(this.audioBlobs);
    void LcdSyncService.dispatchBroadcastAudio({
      playingAudioFiles: $state.snapshot(this.currentPlayingAudioFiles),
      audioNonce: this.audioNonce,
    });
  }

  // --- Pattern / Direction / Trip Selection ---

  selectServicePattern(value: string): void {
    if (value === "__AUTO__") this.patternSelectionMode = "auto";
    else {
      this.patternSelectionMode = "manual";
      this.manualPatternId = value;
    }
    this.selectedDirection = resolvePreferredDirectionForTrips(
      this.preset.trips,
      this.selectedDirection,
      this.activePatternId,
    );
    this.selectedTripIdx = 0;
    this.applyStepAt(-1, false);
  }

  selectDirection(direction: DirectionId): void {
    if (this.selectedDirection === direction) return;
    this.selectedDirection = direction;
    this.selectedTripIdx = 0;
    this.applyStepAt(-1, false);
  }

  continueToNextTrip(): void {
    const next = this.nextContinuousTrip;
    if (!next) return;
    const nextLabel = this.nextContinuousTripLabel;
    this.selectedDirection = next.direction;
    const list = this.preset.trips.filter(
      (t) =>
        t.patternId === this.activePatternId && t.direction === next.direction,
    );
    const idx = list.findIndex((t) => t.id === next.id);
    this.selectedTripIdx = idx >= 0 ? idx : 0;
    this.applyStepAt(-1, false);
    this.showNotice(`次便へ継続しました: ${nextLabel}`);
  }

  // --- General Handlers ---

  showNotice(message: string, tone: "info" | "error" = "info"): void {
    this.noticeTone = tone;
    this.missingFilesNotice = message;
    setTimeout(
      () => {
        if (this.missingFilesNotice === message) {
          this.missingFilesNotice = "";
          this.noticeTone = "info";
        }
      },
      tone === "error" ? 8000 : 5000,
    );
  }

  /**
   * OSC 受信ポートを保存し、ローカル受信・共有リレーを即時再接続する
   */
  async applyOscPosePort(port: number): Promise<boolean> {
    if (this.isApplyingOscPort) return false;
    this.isApplyingOscPort = true;
    try {
      const saved = await this.localPose.setPort(port);
      this.oscPosePort = saved;
      this.localPoseError = "";
      this.showNotice(
        IS_TAURI
          ? `OSC 受信ポートを ${saved} に変更して再接続しました`
          : `OSC 受信ポート ${saved} を保存しました（デスクトップ版起動時に反映されます）`,
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.localPoseError = msg;
      this.showNotice(`OSC 受信エラー: ${msg}`, "error");
      return false;
    } finally {
      this.isApplyingOscPort = false;
    }
  }

  /**
   * OSC 受信ポートを既定値（9001）に戻して再接続する
   */
  async resetOscPosePort(): Promise<boolean> {
    return this.applyOscPosePort(DEFAULT_OSC_POSE_PORT);
  }

  handleApplyUpdate(): Promise<void> {
    return this.update.applySameMajorUpdate();
  }
  handleApplyMajorUpdate(): Promise<void> {
    return this.update.applyMajorUpdate();
  }

  async handleReloadApp(): Promise<void> {
    if (this.hasAnyDirtyPreset) {
      if (
        !(await ArchiveService.confirmDiscardChanges(
          "保存されていない変更があります。破棄して画面を再読み込みしますか？",
        ))
      )
        return;
    }
    this.isReloading = true;
    this.stopBroadcastAudio();
    if (IS_TAURI) {
      await ArchiveService.syncUnsavedState(false);
      await invoke("stop_all_background_outputs").catch(() => {});
    }
    window.location.reload();
  }

  setGlobalKeysEnabled(enabled: boolean): void {
    this.globalKeysEnabled = enabled;
    writeStorageBoolean(GLOBAL_KEYS_STORAGE_KEY, enabled);
    void this.syncGlobalKeysToRust();
  }

  toggleGlobalKeys(): void {
    if (!IS_TAURI) {
      this.showNotice(
        "ブラウザ版ではウィンドウにフォーカスがある間のみキーボード操作が有効です",
      );
      return;
    }
    const next = !this.globalKeysEnabled;
    this.setGlobalKeysEnabled(next);
    this.showNotice(
      next
        ? "グローバルキー監視を再開しました（他アプリ操作中も矢印・割り込みキーが反応します）"
        : "グローバルキー監視を一時停止しました（車載器ウィンドウが前面のときのみ反応します）",
    );
  }

  private async syncGlobalKeysToRust(): Promise<void> {
    if (!IS_TAURI) return;
    try {
      await invoke("set_global_keys_enabled", {
        enabled: this.globalKeysEnabled,
      });
    } catch (err) {
      console.error("Failed to sync global keys state:", err);
    }
  }

  private dispatchDriverKey(code: string): void {
    if (this.currentView !== "driver" || isShortcutBlockedByUi()) return;
    if (code === "Shift+ArrowRight") this.triggerPrimaryNext();
    else if (code === "ArrowRight")
      this.preset.doorOperationEnabled
        ? this.advanceStep()
        : this.triggerPrimaryNext();
    else if (code === "ArrowLeft") this.retreatStep();
    else this.triggerInterruptByKey(code);
  }

  // --- Preset Lifecycle ---

  async handleCreateNewPreset(): Promise<void> {
    if (
      this.isDirty &&
      !(await ArchiveService.confirmDiscardChanges(
        "現在のプリセットに未保存の変更があります。新規プリセットを作成しますか？",
      ))
    )
      return;
    const newItem = createEmptyLoadedPresetItem();
    this.loadedPresets = [...this.loadedPresets, newItem];
    this.activePresetId = newItem.id;
    this.currentView = "editor";
    this.resetOperationState();
  }

  private stopBroadcastAudio(): void {
    this.driverAudioPlayer.stop();
    this.currentPlayingAudioFiles = [];
    if (
      this.broadcast.streamStatus.isStreaming ||
      this.broadcast.micInjectStatus.isActive
    ) {
      void StreamService.clearAudio().catch(() => {});
    }
  }

  resetOperationState(): void {
    this.stopBroadcastAudio();
    this.patternSelectionMode = "auto";
    const init = resolveDriverResetState(this.preset, this.activePatternId);
    this.selectedDirection = init.direction;
    this.selectedTripIdx = 0;
    this.currentActionIdx = -1;
    this.currentStopIdx = 0;
    this.currentMasterStopIdx = init.masterStopIdx;
    this.activeLcdGroupNo = init.lcdGroupNo;
    this.activeLcdSlideIdx = 0;
    this.activeLayerIndices = init.layerIndices;
  }

  clampLcdSlideIndex(): void {
    const count =
      this.preset.lcdGroups[this.activeLcdGroupNo]?.slides.length ?? 0;
    if (count === 0) this.activeLcdSlideIdx = 0;
    else if (this.activeLcdSlideIdx < 0) this.activeLcdSlideIdx = 0;
    else if (this.activeLcdSlideIdx >= count)
      this.activeLcdSlideIdx = count - 1;
  }

  clampOperationState(): void {
    if (this.activeTrips.length === 0) this.selectedTripIdx = 0;
    else if (this.selectedTripIdx >= this.activeTrips.length)
      this.selectedTripIdx = this.activeTrips.length - 1;
    const totalStops = this.currentTrip?.stops.length ?? 0;
    if (totalStops === 0) {
      this.currentStopIdx = 0;
      this.currentMasterStopIdx = 0;
    } else if (this.currentStopIdx >= totalStops) {
      this.currentStopIdx = totalStops - 1;
      this.currentMasterStopIdx =
        this.currentTrip?.stops[this.currentStopIdx]?.masterIndex ?? 0;
    }
    const keys = PresetService.getSortedGroupEntries(this.preset.lcdGroups).map(
      ([no]) => no,
    );
    if (keys.length > 0 && !(this.activeLcdGroupNo in this.preset.lcdGroups)) {
      this.activeLcdGroupNo = keys[0];
      this.activeLcdSlideIdx = 0;
    }
    this.clampLcdSlideIndex();
    if (this.effectiveActions.length === 0) this.currentActionIdx = -1;
    else if (this.currentActionIdx >= this.effectiveActions.length)
      this.currentActionIdx = this.effectiveActions.length - 1;
  }

  registerRawFiles(
    rawFiles: { path: string; fileName: string; data: Uint8Array | number[] }[],
    replaceActive: boolean = false,
  ): void {
    if (rawFiles.length === 0) return;
    const res = mergeRawFilesIntoPresets({
      rawFiles,
      loadedPresets: this.loadedPresets,
      activePresetId: this.activePresetId,
      activeItem: this.activeItem,
      replaceActive,
    });
    this.loadedPresets = res.nextPresets;
    this.activePresetId = res.nextActivePresetId;
    if (res.loadedCount > 0) {
      ArchiveService.saveRecentPaths(this.loadedPresets.map((p) => p.filePath));
      this.resetOperationState();
    }
    if (res.failedDetails.length > 0) {
      this.showNotice(
        `プリセットの読み込みに失敗しました (${res.failedDetails.join(" / ")})`,
      );
    }
  }

  async handleOpenNativeFiles(replaceActive: boolean = false): Promise<void> {
    if (
      replaceActive &&
      this.isDirty &&
      !(await ArchiveService.confirmDiscardChanges())
    )
      return;
    this.isLoadingPresets = true;
    try {
      this.registerRawFiles(
        await ArchiveService.openFilesNative(),
        replaceActive,
      );
    } catch (err) {
      this.showNotice(
        `ファイルの読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isLoadingPresets = false;
    }
  }

  async handleOpenBrowserFiles(
    files: FileList,
    replaceActive: boolean = false,
  ): Promise<void> {
    if (files.length === 0) return;
    if (
      replaceActive &&
      this.isDirty &&
      !(await ArchiveService.confirmDiscardChanges())
    )
      return;
    this.isLoadingPresets = true;
    try {
      const rawFiles = await Promise.all(
        Array.from(files).map(async (f) => ({
          path: "",
          fileName: f.name,
          data: new Uint8Array(await f.arrayBuffer()),
        })),
      );
      this.registerRawFiles(rawFiles, replaceActive);
    } catch (err) {
      this.showNotice(
        `ファイルの読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isLoadingPresets = false;
    }
  }

  async handleSaveActivePreset(forceSaveAs: boolean = false): Promise<void> {
    if (!this.activeItem) return;
    const savedPath = await ArchiveService.saveMchrn(
      {
        preset: $state.snapshot(this.activeItem.preset),
        timetableCsv: "",
        imageBlobs: this.activeItem.imageBlobs,
        audioBlobs: this.activeItem.audioBlobs,
      },
      forceSaveAs ? undefined : this.activeItem.filePath,
    );
    if (!savedPath) return;
    if (IS_TAURI) this.activeItem.filePath = savedPath;
    this.activeItem.timetableCsv = "";
    this.activeItem.fileName =
      savedPath.split(/[/\\]/).pop() ?? this.activeItem.fileName;
    this.activeItem.savedSnapshot = ArchiveService.createSnapshot(
      this.activeItem.preset,
      this.activeItem.timetableCsv,
    );
    ArchiveService.saveRecentPaths(this.loadedPresets.map((p) => p.filePath));
  }

  async handleViewChange(nextView: DriverViewMode): Promise<void> {
    if (
      this.currentView === "editor" &&
      nextView !== "editor" &&
      this.isDirty
    ) {
      if (
        !(await ArchiveService.confirmDiscardChanges(
          "編集中のプリセットに保存されていない変更があります。このまま別画面へ切り替えますか？",
        ))
      ) {
        this.currentView = "editor";
        return;
      }
    }
    this.currentView = nextView;
  }

  async handlePresetChange(nextId: string): Promise<void> {
    if (this.isDirty && this.activeItem && nextId !== this.activeItem.id) {
      if (
        !(await ArchiveService.confirmDiscardChanges(
          "現在のプリセットに保存されていない変更があります。別のプリセットへ切り替えますか？",
        ))
      ) {
        this.activePresetId = this.activeItem.id;
        return;
      }
    }
    this.activePresetId = nextId;
    this.resetOperationState();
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
    const { urls, fileNames } = PresetService.resolveStepAudios(
      this.preset,
      this.audioUrls,
      this.currentMasterStopIdx,
      playAudioSlots,
      directAudioId,
      this.selectedDirection,
      prependAudioId,
    );
    if (fileNames.length > 0 || urls.length > 0) {
      this.driverAudioPlayer.playUrls(urls);
      this.currentPlayingAudioFiles = fileNames;
      if (fileNames.length > 0) {
        this.audioNonce++;
        this.dispatchAudioToRust();
      } else if (
        this.broadcast.streamStatus.isStreaming ||
        this.broadcast.micInjectStatus.isActive
      )
        void StreamService.clearAudio().catch(() => {});
    } else {
      this.stopBroadcastAudio();
    }
  }

  applyStepAt(
    targetIdx: number,
    shouldPlayAudio: boolean,
    forceResetSlide: boolean = false,
  ): void {
    const next = resolveStepTransition({
      preset: this.preset,
      effectiveActions: this.effectiveActions,
      tripStopCount: this.currentTrip?.stops.length ?? 0,
      currentActionIdx: this.currentActionIdx,
      targetIdx,
      activeLcdGroupNo: this.activeLcdGroupNo,
      forceResetSlide,
    });
    this.currentActionIdx = next.actionIdx;
    this.currentStopIdx = next.stopIdx;
    this.currentMasterStopIdx = next.masterStopIdx;
    this.activeLcdGroupNo = next.lcdGroupNo;
    if (next.resetSlide) this.activeLcdSlideIdx = 0;
    this.clampLcdSlideIndex();
    this.activeLayerIndices = next.layerIndices;
    if (shouldPlayAudio && next.step)
      this.playStepAudio(
        next.step.playAudioSlots,
        next.step.playAudioId,
        next.step.prependAudioId,
      );
    else this.stopBroadcastAudio();
  }

  triggerDoorOpen(): void {
    if (this.controlState.canDoorOpen && this.controlState.openActionIdx >= 0)
      this.applyStepAt(this.controlState.openActionIdx, true);
  }
  triggerDoorClose(): void {
    if (this.controlState.canDoorClose && this.controlState.closeActionIdx >= 0)
      this.applyStepAt(this.controlState.closeActionIdx, true);
  }
  triggerPrimaryNext(): void {
    const ctrl = this.controlState;
    if (ctrl.nextActionKind === "step" && ctrl.nextTargetIdx >= 0)
      this.applyStepAt(ctrl.nextTargetIdx, true);
    else if (ctrl.nextActionKind === "next_trip") this.continueToNextTrip();
  }
  advanceStep(): void {
    if (!this.currentTrip || !this.hasPresetActions) return;
    if (this.currentActionIdx < this.effectiveActions.length - 1)
      this.applyStepAt(this.currentActionIdx + 1, true);
    else if (this.nextContinuousTrip) this.continueToNextTrip();
  }
  /** 1 つ前の停留所（または始発停留所先頭）へ完全に巻き戻し、LCD を先頭に戻して案内音声を再再生する */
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
    if (
      !this.currentTrip ||
      !this.hasPresetActions ||
      this.nextSkipStopIdx === null
    )
      return;
    const targetIdx = PresetService.findFirstActionIndexForStop(
      this.preset,
      this.effectiveActions,
      this.nextSkipStopIdx,
      Math.max(0, this.currentTrip.stops.length - 1),
    );
    if (targetIdx >= 0) this.applyStepAt(targetIdx, true);
  }
  cyclePreset(): void {
    if (this.currentView !== "driver") {
      this.showNotice("車載器画面以外ではプリセット切替を実行できません");
      return;
    }
    if (this.isDirty) {
      this.showNotice("未保存の変更があるためプリセットを切り替えられません");
      return;
    }
    const nextPreset = resolveNextCyclePreset(
      this.loadedPresets,
      this.activePresetId,
    );
    if (!nextPreset) {
      this.showNotice("切り替え可能な他のプリセットがありません");
      return;
    }
    this.activePresetId = nextPreset.id;
    this.resetOperationState();
    this.showNotice(
      `プリセットを「${nextPreset.preset.meta.name || nextPreset.fileName}」へ切り替えました`,
    );
  }

  triggerInterruptByKey(keyCode: string): void {
    if (!this.currentTrip || this.currentActionIdx < 0) return;
    const res = resolveInterruptExecution({
      preset: this.preset,
      audioUrls: this.audioUrls,
      currentMasterStopIdx: this.currentMasterStopIdx,
      selectedDirection: this.selectedDirection,
      keyCode,
    });
    if (!res) return;
    if (res.nextLcdGroupNo !== null) {
      if (this.activeLcdGroupNo !== res.nextLcdGroupNo) {
        this.activeLcdGroupNo = res.nextLcdGroupNo;
        this.activeLcdSlideIdx = 0;
      }
      this.clampLcdSlideIndex();
    }
    if (res.urls.length > 0 || res.fileNames.length > 0) {
      this.driverAudioPlayer.playUrls(res.urls);
      this.currentPlayingAudioFiles = res.fileNames;
      if (res.fileNames.length > 0) {
        this.audioNonce++;
        this.dispatchAudioToRust();
      } else if (
        this.broadcast.streamStatus.isStreaming ||
        this.broadcast.micInjectStatus.isActive
      )
        void StreamService.clearAudio().catch(() => {});
    } else if (res.anyExplicitMute) this.stopBroadcastAudio();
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
