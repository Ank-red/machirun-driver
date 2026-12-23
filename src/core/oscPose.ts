/** ローカルループバック OSC 受信・Machirun アプリ間共有リレー管理および位置追跡サービス */

// --- 外部・標準モジュール import ---

import {
  CameraPoseMotionDetector,
  PositionTracker,
} from "@ankred/toolkit-machirun/position";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { IS_TAURI, readStorageString, writeStorageString } from "./platform.ts";

// --- 型インポート ---

import type {
  PositionSample,
  PositionSnapshot,
  WorldCoordinateTransform,
} from "@ankred/toolkit-machirun";
import type { PositionListener } from "@ankred/toolkit-machirun/position";
import type { UnlistenFn } from "@tauri-apps/api/event";

// --- 定数 ---

/** OSC 受信ポート番号を保持する localStorage キー（既定 9001） */
export const OSC_POSE_PORT_STORAGE_KEY = "machirun_driver_osc_pose_port";

/** Rust 側ループバック限定 OSC `/usercamera/Pose` 受信イベント名 */
export const EVENT_OSC_POSE = "machirun://osc-pose";

/** Rust 側 OSC 受信リレー稼働状態変化イベント名 */
export const EVENT_OSC_POSE_STATUS = "machirun://osc-pose-status";

/** ループバック限定 OSC 受信の最小有効ポート番号 */
export const MIN_OSC_POSE_PORT = 1;

/** ループバック限定 OSC 受信の最大有効ポート番号 */
export const MAX_OSC_POSE_PORT = 65535;

/** ループバック限定 OSC 受信の既定ポート（VRChat OSC 既定送信先） */
export const DEFAULT_OSC_POSE_PORT = 9001;

// --- 型・インターフェース定義 ---

/** OSC 受信リレーの動作モード（Rust 側 `OscRelayMode` と 1:1 対応） */
export type OscRelayMode = "stopped" | "leader" | "follower" | "conflict";

/** Rust 側 `osc_pose` サービスから返却・通知されるリレー状態 */
export interface OscPoseStatus {
  /** 現在のリレー動作モード */
  mode: OscRelayMode;
  /** 対象ループバックポート番号（1〜65535） */
  port: number;
  /** 共有元または自身が保持中の Leader ポート番号（停止・競合時は `null`） */
  leaderPort: number | null;
  /** Leader 稼働時の現在購読者数（0〜16） */
  subscriberCount: number;
  /** エラーメッセージ（正常時は `null`） */
  error: string | null;
}

/** Rust 側 `osc_pose` サービスから通知される座標ペイロード */
export interface OscPosePayload {
  /** ワールド X 座標（メートル） */
  x: number;
  /** ワールド Y 座標（メートル） */
  y: number;
  /** ワールド Z 座標（メートル） */
  z: number;
  /** ピッチ角（度、X 軸回転、任意） */
  pitchDeg?: number;
  /** ヨー角（度、任意、0〜360） */
  yawDeg?: number;
  /** ロール角（度、Z 軸回転、任意） */
  rollDeg?: number;
  /** 受信時刻（Unix ミリ秒） */
  timestampMs: number;
}

/** `DriverLocalPoseService` の初期化オプション */
export interface DriverLocalPoseServiceOptions {
  /** 初期受信ポート（省略時は localStorage 保存値または 9001） */
  readonly port?: number;
  /** 真北基準 CoG 算出に用いるワールド⇔地理座標変換（省略可） */
  readonly coordinateTransform?: WorldCoordinateTransform;
  /** 平滑化・速度算出・自動方位補正済みの `PositionSnapshot` 転送先（テレメトリ送信器等、省略可） */
  readonly onSnapshot?: (snapshot: PositionSnapshot) => void;
  /** OSC リレー稼働状態の変化通知コールバック（省略可） */
  readonly onStatusChange?: (status: OscPoseStatus) => void;
  /** OSC 待受開始失敗などのエラー通知コールバック（省略可） */
  readonly onError?: (err: unknown) => void;
}

// --- 公開関数 ---

/**
 * ポート入力文字列または数値を厳格検証する（1〜65535 の整数のみ許可）
 * @param raw 入力値
 * @returns 有効なポート番号（不正時は `null`）
 */
export function parseOscPosePortInput(raw: string | number): number | null {
  if (typeof raw === "number") {
    if (
      !Number.isInteger(raw) ||
      raw < MIN_OSC_POSE_PORT ||
      raw > MAX_OSC_POSE_PORT
    ) {
      return null;
    }
    return raw;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < MIN_OSC_POSE_PORT ||
    parsed > MAX_OSC_POSE_PORT
  ) {
    return null;
  }
  return parsed;
}

/**
 * 任意の値を安全な OSC 受信ポート番号へ正規化する（範囲外・不正時は既定値）
 * @param raw 検証対象の値
 * @param fallback 不正時のフォールバック値（既定 `9001`）
 */
export function normalizeOscPosePort(
  raw: unknown,
  fallback: number = DEFAULT_OSC_POSE_PORT,
): number {
  if (typeof raw === "string" || typeof raw === "number") {
    const parsed = parseOscPosePortInput(raw);
    if (parsed !== null) return parsed;
  }
  return fallback;
}

// --- 公開クラス ---

/**
 * ローカルループバック OSC（`127.0.0.1:<port>`、外部通信ゼロ）の受信・
 * Machirun アプリ間共有リレー状態と、`@ankred/toolkit-machirun/position` の
 * `PositionTracker`（速度ベクトル方位自動補正付き）を管理するサービス
 *
 * テレメトリ送信の ON/OFF とは完全に分離されており、アプリ終了または明示停止時のみ解放する。
 */
export class DriverLocalPoseService {
  private readonly motionDetector = new CameraPoseMotionDetector();
  private tracker: PositionTracker;
  private coordinateTransform?: WorldCoordinateTransform;
  private onSnapshot?: (snapshot: PositionSnapshot) => void;
  private readonly onStatusChange?: (status: OscPoseStatus) => void;
  private readonly onError?: (err: unknown) => void;
  private readonly listeners = new Set<PositionListener>();
  private readonly statusListeners = new Set<(status: OscPoseStatus) => void>();
  private unlistenPose: UnlistenFn | null = null;
  private unlistenStatus: UnlistenFn | null = null;
  private trackerUnsubscribe: (() => void) | null = null;
  private listening = false;
  private startPromise: Promise<void> | null = null;
  private lifecycleQueue: Promise<void> = Promise.resolve();
  private status: OscPoseStatus;
  private disposed = false;

  /**
   * 保存済みの OSC 受信ポート番号を読み込む（未保存・不正時は既定 `9001`）
   */
  static loadPort(): number {
    return normalizeOscPosePort(readStorageString(OSC_POSE_PORT_STORAGE_KEY));
  }

  /**
   * OSC 受信ポート番号を検証して localStorage へ保存する
   * @param port 保存するポート番号（1〜65535）
   * @returns 保存したポート番号
   */
  static savePort(port: number): number {
    const valid = parseOscPosePortInput(port);
    if (valid === null) {
      throw new Error(
        `OSC 受信ポート番号は ${MIN_OSC_POSE_PORT}〜${MAX_OSC_POSE_PORT} の整数で指定してください`,
      );
    }
    writeStorageString(OSC_POSE_PORT_STORAGE_KEY, String(valid));
    return valid;
  }

  /**
   * ローカル位置追跡サービスを初期化する
   * @param options 座標変換・スナップショット転送・状態変化通知・エラー通知オプション
   */
  constructor(options?: DriverLocalPoseServiceOptions) {
    const initialPort = normalizeOscPosePort(
      options?.port ?? DriverLocalPoseService.loadPort(),
    );
    this.coordinateTransform = options?.coordinateTransform;
    this.onSnapshot = options?.onSnapshot;
    this.onStatusChange = options?.onStatusChange;
    this.onError = options?.onError;
    this.status = {
      mode: "stopped",
      port: initialPort,
      leaderPort: null,
      subscriberCount: 0,
      error: null,
    };
    this.tracker = this.createTracker();
  }

  /**
   * 現在設定されている受信ポート番号を返す
   */
  getPort(): number {
    return this.status.port;
  }

  /**
   * 現在の OSC 受信リレー状態スナップショットを返す
   */
  getStatus(): OscPoseStatus {
    return { ...this.status };
  }

  /**
   * OSC 受信リレー状態の変化を購読する
   * @param listener 状態通知先コールバック
   * @param emitImmediately 登録直後に現在状態を即通知するか（既定 `true`）
   * @returns 購読解除関数
   */
  subscribeStatus(
    listener: (status: OscPoseStatus) => void,
    emitImmediately = true,
  ): () => void {
    this.statusListeners.add(listener);
    if (emitImmediately) {
      listener(this.getStatus());
    }
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /**
   * 平滑化・速度算出・自動方位補正済み `PositionSnapshot` の転送先コールバックを設定・差し替える
   * @param handler 転送先コールバック（`null` / `undefined` で解除）
   */
  setSnapshotHandler(
    handler?: ((snapshot: PositionSnapshot) => void) | null,
  ): void {
    this.onSnapshot = handler ?? undefined;
  }

  /**
   * 座標変換パラメータを設定し、真北基準の自動方位補正を最新化する
   * @param transform クラウド地図等から取得した座標変換パラメータ
   */
  setCoordinateTransform(transform?: WorldCoordinateTransform): void {
    if (this.disposed) return;
    if (isSameTransform(this.coordinateTransform, transform)) return;
    const latest = this.tracker.getSnapshot();
    this.coordinateTransform = transform;
    this.trackerUnsubscribe?.();
    this.tracker = this.createTracker();
    if (latest) {
      this.tracker.pushSample({
        timestampMs: latest.timestampMs,
        x: latest.x,
        y: latest.y,
        z: latest.z,
        ...(latest.pitchDeg !== undefined ? { pitchDeg: latest.pitchDeg } : {}),
        yawDeg: latest.rawYawDeg ?? latest.yawDeg,
        ...(latest.rollDeg !== undefined ? { rollDeg: latest.rollDeg } : {}),
        speedMps: latest.speedMps,
        source: latest.source,
        ...(latest.motionHint !== undefined
          ? { motionHint: latest.motionHint }
          : {}),
      });
    }
  }

  /**
   * 最新の平滑化・方位補正済み位置スナップショットを取得する（未受信時は `null`）
   */
  getSnapshot(): PositionSnapshot | null {
    return this.tracker.getSnapshot();
  }

  /**
   * 位置スナップショット更新の購読を開始する
   * @param listener 通知先コールバック
   * @param emitImmediately 登録直後に現在値を即通知するか（既定 `true`）
   * @returns 購読解除関数
   */
  subscribe(listener: PositionListener, emitImmediately = true): () => void {
    this.listeners.add(listener);
    if (emitImmediately) {
      listener(this.tracker.getSnapshot());
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * OSC `/usercamera/Pose` 受信ペイロードをトラッカーへ投入し、
   * 平滑化・速度算出・自動方位補正済みのスナップショットをシンクへ転送する
   * @param payload 受信座標ペイロード
   * @returns 更新後のスナップショット（破棄済み・非有限値時は `null`）
   */
  pushPayload(payload: OscPosePayload): PositionSnapshot | null {
    if (this.disposed) return null;
    if (
      !Number.isFinite(payload.x) ||
      !Number.isFinite(payload.y) ||
      !Number.isFinite(payload.z) ||
      !Number.isFinite(payload.timestampMs)
    ) {
      return null;
    }
    const hasPitch =
      typeof payload.pitchDeg === "number" && Number.isFinite(payload.pitchDeg);
    const hasYaw =
      typeof payload.yawDeg === "number" && Number.isFinite(payload.yawDeg);
    const hasRoll =
      typeof payload.rollDeg === "number" && Number.isFinite(payload.rollDeg);
    const assessment = this.motionDetector.pushPose({
      timestampMs: payload.timestampMs,
      x: payload.x,
      y: payload.y,
      z: payload.z,
      ...(hasPitch ? { rxDeg: payload.pitchDeg } : {}),
      ...(hasYaw ? { ryDeg: payload.yawDeg } : {}),
      ...(hasRoll ? { rzDeg: payload.rollDeg } : {}),
    });
    const sample: PositionSample = {
      timestampMs: payload.timestampMs,
      x: payload.x,
      y: payload.y,
      z: payload.z,
      ...(hasPitch ? { pitchDeg: payload.pitchDeg } : {}),
      ...(hasYaw ? { yawDeg: payload.yawDeg } : {}),
      ...(hasRoll ? { rollDeg: payload.rollDeg } : {}),
      source: "osc",
      ...(assessment.motionHint ? { motionHint: assessment.motionHint } : {}),
    };
    try {
      const snapshot = this.tracker.pushSample(sample);
      this.onSnapshot?.(snapshot);
      return snapshot;
    } catch (err) {
      this.onError?.(err);
      return null;
    }
  }

  /**
   * Tauri 環境でループバック限定 OSC `/usercamera/Pose` 受信および共有リレーを開始する
   * @param port 受信ポート（省略時は保存済みポート / 既定 9001、127.0.0.1 固定）
   */
  async start(port?: number): Promise<void> {
    const targetPort = normalizeOscPosePort(port ?? this.status.port);
    if (this.disposed) return;
    if (!IS_TAURI) {
      this.updateStatus({
        mode: "stopped",
        port: targetPort,
        leaderPort: null,
        subscriberCount: 0,
        error: null,
      });
      return;
    }
    if (this.listening && this.status.port === targetPort) return;
    if (this.startPromise) {
      await this.startPromise;
      return;
    }
    this.startPromise = this.startInternal(targetPort);
    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  /**
   * 指定ポート（省略時は現在ポート）で OSC 受信・共有リレーを再接続する
   * @param port 再接続先ポート番号（1〜65535）
   */
  async restart(port?: number): Promise<void> {
    const targetPort =
      port !== undefined
        ? parseOscPosePortInput(port)
        : normalizeOscPosePort(this.status.port);
    if (targetPort === null) {
      throw new Error(
        `OSC 受信ポート番号は ${MIN_OSC_POSE_PORT}〜${MAX_OSC_POSE_PORT} の整数で指定してください`,
      );
    }
    if (this.disposed) return;

    const run = async (): Promise<void> => {
      if (this.disposed) return;
      if (!IS_TAURI) {
        this.updateStatus({
          mode: "stopped",
          port: targetPort,
          leaderPort: null,
          subscriberCount: 0,
          error: null,
        });
        return;
      }
      await this.stopInternal();
      await this.startInternal(targetPort);
    };

    const next = this.lifecycleQueue.then(run, run);
    this.lifecycleQueue = next.catch(() => {});
    await next;
  }

  /**
   * OSC 受信ポート番号を検証・永続化し、即座に再バインド／再購読を実行する
   * @param port 新しい受信ポート番号（1〜65535）
   * @returns 保存・適用対象の正規化ポート番号
   */
  async setPort(port: number): Promise<number> {
    const valid = DriverLocalPoseService.savePort(port);
    this.updateStatus({
      ...this.status,
      port: valid,
    });
    await this.restart(valid);
    return valid;
  }

  /**
   * ループバック限定 OSC 受信を停止し、イベント購読を解除する
   */
  async stop(): Promise<void> {
    const run = async (): Promise<void> => {
      await this.stopInternal();
    };
    const next = this.lifecycleQueue.then(run, run);
    this.lifecycleQueue = next.catch(() => {});
    await next;
  }

  /**
   * トラッカー・購読・OSC 受信をすべて解放して終了する
   */
  dispose(): void {
    this.disposed = true;
    this.trackerUnsubscribe?.();
    this.trackerUnsubscribe = null;
    this.motionDetector.reset();
    this.tracker.reset();
    this.listeners.clear();
    this.statusListeners.clear();
    void this.stop();
  }

  private async startInternal(targetPort: number): Promise<void> {
    const unlistenPose = await listen<OscPosePayload>(
      EVENT_OSC_POSE,
      (event) => {
        this.pushPayload(event.payload);
      },
    );
    const unlistenStatus = await listen<OscPoseStatus>(
      EVENT_OSC_POSE_STATUS,
      (event) => {
        if (!this.disposed && event.payload) {
          this.updateStatus(normalizeOscPoseStatus(event.payload, targetPort));
        }
      },
    );
    if (this.disposed) {
      unlistenPose();
      unlistenStatus();
      return;
    }
    this.unlistenPose = unlistenPose;
    this.unlistenStatus = unlistenStatus;
    try {
      const result = await invoke<OscPoseStatus | undefined>(
        "start_osc_pose_listener",
        { port: targetPort },
      );
      this.listening = true;
      if (result && typeof result === "object" && "mode" in result) {
        this.updateStatus(normalizeOscPoseStatus(result, targetPort));
      } else {
        this.updateStatus({
          mode: "leader",
          port: targetPort,
          leaderPort: targetPort,
          subscriberCount: 0,
          error: null,
        });
      }
    } catch (err) {
      this.clearEventListeners();
      this.listening = false;
      const errMsg = err instanceof Error ? err.message : String(err);
      this.updateStatus({
        mode: "conflict",
        port: targetPort,
        leaderPort: null,
        subscriberCount: 0,
        error: errMsg,
      });
      this.onError?.(err);
      throw err;
    }
  }

  private async stopInternal(): Promise<void> {
    this.clearEventListeners();
    this.motionDetector.reset();
    this.listening = false;
    if (!IS_TAURI) return;
    await invoke("stop_osc_pose_listener").catch(() => {});
    this.updateStatus({
      mode: "stopped",
      port: this.status.port,
      leaderPort: null,
      subscriberCount: 0,
      error: null,
    });
  }

  private clearEventListeners(): void {
    this.unlistenPose?.();
    this.unlistenPose = null;
    this.unlistenStatus?.();
    this.unlistenStatus = null;
  }

  private updateStatus(next: OscPoseStatus): void {
    this.status = { ...next };
    const snapshot = this.getStatus();
    this.onStatusChange?.(snapshot);
    for (const listener of this.statusListeners) {
      listener(snapshot);
    }
  }

  private createTracker(): PositionTracker {
    const tracker = new PositionTracker({
      coordinateTransform: this.coordinateTransform,
    });
    this.trackerUnsubscribe = tracker.subscribe((snapshot) => {
      for (const listener of this.listeners) {
        listener(snapshot);
      }
    }, false);
    return tracker;
  }
}

// --- 内部補助関数 ---

function normalizeOscPoseStatus(
  raw: OscPoseStatus,
  fallbackPort: number,
): OscPoseStatus {
  const mode: OscRelayMode =
    raw.mode === "leader" ||
    raw.mode === "follower" ||
    raw.mode === "conflict" ||
    raw.mode === "stopped"
      ? raw.mode
      : "stopped";
  return {
    mode,
    port: normalizeOscPosePort(raw.port, fallbackPort),
    leaderPort:
      typeof raw.leaderPort === "number" &&
      raw.leaderPort >= MIN_OSC_POSE_PORT &&
      raw.leaderPort <= MAX_OSC_POSE_PORT
        ? raw.leaderPort
        : null,
    subscriberCount:
      typeof raw.subscriberCount === "number" &&
      Number.isFinite(raw.subscriberCount) &&
      raw.subscriberCount >= 0
        ? Math.floor(raw.subscriberCount)
        : 0,
    error: typeof raw.error === "string" && raw.error ? raw.error : null,
  };
}

function isSameTransform(
  a?: WorldCoordinateTransform,
  b?: WorldCoordinateTransform,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.originX === b.originX &&
    a.originY === b.originY &&
    a.originZ === b.originZ &&
    a.originLon === b.originLon &&
    a.originLat === b.originLat &&
    a.metersPerDegreeLon === b.metersPerDegreeLon &&
    a.metersPerDegreeLat === b.metersPerDegreeLat &&
    a.rotationDeg === b.rotationDeg &&
    a.invertZ === b.invertZ
  );
}
