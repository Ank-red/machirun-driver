/** オプトイン式・E2EE クラウド匿名移動ログ収集・プロセス間単一送信調停サービス（Navigator と完全同一形式） */

// --- 外部・標準モジュール import ---

import { CloudTelemetrySender } from "@ankred/toolkit-machirun/cloud";
import { CameraPoseMotionDetector } from "@ankred/toolkit-machirun/position";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  createStoppedOscPoseStatus,
  DEFAULT_OSC_BIND_MODE,
  DEFAULT_OSC_POSE_HOST,
  DEFAULT_OSC_POSE_PORT,
  DriverLocalPoseService,
  EVENT_OSC_POSE,
  MAX_OSC_POSE_PORT,
  MIN_OSC_POSE_PORT,
  normalizeOscBindMode,
  normalizeOscLoopbackHost,
  normalizeOscPosePort,
  OSC_POSE_BIND_MODE_STORAGE_KEY,
  OSC_POSE_ENABLED_STORAGE_KEY,
  OSC_POSE_HOST_STORAGE_KEY,
  OSC_POSE_PORT_STORAGE_KEY,
  parseOscLoopbackHost,
  parseOscPosePortInput,
} from "./oscPose.ts";
import {
  IS_TAURI,
  readStorageBoolean,
  writeStorageBoolean,
} from "./platform.ts";

// --- 型インポート ---

import type {
  CloudTelemetryPublicKeyResponse,
  PositionSample,
  TelemetryCollectorOptions,
  TelemetryOwnerRole,
  TelemetryOwnershipStatus,
  WorldBounds3D,
} from "@ankred/toolkit-machirun";
import type { UnlistenFn } from "@tauri-apps/api/event";
import type {
  OscBindMode,
  OscConnectionConfigInput,
  OscPosePayload,
  OscPoseStatus,
  OscRelayMode,
} from "./oscPose.ts";

export {
  createStoppedOscPoseStatus,
  DEFAULT_OSC_BIND_MODE,
  DEFAULT_OSC_POSE_HOST,
  DEFAULT_OSC_POSE_PORT,
  DriverLocalPoseService,
  MAX_OSC_POSE_PORT,
  MIN_OSC_POSE_PORT,
  normalizeOscBindMode,
  normalizeOscLoopbackHost,
  normalizeOscPosePort,
  OSC_POSE_BIND_MODE_STORAGE_KEY,
  OSC_POSE_ENABLED_STORAGE_KEY,
  OSC_POSE_HOST_STORAGE_KEY,
  OSC_POSE_PORT_STORAGE_KEY,
  parseOscLoopbackHost,
  parseOscPosePortInput,
};
export type {
  OscBindMode,
  OscConnectionConfigInput,
  OscPoseStatus,
  OscRelayMode,
  TelemetryOwnerRole,
  TelemetryOwnershipStatus,
};

// --- 定数 ---

/** 匿名移動ログ収集のオプトイン設定を保持する localStorage キー（既定 false） */
export const TELEMETRY_OPT_IN_STORAGE_KEY = "machirun_driver_telemetry_opt_in";

/** クラウド匿名テレメトリバッチ送信先 URL（HTTPS 固定） */
export const CLOUD_TELEMETRY_ENDPOINT_URL =
  "https://maps.machirun.ank.red/v1/telemetry";

/** クラウド匿名テレメトリ受信側公開鍵取得 URL（HTTPS 固定） */
export const CLOUD_TELEMETRY_PUBKEY_URL =
  "https://maps.machirun.ank.red/v1/telemetry/public-key";

/** クラウド匿名テレメトリの定期送信間隔（ミリ秒、1,000 以上、既定 60 秒） */
const DEFAULT_TELEMETRY_FLUSH_INTERVAL_MS = 60_000;

// --- 公開関数 ---

/**
 * Rust 側の `TelemetryCoordinator` とプロセス間のテレメトリ単一送信オーナー権を同期する
 * @param optedIn 現在のテレメトリ送信オプトイン状態
 * @returns 最新のオーナー調停状態（ブラウザ環境時は `null`）
 */
export async function syncDriverTelemetryOwnership(
  optedIn: boolean,
): Promise<TelemetryOwnershipStatus | null> {
  if (!IS_TAURI) return null;
  const raw = await invoke<TelemetryOwnershipStatus | undefined>(
    "sync_telemetry_ownership",
    { optedIn },
  );
  if (!raw || typeof raw !== "object" || !("role" in raw)) return null;
  return raw;
}

// --- 型・インターフェース定義 ---

/** `DriverTelemetryService` の初期化オプション */
export interface DriverTelemetryServiceOptions {
  /** テレメトリ送信先 HTTPS URL（既定 `CLOUD_TELEMETRY_ENDPOINT_URL`） */
  readonly endpointUrl?: string;
  /** 受信側公開鍵取得 HTTPS URL（既定 `CLOUD_TELEMETRY_PUBKEY_URL`） */
  readonly publicKeyUrl?: string;
  /** 定期フラッシュ間隔（ミリ秒、1,000 以上、既定 `60_000`） */
  readonly flushIntervalMs?: number;
  /** 公開鍵未取得時に平文送信を拒否するか（既定 `true`） */
  readonly requireEncryption?: boolean;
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
 * `@ankred/toolkit-machirun/cloud` の `CloudTelemetrySender` を用い、
 * 既定 OFF（Fail-Closed）で VRChat ループバック OSC 座標の匿名収集および
 * E2EE クラウド定期送信（複数アプリ起動時の単一オーナー待機対応）を行うサービス
 */
export class DriverTelemetryService {
  private readonly sender: CloudTelemetrySender;
  private readonly motionDetector = new CameraPoseMotionDetector();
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
      requireEncryption: options?.requireEncryption ?? true,
      collectorOptions: options?.collectorOptions,
      fetchPubKeyFn: options?.fetchPubKeyFn,
      postBatchFn: options?.postBatchFn,
      onError: options?.onError,
      onBufferChange: (count) => {
        this.onBufferChange?.(count);
      },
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
   * 他プロセスが送信オーナーを担当しているため重複送信を自動待機中かどうかを返す
   */
  get suspendedByPeer(): boolean {
    return this.sender.suspendedByPeer;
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
   * 他プロセスが送信オーナーを担当している場合に、重複収集・送信の待機状態を切り替える
   * @param suspended 他アプリがオーナーのため待機する場合は `true`
   */
  setSuspendedByPeer(suspended: boolean): void {
    if (this.disposed) return;
    this.sender.setSuspendedByPeer(suspended);
    this.onBufferChange?.(this.sender.bufferedCount);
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
   * 記録許可 3D ワールド空間境界を動的に設定する
   */
  setValidBounds(bounds: WorldBounds3D | null): void {
    this.sender.setValidBounds(bounds);
  }

  /**
   * 位置サンプルを手動投入する（未同意時・待機中・破棄済み時は Fail-Closed で完全 No-Op）
   * @param sample 投入する位置サンプル（`PositionSnapshot` もそのまま指定可能）
   * @returns 記録された場合は true
   */
  recordSample(sample: PositionSample): boolean {
    if (this.disposed) return false;
    return this.sender.recordSample(sample);
  }

  /**
   * 未送信匿名サンプルを公開鍵の有無に応じて E2EE 封筒または `plain-v1` で送信する
   * @returns 送信を実行して全バッチ完了した場合は true、未同意・待機中・バッファ空・破棄済み・失敗時は false
   */
  async flush(): Promise<boolean> {
    if (this.disposed) return false;
    return await this.flushCore();
  }

  /**
   * 未送信バッファと揮発セッション ID を即時破棄する（同意状態は維持）
   */
  clear(): void {
    this.motionDetector.reset();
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
    this.motionDetector.reset();
    if (this.manageOscListener) {
      void this.stopOscPoseListener();
    }
    const shouldFlushPending =
      options?.flushPending === true &&
      this.sender.enabled &&
      !this.sender.suspendedByPeer &&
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
        const hasPitch =
          typeof p.pitchDeg === "number" && Number.isFinite(p.pitchDeg);
        const hasYaw =
          typeof p.yawDeg === "number" && Number.isFinite(p.yawDeg);
        const hasRoll =
          typeof p.rollDeg === "number" && Number.isFinite(p.rollDeg);
        const assessment = this.motionDetector.pushPose({
          timestampMs: p.timestampMs,
          x: p.x,
          y: p.y,
          z: p.z,
          ...(hasPitch ? { rxDeg: p.pitchDeg } : {}),
          ...(hasYaw ? { ryDeg: p.yawDeg } : {}),
          ...(hasRoll ? { rzDeg: p.rollDeg } : {}),
        });
        this.recordSample({
          timestampMs: p.timestampMs,
          x: p.x,
          y: p.y,
          z: p.z,
          ...(hasPitch ? { pitchDeg: p.pitchDeg } : {}),
          ...(hasYaw ? { yawDeg: p.yawDeg } : {}),
          ...(hasRoll ? { rollDeg: p.rollDeg } : {}),
          source: "osc",
          ...(assessment.motionHint
            ? { motionHint: assessment.motionHint }
            : {}),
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
    this.motionDetector.reset();
    this.listening = false;
    if (!IS_TAURI || !this.manageOscListener) return;
    await invoke("stop_osc_pose_listener").catch(() => {});
  }
}
