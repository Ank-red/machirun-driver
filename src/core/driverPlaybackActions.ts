import type { AudioPlayerService } from "./audioPlayer.ts";
import {
  resolveInterruptExecution,
  resolveNextCyclePreset,
  resolveStepTransition,
} from "./driverStepEngine.ts";
import type { PreviousStopTransition } from "./driverStepEngine.ts";
/** DriverState の音声再生・ステップ進行・割り込み実行アクション群 */
import { PresetService } from "./preset.ts";
import { StreamService } from "./stream.ts";
import type {
  ActionStep,
  BusTrip,
  DirectionId,
  LayerOperationValue,
  LoadedPresetItem,
  RoutePreset,
} from "./types.ts";
import type { DriverControlState } from "./typesRuntime.ts";

/** 音声再生アクションが参照する配信・マイク割り込み状態の最小契約 */
export interface DriverPlaybackBroadcastLike {
  readonly streamStatus: { readonly isStreaming: boolean };
  readonly micInjectStatus: { readonly isActive: boolean };
}

/** 音声再生・ステップ遷移アクションが参照・更新する DriverState ホスト境界 */
export interface DriverPlaybackHost {
  readonly driverAudioPlayer: AudioPlayerService;
  readonly broadcast: DriverPlaybackBroadcastLike;
  readonly preset: RoutePreset;
  readonly audioUrls: Record<string, string>;
  readonly effectiveActions: ActionStep[];
  readonly hasPresetActions: boolean;
  readonly currentTrip: BusTrip | null;
  readonly controlState: DriverControlState;
  readonly nextSkipStopIdx: number | null;
  readonly prevStopTransition: PreviousStopTransition | null;
  readonly currentView: "driver" | "editor";
  readonly isDirty: boolean;
  readonly loadedPresets: LoadedPresetItem[];
  activePresetId: string;
  currentActionIdx: number;
  currentStopIdx: number;
  currentMasterStopIdx: number;
  selectedDirection: DirectionId;
  activeLcdGroupNo: string;
  activeLcdSlideIdx: number;
  activeLayerIndices: Record<string, LayerOperationValue>;
  currentPlayingAudioFiles: string[];
  audioNonce: number;
  clampLcdSlideIndex(): void;
  dispatchAudioToRust(): void;
  continueToNextTrip(): void;
  resetOperationState(): void;
  showNotice(message: string, tone?: "info" | "error"): void;
}

/** 再生中の放送音声と配信・マイク割り込み側音声を停止する */
export function stopDriverBroadcastAudio(host: DriverPlaybackHost): void {
  host.driverAudioPlayer.stop();
  host.currentPlayingAudioFiles = [];
  if (
    host.broadcast.streamStatus.isStreaming ||
    host.broadcast.micInjectStatus.isActive
  ) {
    void StreamService.clearAudio().catch(() => {});
  }
}

/** 指定スロットまたは音声 ID のステップ案内音声を再生・Rust 送出する */
export function playDriverStepAudio(
  host: DriverPlaybackHost,
  playAudioSlots?: string[],
  directAudioId?: string,
  prependAudioId?: string,
): void {
  const { urls, fileNames } = PresetService.resolveStepAudios({
    preset: host.preset,
    audioUrls: host.audioUrls,
    stopIndex: host.currentMasterStopIdx,
    playAudioSlots,
    directAudioId,
    direction: host.selectedDirection,
    prependAudioId,
  });
  if (fileNames.length > 0 || urls.length > 0) {
    // RTMP 配信中は PC スピーカー出力を止め、配信（および有効時はマイク割り込み）のみへ出力する
    if (host.broadcast.streamStatus.isStreaming) {
      host.driverAudioPlayer.stop();
    } else {
      host.driverAudioPlayer.playUrls(urls);
    }
    host.currentPlayingAudioFiles = fileNames;
    if (fileNames.length > 0) {
      host.audioNonce++;
      host.dispatchAudioToRust();
    } else if (
      host.broadcast.streamStatus.isStreaming ||
      host.broadcast.micInjectStatus.isActive
    ) {
      void StreamService.clearAudio().catch(() => {});
    }
  } else {
    stopDriverBroadcastAudio(host);
  }
}

/** 対象インデックスのステップ状態を反映し、必要に応じて音声を再生する */
export function applyDriverStepAt(
  host: DriverPlaybackHost,
  targetIdx: number,
  shouldPlayAudio: boolean,
  forceResetSlide: boolean = false,
): void {
  const next = resolveStepTransition({
    preset: host.preset,
    effectiveActions: host.effectiveActions,
    tripStopCount: host.currentTrip?.stops.length ?? 0,
    currentActionIdx: host.currentActionIdx,
    targetIdx,
    activeLcdGroupNo: host.activeLcdGroupNo,
    forceResetSlide,
  });
  host.currentActionIdx = next.actionIdx;
  host.currentStopIdx = next.stopIdx;
  host.currentMasterStopIdx = next.masterStopIdx;
  host.activeLcdGroupNo = next.lcdGroupNo;
  if (next.resetSlide) host.activeLcdSlideIdx = 0;
  host.clampLcdSlideIndex();
  host.activeLayerIndices = next.layerIndices;
  if (shouldPlayAudio && next.step) {
    playDriverStepAudio(
      host,
      next.step.playAudioSlots,
      next.step.playAudioId,
      next.step.prependAudioId,
    );
  } else {
    stopDriverBroadcastAudio(host);
  }
}

/** 主操作（次ステップまたは次便継続）を実行する */
export function triggerDriverPrimaryNext(host: DriverPlaybackHost): void {
  const ctrl = host.controlState;
  if (ctrl.nextActionKind === "step" && ctrl.nextTargetIdx >= 0) {
    applyDriverStepAt(host, ctrl.nextTargetIdx, true);
  } else if (ctrl.nextActionKind === "next_trip") {
    host.continueToNextTrip();
  }
}

/** 次の停留所先頭アクションへスキップする */
export function skipDriverToNextStop(host: DriverPlaybackHost): void {
  if (
    !host.currentTrip ||
    !host.hasPresetActions ||
    host.nextSkipStopIdx === null
  ) {
    return;
  }
  const targetIdx = PresetService.findFirstActionIndexForStop(
    host.preset,
    host.effectiveActions,
    host.nextSkipStopIdx,
    Math.max(0, host.currentTrip.stops.length - 1),
  );
  if (targetIdx >= 0) applyDriverStepAt(host, targetIdx, true);
}

/** 未保存変更がない場合に次の読み込み済みプリセットへ循環切替する */
export function cycleDriverPreset(host: DriverPlaybackHost): void {
  if (host.currentView !== "driver") {
    host.showNotice("車載器画面以外ではプリセット切替を実行できません");
    return;
  }
  if (host.isDirty) {
    host.showNotice("未保存の変更があるためプリセットを切り替えられません");
    return;
  }
  const nextPreset = resolveNextCyclePreset(
    host.loadedPresets,
    host.activePresetId,
  );
  if (!nextPreset) {
    host.showNotice("切り替え可能な他のプリセットがありません");
    return;
  }
  host.activePresetId = nextPreset.id;
  host.resetOperationState();
  host.showNotice(
    `プリセットを「${nextPreset.preset.meta.name || nextPreset.fileName}」へ切り替えました`,
  );
}

/** 割り込みショートカットキーに対応する放送・LCD 切替を実行する */
export function triggerDriverInterruptByKey(
  host: DriverPlaybackHost,
  keyCode: string,
): void {
  if (!host.currentTrip || host.currentActionIdx < 0) return;
  const res = resolveInterruptExecution({
    preset: host.preset,
    audioUrls: host.audioUrls,
    currentMasterStopIdx: host.currentMasterStopIdx,
    selectedDirection: host.selectedDirection,
    keyCode,
  });
  if (!res) return;
  if (res.nextLcdGroupNo !== null) {
    if (host.activeLcdGroupNo !== res.nextLcdGroupNo) {
      host.activeLcdGroupNo = res.nextLcdGroupNo;
      host.activeLcdSlideIdx = 0;
    }
    host.clampLcdSlideIndex();
  }
  if (res.urls.length > 0 || res.fileNames.length > 0) {
    if (host.broadcast.streamStatus.isStreaming) {
      host.driverAudioPlayer.stop();
    } else {
      host.driverAudioPlayer.playUrls(res.urls);
    }
    host.currentPlayingAudioFiles = res.fileNames;
    if (res.fileNames.length > 0) {
      host.audioNonce++;
      host.dispatchAudioToRust();
    } else if (
      host.broadcast.streamStatus.isStreaming ||
      host.broadcast.micInjectStatus.isActive
    ) {
      void StreamService.clearAudio().catch(() => {});
    }
  } else if (res.anyExplicitMute) {
    stopDriverBroadcastAudio(host);
  }
}
