/** DriverState のマウント・ルート案内・OSC 接続設定・通知・VR パネル生成ランタイム補助 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isShortcutBlockedByUi } from "./driverFiles.ts";
import { loadDriverCloudMapBundle } from "./driverRouteGuide.ts";
import type {
  CachedDirectionRouteData,
  DriverRouteGuide,
  DriverRouteGuideSnapshot,
} from "./driverRouteGuide.ts";
import { buildDriverVrPanelState } from "./driverViewModels.ts";
import { resolvePreferredDirectionForTrips } from "./editorRouteModel.ts";
import { IS_TAURI } from "./platform.ts";
import { buildNextGuidanceText } from "./routeMapPreview.ts";
import {
  DEFAULT_OSC_BIND_MODE,
  DEFAULT_OSC_POSE_HOST,
  DEFAULT_OSC_POSE_PORT,
} from "./telemetry.ts";
import type {
  DriverLocalPoseService,
  OscBindMode,
  OscConnectionConfigInput,
} from "./telemetry.ts";
import type { PositionSnapshot, WorldBounds3D } from "@ankred/toolkit-machirun";
import type {
  ActionStep,
  BusTrip,
  DirectionId,
  DriverVrPanelState,
  LoadedPresetItem,
  RoutePreset,
} from "./types.ts";
import type { DriverControlState } from "./typesRuntime.ts";
import { buildDriverTelemetryValidBounds } from "./driverPresetActions.ts";

/** ランタイム補助が参照する配信・マイク割り込み状態の最小契約 */
export interface DriverRuntimeBroadcastLike {
  readonly streamStatus: { readonly isStreaming: boolean };
  readonly micInjectStatus: {
    readonly isActive: boolean;
    readonly isConnected: boolean;
  };
  startPolling(): () => void;
}

/** ランタイム補助が参照するアップデート状態の最小契約 */
export interface DriverRuntimeUpdateLike {
  checkOnStartup(): void;
}

/** グローバルキー監視の ON/OFF を保存する localStorage キー */
export const GLOBAL_KEYS_STORAGE_KEY = "machirun_driver_global_keys_enabled";

/** ランタイム補助が参照・更新する DriverState ホスト境界 */
export interface DriverRuntimeHost {
  readonly localPose: DriverLocalPoseService;
  readonly routeGuide: DriverRouteGuide;
  readonly update: DriverRuntimeUpdateLike;
  readonly broadcast: DriverRuntimeBroadcastLike;
  readonly onTelemetryValidBounds?:
    ((bounds: WorldBounds3D | null) => void) | null;
  readonly activeItem: LoadedPresetItem | null;
  readonly preset: RoutePreset;
  readonly activePatternId: string;
  readonly currentTrip: BusTrip | null;
  readonly currentStop: {
    name: string;
    arrival: string | null;
    departure: string | null;
  } | null;
  readonly currentStopIdx: number;
  readonly currentActionIdx: number;
  readonly effectiveActions: ActionStep[];
  readonly hasPresetActions: boolean;
  readonly isAtTerminalComplete: boolean;
  readonly nextContinuousTrip: BusTrip | null;
  readonly nextContinuousTripLabel: string;
  readonly nextContinuousTripShortLabel: string;
  readonly nextSkipStopIdx: number | null;
  readonly nextSkipStopName: string;
  readonly canRetreatStop: boolean;
  readonly canSkipNextStop: boolean;
  readonly canCyclePreset: boolean;
  readonly controlState: DriverControlState;
  readonly isDirty: boolean;
  readonly hasAnyDirtyPreset: boolean;
  readonly loadedPresets: LoadedPresetItem[];
  readonly currentClockLabel: string;
  readonly routeGuideDirection: CachedDirectionRouteData;
  readonly routeGuideTrip: Pick<BusTrip, "id" | "stops"> | null;
  currentView: "driver" | "editor";
  isReloading: boolean;
  patternSelectionMode: "auto" | "manual";
  manualPatternId: string;
  selectedDirection: DirectionId;
  selectedTripIdx: number;
  missingFilesNotice: string;
  noticeTone: "info" | "error";
  globalKeysEnabled: boolean;
  now: Date;
  currentPose: PositionSnapshot | null;
  oscEnabled: boolean;
  oscBindMode: OscBindMode;
  oscHost: string;
  oscPosePort: number;
  isApplyingOscPort: boolean;
  localPoseError: string;
  routeGuideSnapshot: DriverRouteGuideSnapshot;
  disposeMedia(): void;
  restoreRecentPresets(): void;
  applyStepAt(
    targetIdx: number,
    shouldPlayAudio: boolean,
    forceResetSlide?: boolean,
  ): void;
  triggerPrimaryNext(): void;
  advanceStep(): void;
  retreatStep(): void;
  triggerInterruptByKey(keyCode: string): void;
}

function resolveVrPanelStepLabelsAndAdvance(host: DriverRuntimeHost): {
  totalActions: number;
  currentStepLabel: string;
  nextStepLabel: string;
  canAdvance: boolean;
} {
  const totalActions = host.effectiveActions.length;
  const currentStep =
    host.currentActionIdx >= 0
      ? (host.effectiveActions[host.currentActionIdx] ?? null)
      : null;
  const nextStep = host.effectiveActions[host.currentActionIdx + 1] ?? null;
  const canContinueNext =
    host.isAtTerminalComplete && host.nextContinuousTrip !== null;
  return {
    totalActions,
    currentStepLabel: currentStep?.label ?? "",
    nextStepLabel: canContinueNext
      ? `次便 ${host.nextContinuousTripShortLabel}`
      : (nextStep?.label ?? ""),
    canAdvance:
      host.currentTrip !== null &&
      host.hasPresetActions &&
      (host.currentActionIdx < totalActions - 1 || canContinueNext),
  };
}

/** 運行状態から VR オーバーレイパネル表示用データを組み立てる */
export function buildDriverVrPanelStateFromHost(
  host: DriverRuntimeHost,
): DriverVrPanelState {
  const stepMeta = resolveVrPanelStepLabelsAndAdvance(host);
  const presetName = host.activeItem
    ? host.preset.meta.name || host.activeItem.fileName
    : "";
  return buildDriverVrPanelState({
    presetName,
    stopName: host.currentStop?.name ?? "",
    stopIndex: host.currentStopIdx,
    totalStops: host.currentTrip?.stops.length ?? 0,
    actionIndex: host.currentActionIdx,
    totalActions: stepMeta.totalActions,
    currentStepLabel: stepMeta.currentStepLabel,
    nextStepLabel: stepMeta.nextStepLabel,
    nextSkipStopName: host.nextSkipStopName,
    canAdvance: stepMeta.canAdvance,
    canRetreat: host.canRetreatStop,
    canSkipStop: host.canSkipNextStop,
    canCyclePreset: host.canCyclePreset,
    ctrl: host.controlState,
    isDirty: host.isDirty,
    isStreaming: host.broadcast.streamStatus.isStreaming,
    isMicActive: host.broadcast.micInjectStatus.isActive,
    isMicConnected: host.broadcast.micInjectStatus.isConnected,
    loadedPresetCount: host.loadedPresets.length,
    inDriverView: host.currentView === "driver",
    scheduledArrival: host.currentStop?.arrival ?? "",
    scheduledDeparture: host.currentStop?.departure ?? "",
    currentTime: host.currentClockLabel,
    nextGuidanceText:
      host.routeGuideSnapshot.nextGuidanceText ||
      buildNextGuidanceText({ nextStopName: host.nextSkipStopName }),
    mapCaption: host.routeGuideSnapshot.mapCaption || null,
  });
}

/** 運行進行状態・クラウド地図・現在位置をもとに自動ルート案内を更新する */
export function syncDriverRouteGuide(host: DriverRuntimeHost): void {
  const currentStep =
    host.currentActionIdx >= 0
      ? (host.effectiveActions[host.currentActionIdx] ?? null)
      : null;
  const pose = host.currentPose;
  const dir = host.routeGuideDirection;
  host.routeGuideSnapshot = host.routeGuide.updateContext({
    presetId: dir.presetId,
    directionConfig: dir.directionConfig,
    direction: dir.direction,
    trip: host.routeGuideTrip,
    currentActionIdx: host.currentActionIdx,
    currentStopIdx: host.currentStopIdx,
    nextSkipStopIdx: host.nextSkipStopIdx,
    isAtTerminalComplete: host.isAtTerminalComplete,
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

/** 一時通知メッセージを表示する */
export function showDriverNotice(
  host: DriverRuntimeHost,
  message: string,
  tone: "info" | "error" = "info",
): void {
  host.noticeTone = tone;
  host.missingFilesNotice = message;
  setTimeout(
    () => {
      if (host.missingFilesNotice === message) {
        host.missingFilesNotice = "";
        host.noticeTone = "info";
      }
    },
    tone === "error" ? 8000 : 5000,
  );
}

/** 運行パターン切替を適用する */
export function selectDriverServicePattern(
  host: DriverRuntimeHost,
  value: string,
): void {
  if (value === "__AUTO__") host.patternSelectionMode = "auto";
  else {
    host.patternSelectionMode = "manual";
    host.manualPatternId = value;
  }
  host.selectedDirection = resolvePreferredDirectionForTrips(
    host.preset.trips,
    host.selectedDirection,
    host.activePatternId,
  );
  host.selectedTripIdx = 0;
  host.applyStepAt(-1, false);
}

/** 終着完了後に次の連続便へ継続する */
export function continueDriverToNextTrip(host: DriverRuntimeHost): void {
  const next = host.nextContinuousTrip;
  if (!next) return;
  const nextLabel = host.nextContinuousTripLabel;
  host.selectedDirection = next.direction;
  const list = host.preset.trips.filter(
    (t) =>
      t.patternId === host.activePatternId && t.direction === next.direction,
  );
  const idx = list.findIndex((t) => t.id === next.id);
  host.selectedTripIdx = idx >= 0 ? idx : 0;
  host.applyStepAt(-1, false);
  showDriverNotice(host, `次便へ継続しました: ${nextLabel}`);
}

/** OSC 受信の ON/OFF を切り替える */
export async function toggleDriverOscEnabled(
  host: DriverRuntimeHost,
  enabled: boolean,
): Promise<boolean> {
  if (host.isApplyingOscPort) return false;
  host.isApplyingOscPort = true;
  try {
    const applied = await host.localPose.setEnabled(enabled);
    host.oscEnabled = applied;
    host.localPoseError = "";
    showDriverNotice(
      host,
      applied ? "OSC 座標受信を開始しました" : "OSC 座標受信を停止しました",
    );
    return true;
  } catch (err) {
    host.oscEnabled = host.localPose.isEnabled();
    const msg = err instanceof Error ? err.message : String(err);
    host.localPoseError = msg;
    showDriverNotice(host, `OSC 受信エラー: ${msg}`, "error");
    return false;
  } finally {
    host.isApplyingOscPort = false;
  }
}

/** OSC ポート割当方式（自動空きポート／固定ポート共有）を切り替えて反映する */
export async function selectDriverOscBindMode(
  host: DriverRuntimeHost,
  bindMode: OscBindMode,
): Promise<boolean> {
  if (host.isApplyingOscPort) return false;
  host.isApplyingOscPort = true;
  try {
    const saved = await host.localPose.setBindMode(bindMode);
    host.oscBindMode = saved;
    host.localPoseError = "";
    showDriverNotice(
      host,
      saved === "auto"
        ? "OSC ポート割当を「自動（空きポート）」へ切り替えました"
        : `OSC ポート割当を「固定ポート共有（${host.oscHost}:${host.oscPosePort}）」へ切り替えました`,
    );
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    host.localPoseError = msg;
    showDriverNotice(host, `OSC 受信エラー: ${msg}`, "error");
    return false;
  } finally {
    host.isApplyingOscPort = false;
  }
}

function formatOscConfigSavedNotice(saved: OscConnectionConfigInput): string {
  if (!IS_TAURI) {
    return "OSC 接続設定を保存しました（デスクトップ版起動時に反映されます）";
  }
  if (saved.bindMode === "auto") {
    return "OSC 接続設定を更新し、動的ポート（OSCQuery）で再接続しました";
  }
  return `OSC 接続先を ${saved.host}:${saved.port} に変更して再接続しました`;
}

/** OSC 接続設定（方式・ホスト・ポート）を保存し、ローカル受信へ再接続する */
export async function applyDriverOscConfig(
  host: DriverRuntimeHost,
  input: OscConnectionConfigInput,
): Promise<boolean> {
  if (host.isApplyingOscPort) return false;
  host.isApplyingOscPort = true;
  try {
    const saved = await host.localPose.applyConnectionConfig(input);
    host.oscBindMode = saved.bindMode;
    host.oscHost = saved.host;
    host.oscPosePort = saved.port;
    host.localPoseError = "";
    showDriverNotice(host, formatOscConfigSavedNotice(saved));
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    host.localPoseError = msg;
    showDriverNotice(host, `OSC 受信エラー: ${msg}`, "error");
    return false;
  } finally {
    host.isApplyingOscPort = false;
  }
}

/** OSC 接続設定を既定値（自動空きポート・127.0.0.1・9001）へ戻して再接続する */
export function resetDriverOscConfig(
  host: DriverRuntimeHost,
): Promise<boolean> {
  return applyDriverOscConfig(host, {
    bindMode: DEFAULT_OSC_BIND_MODE,
    host: DEFAULT_OSC_POSE_HOST,
    port: DEFAULT_OSC_POSE_PORT,
  });
}

/** OSC 受信ポートを保存し、ローカル受信・共有リレーへ再接続する */
export async function applyDriverOscPosePort(
  host: DriverRuntimeHost,
  port: number,
): Promise<boolean> {
  return applyDriverOscConfig(host, {
    bindMode: host.oscBindMode,
    host: host.oscHost,
    port,
  });
}

/** グローバルキー監視状態を Rust 側へ同期する */
export async function syncDriverGlobalKeysToRust(
  enabled: boolean,
): Promise<void> {
  if (!IS_TAURI) return;
  try {
    await invoke("set_global_keys_enabled", { enabled });
  } catch (err) {
    console.error("Failed to sync global keys state:", err);
  }
}

/** 運転画面のキーボード操作コードを振り分ける */
function dispatchDriverShortcutKey(
  host: DriverRuntimeHost,
  code: string,
): void {
  if (host.currentView !== "driver" || isShortcutBlockedByUi()) return;
  if (code === "Shift+ArrowRight") host.triggerPrimaryNext();
  else if (code === "ArrowRight") {
    if (host.preset.doorOperationEnabled) {
      host.advanceStep();
    } else {
      host.triggerPrimaryNext();
    }
  } else if (code === "ArrowLeft") host.retreatStep();
  else host.triggerInterruptByKey(code);
}

/** アプリ起動時のリスナー・タイマー・OSC・クラウド地図読込をマウントする */
export function mountDriverRuntime(host: DriverRuntimeHost): () => void {
  const handleKeyDown = (e: KeyboardEvent): void => {
    if (host.currentView !== "driver" || isShortcutBlockedByUi()) return;
    if (e.code === "ArrowRight" && e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) host.triggerPrimaryNext();
      return;
    }
    if (e.code === "ArrowRight" || e.code === "ArrowLeft") e.preventDefault();
    if ((!IS_TAURI || !host.globalKeysEnabled) && !e.repeat) {
      dispatchDriverShortcutKey(host, e.code);
    }
  };
  const handleBeforeUnload = (e: BeforeUnloadEvent): void => {
    if (host.hasAnyDirtyPreset && !host.isReloading) {
      e.preventDefault();
      e.returnValue = "";
    }
  };

  window.addEventListener("keydown", handleKeyDown);
  if (!IS_TAURI) window.addEventListener("beforeunload", handleBeforeUnload);
  else void syncDriverGlobalKeysToRust(host.globalKeysEnabled);

  host.update.checkOnStartup();
  host.restoreRecentPresets();
  const timer = setInterval(() => {
    host.now = new Date();
  }, 1000);

  let disposed = false;
  let unlistenKey: (() => void) | null = null;
  const unsubscribePose = host.localPose.subscribe((snapshot) => {
    host.currentPose = snapshot;
  }, true);
  if (IS_TAURI) {
    listen<string>("global-key", (ev) => {
      if (host.globalKeysEnabled) dispatchDriverShortcutKey(host, ev.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenKey = fn;
      })
      .catch(() => {});
    void (async () => {
      await host.localPose.syncSharedConfig();
      if (disposed) return;
      host.oscBindMode = host.localPose.getBindMode();
      host.oscHost = host.localPose.getHost();
      host.oscPosePort = host.localPose.getPort();
      host.oscEnabled = host.localPose.isEnabled();
      if (!host.oscEnabled) return;
      try {
        await host.localPose.start();
        if (!disposed) host.localPoseError = "";
      } catch (err) {
        if (!disposed) {
          host.localPoseError =
            err instanceof Error ? err.message : String(err);
        }
      }
    })();
  }
  void loadDriverCloudMapBundle().then((bundle) => {
    if (disposed || !bundle) return;
    host.localPose.setCoordinateTransform(bundle.coordinateTransform);
    host.onTelemetryValidBounds?.(buildDriverTelemetryValidBounds(bundle));
    host.routeGuide.setCloudMapBundle(bundle);
    syncDriverRouteGuide(host);
  });

  const stopBroadcastPolling = host.broadcast.startPolling();
  return () => {
    disposed = true;
    window.removeEventListener("keydown", handleKeyDown);
    if (!IS_TAURI) {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    }
    clearInterval(timer);
    stopBroadcastPolling();
    unlistenKey?.();
    unsubscribePose();
    host.localPose.dispose();
    host.disposeMedia();
  };
}
