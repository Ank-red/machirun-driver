/** VR オーバーレイライブプレビューの表示ゲートおよび固定間隔スロットル制御 */

import { VR_PREVIEW_REFRESH_INTERVAL_MS } from "@ankred/toolkit-machirun/vr-minimap";

// --- 定数 ---

/** プレビュー表示中の自動更新最小間隔（ミリ秒、最大 1 Hz） */
export const PREVIEW_REFRESH_THROTTLE_MS = VR_PREVIEW_REFRESH_INTERVAL_MS;

// --- 型・インターフェース定義 ---

/** `VrPreviewScheduler` の外部依存コールバック・テスト差し替えオプション */
export interface VrPreviewSchedulerOptions {
  /** 実際のプレビュー更新処理 */
  readonly onRefresh: () => void | Promise<void>;
  /** 実行可否判定（既定: 常に true、非 Tauri 環境では false を返す） */
  readonly isEnabled?: () => boolean;
  /** 現在時刻取得関数（Unix ミリ秒、テスト差し替え用） */
  readonly nowMs?: () => number;
  /** タイマー登録関数（テスト差し替え用） */
  readonly setTimeoutFn?: (
    callback: () => void,
    delayMs: number,
  ) => ReturnType<typeof setTimeout>;
  /** タイマー解除関数（テスト差し替え用） */
  readonly clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  /** 自動更新スロットル間隔（ミリ秒、既定 1000ms） */
  readonly throttleMs?: number;
}

// --- 公開クラス ---

/**
 * VR プレビューの自動更新を表示中のみ・最大 1 Hz に制限するスケジューラ
 *
 * - `previewVisible === false` の間は自動更新を一切行わない（0 Hz）。
 * - `previewVisible === true` の間も前回更新から `throttleMs`（既定 1000ms）未満の
 *   自動要求は間引き、残り時間経過後に 1 回だけ最新状態で更新する。
 * - 手動更新ボタンや配置変更などの即時更新は `refreshNow()` で即座に実行する。
 */
export class VrPreviewScheduler {
  private readonly onRefresh: () => void | Promise<void>;
  private readonly isEnabled: () => boolean;
  private readonly nowMs: () => number;
  private readonly setTimeoutFn: (
    callback: () => void,
    delayMs: number,
  ) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (
    handle: ReturnType<typeof setTimeout>,
  ) => void;
  private readonly throttleMs: number;

  private visible = false;
  private lastRefreshAtMs = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: VrPreviewSchedulerOptions) {
    this.onRefresh = options.onRefresh;
    this.isEnabled = options.isEnabled ?? (() => true);
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.setTimeoutFn = options.setTimeoutFn ?? setTimeout;
    this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
    this.throttleMs = options.throttleMs ?? PREVIEW_REFRESH_THROTTLE_MS;
  }

  /** 現在のプレビュー可視状態を返す */
  isVisible(): boolean {
    return this.visible;
  }

  /**
   * プレビューの可視状態を切り替える
   *
   * - `false` に遷移した際は予約中の自動更新タイマーを即座に破棄する。
   * - `true` に遷移した際は 1 回だけ最新プレビュー更新を予約（または即時実行）する。
   *
   * @param visible プレビューが表示中であれば true
   */
  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    if (!visible) {
      this.cancelTimer();
      return;
    }
    this.scheduleRefresh();
  }

  /**
   * 自動プレビュー更新を要求する
   *
   * 非表示時・無効時は何もしない（0 Hz）。 表示中でスロットル間隔が経過していれば即時実行し、未経過なら残り時間後に 1 回だけ実行する。
   */
  scheduleRefresh(): void {
    if (!this.isEnabled() || !this.visible) return;
    const now = this.nowMs();
    const elapsed = now - this.lastRefreshAtMs;
    if (this.lastRefreshAtMs === 0 || elapsed >= this.throttleMs) {
      this.cancelTimer();
      this.executeRefresh(now);
      return;
    }
    if (this.timer !== null) return;
    const waitMs = this.throttleMs - elapsed;
    this.timer = this.setTimeoutFn(() => {
      this.timer = null;
      if (!this.isEnabled() || !this.visible) return;
      this.executeRefresh(this.nowMs());
    }, waitMs);
  }

  /**
   * 手動更新ボタンや設定変更時に即時プレビュー更新を実行する
   *
   * @param onlyIfVisible True の場合、非表示時はスキップする（既定 false）
   */
  refreshNow(onlyIfVisible = false): void {
    if (!this.isEnabled()) return;
    if (onlyIfVisible && !this.visible) return;
    this.cancelTimer();
    this.executeRefresh(this.nowMs());
  }

  /** 予約中タイマーを破棄し、非表示状態へリセットする */
  dispose(): void {
    this.visible = false;
    this.cancelTimer();
  }

  private executeRefresh(atMs: number): void {
    this.lastRefreshAtMs = atMs;
    void this.onRefresh();
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
  }
}
