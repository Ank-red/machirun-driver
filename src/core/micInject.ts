/** VRChat 向けマイク割り込み放送（補助モード）の設定管理と Rust 連携サービス */
import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI, readStorageJson, writeStorageJson } from "./platform.ts";
import type {
  MicDuckingMode,
  MicInjectDeviceOption,
  MicInjectSettings,
  MicInjectStatus,
} from "./typesRuntime.ts";

/** マイク割り込み設定を永続化する localStorage キー */
const MIC_INJECT_SETTINGS_STORAGE_KEY = "machirun_mic_inject_settings";

/** Windows で物理マイクをミックスせず放送音声のみ出力する際の予約 ID */
export const MIC_INJECT_NO_MIC_ID = "__NONE__";

/** VB-Audio Virtual Cable 公式ダウンロードページ URL */
export const VB_CABLE_DOWNLOAD_URL = "https://vb-audio.com/Cable/";

/** 初期状態のステータスオブジェクトを生成する */
function createInitialMicInjectStatus(): MicInjectStatus {
  return {
    platform: "unsupported",
    isActive: false,
    isConnected: false,
    connectedTargetName: "",
    vbCableDetected: false,
    vbCableDeviceName: "",
    pipewireAvailable: false,
    ffmpegAvailable: false,
    lastError: "",
  };
}

/** VRChat 向けマイク割り込み放送（補助モード）の設定管理と Rust 連携を担うサービス */
export const MicInjectService = {
  /**
   * 初期状態のステータスオブジェクトを生成する
   *
   * @returns 初期ステータス
   */
  createInitialStatus: createInitialMicInjectStatus,

  /**
   * 保存済みのマイク割り込み設定を取得する
   *
   * @returns マイク割り込み設定オブジェクト
   */
  loadSettings(): MicInjectSettings {
    const parsed = readStorageJson(
      MIC_INJECT_SETTINGS_STORAGE_KEY,
    ) as Partial<MicInjectSettings> | null;
    if (parsed && typeof parsed === "object") {
      const broadcastVolume =
        typeof parsed.broadcastVolume === "number" &&
        Number.isFinite(parsed.broadcastVolume)
          ? Math.min(2, Math.max(0, parsed.broadcastVolume))
          : 0.8;
      const micVolume =
        typeof parsed.micVolume === "number" &&
        Number.isFinite(parsed.micVolume)
          ? Math.min(2, Math.max(0, parsed.micVolume))
          : 1.0;

      const duckingMode: MicDuckingMode =
        parsed.duckingMode === "attenuate" || parsed.duckingMode === "mute"
          ? parsed.duckingMode
          : "off";

      return {
        targetId: typeof parsed.targetId === "string" ? parsed.targetId : "",
        broadcastVolume,
        micVolume,
        duckingMode,
      };
    }

    return {
      targetId: "",
      broadcastVolume: 0.8,
      micVolume: 1.0,
      duckingMode: "off",
    };
  },

  /**
   * マイク割り込み設定を localStorage へ保存する
   *
   * @param settings 保存する設定
   */
  saveSettings(settings: MicInjectSettings): void {
    writeStorageJson(MIC_INJECT_SETTINGS_STORAGE_KEY, settings);
  },

  /**
   * 現在のマイク割り込みステータスを Rust 側から取得する
   *
   * @returns ステータス情報
   */
  async getStatus(): Promise<MicInjectStatus> {
    if (!IS_TAURI) {
      return createInitialMicInjectStatus();
    }
    return invoke<MicInjectStatus>("get_mic_inject_status");
  },

  /**
   * OS に応じたターゲット一覧（Windows: 物理マイク / Linux: PipeWire 入力ノード）を取得する
   *
   * @returns ターゲット選択肢の配列
   */
  async listTargets(): Promise<MicInjectDeviceOption[]> {
    if (!IS_TAURI) return [];
    return invoke<MicInjectDeviceOption[]>("list_mic_inject_targets");
  },

  /**
   * マイク割り込み放送を開始する
   *
   * @param settings 開始設定
   * @returns 開始後のステータス情報
   */
  async start(settings: MicInjectSettings): Promise<MicInjectStatus> {
    if (!IS_TAURI) {
      throw new Error(
        "マイク割り込み放送はデスクトップアプリ版でのみ利用できます",
      );
    }
    return invoke<MicInjectStatus>("start_mic_inject", {
      config: {
        targetId: settings.targetId,
        broadcastVolume: settings.broadcastVolume,
        micVolume: settings.micVolume,
        duckingMode: settings.duckingMode,
      },
    });
  },

  /**
   * マイク割り込み放送を停止する
   *
   * @returns 停止後のステータス情報
   */
  async stop(): Promise<MicInjectStatus> {
    if (!IS_TAURI) {
      throw new Error(
        "マイク割り込み放送はデスクトップアプリ版でのみ利用できます",
      );
    }
    return invoke<MicInjectStatus>("stop_mic_inject");
  },

  /**
   * 放送音量・物理マイク音量およびダッキングモードをリアルタイムに Rust 側へ反映する
   *
   * @param broadcastVolume 放送音声の音量倍率 (0.0〜2.0)
   * @param micVolume 物理マイクの音量倍率 (0.0〜2.0)
   * @param duckingMode 放送中の物理マイク自動ダッキングモード
   */
  async setVolumes(
    broadcastVolume: number,
    micVolume: number,
    duckingMode: MicDuckingMode,
  ): Promise<void> {
    if (!IS_TAURI) return;
    await invoke("set_mic_inject_volumes", {
      broadcastVolume,
      micVolume,
      duckingMode,
    });
  },

  /** 動作確認用のテストチャイム音をマイク割り込みへ送出する */
  async playTestTone(): Promise<void> {
    if (!IS_TAURI) {
      throw new Error(
        "マイク割り込み放送はデスクトップアプリ版でのみ利用できます",
      );
    }
    await invoke("play_mic_inject_test_tone");
  },

  /** マイク割り込み側で再生中の放送音声キューを停止・クリアする */
  async clearAudio(): Promise<void> {
    if (!IS_TAURI) return;
    await invoke("clear_mic_inject_audio");
  },
} as const;
