/** VR オーバーレイ（手首・視界固定パネル）の状態管理 */
import type { UnlistenFn } from "@tauri-apps/api/event";
import { IS_TAURI } from "../core/platform.ts";
import type { DriverVrPanelState } from "../core/types.ts";
import type {
  CoexistenceMode,
  MountPreset,
  PanelPlacement,
  VrOverlayActionId,
  VrOverlayConfig,
  VrOverlayStatus,
} from "../core/typesRuntime.ts";
import { clampVrOverlayNumber, VrOverlayService } from "../core/vrOverlay.ts";
import { VrPanelSyncController } from "../core/vrPanelSync.ts";
import type { VrPanelSyncOptions } from "../core/vrPanelSync.ts";
import { VrPreviewScheduler } from "../core/vrPreviewScheduler.ts";

export type { VrPanelSyncOptions };

/** VrOverlayState が外部状態（DriverState 等）と連携するためのコールバック群 */
export interface VrOverlayStateDeps {
  /** 通知スナックバー表示ハンドラ */
  onNotice: (message: string) => void;
  /** VR パネルのボタン押下アクション受信ハンドラ */
  onAction: (action: VrOverlayActionId) => void;
}

/** SteamVR / OpenVR 腕時計型オーバーレイの状態管理・イベント購読・ライブプレビューを担うクラス */
export class VrOverlayState {
  // --- Config & Runtime State ---

  /** オーバーレイ動作設定（フォーム双方向バインド対象） */
  config = $state<VrOverlayConfig>(VrOverlayService.loadConfig());

  /** 現在のランタイム稼働状態 */
  status = $state<VrOverlayStatus>(
    VrOverlayService.defaultStatus(VrOverlayService.loadConfig()),
  );

  /** 手首パネルのライブ PNG プレビュー（Data URL） */
  previewDataUrl = $state<string>("");

  /** 起動・停止・設定反映の実行中フラグ */
  isBusy = $state<boolean>(false);

  /** PNG プレビュー生成中フラグ */
  isRenderingPreview = $state<boolean>(false);

  /** 入力フィールド用: 任意 openvr_api.dll パス文字列 */
  openvrDllPathInput = $state<string>("");

  /** 入力フィールド用: 診断ログ出力先ファイルパス文字列 */
  diagnosticsLogPathInput = $state<string>("");

  /** 外部依存コールバック */
  private readonly deps: VrOverlayStateDeps;

  /** プレビュー表示ゲート・1000ms スロットルスケジューラ */
  private readonly previewScheduler: VrPreviewScheduler;

  /** パネル状態・Raw RGBA ミニマップ直列同期コントローラ */
  private readonly panelSync: VrPanelSyncController;

  /** プレビュー描画中に追加の更新要求が来たことを記録するフラグ */
  private pendingPreviewRefresh = false;

  /** 空欄入力時にフォールバック復元するための直近有効設定 */
  private lastValidConfig: VrOverlayConfig;

  // --- Derived ---

  /** デスクトップアプリ（Tauri）環境で利用可能かどうか */
  readonly isAvailable = IS_TAURI;

  /** オーバーレイスレッド稼働中かどうか */
  readonly isRunning: boolean;

  /** SteamVR ランタイム接続中かどうか */
  readonly isSteamVrConnected: boolean;

  /** カード右上バッジ用の稼働状態ラベル */
  readonly statusBadgeLabel: string;

  /** 外部オーバーレイを検知しているかどうか */
  readonly hasExternalConflicts: boolean;

  /** ヘッダーに表示する VR オーバーレイ状態アイコンの表示情報 */
  readonly headerBadge: {
    buttonClass: string;
    icon: string;
    tooltip: string;
  };

  constructor(deps: VrOverlayStateDeps) {
    this.deps = deps;
    this.previewScheduler = new VrPreviewScheduler({
      isEnabled: () => IS_TAURI,
      onRefresh: () => this.handleRefreshPreview(),
    });
    this.panelSync = new VrPanelSyncController({
      isEnabled: () => IS_TAURI,
      getStatus: () => this.status,
      getPlacement: () => this.config.placement,
      getShowMap: () => this.config.showMap !== false,
      isPreviewVisible: () => this.previewScheduler.isVisible(),
      sendPanel: (panel) => VrOverlayService.syncPanel(panel),
      sendMiniMapRaw: (frame) =>
        VrOverlayService.updateMiniMapRaw(
          frame.width,
          frame.height,
          frame.rgba,
        ),
      clearMiniMapRaw: () => VrOverlayService.clearMiniMapRaw(),
      onSynced: () => this.schedulePreviewRefresh(),
    });
    this.lastValidConfig = VrOverlayService.normalizeConfig(
      $state.snapshot(this.config),
    );
    this.openvrDllPathInput = this.config.openvrDllPath ?? "";
    this.diagnosticsLogPathInput = this.config.diagnosticsLogPath ?? "";

    this.isRunning = $derived(this.status.running);
    this.isSteamVrConnected = $derived(this.status.steamvrConnected);
    this.hasExternalConflicts = $derived(
      this.status.externalConflicts.length > 0,
    );

    this.statusBadgeLabel = $derived.by(() => {
      if (!IS_TAURI) return "デスクトップ専用";
      if (!this.status.running) return "停止中";
      if (!this.status.steamvrConnected) return "SteamVR 待機中";
      return this.status.visible ? "VR 表示中" : "待機中";
    });

    this.headerBadge = $derived.by(() => {
      if (this.status.running && this.status.steamvrConnected) {
        return {
          buttonClass: "primary small",
          icon: "vrpano",
          tooltip: `VR オーバーレイ: ${this.status.visible ? "VR 表示中" : "待機中"}`,
        };
      }
      if (this.status.running) {
        return {
          buttonClass: "secondary small",
          icon: "vrpano",
          tooltip: "VR オーバーレイ: SteamVR 待機中",
        };
      }
      return {
        buttonClass: "border small",
        icon: "vrpano",
        tooltip: "VR オーバーレイ: OFF",
      };
    });
  }

  // --- Lifecycle ---

  /**
   * 初期ステータス・プレビュー取得および Tauri イベント購読を開始する
   *
   * @returns アンマウント時のクリーンアップ関数
   */
  mount(): () => void {
    if (!IS_TAURI) {
      return () => {};
    }

    let disposed = false;
    const unlisteners: UnlistenFn[] = [];

    const registerUnlisten = (promise: Promise<UnlistenFn>): void => {
      promise
        .then((unlisten) => {
          if (disposed) {
            unlisten();
          } else {
            unlisteners.push(unlisten);
          }
        })
        .catch(() => {});
    };

    void this.initialize();

    registerUnlisten(
      VrOverlayService.listenStatus((nextStatus) => {
        if (disposed) return;
        const peersChanged =
          nextStatus.peers.length !== this.status.peers.length ||
          nextStatus.activePeerId !== this.status.activePeerId ||
          nextStatus.externalConflicts.length !==
            this.status.externalConflicts.length;
        const displayChanged =
          nextStatus.running !== this.status.running ||
          nextStatus.steamvrConnected !== this.status.steamvrConnected ||
          nextStatus.visible !== this.status.visible ||
          nextStatus.isActivePeer !== this.status.isActivePeer;
        this.status = nextStatus;
        if (displayChanged) {
          this.panelSync.resyncLast();
        }
        if (peersChanged) {
          this.schedulePreviewRefresh();
        }
      }),
    );

    registerUnlisten(
      VrOverlayService.listenConfigChanged((nextConfig) => {
        if (disposed) return;
        const normalized = VrOverlayService.normalizeConfig(nextConfig);
        this.config = normalized;
        this.lastValidConfig = normalized;
        this.openvrDllPathInput = normalized.openvrDllPath ?? "";
        this.diagnosticsLogPathInput = normalized.diagnosticsLogPath ?? "";
        VrOverlayService.saveConfig(normalized);
        this.schedulePreviewRefresh();
      }),
    );

    registerUnlisten(
      VrOverlayService.listenError((message) => {
        if (disposed) return;
        this.deps.onNotice(`VR オーバーレイエラー: ${message}`);
      }),
    );

    registerUnlisten(
      VrOverlayService.listenAction((action) => {
        if (disposed) return;
        this.deps.onAction(action);
      }),
    );

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) {
        unlisten();
      }
      this.panelSync.dispose();
      this.previewScheduler.dispose();
    };
  }

  /**
   * 設定画面の VR プレビュー表示状態を更新する（非表示時は自動更新 0 Hz）
   *
   * @param visible プレビューが表示中であれば true
   */
  setPreviewVisible(visible: boolean): void {
    const prev = this.previewScheduler.isVisible();
    this.previewScheduler.setVisible(visible);
    if (prev !== visible) {
      this.panelSync.resyncLast();
    }
  }

  /** バックエンドの現在状態同期と初回プレビュー描画（表示中のみ）を行う */
  private async initialize(): Promise<void> {
    try {
      this.status = await VrOverlayService.getStatus(this.config);
    } catch {
      // 初期化失敗時は停止状態のままとする
    }
    // 直近の選択が明示的にオンの場合のみ起動時に自動で開始する（未起動時は SteamVR 起動を待機）
    if (IS_TAURI && !this.status.running && VrOverlayService.loadEnabled()) {
      await this.startOverlay(false);
    }
    if (this.previewScheduler.isVisible()) {
      await this.handleRefreshPreview();
    }
  }

  /**
   * VR オーバーレイを開始する（SteamVR 未起動時は強制起動せず起動を待機する）
   *
   * @param announce 開始した旨を通知する場合は true
   */
  private async startOverlay(announce: boolean): Promise<void> {
    if (this.isBusy) return;
    this.isBusy = true;
    try {
      const snapshot = this.buildNormalizedConfigSnapshot();
      this.config = snapshot;
      this.lastValidConfig = snapshot;
      VrOverlayService.saveConfig(snapshot);
      this.status = await VrOverlayService.start(snapshot);
      if (announce) {
        this.deps.onNotice(
          "VR オーバーレイを開始しました（SteamVR 未起動時は起動を待機します）",
        );
      }
    } catch (err) {
      this.deps.onNotice(`VR オーバーレイエラー: ${extractErrorMessage(err)}`);
    } finally {
      this.isBusy = false;
    }
  }

  // --- Panel Sync ---

  /**
   * 車載器の最新状態と自動ズームミニマップを Rust 側の VR パネル描画へ同期する
   *
   * @param panel 最新の車載器パネル状態
   * @param options ミニマップ描画用の経路案内・位置・プレビュー表示フラグ
   */
  syncPanel(panel: DriverVrPanelState, options?: VrPanelSyncOptions): void {
    if (options?.previewVisible !== undefined) {
      this.previewScheduler.setVisible(options.previewVisible);
    }
    this.panelSync.sync(panel, options);
  }

  // --- Handlers & Methods ---

  /** ライブ PNG プレビューの更新を予約する（非表示時 0 Hz / 表示時は最大 1 Hz） */
  schedulePreviewRefresh(): void {
    this.previewScheduler.scheduleRefresh();
  }

  /** VR オーバーレイの開始／停止を切り替える */
  async handleToggleRunning(): Promise<void> {
    if (!IS_TAURI || this.isBusy) return;
    if (!this.status.running) {
      VrOverlayService.saveEnabled(true);
      await this.startOverlay(true);
      this.panelSync.resyncLast();
      this.previewScheduler.refreshNow(true);
      return;
    }
    this.isBusy = true;
    try {
      VrOverlayService.saveEnabled(false);
      this.status = await VrOverlayService.stop();
      this.deps.onNotice("VR オーバーレイを停止しました");
      this.previewScheduler.refreshNow(true);
    } catch (err) {
      this.deps.onNotice(`VR オーバーレイエラー: ${extractErrorMessage(err)}`);
    } finally {
      this.isBusy = false;
    }
  }

  /**
   * 装着プリセットを切り替えて保存・即時反映する
   *
   * @param preset 切替先の装着プリセット
   */
  async handleSelectMountPreset(preset: MountPreset): Promise<void> {
    this.config.mountPreset = preset;
    await this.handleApplyConfig(
      `VR 装着位置を「${VrOverlayService.mountPresetLabel(preset)}」へ変更しました`,
    );
  }

  /**
   * パネルの置き場所（手首 / 視界に固定）を切り替えて保存・即時反映する
   *
   * @param placement 切替先の置き場所
   */
  async handleSelectPlacement(placement: PanelPlacement): Promise<void> {
    this.config.placement = placement;
    await this.handleApplyConfig(
      `VR パネルの置き場所を「${VrOverlayService.placementLabel(placement)}」へ変更しました`,
    );
  }

  /** 視界固定時の位置・角度・大きさ・透明度を既定値へ戻して反映する */
  async handleResetHeadLocked(): Promise<void> {
    const { side, infoPosition, pointerHand } = this.config.headLocked;
    this.config.headLocked = {
      ...VrOverlayService.defaultHeadLocked(),
      side,
      infoPosition,
      pointerHand,
    };
    await this.handleApplyConfig("視界固定の位置・大きさを既定値へ戻しました");
  }

  /**
   * 複数対応アプリの共存モードを切り替えて保存・即時反映する
   *
   * @param mode 切替先の共存モード
   */
  async handleSelectCoexistenceMode(mode: CoexistenceMode): Promise<void> {
    this.config.coexistenceMode = mode;
    await this.handleApplyConfig(
      `VR 競合調停モードを「${VrOverlayService.coexistenceModeLabel(mode)}」へ変更しました`,
    );
  }

  /**
   * 腕時計チラ見ジェスチャー連動の ON/OFF を切り替えて反映する
   *
   * @param enabled チラ見連動を有効にする場合は true
   */
  async handleToggleWatchGesture(enabled: boolean): Promise<void> {
    this.config.watchGesture.enabled = enabled;
    await this.handleApplyConfig(
      enabled
        ? "VR 腕時計チラ見連動表示を ON にしました"
        : "VR パネルを常時表示モードへ切り替えました",
    );
  }

  /**
   * 外部オーバーレイ競合時の自動退避の ON/OFF を切り替えて反映する
   *
   * @param enabled 自動退避を有効にする場合は true
   */
  async handleToggleAutoEvadeExternal(enabled: boolean): Promise<void> {
    this.config.autoEvadeExternal = enabled;
    await this.handleApplyConfig(
      enabled
        ? "外部オーバーレイ検知時の自動退避を ON にしました"
        : "外部オーバーレイ検知時の自動退避を OFF にしました",
    );
  }

  /**
   * 実機デバッグ診断モードの ON/OFF を切り替えて反映する
   *
   * @param enabled 診断モードを有効にする場合は true
   */
  async handleToggleDiagnostics(enabled: boolean): Promise<void> {
    this.config.diagnosticsEnabled = enabled;
    await this.handleApplyConfig(
      enabled
        ? "VR オーバーレイ診断モードを ON にしました"
        : "VR オーバーレイ診断モードを OFF にしました",
    );
  }

  /**
   * VR パネル内ミニマップ表示の ON/OFF を切り替えて反映する
   *
   * @param enabled 地図を表示する場合は true
   */
  async handleToggleShowMap(enabled: boolean): Promise<void> {
    this.config.showMap = enabled;
    this.panelSync.clearMiniMapCache();
    await this.handleApplyConfig(
      enabled
        ? "VR ミニマップ表示を ON にしました"
        : "VR ミニマップ表示を OFF にしました",
    );
  }

  /**
   * フォーム上の微調整設定を含めて保存・バックエンドへ反映する
   *
   * @param noticeText 完了時に表示する通知文言（省略時は既定文言）
   */
  async handleApplyConfig(noticeText?: string): Promise<void> {
    if (this.isBusy) return;
    this.isBusy = true;
    try {
      const snapshot = this.buildNormalizedConfigSnapshot();
      this.config = snapshot;
      this.lastValidConfig = snapshot;
      VrOverlayService.saveConfig(snapshot);
      if (IS_TAURI) {
        this.status = await VrOverlayService.updateConfig(snapshot);
        this.panelSync.resyncLast();
        this.previewScheduler.refreshNow(true);
      }
      this.deps.onNotice(noticeText ?? "VR オーバーレイ設定を反映しました");
    } catch (err) {
      this.deps.onNotice(`VR オーバーレイエラー: ${extractErrorMessage(err)}`);
    } finally {
      this.isBusy = false;
    }
  }

  /** XYZ・回転角の微調整オフセットをすべて 0 にリセットして反映する */
  async handleResetOffset(): Promise<void> {
    this.config.customOffset = {
      xM: 0,
      yM: 0,
      zM: 0,
      pitchDeg: 0,
      yawDeg: 0,
      rollDeg: 0,
    };
    await this.handleApplyConfig("VR 装着位置・角度の微調整をリセットしました");
  }

  /**
   * 同一手に競合している別の対応アプリへアクティブタブを切り替える
   *
   * @param targetAppId 切替先アプリ ID
   */
  async handleSwitchPeer(targetAppId: string): Promise<void> {
    if (!IS_TAURI) return;
    try {
      await VrOverlayService.switchPeer(targetAppId);
      this.deps.onNotice(`VR 表示タブを ${targetAppId} へ切り替えました`);
    } catch (err) {
      this.deps.onNotice(`VR タブ切替エラー: ${extractErrorMessage(err)}`);
    }
  }

  /**
   * Rust 側レンダラで手首パネルの最新 PNG プレビューを生成して更新する
   * （描画中に追加要求が届いた場合は破棄せず、完了直後に最新状態で再実行する）
   */
  async handleRefreshPreview(): Promise<void> {
    if (!IS_TAURI) return;
    if (this.isRenderingPreview) {
      this.pendingPreviewRefresh = true;
      return;
    }
    this.isRenderingPreview = true;
    try {
      do {
        this.pendingPreviewRefresh = false;
        const configArg = this.status.running
          ? undefined
          : this.buildNormalizedConfigSnapshot();
        this.previewDataUrl = await VrOverlayService.renderPreview(configArg);
      } while (this.pendingPreviewRefresh);
    } catch {
      // プレビュー生成の一時失敗は静かに無視
    } finally {
      this.isRenderingPreview = false;
    }
  }

  /**
   * フォーム入力値を安全な数値範囲へ正規化したスナップショットを構築する （空欄入力で `null` / `""`
   * になった項目は最小値へ潰さず直前の有効値を維持する）
   */
  private buildNormalizedConfigSnapshot(): VrOverlayConfig {
    const raw = $state.snapshot(this.config);
    const prev = this.lastValidConfig;
    const dllTrimmed = this.openvrDllPathInput.trim();
    const diagTrimmed = this.diagnosticsLogPathInput.trim();
    return {
      ...raw,
      widthM: clampVrOverlayNumber(raw.widthM, 0.08, 0.35, prev.widthM),
      alpha: clampVrOverlayNumber(raw.alpha, 0.2, 1.0, prev.alpha),
      sortOrder: Math.round(
        clampVrOverlayNumber(raw.sortOrder, 0, 10000, prev.sortOrder),
      ),
      customOffset: {
        xM: clampVrOverlayNumber(
          raw.customOffset.xM,
          -0.3,
          0.3,
          prev.customOffset.xM,
        ),
        yM: clampVrOverlayNumber(
          raw.customOffset.yM,
          -0.3,
          0.3,
          prev.customOffset.yM,
        ),
        zM: clampVrOverlayNumber(
          raw.customOffset.zM,
          -0.3,
          0.3,
          prev.customOffset.zM,
        ),
        pitchDeg: clampVrOverlayNumber(
          raw.customOffset.pitchDeg,
          -180,
          180,
          prev.customOffset.pitchDeg,
        ),
        yawDeg: clampVrOverlayNumber(
          raw.customOffset.yawDeg,
          -180,
          180,
          prev.customOffset.yawDeg,
        ),
        rollDeg: clampVrOverlayNumber(
          raw.customOffset.rollDeg,
          -180,
          180,
          prev.customOffset.rollDeg,
        ),
      },
      touch: {
        ...raw.touch,
        rayMaxDistanceM: clampVrOverlayNumber(
          raw.touch.rayMaxDistanceM,
          0.05,
          3.0,
          prev.touch.rayMaxDistanceM,
        ),
      },
      openvrDllPath: dllTrimmed.length > 0 ? dllTrimmed : null,
      autoEvadeExternal: Boolean(raw.autoEvadeExternal),
      evadeSortOrderBoost: Math.round(
        clampVrOverlayNumber(
          raw.evadeSortOrderBoost,
          0,
          10000,
          prev.evadeSortOrderBoost,
        ),
      ),
      diagnosticsEnabled: Boolean(raw.diagnosticsEnabled),
      diagnosticsLogPath: diagTrimmed.length > 0 ? diagTrimmed : null,
      placement: raw.placement === "headLocked" ? "headLocked" : "wrist",
      headLocked: VrOverlayService.normalizeHeadLocked(
        raw.headLocked,
        prev.headLocked,
      ),
      showMap: typeof raw.showMap === "boolean" ? raw.showMap : true,
    };
  }
}

/** 例外値から表示用のエラー文字列を取り出すヘルパー */
function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
