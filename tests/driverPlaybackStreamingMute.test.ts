/** 配信中（RTMP ON）のローカル PC スピーカー出力抑止と通常時・マイク割り込み時の再生制御テスト */
import { describe, expect, test } from "bun:test";
import type { AudioPlayerService } from "../src/core/audioPlayer.ts";
import {
  playDriverStepAudio,
  triggerDriverInterruptByKey,
} from "../src/core/driverPlaybackActions.ts";
import type { DriverPlaybackHost } from "../src/core/driverPlaybackActions.ts";
import { PresetService } from "../src/core/preset.ts";

function createPlaybackHostFixture(params: {
  isStreaming: boolean;
  isMicInjectActive: boolean;
}) {
  const preset = PresetService.createDefault();
  preset.audios = {
    a_stop: { fileName: "stop1.opus", originalName: "stop1.opus" },
    a_intr: { fileName: "intr1.opus", originalName: "intr1.opus" },
  };
  preset.directions.outbound.stops = [
    { id: "s1", name: "町林駅", announceAudioId: "a_stop" },
  ];
  preset.interrupts = [
    {
      id: "intr_1",
      label: "次止まります",
      shortcutKey: "Space",
      playAudioSlots: [],
      playAudioId: "a_intr",
    },
  ];

  const playedUrlBatches: string[][] = [];
  let stopCallCount = 0;
  let rustDispatchCount = 0;

  const fakePlayer = {
    playUrls(urls: string[]) {
      playedUrlBatches.push(urls);
    },
    stop() {
      stopCallCount += 1;
    },
  } as unknown as AudioPlayerService;

  const host: DriverPlaybackHost = {
    driverAudioPlayer: fakePlayer,
    broadcast: {
      streamStatus: { isStreaming: params.isStreaming },
      micInjectStatus: { isActive: params.isMicInjectActive },
    },
    preset,
    audioUrls: {
      a_stop: "blob:mock-stop",
      a_intr: "blob:mock-intr",
    },
    effectiveActions: [],
    hasPresetActions: true,
    currentTrip: {
      id: "t1",
      patternId: "p1",
      direction: "outbound",
      tripNumber: "1",
      operationNumber: "",
      destination: "町林駅",
      stops: [
        { name: "町林駅", arrival: null, departure: "08:00", masterIndex: 0 },
      ],
    },
    controlState: {
      doorOperationEnabled: false,
      isDoorOpen: false,
      openActionIdx: -1,
      closeActionIdx: -1,
      canDoorOpen: false,
      canDoorClose: false,
      nextActionKind: "none",
      nextTargetIdx: -1,
      nextButtonLabel: "完了",
      canPrimaryNext: false,
      statusBadgeLabel: "運行中",
    },
    nextSkipStopIdx: null,
    prevStopTransition: null,
    currentView: "driver",
    isDirty: false,
    loadedPresets: [],
    activePresetId: "preset_1",
    currentActionIdx: 0,
    currentStopIdx: 0,
    currentMasterStopIdx: 0,
    selectedDirection: "outbound",
    activeLcdGroupNo: "1",
    activeLcdSlideIdx: 0,
    activeLayerIndices: {},
    currentPlayingAudioFiles: [],
    audioNonce: 0,
    clampLcdSlideIndex() {},
    dispatchAudioToRust() {
      rustDispatchCount += 1;
    },
    continueToNextTrip() {},
    resetOperationState() {},
    showNotice() {},
  };

  return {
    host,
    getPlayedUrlBatches: () => playedUrlBatches,
    getStopCallCount: () => stopCallCount,
    getRustDispatchCount: () => rustDispatchCount,
  };
}

describe("配信中（RTMP ON）と通常・マイク割り込み単独時の放送音声ルーティング", () => {
  test("RTMP 配信中はローカルスピーカー再生を抑止し、Rust 送出（配信および有効時の VB-Cable 出力）のみ行う", () => {
    const fx = createPlaybackHostFixture({
      isStreaming: true,
      isMicInjectActive: true,
    });

    playDriverStepAudio(fx.host, undefined, "a_stop");
    expect(fx.getPlayedUrlBatches()).toHaveLength(0);
    expect(fx.getStopCallCount()).toBe(1);
    expect(fx.getRustDispatchCount()).toBe(1);
    expect(fx.host.currentPlayingAudioFiles).toEqual(["stop1.opus"]);

    triggerDriverInterruptByKey(fx.host, "Space");
    expect(fx.getPlayedUrlBatches()).toHaveLength(0);
    expect(fx.getStopCallCount()).toBe(2);
    expect(fx.getRustDispatchCount()).toBe(2);
    expect(fx.host.currentPlayingAudioFiles).toEqual(["intr1.opus"]);
  });

  test("RTMP 配信 OFF 時（通常運転・VB-Cable マイク割り込み単独時）は PC スピーカーと Rust 送出の両方を実行する", () => {
    const fx = createPlaybackHostFixture({
      isStreaming: false,
      isMicInjectActive: true,
    });

    playDriverStepAudio(fx.host, undefined, "a_stop");
    expect(fx.getPlayedUrlBatches()).toEqual([["blob:mock-stop"]]);
    expect(fx.getRustDispatchCount()).toBe(1);

    triggerDriverInterruptByKey(fx.host, "Space");
    expect(fx.getPlayedUrlBatches()).toEqual([
      ["blob:mock-stop"],
      ["blob:mock-intr"],
    ]);
    expect(fx.getRustDispatchCount()).toBe(2);
  });
});
