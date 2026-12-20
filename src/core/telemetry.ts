/** オプトイン式・E2EE 匿名移動ログ収集サービス（Navigator と完全同一形式） */

// --- 外部・標準モジュール import ---

import { TelemetryCollector } from "@ankred/toolkit-machirun/telemetry";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  IS_TAURI,
  readStorageBoolean,
  writeStorageBoolean,
} from "./platform.ts";

// --- 型インポート ---

import type {
  EncryptedTelemetryEnvelope,
  PositionSample,
  TelemetryPublicKeyConfig,
} from "@ankred/toolkit-machirun";
import type { UnlistenFn } from "@tauri-apps/api/event";

// --- 定数 ---

/** 匿名移動ログ収集のオプトイン設定を保持する localStorage キー（既定 false） */
export const TELEMETRY_OPT_IN_STORAGE_KEY = "machirun_driver_telemetry_opt_in";

/** Rust 側ループバック限定 OSC `/usercamera/Pose` 受信イベント名 */
export const EVENT_OSC_POSE = "machirun://osc-pose";

/** ループバック限定 OSC 受信の既定ポート（VRChat OSC 既定送信先） */
export const DEFAULT_OSC_POSE_PORT = 9001;

// --- 型・インターフェース定義 ---

/** Rust 側 `osc_pose` サービスから通知される座標ペイロード */
export interface OscPosePayload {
  /** ワールド X 座標（メートル） */
  x: number;
  /** ワールド Y 座標（メートル） */
  y: number;
  /** ワールド Z 座標（メートル） */
  z: number;
  /** ヨー角（度、任意） */
  yawDeg?: number;
  /** 受信時刻（Unix ミリ秒） */
  timestampMs: number;
}

// --- 公開クラス ---

/**
 * `@ankred/toolkit-machirun/telemetry` の `TelemetryCollector` を用い、
 * 既定 OFF（Fail-Closed）で VRChat ループバック OSC 座標の匿名収集を行うサービス
 */
export class DriverTelemetryService {
  private readonly collector: TelemetryCollector;
  private unlistenPose: UnlistenFn | null = null;
  private listening = false;

  constructor(options?: {
    recipientKey?: TelemetryPublicKeyConfig;
    onFlush?: (envelope: EncryptedTelemetryEnvelope) => void | Promise<void>;
  }) {
    const initialOptIn = DriverTelemetryService.loadOptIn();
    this.collector = new TelemetryCollector({
      optedIn: initialOptIn,
      recipientKey: options?.recipientKey,
      onFlush: options?.onFlush,
    });
  }

  /**
   * 保存済みのオプトイン設定を読み込む（未設定時は必ず false）
   */
  static loadOptIn(): boolean {
    return readStorageBoolean(TELEMETRY_OPT_IN_STORAGE_KEY, false);
  }

  /**
   * 現在のオプトイン同意状態を返す
   */
  get optedIn(): boolean {
    return this.collector.optedIn;
  }

  /**
   * メモリバッファ内の未送信匿名サンプル件数を返す
   */
  get bufferedCount(): number {
    return this.collector.bufferedCount;
  }

  /**
   * オプトイン状態を変更・永続化し、Tauri 環境ではループバック限定 OSC 受信の開始／停止を連動する
   * @param enabled 収集を有効化する場合は true
   * @param port 受信ポート（既定 9001、127.0.0.1 固定）
   */
  async setOptedIn(
    enabled: boolean,
    port: number = DEFAULT_OSC_POSE_PORT,
  ): Promise<void> {
    const next = enabled === true;
    writeStorageBoolean(TELEMETRY_OPT_IN_STORAGE_KEY, next);
    this.collector.setOptedIn(next);

    if (!IS_TAURI) return;
    if (next) {
      await this.startOscPoseListener(port);
    } else {
      await this.stopOscPoseListener();
    }
  }

  /**
   * 位置サンプルを手動投入する（未同意時は Fail-Closed で完全 No-Op）
   * @param sample 投入する位置サンプル
   * @returns 記録された場合は true
   */
  recordSample(sample: PositionSample): boolean {
    return this.collector.recordSample(sample);
  }

  /**
   * 蓄積された匿名位置サンプルを E2EE 封筒化して出力する（未同意・鍵未設定時は null）
   */
  flush(): Promise<EncryptedTelemetryEnvelope | null> {
    return this.collector.flush();
  }

  /**
   * バッファとセッション ID を即時破棄する
   */
  clear(): void {
    this.collector.clear();
  }

  /**
   * ループバック限定 OSC `/usercamera/Pose` 受信およびイベント購読を開始する
   */
  async startOscPoseListener(
    port: number = DEFAULT_OSC_POSE_PORT,
  ): Promise<void> {
    if (!IS_TAURI || !this.collector.optedIn || this.listening) return;
    this.unlistenPose = await listen<OscPosePayload>(
      EVENT_OSC_POSE,
      (event) => {
        const p = event.payload;
        this.collector.recordSample({
          timestampMs: p.timestampMs,
          x: p.x,
          y: p.y,
          z: p.z,
          yawDeg: p.yawDeg,
          source: "osc",
        });
      },
    );
    try {
      await invoke("start_osc_pose_listener", { port });
      this.listening = true;
    } catch (err) {
      this.unlistenPose?.();
      this.unlistenPose = null;
      throw err;
    }
  }

  /**
   * ループバック限定 OSC 受信およびイベント購読を停止する
   */
  async stopOscPoseListener(): Promise<void> {
    this.unlistenPose?.();
    this.unlistenPose = null;
    this.listening = false;
    if (!IS_TAURI) return;
    await invoke("stop_osc_pose_listener").catch(() => {});
  }
}
