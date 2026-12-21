/** オプトイン式・E2EE クラウド匿名移動ログ収集サービス（Navigator と完全同一形式） */

// --- 外部・標準モジュール import ---

import { CloudTelemetrySender } from "@ankred/toolkit-machirun/cloud";
import { PositionTracker } from "@ankred/toolkit-machirun/position";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  IS_TAURI,
  readStorageBoolean,
  writeStorageBoolean,
} from "./platform.ts";

// --- 型インポート ---

import type {
  CloudTelemetryPublicKeyResponse,
  PositionSample,
  PositionSnapshot,
  TelemetryCollectorOptions,
  WorldCoordinateTransform,
} from "@ankred/toolkit-machirun";
import type { PositionListener } from "@ankred/toolkit-machirun/position";
import type { UnlistenFn } from "@tauri-apps/api/event";

// --- 定数 ---

/** 匿名移動ログ収集のオプトイン設定を保持する localStorage キー（既定 false） */
export const TELEMETRY_OPT_IN_STORAGE_KEY = "machirun_driver_telemetry_opt_in";

/** Rust 側ループバック限定 OSC `/usercamera/Pose` 受信イベント名 */
export const EVENT_OSC_POSE = "machirun://osc-pose";

/** ループバック限定 OSC 受信の既定ポート（VRChat OSC 既定送信先） */
export const DEFAULT_OSC_POSE_PORT = 9001;

/** クラウド匿名テレメトリバッチ送信先 URL（HTTPS 固定） */
export const CLOUD_TELEMETRY_ENDPOINT_URL =
  "https://maps.machirun.ank.red/v1/telemetry";

/** クラウド匿名テレメトリ受信側公開鍵取得 URL（HTTPS 固定） */
export const CLOUD_TELEMETRY_PUBKEY_URL =
  "https://maps.machirun.ank.red/v1/telemetry/public-key";

/** クラウド匿名テレメトリの定期送信間隔（ミリ秒、1,000 以上、既定 60 秒） */
export const DEFAULT_TELEMETRY_FLUSH_INTERVAL_MS = 60_000;

// --- 型・インターフェース定義 ---

/** Rust 側 `osc_pose` サービスから通知される座標ペイロード */
export interface OscPosePayload {
  /** ワールド X 座標（メートル） */
  x: number;
  /** ワールド Y 座標（メートル） */
  y: number;
  /** ワールド Z 座標（メートル） */
  z: number;
  /** ヨー角（度、任意、0〜360） */
  yawDeg?: number;
  /** 受信時刻（Unix ミリ秒） */
  timestampMs: number;
}

/** `DriverTelemetryService` の初期化オプション */
export interface DriverTelemetryServiceOptions {
  /** テレメトリ送信先 HTTPS URL（既定 `CLOUD_TELEMETRY_ENDPOINT_URL`） */
  readonly endpointUrl?: string;
  /** 受信側公開鍵取得 HTTPS URL（既定 `CLOUD_TELEMETRY_PUBKEY_URL`） */
  readonly publicKeyUrl?: string;
  /** 定期フラッシュ間隔（ミリ秒、1,000 以上、既定 `60_000`） */
  readonly flushIntervalMs?: number;
  /** 内部 `TelemetryCollector` 設定（`optedIn` / `onFlush` は送信器が管理） */
  readonly collectorOptions?: Omit<
    TelemetryCollectorOptions,
    "optedIn" | "onFlush"
  >;
  /** 公開鍵取得関数の差し替え（テスト用、省略時は `fetch`） */
  readonly fetchPubKeyFn?: (
    url: string,
  ) => Promise<CloudTelemetryPublicKeyResponse | null>;
  /** バッチ POST 送信関数の差し替え（テスト用、省略時は `fetch`） */
  readonly postBatchFn?: (url: string, bodyJson: string) => Promise<void>;
  /** 送信・設定検証エラー通知コールバック（省略可） */
  readonly onError?: (err: unknown) => void;
  /** 未送信バッファ件数の変化通知コールバック（省略可） */
  readonly onBufferChange?: (count: number) => void;
  /**
   * オプトイン切替時に `DriverTelemetryService` 自身がループバック OSC 受信を開始／停止するか
   * （既定 `true`、ローカル位置追跡サービスが OSC を一元管理する場合は `false` を指定）
   */
  readonly manageOscListener?: boolean;
}

/** `DriverLocalPoseService` の初期化オプション */
export interface DriverLocalPoseServiceOptions {
  /** 真北基準 CoG 算出に用いるワールド⇔地理座標変換（省略可） */
  readonly coordinateTransform?: WorldCoordinateTransform;
  /** 平滑化・速度算出・自動方位補正済みの `PositionSnapshot` 転送先（テレメトリ送信器等、省略可） */
  readonly onSnapshot?: (snapshot: PositionSnapshot) => void;
  /** OSC 待受開始失敗などのエラー通知コールバック（省略可） */
  readonly onError?: (err: unknown) => void;
}

/** `DriverTelemetryService.dispose` の終了時オプション */
export interface DriverTelemetryDisposeOptions {
  /**
   * 終了時にオプトイン中かつ未送信バッファが残っていれば、
   * ベストエフォートで送信完了を待ってからタイマー停止・破棄を行うか（既定 `false`）
   */
  readonly flushPending?: boolean;
}

// --- 公開クラス ---

/**
 * ローカルループバック OSC（`127.0.0.1:9001`、外部通信ゼロ）の受信と
 * `@ankred/toolkit-machirun/position` の `PositionTracker`（速度ベクトル方位自動補正付き）を管理するサービス
 *
 * テレメトリ送信の ON/OFF とは完全に分離されており、アプリ終了または明示停止時のみ解放する。
 */
export class DriverLocalPoseService {
  private tracker: PositionTracker;
  private coordinateTransform?: WorldCoordinateTransform;
  private onSnapshot?: (snapshot: PositionSnapshot) => void;
  private readonly onError?: (err: unknown) => void;
  private readonly listeners = new Set<PositionListener>();
  private unlistenPose: UnlistenFn | null = null;
  private trackerUnsubscribe: (() => void) | null = null;
  private listening = false;
  private startPromise: Promise<void> | null = null;
  private disposed = false;

  /**
   * ローカル位置追跡サービスを初期化する
   * @param options 座標変換・スナップショット転送・エラー通知オプション
   */
  constructor(options?: DriverLocalPoseServiceOptions) {
    this.coordinateTransform = options?.coordinateTransform;
    this.onSnapshot = options?.onSnapshot;
    this.onError = options?.onError;
    this.tracker = this.createTracker();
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
        yawDeg: latest.rawYawDeg ?? latest.yawDeg,
        speedMps: latest.speedMps,
        source: latest.source,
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
    const sample: PositionSample = {
      timestampMs: payload.timestampMs,
      x: payload.x,
      y: payload.y,
      z: payload.z,
      ...(typeof payload.yawDeg === "number" && Number.isFinite(payload.yawDeg)
        ? { yawDeg: payload.yawDeg }
        : {}),
      source: "osc",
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
   * Tauri 環境でループバック限定 OSC `/usercamera/Pose` 受信を開始する
   * @param port 受信ポート（既定 9001、127.0.0.1 固定）
   */
  async start(port: number = DEFAULT_OSC_POSE_PORT): Promise<void> {
    if (!IS_TAURI || this.disposed || this.listening) return;
    if (this.startPromise) {
      await this.startPromise;
      return;
    }
    this.startPromise = (async () => {
      const unlisten = await listen<OscPosePayload>(EVENT_OSC_POSE, (event) => {
        this.pushPayload(event.payload);
      });
      if (this.disposed) {
        unlisten();
        return;
      }
      this.unlistenPose = unlisten;
      try {
        await invoke("start_osc_pose_listener", { port });
        this.listening = true;
      } catch (err) {
        this.unlistenPose?.();
        this.unlistenPose = null;
        this.onError?.(err);
        throw err;
      }
    })();
    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  /**
   * ループバック限定 OSC 受信を停止し、イベント購読を解除する
   */
  async stop(): Promise<void> {
    this.unlistenPose?.();
    this.unlistenPose = null;
    this.listening = false;
    if (!IS_TAURI) return;
    await invoke("stop_osc_pose_listener").catch(() => {});
  }

  /**
   * トラッカー・購読・OSC 受信をすべて解放して終了する
   */
  dispose(): void {
    this.disposed = true;
    this.trackerUnsubscribe?.();
    this.trackerUnsubscribe = null;
    this.tracker.reset();
    this.listeners.clear();
    void this.stop();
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

/**
 * `@ankred/toolkit-machirun/cloud` の `CloudTelemetrySender` を用い、
 * 既定 OFF（Fail-Closed）で VRChat ループバック OSC 座標の匿名収集および
 * E2EE クラウド定期送信を行うサービス
 */
export class DriverTelemetryService {
  private readonly sender: CloudTelemetrySender;
  private readonly onBufferChange?: (count: number) => void;
  private readonly manageOscListener: boolean;
  private unlistenPose: UnlistenFn | null = null;
  private listening = false;
  private disposed = false;
  private activeFlushPromise: Promise<boolean> | null = null;

  /**
   * サービスを初期化する（保存済みオプトイン設定が true の場合のみ送信器を有効化）
   */
  constructor(options?: DriverTelemetryServiceOptions) {
    const initialOptIn = DriverTelemetryService.loadOptIn();
    this.onBufferChange = options?.onBufferChange;
    this.manageOscListener = options?.manageOscListener ?? true;
    this.sender = new CloudTelemetrySender({
      endpointUrl: options?.endpointUrl ?? CLOUD_TELEMETRY_ENDPOINT_URL,
      publicKeyUrl: options?.publicKeyUrl ?? CLOUD_TELEMETRY_PUBKEY_URL,
      flushIntervalMs:
        options?.flushIntervalMs ?? DEFAULT_TELEMETRY_FLUSH_INTERVAL_MS,
      collectorOptions: options?.collectorOptions,
      fetchPubKeyFn: options?.fetchPubKeyFn,
      postBatchFn: options?.postBatchFn,
      onError: options?.onError,
    });
    if (initialOptIn) {
      this.sender.setEnabled(true);
    }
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
    return !this.disposed && this.sender.enabled;
  }

  /**
   * メモリバッファ内の未送信匿名サンプル件数を返す
   */
  get bufferedCount(): number {
    return this.sender.bufferedCount;
  }

  /**
   * 現在クラウド送信処理を実行中かどうかを返す
   */
  get isFlushing(): boolean {
    return this.activeFlushPromise !== null;
  }

  /**
   * オプトイン状態を変更・永続化し、定期クラウド送信および
   * Tauri 環境でのループバック限定 OSC 受信の開始／停止を連動する
   * @param enabled 収集・送信を有効化する場合は true
   * @param port 受信ポート（既定 9001、127.0.0.1 固定）
   */
  async setOptedIn(
    enabled: boolean,
    port: number = DEFAULT_OSC_POSE_PORT,
  ): Promise<void> {
    if (this.disposed) return;
    const next = enabled === true;
    writeStorageBoolean(TELEMETRY_OPT_IN_STORAGE_KEY, next);
    this.sender.setEnabled(next);
    this.onBufferChange?.(this.sender.bufferedCount);

    if (!IS_TAURI || !this.manageOscListener) return;
    if (next) {
      try {
        await this.startOscPoseListener(port);
      } catch (err) {
        // OSC 待受開始失敗時は Fail-Closed で永続化状態とタイマーを戻す
        writeStorageBoolean(TELEMETRY_OPT_IN_STORAGE_KEY, false);
        this.sender.setEnabled(false);
        this.onBufferChange?.(0);
        throw err;
      }
    } else {
      await this.stopOscPoseListener();
    }
  }

  /**
   * 位置サンプルを手動投入する（未同意時・破棄済み時は Fail-Closed で完全 No-Op）
   * @param sample 投入する位置サンプル（`PositionSnapshot` もそのまま指定可能）
   * @returns 記録された場合は true
   */
  recordSample(sample: PositionSample): boolean {
    if (this.disposed) return false;
    const recorded = this.sender.recordSample(sample);
    if (recorded) {
      this.onBufferChange?.(this.sender.bufferedCount);
    }
    return recorded;
  }

  /**
   * 未送信匿名サンプルを公開鍵の有無に応じて E2EE 封筒または `plain-v1` で送信する
   * @returns 送信を実行して全バッチ完了した場合は true、未同意・バッファ空・破棄済み・失敗時は false
   */
  async flush(): Promise<boolean> {
    if (this.disposed) return false;
    return await this.flushCore();
  }

  /**
   * 未送信バッファと揮発セッション ID を即時破棄する（同意状態は維持）
   */
  clear(): void {
    const wasEnabled = this.sender.enabled;
    this.sender.setEnabled(false);
    if (wasEnabled) {
      this.sender.setEnabled(true);
    }
    this.onBufferChange?.(this.sender.bufferedCount);
  }

  /**
   * 定期送信タイマー停止・OSC 受信停止・バッファ解放を行い終了する
   *
   * `options.flushPending` が `true` かつオプトイン中かつ未送信バッファがある場合は、
   * 新規記録・再開を拒否しつつベストエフォート送信を実行し、完了（または失敗）後に破棄する。
   * 省略時または `false` の場合は未送信バッファを即時破棄する。
   */
  dispose(options?: DriverTelemetryDisposeOptions): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.manageOscListener) {
      void this.stopOscPoseListener();
    }
    const shouldFlushPending =
      options?.flushPending === true &&
      this.sender.enabled &&
      this.sender.bufferedCount > 0;
    if (shouldFlushPending) {
      const pending = this.flushCore();
      void pending.finally(() => {
        this.sender.dispose();
        this.onBufferChange?.(0);
      });
      return;
    }
    this.sender.dispose();
    this.onBufferChange?.(0);
  }

  private flushCore(): Promise<boolean> {
    if (this.activeFlushPromise) {
      return this.activeFlushPromise;
    }
    const promise = this.sender
      .flush()
      .then((sent) => {
        this.onBufferChange?.(this.sender.bufferedCount);
        return sent;
      })
      .finally(() => {
        if (this.activeFlushPromise === promise) {
          this.activeFlushPromise = null;
        }
      });
    this.activeFlushPromise = promise;
    return promise;
  }

  /**
   * ループバック限定 OSC `/usercamera/Pose` 受信およびイベント購読を開始する
   */
  async startOscPoseListener(
    port: number = DEFAULT_OSC_POSE_PORT,
  ): Promise<void> {
    if (
      !IS_TAURI ||
      !this.manageOscListener ||
      this.disposed ||
      !this.sender.enabled ||
      this.listening
    )
      return;
    this.unlistenPose = await listen<OscPosePayload>(
      EVENT_OSC_POSE,
      (event) => {
        const p = event.payload;
        this.recordSample({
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
    if (!IS_TAURI || !this.manageOscListener) return;
    await invoke("stop_osc_pose_listener").catch(() => {});
  }
}

// --- 内部補助関数 ---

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
