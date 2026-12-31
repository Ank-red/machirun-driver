/** ローカルループバック OSC 受信（`OSCQuery` 動的ポート・共有リレー）管理および位置追跡サービス */

// --- 外部・標準モジュール import ---

import type {
  OscBindMode,
  PositionSample,
  PositionSnapshot,
  SharedOscConfig,
  WorldCoordinateTransform,
} from "@ankred/toolkit-machirun";
import {
  CameraPoseMotionDetector,
  PositionTracker,
} from "@ankred/toolkit-machirun/position";
import type { PositionListener } from "@ankred/toolkit-machirun/position";
import { invoke } from "@tauri-apps/api/core";
// --- 型インポート ---
import { listen } from "@tauri-apps/api/event";
import type { UnlistenFn } from "@tauri-apps/api/event";
import {
  IS_TAURI,
  readStorageBoolean,
  readStorageString,
  writeStorageBoolean,
  writeStorageString,
} from "./platform.ts";

export type { OscBindMode };

// --- 定数 ---

/** OSC 受信ポート番号を保持する localStorage キー（既定 9001） */
export const OSC_POSE_PORT_STORAGE_KEY = "machirun_driver_osc_pose_port";

/** OSC ポート割当方式（`"auto"` / `"manual"`）を保持する localStorage キー */
export const OSC_POSE_BIND_MODE_STORAGE_KEY = "machirun_driver_osc_bind_mode";

/** OSC 受信ホスト名を保持する localStorage キー（既定 `"127.0.0.1"`） */
export const OSC_POSE_HOST_STORAGE_KEY = "machirun_driver_osc_host";

/** OSC 受信の有効／無効を保持する localStorage キー（既定 `true`） */
export const OSC_POSE_ENABLED_STORAGE_KEY = "machirun_driver_osc_enabled";

/** Rust 側ループバック限定 OSC `/usercamera/Pose` 受信イベント名 */
export const EVENT_OSC_POSE = "machirun://osc-pose";

/** Rust 側 OSC 受信リレー稼働状態変化イベント名 */
const EVENT_OSC_POSE_STATUS = "machirun://osc-pose-status";

/** ループバック限定 OSC 受信の最小有効ポート番号 */
export const MIN_OSC_POSE_PORT = 1;

/** ループバック限定 OSC 受信の最大有効ポート番号 */
export const MAX_OSC_POSE_PORT = 65535;

/** ループバック限定 OSC 受信の既定フォールバックポート（VRChat OSC 既定送信先） */
export const DEFAULT_OSC_POSE_PORT = 9001;

/** ループバック限定 OSC 受信の既定ホスト */
export const DEFAULT_OSC_POSE_HOST = "127.0.0.1";

/** OSC ポート割当方式の既定値（`OSCQuery` 動的空きポート） */
export const DEFAULT_OSC_BIND_MODE: OscBindMode = "auto";

// --- 型・インターフェース定義 ---

/** OSC 受信・リレーの動作モード（Rust 側 `OscRelayMode` と 1:1 対応） */
export type OscRelayMode =
  "stopped" | "oscquery" | "leader" | "follower" | "conflict";

/** Rust 側 `osc_pose` サービスから返却・通知される受信・リレー状態 */
export interface OscPoseStatus {
  /** 現在 OSC 受信タスクが稼働中か */
  listening: boolean;
  /** 実効ポート割当方式（`"auto"` / `"manual"`） */
  bindMode: OscBindMode;
  /** 現在の受信・リレー動作モード */
  mode: OscRelayMode;
  /** バインド対象ホスト（ループバック限定） */
  host: string;
  /** 設定上の固定／フォールバック受信ポート番号（1〜65535） */
  port: number;
  /** 実際に待ち受けているローカル UDP ポート番号（`oscquery` 時は動的ポート、停止・競合時は `null`） */
  boundPort: number | null;
  /** 共有元または自身が保持中の Leader ポート番号（`leader` / `follower` 時のみ） */
  leaderPort: number | null;
  /** 互換用購読者数フィールド */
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

/** OSC 接続設定の一括更新入力 */
export interface OscConnectionConfigInput {
  /** ポート割当方式（`"auto"` / `"manual"`） */
  readonly bindMode: OscBindMode;
  /** ループバックホスト（`127.0.0.1` / `localhost` / `::1`） */
  readonly host: string;
  /** 固定受信ポートまたはフォールバックポート（1〜65535） */
  readonly port: number;
}

/** `DriverLocalPoseService` の初期化オプション */
export interface DriverLocalPoseServiceOptions {
  /** 初期ポート割当方式（省略時は localStorage 保存値または `"auto"`） */
  readonly bindMode?: OscBindMode;
  /** 初期ホスト（省略時は localStorage 保存値または `"127.0.0.1"`） */
  readonly host?: string;
  /** 初期受信ポート（省略時は localStorage 保存値または `9001`） */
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
 *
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
 *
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

/**
 * 任意の値を安全な OSC ポート割当方式（`"auto"` / `"manual"`）へ正規化する
 *
 * @param raw 検証対象の値
 * @param fallback 不正時のフォールバック値（既定 `"auto"`）
 */
export function normalizeOscBindMode(
  raw: unknown,
  fallback: OscBindMode = DEFAULT_OSC_BIND_MODE,
): OscBindMode {
  if (raw === "auto" || raw === "manual") return raw;
  return fallback;
}

/**
 * ループバック限定ホスト入力を検証・正規化する（`127.0.0.1` / `localhost` / `::1` のみ許可）
 *
 * @param raw 入力ホスト文字列
 * @returns 正規化済みホスト文字列（非ループバックや空文字は `null`）
 */
export function parseOscLoopbackHost(raw: string): string | null {
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === "127.0.0.1" ||
    normalized === "localhost" ||
    normalized === "::1"
  ) {
    return normalized;
  }
  return null;
}

/**
 * 任意の値を安全なループバックホスト文字列へ正規化する
 *
 * @param raw 検証対象の値
 * @param fallback 不正時のフォールバック値（既定 `"127.0.0.1"`）
 */
export function normalizeOscLoopbackHost(
  raw: unknown,
  fallback: string = DEFAULT_OSC_POSE_HOST,
): string {
  if (typeof raw === "string") {
    const parsed = parseOscLoopbackHost(raw);
    if (parsed !== null) return parsed;
  }
  return fallback;
}

/** 停止状態の `OscPoseStatus` を生成する */
export function createStoppedOscPoseStatus(options?: {
  readonly bindMode?: OscBindMode;
  readonly host?: string;
  readonly port?: number;
}): OscPoseStatus {
  return {
    listening: false,
    bindMode: options?.bindMode ?? DEFAULT_OSC_BIND_MODE,
    mode: "stopped",
    host: options?.host ?? DEFAULT_OSC_POSE_HOST,
    port: options?.port ?? DEFAULT_OSC_POSE_PORT,
    boundPort: null,
    leaderPort: null,
    subscriberCount: 0,
    error: null,
  };
}

/**
 * OSC `/usercamera/Pose` ペイロードから `CameraPoseMotionDetector` を更新し、 `rawYawDeg`
 * および `vehicleScore` 付きの `PositionSample` を組み立てる
 */
export function buildOscPositionSample(
  payload: OscPosePayload,
  motionDetector: CameraPoseMotionDetector,
): PositionSample {
  const hasPitch =
    typeof payload.pitchDeg === "number" && Number.isFinite(payload.pitchDeg);
  const hasYaw =
    typeof payload.yawDeg === "number" && Number.isFinite(payload.yawDeg);
  const hasRoll =
    typeof payload.rollDeg === "number" && Number.isFinite(payload.rollDeg);
  const assessment = motionDetector.pushPose({
    timestampMs: payload.timestampMs,
    x: payload.x,
    y: payload.y,
    z: payload.z,
    ...(hasPitch ? { rxDeg: payload.pitchDeg } : {}),
    ...(hasYaw ? { ryDeg: payload.yawDeg } : {}),
    ...(hasRoll ? { rzDeg: payload.rollDeg } : {}),
  });
  const hasSummaryScore =
    assessment.motionHint !== undefined || assessment.vehicleScore > 0;
  return {
    timestampMs: payload.timestampMs,
    x: payload.x,
    y: payload.y,
    z: payload.z,
    ...(hasPitch ? { pitchDeg: payload.pitchDeg } : {}),
    ...(hasYaw ? { yawDeg: payload.yawDeg, rawYawDeg: payload.yawDeg } : {}),
    ...(hasRoll ? { rollDeg: payload.rollDeg } : {}),
    source: "osc",
    ...(assessment.motionHint ? { motionHint: assessment.motionHint } : {}),
    ...(hasSummaryScore ? { vehicleScore: assessment.vehicleScore } : {}),
  };
}

// --- 公開クラス ---

/**
 * ローカルループバック OSC（`OSCQuery` 動的空きポートまたは共有リレー、外部通信ゼロ）の受信状態と、
 * `@ankred/toolkit-machirun/position` の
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
  private enabled: boolean;
  private bindMode: OscBindMode;
  private host: string;
  private lifecycleQueue: Promise<void> = Promise.resolve();
  private status: OscPoseStatus;
  private disposed = false;

  /** 保存済みの OSC 受信ポート番号を読み込む（未保存・不正時は既定 `9001`） */
  static loadPort(): number {
    return normalizeOscPosePort(readStorageString(OSC_POSE_PORT_STORAGE_KEY));
  }

  /**
   * OSC 受信ポート番号を検証して localStorage へ保存する
   *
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

  /** 保存済みの OSC ポート割当方式を読み込む（未保存・不正時は既定 `"auto"`） */
  static loadBindMode(): OscBindMode {
    return normalizeOscBindMode(
      readStorageString(OSC_POSE_BIND_MODE_STORAGE_KEY),
    );
  }

  /** OSC ポート割当方式を localStorage へ保存する */
  static saveBindMode(mode: OscBindMode): OscBindMode {
    const valid = normalizeOscBindMode(mode);
    writeStorageString(OSC_POSE_BIND_MODE_STORAGE_KEY, valid);
    return valid;
  }

  /** 保存済みの OSC ループバックホストを読み込む（未保存・不正時は既定 `"127.0.0.1"`） */
  static loadHost(): string {
    return normalizeOscLoopbackHost(
      readStorageString(OSC_POSE_HOST_STORAGE_KEY),
    );
  }

  /** OSC ループバックホストを検証して localStorage へ保存する */
  static saveHost(host: string): string {
    const valid = parseOscLoopbackHost(host);
    if (valid === null) {
      throw new Error(
        "OSC 受信ホストはループバック（127.0.0.1 / localhost / ::1）のみ指定できます",
      );
    }
    writeStorageString(OSC_POSE_HOST_STORAGE_KEY, valid);
    return valid;
  }

  /** 保存済みの OSC 受信有効フラグを読み込む（未保存時は既定 `true`） */
  static loadEnabled(): boolean {
    return readStorageBoolean(OSC_POSE_ENABLED_STORAGE_KEY, true);
  }

  /** OSC 受信有効フラグを localStorage へ保存する */
  static saveEnabled(enabled: boolean): boolean {
    const valid = enabled === true;
    writeStorageBoolean(OSC_POSE_ENABLED_STORAGE_KEY, valid);
    return valid;
  }

  /**
   * ローカル位置追跡サービスを初期化する
   *
   * @param options 座標変換・スナップショット転送・状態変化通知・エラー通知オプション
   */
  constructor(options?: DriverLocalPoseServiceOptions) {
    const initialPort = normalizeOscPosePort(
      options?.port ?? DriverLocalPoseService.loadPort(),
    );
    const initialBindMode = normalizeOscBindMode(
      options?.bindMode ?? DriverLocalPoseService.loadBindMode(),
    );
    const initialHost = normalizeOscLoopbackHost(
      options?.host ?? DriverLocalPoseService.loadHost(),
    );
    this.enabled = DriverLocalPoseService.loadEnabled();
    this.bindMode = initialBindMode;
    this.host = initialHost;
    this.coordinateTransform = options?.coordinateTransform;
    this.onSnapshot = options?.onSnapshot;
    this.onStatusChange = options?.onStatusChange;
    this.onError = options?.onError;
    this.status = createStoppedOscPoseStatus({
      bindMode: initialBindMode,
      host: initialHost,
      port: initialPort,
    });
    this.tracker = this.createTracker();
  }

  /** 現在設定されている受信ポート番号を返す */
  getPort(): number {
    return this.status.port;
  }

  /** 現在設定されているポート割当方式を返す */
  getBindMode(): OscBindMode {
    return this.bindMode;
  }

  /** 現在設定されているループバックホストを返す */
  getHost(): string {
    return this.host;
  }

  /** OSC 受信が有効に設定されているかを返す */
  isEnabled(): boolean {
    return this.enabled;
  }

  /** 現在の OSC 受信リレー状態スナップショットを返す */
  getStatus(): OscPoseStatus {
    return { ...this.status };
  }

  /** Tauri 環境でアプリ間共有 OSC 設定ファイルを読み込み、ローカル設定へ同期する */
  async syncSharedConfig(): Promise<void> {
    if (!IS_TAURI || this.disposed) return;
    try {
      const shared = await invoke<SharedOscConfig | undefined>(
        "get_shared_osc_config",
      );
      if (!shared || typeof shared !== "object") return;
      const nextMode = DriverLocalPoseService.saveBindMode(
        normalizeOscBindMode(shared.mode, this.bindMode),
      );
      const nextHost = DriverLocalPoseService.saveHost(
        normalizeOscLoopbackHost(shared.host, this.host),
      );
      const nextPort = DriverLocalPoseService.savePort(
        normalizeOscPosePort(shared.recvPort, this.status.port),
      );
      this.bindMode = nextMode;
      this.host = nextHost;
      if (!this.listening) {
        this.updateStatus(
          createStoppedOscPoseStatus({
            bindMode: nextMode,
            host: nextHost,
            port: nextPort,
          }),
        );
      }
    } catch {
      // 共有設定未作成やブラウザ環境では保存済み localStorage 値をそのまま利用する
    }
  }

  /**
   * OSC 受信リレー状態の変化を購読する
   *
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
   *
   * @param handler 転送先コールバック（`null` / `undefined` で解除）
   */
  setSnapshotHandler(
    handler?: ((snapshot: PositionSnapshot) => void) | null,
  ): void {
    this.onSnapshot = handler ?? undefined;
  }

  /**
   * 座標変換パラメータを設定し、真北基準の自動方位補正を最新化する
   *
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
        ...(latest.rawYawDeg !== undefined
          ? { rawYawDeg: latest.rawYawDeg }
          : {}),
        ...(latest.rollDeg !== undefined ? { rollDeg: latest.rollDeg } : {}),
        speedMps: latest.speedMps,
        source: latest.source,
        ...(latest.motionHint !== undefined
          ? { motionHint: latest.motionHint }
          : {}),
        ...(latest.vehicleScore !== undefined
          ? { vehicleScore: latest.vehicleScore }
          : {}),
      });
    }
  }

  /** 最新の平滑化・方位補正済み位置スナップショットを取得する（未受信時は `null`） */
  getSnapshot(): PositionSnapshot | null {
    return this.tracker.getSnapshot();
  }

  /**
   * 位置スナップショット更新の購読を開始する
   *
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
   *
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
    const sample = buildOscPositionSample(payload, this.motionDetector);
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
   * Tauri 環境でループバック限定 OSC `/usercamera/Pose` 受信を開始する
   *
   * @param port 受信ポート（省略時は保存済みポート / 既定 9001）
   */
  async start(port?: number): Promise<void> {
    const targetPort = normalizeOscPosePort(port ?? this.status.port);
    if (this.disposed) return;

    const run = async (): Promise<void> => {
      if (this.disposed) return;
      if (!IS_TAURI) {
        this.updateStatus(
          createStoppedOscPoseStatus({
            bindMode: this.bindMode,
            host: this.host,
            port: targetPort,
          }),
        );
        return;
      }
      if (
        this.listening &&
        this.status.port === targetPort &&
        this.status.bindMode === this.bindMode &&
        this.status.host === this.host
      ) {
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
   * 指定ポート（省略時は現在ポート）で OSC 受信を再接続する
   *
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
      if (!IS_TAURI || !this.enabled) {
        await this.stopInternal();
        this.updateStatus(
          createStoppedOscPoseStatus({
            bindMode: this.bindMode,
            host: this.host,
            port: targetPort,
          }),
        );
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
   * OSC 受信ポート番号を検証・永続化し、有効時は即座に再バインド／再購読を実行する
   *
   * @param port 新しい受信ポート番号（1〜65535）
   * @returns 保存・適用対象の正規化ポート番号
   */
  async setPort(port: number): Promise<number> {
    const valid = DriverLocalPoseService.savePort(port);
    await persistSharedConfigToRust(this.bindMode, this.host, valid);
    this.updateStatus({
      ...this.status,
      port: valid,
    });
    await this.restart(valid);
    return valid;
  }

  /** OSC ポート割当方式（自動空きポート／固定ポート共有）を永続化し、有効時は再接続する */
  async setBindMode(mode: OscBindMode): Promise<OscBindMode> {
    const valid = DriverLocalPoseService.saveBindMode(mode);
    this.bindMode = valid;
    await persistSharedConfigToRust(valid, this.host, this.status.port);
    this.updateStatus({
      ...this.status,
      bindMode: valid,
    });
    if (IS_TAURI && this.enabled) {
      await this.restart(this.status.port);
    }
    return valid;
  }

  /** OSC 接続設定（方式・ホスト・ポート）を一括検証・永続化し、有効時は再接続する */
  async applyConnectionConfig(
    input: OscConnectionConfigInput,
  ): Promise<OscConnectionConfigInput> {
    const validMode = DriverLocalPoseService.saveBindMode(input.bindMode);
    const validHost = DriverLocalPoseService.saveHost(input.host);
    const validPort = DriverLocalPoseService.savePort(input.port);
    this.bindMode = validMode;
    this.host = validHost;
    await persistSharedConfigToRust(validMode, validHost, validPort);
    this.updateStatus({
      ...this.status,
      bindMode: validMode,
      host: validHost,
      port: validPort,
    });
    await this.restart(validPort);
    return {
      bindMode: validMode,
      host: validHost,
      port: validPort,
    };
  }

  /** OSC 受信の有効／無効を切り替えて永続化し、待受を開始または停止する */
  async setEnabled(enabled: boolean): Promise<boolean> {
    const nextEnabled = DriverLocalPoseService.saveEnabled(enabled);
    this.enabled = nextEnabled;
    if (!nextEnabled) {
      await this.stop();
      return false;
    }
    const targetPort = this.status.port;
    const run = async (): Promise<void> => {
      if (this.disposed || !this.enabled) return;
      if (!IS_TAURI) {
        this.updateStatus(
          createStoppedOscPoseStatus({
            bindMode: this.bindMode,
            host: this.host,
            port: targetPort,
          }),
        );
        return;
      }
      await this.stopInternal();
      await this.startInternal(targetPort);
    };
    const next = this.lifecycleQueue.then(run, run);
    this.lifecycleQueue = next.catch(() => {});
    await next;
    return true;
  }

  /** ループバック限定 OSC 受信を停止し、イベント購読を解除する */
  async stop(): Promise<void> {
    const run = async (): Promise<void> => {
      await this.stopInternal();
    };
    const next = this.lifecycleQueue.then(run, run);
    this.lifecycleQueue = next.catch(() => {});
    await next;
  }

  /** トラッカー・購読・OSC 受信をすべて解放して終了する */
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
    this.clearEventListeners();
    const targetMode = this.bindMode;
    const targetHost = this.host;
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
          this.updateStatus(
            normalizeOscPoseStatus(event.payload, {
              bindMode: targetMode,
              host: targetHost,
              port: targetPort,
            }),
          );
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
        {
          port: targetPort,
          bindMode: targetMode,
          host: targetHost,
        },
      );
      this.listening = true;
      if (result && typeof result === "object" && "mode" in result) {
        const normalized = normalizeOscPoseStatus(result, {
          bindMode: targetMode,
          host: targetHost,
          port: targetPort,
        });
        this.bindMode = normalized.bindMode;
        this.host = normalized.host;
        this.updateStatus(normalized);
      } else {
        this.updateStatus({
          listening: true,
          bindMode: targetMode,
          mode: targetMode === "auto" ? "oscquery" : "leader",
          host: targetHost,
          port: targetPort,
          boundPort: targetPort,
          leaderPort: targetMode === "manual" ? targetPort : null,
          subscriberCount: 0,
          error: null,
        });
      }
    } catch (err) {
      this.clearEventListeners();
      this.listening = false;
      const errMsg = err instanceof Error ? err.message : String(err);
      this.updateStatus({
        listening: false,
        bindMode: targetMode,
        mode: "conflict",
        host: targetHost,
        port: targetPort,
        boundPort: null,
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
    this.updateStatus(
      createStoppedOscPoseStatus({
        bindMode: this.bindMode,
        host: this.host,
        port: this.status.port,
      }),
    );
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

async function persistSharedConfigToRust(
  mode: OscBindMode,
  host: string,
  recvPort: number,
): Promise<void> {
  if (!IS_TAURI) return;
  await invoke("save_shared_osc_config", {
    config: { mode, host, recvPort },
  }).catch(() => {});
}

function normalizeOscRelayMode(raw: unknown): OscRelayMode {
  if (
    raw === "oscquery" ||
    raw === "leader" ||
    raw === "follower" ||
    raw === "conflict" ||
    raw === "stopped"
  ) {
    return raw;
  }
  return "stopped";
}

function normalizeOptionalOscPort(raw: unknown): number | null {
  if (
    typeof raw === "number" &&
    Number.isInteger(raw) &&
    raw >= MIN_OSC_POSE_PORT &&
    raw <= MAX_OSC_POSE_PORT
  ) {
    return raw;
  }
  return null;
}

function normalizeSubscriberCount(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  return 0;
}

function normalizeOscPoseStatus(
  raw: Partial<OscPoseStatus>,
  fallback: {
    readonly bindMode: OscBindMode;
    readonly host: string;
    readonly port: number;
  },
): OscPoseStatus {
  const mode = normalizeOscRelayMode(raw.mode);
  const isActiveMode =
    mode === "oscquery" || mode === "leader" || mode === "follower";
  const listening =
    typeof raw.listening === "boolean" ? raw.listening : isActiveMode;
  return {
    listening,
    bindMode: normalizeOscBindMode(raw.bindMode, fallback.bindMode),
    mode,
    host: normalizeOscLoopbackHost(raw.host, fallback.host),
    port: normalizeOscPosePort(raw.port, fallback.port),
    boundPort: listening ? normalizeOptionalOscPort(raw.boundPort) : null,
    leaderPort: normalizeOptionalOscPort(raw.leaderPort),
    subscriberCount: normalizeSubscriberCount(raw.subscriberCount),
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
