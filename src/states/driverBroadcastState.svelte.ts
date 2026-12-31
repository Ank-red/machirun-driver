/** 車載器の直接 RTMP 配信およびマイク割り込み放送の状態管理スライス */
import { LcdSyncService } from "../core/lcdSync.ts";
import { MIC_INJECT_NO_MIC_ID, MicInjectService } from "../core/micInject.ts";
import { StreamService } from "../core/stream.ts";
import type {
  MicInjectDeviceOption,
  MicInjectSettings,
  MicInjectStatus,
  StreamSettings,
  StreamStatus,
} from "../core/typesRuntime.ts";

/** DriverBroadcastState が親状態と連携するためのコールバック群 */
export interface DriverBroadcastDeps {
  getAudioBlobs: () => Record<string, Uint8Array>;
  syncLcdFrameForce: () => Promise<void>;
  onNotice: (message: string) => void;
}

async function tryWriteClipboardText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 直接 RTMP 配信・マイク割り込み放送（Windows VB-Cable / Linux PipeWire）の
 * 設定・稼働ステータス・定期ポーリングを一元管理するスライス
 */
export class DriverBroadcastState {
  private readonly deps: DriverBroadcastDeps;

  /** 直接 RTMP 配信の設定 */
  streamSettings = $state<StreamSettings>(StreamService.loadSettings());

  /** 直接 RTMP 配信の稼働ステータス */
  streamStatus = $state<StreamStatus>({
    isStreaming: false,
    rtmpUrl: "",
    lastError: "",
    ffmpegAvailable: false,
  });

  /** 配信開始・停止の切り替え中フラグ */
  isTogglingStream = $state(false);

  /** マイク割り込み放送（補助モード）の設定 */
  micInjectSettings = $state<MicInjectSettings>(
    MicInjectService.loadSettings(),
  );

  /** マイク割り込み放送の稼働ステータス */
  micInjectStatus = $state<MicInjectStatus>(
    MicInjectService.createInitialStatus(),
  );

  /** マイク割り込み放送の選択候補（Windows: 物理マイク / Linux: PipeWire ノード） */
  micInjectTargets = $state<MicInjectDeviceOption[]>([]);

  /** マイク割り込み放送の ON/OFF 切り替え中フラグ */
  isTogglingMicInject = $state(false);

  /** マイク割り込み放送のデバイス／ノード再検出中フラグ */
  isRefreshingMicInject = $state(false);

  constructor(deps: DriverBroadcastDeps) {
    this.deps = deps;
  }

  /** 起動時のステータス取得と 3 秒間隔の稼働ポーリングを開始し、停止関数を返す */
  startPolling(): () => void {
    void StreamService.setVolume(this.streamSettings.audioVolume);
    void StreamService.getStatus().then((s) => {
      this.streamStatus = s;
    });
    void this.refreshMicInjectInfo();

    const timer = setInterval(() => {
      if (this.streamStatus.isStreaming) {
        void StreamService.getStatus().then((s) => {
          if (!s.isStreaming && s.lastError) {
            this.deps.onNotice(`配信が停止しました: ${s.lastError}`);
          }
          this.streamStatus = s;
        });
      }
      if (this.micInjectStatus.isActive) {
        const prev = this.micInjectStatus;
        void MicInjectService.getStatus().then((s) => {
          this.notifyMicInjectTransition(prev, s);
          this.micInjectStatus = s;
        });
      }
    }, 3000);

    return () => {
      clearInterval(timer);
    };
  }

  private notifyMicInjectTransition(
    prev: MicInjectStatus,
    next: MicInjectStatus,
  ): void {
    if (!next.isActive && next.lastError) {
      this.deps.onNotice(`マイク割り込み放送が停止しました: ${next.lastError}`);
      return;
    }
    if (next.platform !== "linux" || !next.isActive) return;
    if (!prev.isConnected && next.isConnected) {
      this.deps.onNotice(
        `マイク割り込み放送が ${next.connectedTargetName || "ターゲット"} へ自動接続されました`,
      );
    } else if (prev.isConnected && !next.isConnected) {
      this.deps.onNotice(
        "接続先が終了したため待機モードに戻りました（再起動すると自動再接続します）",
      );
    } else if (
      prev.isConnected &&
      next.isConnected &&
      prev.connectedTargetName &&
      next.connectedTargetName &&
      prev.connectedTargetName !== next.connectedTargetName
    ) {
      this.deps.onNotice(
        `マイク割り込み放送の接続先を ${next.connectedTargetName} へ再接続しました`,
      );
    }
  }

  /** 配信設定を保存する */
  saveStreamSettings(): void {
    StreamService.saveSettings($state.snapshot(this.streamSettings));
  }

  /** 配信音声の音量を保存し、Rust 側の配信エンジンへリアルタイム反映する */
  updateStreamVolume(): void {
    const snapshot = $state.snapshot(this.streamSettings);
    StreamService.saveSettings(snapshot);
    void StreamService.setVolume(snapshot.audioVolume);
  }

  /** 直接 RTMP 配信を開始または停止する */
  async toggleStream(): Promise<void> {
    if (this.isTogglingStream) return;
    this.isTogglingStream = true;
    try {
      if (this.streamStatus.isStreaming) {
        this.streamStatus = await StreamService.stop();
      } else {
        const snapshot = $state.snapshot(this.streamSettings);
        StreamService.saveSettings(snapshot);
        await LcdSyncService.registerAudioBlobs(this.deps.getAudioBlobs());
        await this.deps.syncLcdFrameForce();
        this.streamStatus = await StreamService.start(snapshot);
        if (this.streamStatus.isStreaming) {
          const watchUrl = StreamService.buildWatchUrl(snapshot);
          const copied = await tryWriteClipboardText(watchUrl);
          this.deps.onNotice(
            copied
              ? "配信を開始し、視聴URLをコピーしました。VRChatの動画プレイヤーに貼り付けてください。"
              : "配信を開始しました。視聴URLをVRChatの動画プレイヤーに貼り付けてください。",
          );
        }
      }
    } catch (err) {
      this.deps.onNotice(`配信エラー: ${String(err)}`);
      this.streamStatus = await StreamService.getStatus();
    } finally {
      this.isTogglingStream = false;
    }
  }

  /** VRChat 動画プレイヤー用の視聴 URL をクリップボードへコピーする */
  async copyWatchUrl(): Promise<void> {
    const url = StreamService.buildWatchUrl(
      $state.snapshot(this.streamSettings),
    );
    const copied = await tryWriteClipboardText(url);
    if (copied) {
      this.deps.onNotice("VRChat視聴用URLをコピーしました");
    } else {
      this.deps.onNotice(
        `クリップボードへのコピーに失敗しました (URL: ${url})`,
      );
    }
  }

  /** マイク割り込み放送のステータスおよび接続候補を再取得する */
  async refreshMicInjectInfo(): Promise<void> {
    if (this.isRefreshingMicInject) return;
    this.isRefreshingMicInject = true;
    try {
      const [status, targets] = await Promise.all([
        MicInjectService.getStatus(),
        MicInjectService.listTargets(),
      ]);
      this.micInjectStatus = status;
      this.micInjectTargets = targets;
      const savedTargetId = this.micInjectSettings.targetId;
      if (
        status.platform === "windows" &&
        savedTargetId !== "" &&
        savedTargetId !== MIC_INJECT_NO_MIC_ID &&
        !targets.some((t) => t.id === savedTargetId)
      ) {
        this.micInjectSettings = {
          ...$state.snapshot(this.micInjectSettings),
          targetId: "",
        };
        MicInjectService.saveSettings($state.snapshot(this.micInjectSettings));
      }
    } catch (err) {
      console.error("Failed to refresh mic inject info:", err);
    } finally {
      this.isRefreshingMicInject = false;
    }
  }

  /** マイク割り込み設定を保存する */
  async saveMicInjectSettings(reconnectIfActive = false): Promise<void> {
    const snapshot = $state.snapshot(this.micInjectSettings);
    MicInjectService.saveSettings(snapshot);
    if (
      reconnectIfActive &&
      this.micInjectStatus.isActive &&
      !this.isTogglingMicInject
    ) {
      this.isTogglingMicInject = true;
      try {
        this.micInjectStatus = await MicInjectService.start(snapshot);
      } catch (err) {
        this.deps.onNotice(`マイク放送の再接続エラー: ${String(err)}`);
        this.micInjectStatus = await MicInjectService.getStatus();
      } finally {
        this.isTogglingMicInject = false;
      }
    }
  }

  /** マイク割り込み放送の音量・ダッキング設定を保存し、Rust 側へ即座に反映する */
  updateMicInjectVolumes(): void {
    const snapshot = $state.snapshot(this.micInjectSettings);
    MicInjectService.saveSettings(snapshot);
    void MicInjectService.setVolumes(
      snapshot.broadcastVolume,
      snapshot.micVolume,
      snapshot.duckingMode,
    );
  }

  /** マイク割り込み放送を開始または停止する */
  async toggleMicInject(): Promise<void> {
    if (this.isTogglingMicInject) return;
    this.isTogglingMicInject = true;
    try {
      if (this.micInjectStatus.isActive) {
        this.micInjectStatus = await MicInjectService.stop();
        this.deps.onNotice("マイク割り込み放送を停止しました");
      } else {
        const snapshot = $state.snapshot(this.micInjectSettings);
        MicInjectService.saveSettings(snapshot);
        await LcdSyncService.registerAudioBlobs(this.deps.getAudioBlobs());
        this.micInjectStatus = await MicInjectService.start(snapshot);
        if (this.micInjectStatus.platform === "linux") {
          this.deps.onNotice(
            this.micInjectStatus.isConnected
              ? `マイク割り込み放送を開始しました（接続先: ${this.micInjectStatus.connectedTargetName}）`
              : "マイク割り込み放送を開始しました（VRChat の起動を待機中）",
          );
        } else {
          this.deps.onNotice(
            "マイク割り込み放送を開始しました。VRChat 側のマイク入力に CABLE Output を選択してください。",
          );
        }
      }
    } catch (err) {
      this.deps.onNotice(`マイク放送エラー: ${String(err)}`);
      this.micInjectStatus = await MicInjectService.getStatus();
    } finally {
      this.isTogglingMicInject = false;
    }
  }

  /** マイク割り込み放送へ動作確認用のテストチャイム音を送出する */
  async playMicInjectTestTone(): Promise<void> {
    try {
      await MicInjectService.playTestTone();
    } catch (err) {
      this.deps.onNotice(`テスト音再生エラー: ${String(err)}`);
    }
  }
}
