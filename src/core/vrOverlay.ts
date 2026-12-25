/** OpenVR 手首・視界固定オーバーレイの設定管理および Tauri IPC 連携サービス */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { UnlistenFn } from "@tauri-apps/api/event";
import {
  packVrMiniMapClearPayload,
  packVrMiniMapRawPayload,
} from "./vrMiniMapSync.ts";
import {
  IS_TAURI,
  readStorageBoolean,
  readStorageJson,
  writeStorageBoolean,
  writeStorageJson,
} from "./platform.ts";
import type { DriverVrPanelState } from "./types.ts";
import type {
  CoexistenceMode,
  HudInfoPosition,
  MountPreset,
  PanelPlacement,
  PointerHand,
  ScreenSide,
  VrHeadLockedConfig,
  VrOverlayActionId,
  VrOverlayConfig,
  VrOverlayStatus,
  VrTouchConfig,
} from "./typesRuntime.ts";

/** VR オーバーレイ設定を永続化する localStorage キー */
const OVERLAY_CONFIG_STORAGE_KEY = "machirun_driver_vr_overlay_config";

/** VR オーバーレイを起動時に自動で開始するか（直近のオン／オフ選択）を保持する localStorage キー */
const OVERLAY_ENABLED_STORAGE_KEY = "machirun_driver_vr_overlay_enabled";

/** VR オーバーレイのボタン押下アクションイベント名 */
const EVENT_VR_OVERLAY_ACTION = "machirun://vr-overlay-action";

/** VR オーバーレイ状態更新イベント名 */
const EVENT_VR_OVERLAY_STATUS = "machirun://vr-overlay-status";

/** VR 側タッチ操作による設定変更イベント名 */
const EVENT_VR_OVERLAY_CONFIG_CHANGED = "machirun://vr-overlay-config-changed";

/** VR オーバーレイ操作エラーイベント名 */
const EVENT_VR_OVERLAY_ERROR = "machirun://vr-overlay-error";

/** 有効な VR オーバーレイアクション ID 判定用セット */
const VALID_ACTIONS = new Set<string>([
  "door_open",
  "door_close",
  "step_next",
  "step_prev",
  "skip_stop",
  "cycle_preset",
]);

/** 数値入力を安全範囲へ丸めるヘルパー（空欄・null・boolean 等は 0 に潰さず fallback を維持する） */
export function clampVrOverlayNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    typeof value === "boolean"
  ) {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

/**
 * SteamVR / OpenVR オーバーレイ（手首・視界固定）の Tauri 通信・設定永続化を担うサービスクラス
 */
export class VrOverlayService {
  /**
   * VR オーバーレイの既定設定を生成する
   * @returns 既定設定オブジェクト
   */
  static defaultConfig(): VrOverlayConfig {
    return {
      widthM: 0.145,
      alpha: 0.94,
      sortOrder: 50,
      mountPreset: "leftInnerWrist",
      coexistenceMode: "exclusiveTab",
      customOffset: {
        xM: 0,
        yM: 0,
        zM: 0,
        pitchDeg: 0,
        yawDeg: 0,
        rollDeg: 0,
      },
      watchGesture: {
        enabled: true,
        showNormalAngleDeg: 55,
        hideNormalAngleDeg: 65,
        showGazeAngleDeg: 45,
        hideGazeAngleDeg: 55,
        minDistanceM: 0.15,
        maxDistanceM: 0.85,
      },
      touch: {
        rayMaxDistanceM: 0.6,
        debounceMs: 350,
        hapticPulseUs: 1800,
        pointerOffsetM: [0, 0, -0.055],
      },
      fontPath: null,
      openvrDllPath: null,
      peerDir: null,
      extraExternalKeys: [],
      autoEvadeExternal: true,
      evadeSortOrderBoost: 200,
      diagnosticsEnabled: false,
      diagnosticsLogPath: null,
      placement: "wrist",
      headLocked: VrOverlayService.defaultHeadLocked(),
      showMap: true,
    };
  }

  /**
   * 視界固定時の既定設定を生成する（toolkit-vr の既定値と同じ）
   * @returns 視界固定時の既定設定
   */
  static defaultHeadLocked(): VrHeadLockedConfig {
    return {
      side: "right",
      infoPosition: "above",
      horizontalAngleDeg: 24,
      verticalAngleDeg: -10,
      distanceM: 0.9,
      buttonsWidthM: 0.2,
      infoWidthM: 0.2,
      idleAlpha: 0.45,
      infoAlpha: 0.85,
      pointerHand: "either",
      rayMaxDistanceM: 2.5,
    };
  }

  /**
   * 視界固定時の設定へ既定値を補完し、範囲外の値を丸める
   * @param raw 保存済みまたは部分的な視界固定設定
   * @param fallback 空欄・不正値時に維持するフォールバック設定（省略時は既定値）
   * @returns 補完済みの視界固定設定
   */
  static normalizeHeadLocked(
    raw: unknown,
    fallback: VrHeadLockedConfig = VrOverlayService.defaultHeadLocked(),
  ): VrHeadLockedConfig {
    const d = fallback;
    const src = (
      raw && typeof raw === "object" ? raw : {}
    ) as Partial<VrHeadLockedConfig>;
    const num = (v: unknown, min: number, max: number, fb: number) => {
      if (v === null || v === undefined || v === "" || typeof v === "boolean") {
        return fb;
      }
      const parsed = typeof v === "number" ? v : Number(v);
      return Number.isFinite(parsed)
        ? Math.min(max, Math.max(min, parsed))
        : fb;
    };
    const pick = <T extends string>(
      v: unknown,
      allowed: readonly T[],
      fb: T,
    ): T => (allowed.includes(v as T) ? (v as T) : fb);
    return {
      side: pick<ScreenSide>(src.side, ["left", "right"], d.side),
      infoPosition: pick<HudInfoPosition>(
        src.infoPosition,
        ["above", "below", "oppositeSide", "hidden"],
        d.infoPosition,
      ),
      horizontalAngleDeg: num(
        src.horizontalAngleDeg,
        0,
        60,
        d.horizontalAngleDeg,
      ),
      verticalAngleDeg: num(src.verticalAngleDeg, -45, 45, d.verticalAngleDeg),
      distanceM: num(src.distanceM, 0.3, 3, d.distanceM),
      buttonsWidthM: num(src.buttonsWidthM, 0.05, 1, d.buttonsWidthM),
      infoWidthM: num(src.infoWidthM, 0.05, 1, d.infoWidthM),
      idleAlpha: num(src.idleAlpha, 0.1, 1, d.idleAlpha),
      infoAlpha: num(src.infoAlpha, 0.1, 1, d.infoAlpha),
      pointerHand: pick<PointerHand>(
        src.pointerHand,
        ["either", "left", "right"],
        d.pointerHand,
      ),
      rayMaxDistanceM: num(src.rayMaxDistanceM, 0.3, 3, d.rayMaxDistanceM),
    };
  }

  /**
   * 停止状態の既定ランタイムステータスを生成する
   * @param config 現在設定
   * @returns 停止中ステータスオブジェクト
   */
  static defaultStatus(config: VrOverlayConfig): VrOverlayStatus {
    return {
      running: false,
      steamvrConnected: false,
      backendName: IS_TAURI ? "OpenVR (停止中)" : "デスクトップ版専用",
      visible: false,
      isActivePeer: false,
      activePeerId: null,
      peers: [],
      externalConflicts: [],
      hoveredButtonId: null,
      mountPreset: config.mountPreset,
      effectiveMountPreset: config.mountPreset,
      autoEvaded: false,
      coexistenceMode: config.coexistenceMode,
      diagnosticsSummary: null,
      lastError: null,
    };
  }

  /**
   * 部分的な設定オブジェクトへ既定値を補完し、正規化済みオーバーレイ設定を返す
   * @param parsed 任意の部分設定オブジェクト
   * @returns 補完済みオーバーレイ設定
   */
  static normalizeConfig(parsed: Partial<VrOverlayConfig>): VrOverlayConfig {
    const defaults = VrOverlayService.defaultConfig();
    return {
      ...defaults,
      ...parsed,
      customOffset: {
        ...defaults.customOffset,
        ...(parsed.customOffset ?? {}),
      },
      watchGesture: {
        ...defaults.watchGesture,
        ...(parsed.watchGesture ?? {}),
      },
      touch: VrOverlayService.normalizeTouch(parsed.touch, defaults.touch),
      extraExternalKeys: Array.isArray(parsed.extraExternalKeys)
        ? parsed.extraExternalKeys
        : defaults.extraExternalKeys,
      autoEvadeExternal:
        typeof parsed.autoEvadeExternal === "boolean"
          ? parsed.autoEvadeExternal
          : defaults.autoEvadeExternal,
      evadeSortOrderBoost:
        typeof parsed.evadeSortOrderBoost === "number" &&
        Number.isFinite(parsed.evadeSortOrderBoost)
          ? Math.max(0, Math.round(parsed.evadeSortOrderBoost))
          : defaults.evadeSortOrderBoost,
      diagnosticsEnabled:
        typeof parsed.diagnosticsEnabled === "boolean"
          ? parsed.diagnosticsEnabled
          : defaults.diagnosticsEnabled,
      diagnosticsLogPath:
        typeof parsed.diagnosticsLogPath === "string" &&
        parsed.diagnosticsLogPath.trim().length > 0
          ? parsed.diagnosticsLogPath.trim()
          : null,
      placement: parsed.placement === "headLocked" ? "headLocked" : "wrist",
      headLocked: VrOverlayService.normalizeHeadLocked(parsed.headLocked),
      showMap: typeof parsed.showMap === "boolean" ? parsed.showMap : true,
    };
  }

  /**
   * 操作判定設定へ既定値を補完する
   *
   * 旧版の押し込み距離系項目は破棄し、旧名の指先オフセットは光線起点オフセットとして引き継ぐ。
   * @param raw 保存済みまたは部分的な操作判定設定
   * @param defaults 既定の操作判定設定
   * @returns 補完済みの操作判定設定
   */
  static normalizeTouch(raw: unknown, defaults: VrTouchConfig): VrTouchConfig {
    const src = (
      raw && typeof raw === "object" ? raw : {}
    ) as Partial<VrTouchConfig> & {
      fingertipOffsetM?: [number, number, number];
    };
    const isNum = (v: unknown): v is number =>
      typeof v === "number" && Number.isFinite(v);
    const isVec3 = (v: unknown): v is [number, number, number] =>
      Array.isArray(v) && v.length === 3 && v.every(isNum);
    const offset = isVec3(src.pointerOffsetM)
      ? src.pointerOffsetM
      : isVec3(src.fingertipOffsetM)
        ? src.fingertipOffsetM
        : defaults.pointerOffsetM;
    return {
      rayMaxDistanceM: isNum(src.rayMaxDistanceM)
        ? src.rayMaxDistanceM
        : defaults.rayMaxDistanceM,
      debounceMs: isNum(src.debounceMs) ? src.debounceMs : defaults.debounceMs,
      hapticPulseUs: isNum(src.hapticPulseUs)
        ? src.hapticPulseUs
        : defaults.hapticPulseUs,
      pointerOffsetM: [offset[0], offset[1], offset[2]],
    };
  }

  /**
   * localStorage から保存済みオーバーレイ設定を読み込み、不足項目を既定値で補完する
   * @returns 補完済みオーバーレイ設定
   */
  static loadConfig(): VrOverlayConfig {
    const defaults = VrOverlayService.defaultConfig();
    const parsed = readStorageJson(
      OVERLAY_CONFIG_STORAGE_KEY,
    ) as Partial<VrOverlayConfig> | null;
    if (!parsed || typeof parsed !== "object") return defaults;
    return VrOverlayService.normalizeConfig(parsed);
  }

  /**
   * オーバーレイ設定を localStorage へ永続化する
   * @param config 保存する設定オブジェクト
   */
  static saveConfig(config: VrOverlayConfig): void {
    writeStorageJson(OVERLAY_CONFIG_STORAGE_KEY, config);
  }

  /**
   * VR オーバーレイを起動時に自動で開始するかを返す（初回未選択時はオフ）
   * @returns 直近の選択が明示的にオンの場合のみ true
   */
  static loadEnabled(): boolean {
    return readStorageBoolean(OVERLAY_ENABLED_STORAGE_KEY, false);
  }

  /**
   * VR オーバーレイのオン／オフの選択を保存する
   * @param enabled オンにした場合は true
   */
  static saveEnabled(enabled: boolean): void {
    writeStorageBoolean(OVERLAY_ENABLED_STORAGE_KEY, enabled);
  }

  /**
   * VR オーバーレイを開始する
   * @param config 適用するオーバーレイ設定
   * @returns 起動直後のランタイムステータス
   */
  static async start(config: VrOverlayConfig): Promise<VrOverlayStatus> {
    if (!IS_TAURI) {
      throw new Error(
        "VR オーバーレイはデスクトップアプリ版でのみ利用できます",
      );
    }
    return invoke<VrOverlayStatus>("start_vr_overlay", { config });
  }

  /**
   * 稼働中の VR オーバーレイを停止する
   * @returns 停止後のランタイムステータス
   */
  static async stop(): Promise<VrOverlayStatus> {
    if (!IS_TAURI) {
      throw new Error(
        "VR オーバーレイはデスクトップアプリ版でのみ利用できます",
      );
    }
    return invoke<VrOverlayStatus>("stop_vr_overlay");
  }

  /**
   * 現在の VR オーバーレイ稼働状態を取得する
   * @param fallbackConfig 非 Tauri 環境時のフォールバック用設定
   * @returns ランタイムステータス
   */
  static async getStatus(
    fallbackConfig: VrOverlayConfig = VrOverlayService.defaultConfig(),
  ): Promise<VrOverlayStatus> {
    if (!IS_TAURI) {
      return VrOverlayService.defaultStatus(fallbackConfig);
    }
    return invoke<VrOverlayStatus>("get_vr_overlay_status");
  }

  /**
   * VR オーバーレイの設定を更新する（稼働中は即時反映）
   * @param config 新しいオーバーレイ設定
   * @returns 更新後のランタイムステータス
   */
  static async updateConfig(config: VrOverlayConfig): Promise<VrOverlayStatus> {
    if (!IS_TAURI) {
      return VrOverlayService.defaultStatus(config);
    }
    return invoke<VrOverlayStatus>("update_vr_overlay_config", { config });
  }

  /**
   * 車載器の最新状態を Rust 側の VR パネル描画へ同期する
   * @param panel 同期する車載器パネル状態
   */
  static async syncPanel(panel: DriverVrPanelState): Promise<void> {
    if (!IS_TAURI) return;
    await invoke<void>("sync_vr_overlay_panel", { panel });
  }

  /**
   * VR ミニマップの Raw RGBA フレームをバイナリ IPC で Rust 側へ送出する
   * @param width 画像幅（px）
   * @param height 画像高さ（px）
   * @param rgba RGBA8888 生ピクセル配列
   * @returns Rust 側で更新されたミニマップ世代番号
   */
  static async updateMiniMapRaw(
    width: number,
    height: number,
    rgba: Uint8Array,
  ): Promise<number> {
    if (!IS_TAURI) return 0;
    const payload = packVrMiniMapRawPayload(width, height, rgba);
    return invoke<number>("update_vr_overlay_minimap_raw", payload);
  }

  /**
   * Rust 側で保持している VR ミニマップ画像をクリアする
   * @returns Rust 側で更新されたミニマップ世代番号
   */
  static async clearMiniMapRaw(): Promise<number> {
    if (!IS_TAURI) return 0;
    return invoke<number>(
      "update_vr_overlay_minimap_raw",
      packVrMiniMapClearPayload(),
    );
  }

  /**
   * 手首パネルのライブ PNG プレビュー（Data URL）を生成する
   * @param config 未起動時や設定変更直後に適用する設定（省略可）
   * @returns `data:image/png;base64,...` 文字列（非 Tauri 時は空文字）
   */
  static async renderPreview(config?: VrOverlayConfig): Promise<string> {
    if (!IS_TAURI) return "";
    return invoke<string>("render_vr_overlay_preview", {
      config: config ?? null,
    });
  }

  /**
   * 同一手に起動中の別アプリへアクティブタブを切り替える
   * @param targetAppId 切替先アプリ ID
   */
  static async switchPeer(targetAppId: string): Promise<void> {
    if (!IS_TAURI) return;
    await invoke<void>("switch_vr_overlay_peer", { targetAppId });
  }

  /**
   * VR パネルのボタン押下アクションイベントを購読する
   * @param handler アクション受信コールバック
   * @returns 購読解除関数
   */
  static async listenAction(
    handler: (action: VrOverlayActionId) => void,
  ): Promise<UnlistenFn> {
    if (!IS_TAURI) return () => {};
    return listen<string>(EVENT_VR_OVERLAY_ACTION, (event) => {
      if (VALID_ACTIONS.has(event.payload)) {
        handler(event.payload as VrOverlayActionId);
      }
    });
  }

  /**
   * VR オーバーレイ状態更新イベントを購読する
   * @param handler 受信コールバック
   * @returns 購読解除関数
   */
  static async listenStatus(
    handler: (status: VrOverlayStatus) => void,
  ): Promise<UnlistenFn> {
    if (!IS_TAURI) return () => {};
    return listen<VrOverlayStatus>(EVENT_VR_OVERLAY_STATUS, (event) => {
      handler(event.payload);
    });
  }

  /**
   * VR 側タッチ操作による設定変更イベントを購読する
   * @param handler 受信コールバック
   * @returns 購読解除関数
   */
  static async listenConfigChanged(
    handler: (config: VrOverlayConfig) => void,
  ): Promise<UnlistenFn> {
    if (!IS_TAURI) return () => {};
    return listen<VrOverlayConfig>(EVENT_VR_OVERLAY_CONFIG_CHANGED, (event) => {
      handler(event.payload);
    });
  }

  /**
   * VR オーバーレイ操作エラーイベントを購読する
   * @param handler 受信コールバック
   * @returns 購読解除関数
   */
  static async listenError(
    handler: (message: string) => void,
  ): Promise<UnlistenFn> {
    if (!IS_TAURI) return () => {};
    return listen<string>(EVENT_VR_OVERLAY_ERROR, (event) => {
      handler(event.payload);
    });
  }

  /**
   * 装着プリセットの日本語表示ラベルを返す
   * @param preset 装着プリセット
   * @returns 表示ラベル
   */
  static mountPresetLabel(preset: MountPreset): string {
    switch (preset) {
      case "leftInnerWrist":
        return "左手首・内側";
      case "leftForearm":
        return "左前腕・肘寄り";
      case "leftBackHand":
        return "左手・甲側";
      case "rightInnerWrist":
        return "右手首・内側";
    }
  }

  /**
   * パネルの置き場所の日本語表示ラベルを返す
   * @param placement 置き場所
   * @returns 表示ラベル
   */
  static placementLabel(placement: PanelPlacement): string {
    return placement === "headLocked" ? "視界に固定" : "手首";
  }

  /**
   * 複数アプリ共存モードの日本語表示ラベルを返す
   * @param mode 共存モード
   * @returns 表示ラベル
   */
  static coexistenceModeLabel(mode: CoexistenceMode): string {
    return mode === "exclusiveTab" ? "タブ切替（排他）" : "肘側並列表示";
  }
}
