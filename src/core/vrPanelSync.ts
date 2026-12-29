/** VR オーバーレイへのパネル状態・Raw RGBA ミニマップ直列同期コントローラ */

// --- 内部モジュール import ---

import type { PositionSnapshot, RoutePlan } from "@ankred/toolkit-machirun";
import { shouldRenderVrMiniMapForState } from "@ankred/toolkit-machirun/vr-minimap";
// --- 型インポート ---
import type { DriverRouteGuideSnapshot } from "./driverRouteGuide.ts";
import type { DriverVrPanelState } from "./types.ts";
import type { PanelPlacement, VrOverlayStatus } from "./typesRuntime.ts";
import { VrMiniMapRendererCache } from "./vrMiniMapSync.ts";
import type { VrMiniMapRgbaFrame } from "./vrMiniMapSync.ts";

// --- 型・インターフェース定義 ---

/** `VrPanelSyncController.sync` へ渡す入力オプション */
export interface VrPanelSyncOptions {
  /** ルート案内・クラウド地図スナップショット（省略時は地図なし） */
  readonly routeGuide?: DriverRouteGuideSnapshot | null;
  /** クラウド経路未取得時に用いる路線上フォールバック経路計画（省略可） */
  readonly fallbackRoutePlan?: RoutePlan | null;
  /** ローカル OSC 追跡の最新位置スナップショット（省略時は null） */
  readonly position?: PositionSnapshot | null;
  /** 設定画面のプレビューを表示中かどうか */
  readonly previewVisible?: boolean;
}

/** `VrPanelSyncController` が利用する外部連携・差し替え依存 */
export interface VrPanelSyncDeps {
  /** 実行環境で VR 同期が有効かどうか */
  readonly isEnabled: () => boolean;
  /** 現在のオーバーレイ動作状態を取得する */
  readonly getStatus: () => Pick<
    VrOverlayStatus,
    "running" | "steamvrConnected" | "visible" | "isActivePeer"
  >;
  /** 現在のパネル置き場所を取得する */
  readonly getPlacement: () => PanelPlacement;
  /** ミニマップ表示設定が有効かどうかを取得する */
  readonly getShowMap: () => boolean;
  /** 設定画面プレビューを表示中かどうかを取得する */
  readonly isPreviewVisible: () => boolean;
  /** パネル状態 JSON 同期 IPC */
  readonly sendPanel: (panel: DriverVrPanelState) => Promise<void>;
  /** Raw RGBA ミニマップ送信 IPC */
  readonly sendMiniMapRaw: (frame: VrMiniMapRgbaFrame) => Promise<unknown>;
  /** Raw ミニマップクリア IPC */
  readonly clearMiniMapRaw: () => Promise<unknown>;
  /** 同期完了後に自動プレビュー更新を要求するコールバック */
  readonly onSynced: () => void;
  /** ミニマップ描画キャッシュ（テスト差し替え用、省略時は標準生成） */
  readonly miniMapCache?: VrMiniMapRendererCache;
  /** タイマー登録関数（テスト差し替え用） */
  readonly setTimeoutFn?: (
    callback: () => void,
    delayMs: number,
  ) => ReturnType<typeof setTimeout>;
  /** タイマー解除関数（テスト差し替え用） */
  readonly clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
}

// --- 公開クラス ---

/** 可視ゲート・静止ヒステリシス・450ms スロットル・直列 IPC 順序保証を統合した VR パネル／ミニマップ同期コントローラ */
export class VrPanelSyncController {
  private readonly deps: VrPanelSyncDeps;
  private readonly miniMapCache: VrMiniMapRendererCache;
  private readonly setTimeoutFn: (
    callback: () => void,
    delayMs: number,
  ) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (
    handle: ReturnType<typeof setTimeout>,
  ) => void;

  private lastSyncedPanelJson = "";
  private hasSentMiniMap = false;
  private syncChain: Promise<void> = Promise.resolve();
  private lastBasePanel: DriverVrPanelState | null = null;
  private lastSyncOptions: VrPanelSyncOptions | null = null;
  private throttleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: VrPanelSyncDeps) {
    this.deps = deps;
    this.miniMapCache = deps.miniMapCache ?? new VrMiniMapRendererCache();
    this.setTimeoutFn = deps.setTimeoutFn ?? setTimeout;
    this.clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout;
  }

  /** 現在の VR オーバーレイ表示状態またはプレビュー状態から、ミニマップ描画が必要か判定する */
  shouldRenderMiniMapNow(): boolean {
    return shouldRenderVrMiniMapForState({
      previewVisible: this.deps.isPreviewVisible(),
      status: this.deps.getStatus(),
      placement: this.deps.getPlacement(),
    });
  }

  /**
   * 車載器の最新状態と自動ズームミニマップを Rust 側へ同期する
   *
   * @param panel 最新の車載器パネル状態
   * @param options 経路案内・位置・プレビュー表示フラグ
   * @param nowMs 現在時刻（Unix ミリ秒、テスト差し替え用）
   */
  sync(
    panel: DriverVrPanelState,
    options?: VrPanelSyncOptions,
    nowMs?: number,
  ): void {
    this.lastBasePanel = panel;
    this.lastSyncOptions = options ?? null;
    if (!this.deps.isEnabled()) return;

    const showMap = this.deps.getShowMap();
    const routeGuide = options?.routeGuide ?? null;
    if (!showMap || !routeGuide?.cloudMapBundle) {
      this.syncWithoutMiniMap(panel);
      return;
    }

    if (!this.shouldRenderMiniMapNow()) {
      // 非表示（視界固定除く）・SteamVR 未接続かつプレビュー非表示時は描画と Raw IPC をスキップ
      this.sendPanelSnapshot({
        ...panel,
        mapPngBase64: null,
        mapCaption: panel.mapCaption ?? null,
      });
      return;
    }

    const result = this.miniMapCache.resolve(
      {
        routeGuide,
        fallbackRoutePlan: options?.fallbackRoutePlan ?? null,
        position: options?.position ?? null,
        placement: this.deps.getPlacement(),
        showMap,
      },
      nowMs,
    );

    if (result.kind === "unchanged") {
      this.sendPanelSnapshot({
        ...panel,
        mapPngBase64: null,
        mapCaption: result.caption ?? panel.mapCaption ?? null,
      });
      return;
    }

    if (result.kind === "ready") {
      this.applyReadyMiniMapResult(panel, result.frame, result.caption);
      return;
    }

    this.sendPanelSnapshot({
      ...panel,
      mapPngBase64: null,
      mapCaption: result.caption ?? panel.mapCaption ?? null,
    });
    this.scheduleThrottledMiniMapRender(result.waitMs);
  }

  private syncWithoutMiniMap(panel: DriverVrPanelState): void {
    this.clearMiniMapCache();
    if (this.hasSentMiniMap) {
      this.hasSentMiniMap = false;
      this.enqueue(() => this.deps.clearMiniMapRaw().then(() => {}));
    }
    this.sendPanelSnapshot({
      ...panel,
      mapPngBase64: null,
      mapCaption: null,
    });
  }

  private applyReadyMiniMapResult(
    panel: DriverVrPanelState,
    frame: VrMiniMapRgbaFrame | null,
    resolvedCaption: string | null,
  ): void {
    const caption = frame ? resolvedCaption || panel.mapCaption || null : null;
    this.sendPanelSnapshot({
      ...panel,
      mapPngBase64: null,
      mapCaption: caption,
    });
    if (frame) {
      this.sendMiniMapFrame(frame);
    } else if (this.hasSentMiniMap) {
      this.hasSentMiniMap = false;
      this.enqueue(() => this.deps.clearMiniMapRaw().then(() => {}));
    }
  }

  private scheduleThrottledMiniMapRender(waitMs: number): void {
    if (this.throttleTimer !== null) return;
    this.throttleTimer = this.setTimeoutFn(() => {
      this.throttleTimer = null;
      if (
        !this.shouldRenderMiniMapNow() ||
        !this.lastBasePanel ||
        !this.lastSyncOptions?.routeGuide?.cloudMapBundle
      ) {
        return;
      }
      const latest = this.miniMapCache.renderNow({
        routeGuide: this.lastSyncOptions.routeGuide,
        fallbackRoutePlan: this.lastSyncOptions.fallbackRoutePlan ?? null,
        position: this.lastSyncOptions.position ?? null,
        placement: this.deps.getPlacement(),
        showMap: this.deps.getShowMap(),
      });
      const caption = latest.frame
        ? latest.caption || this.lastBasePanel.mapCaption || null
        : null;
      this.sendPanelSnapshot({
        ...this.lastBasePanel,
        mapPngBase64: null,
        mapCaption: caption,
      });
      if (latest.frame) {
        this.sendMiniMapFrame(latest.frame);
      }
    }, waitMs);
  }

  /**
   * 直近同期済みのベースパネル・オプションで再同期する（設定切替・可視化復帰時用）
   *
   * @param nowMs 現在時刻（Unix ミリ秒、テスト差し替え用）
   */
  resyncLast(nowMs?: number): void {
    if (!this.lastBasePanel) return;
    this.sync(this.lastBasePanel, this.lastSyncOptions ?? undefined, nowMs);
  }

  /** ミニマップ描画キャッシュおよび予約タイマーをクリアする */
  clearMiniMapCache(): void {
    if (this.throttleTimer !== null) {
      this.clearTimeoutFn(this.throttleTimer);
      this.throttleTimer = null;
    }
    this.miniMapCache.clear();
  }

  /** 進行中タイマーを破棄する（アンマウント時クリーンアップ） */
  dispose(): void {
    if (this.throttleTimer !== null) {
      this.clearTimeoutFn(this.throttleTimer);
      this.throttleTimer = null;
    }
  }

  private sendPanelSnapshot(panel: DriverVrPanelState): void {
    const serialized = JSON.stringify(panel);
    if (serialized === this.lastSyncedPanelJson) return;
    this.lastSyncedPanelJson = serialized;

    this.enqueue(async () => {
      try {
        await this.deps.sendPanel(panel);
        this.deps.onSynced();
      } catch {
        // 送信失敗時は次回ティックで確実に再送できるよう送信済みスナップショットを破棄する
        if (this.lastSyncedPanelJson === serialized) {
          this.lastSyncedPanelJson = "";
        }
      }
    });
  }

  private sendMiniMapFrame(frame: VrMiniMapRgbaFrame): void {
    this.hasSentMiniMap = true;
    this.enqueue(async () => {
      try {
        await this.deps.sendMiniMapRaw(frame);
        this.deps.onSynced();
      } catch {
        // 送信失敗時は次回ティックで確実に再描画・再送できるよう送信済み状態とキャッシュを破棄する
        this.hasSentMiniMap = false;
        this.miniMapCache.clear();
      }
    });
  }

  private enqueue(task: () => Promise<void>): void {
    const next = this.syncChain.then(task, task).catch(() => {});
    this.syncChain = next;
  }
}
