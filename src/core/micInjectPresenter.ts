/** マイク割り込み放送カードの UI 表示文言・状態判定プレゼンター */
import { MIC_INJECT_NO_MIC_ID, VB_CABLE_DOWNLOAD_URL } from "./micInject.ts";
import type {
  MicDuckingMode,
  MicInjectDeviceOption,
  MicInjectSettings,
  MicInjectStatus,
} from "./typesRuntime.ts";

/** ドロップダウン表示用の選択肢型 */
export interface MicInjectSelectOption {
  value: string;
  label: string;
}

/**
 * マイク割り込み設定カードの表示用データ整形ヘルパー
 */
export const MicInjectCardPresenter = {
  /** VB-Cable 公式ダウンロードページ URL */
  vbCableDownloadUrl: VB_CABLE_DOWNLOAD_URL,

  /** Windows 放送中の物理マイク自動ダッキング選択肢 */
  duckingOptions: [
    { value: "off", label: "OFF（減衰なし）" },
    { value: "attenuate", label: "弱める（-12dB）" },
    { value: "mute", label: "放送中はマイクをミュート" },
  ] as { value: MicDuckingMode; label: string }[],

  /**
   * 現在の OS と検出状態からマイク割り込みを開始可能かどうかを判定する
   */
  canStart(status: MicInjectStatus): boolean {
    if (!status.ffmpegAvailable) return false;
    if (status.platform === "windows") {
      return status.vbCableDetected;
    }
    if (status.platform === "linux") {
      return status.pipewireAvailable;
    }
    return false;
  },

  /**
   * 現在の OS に応じたターゲット選択ドロップダウンの選択肢一覧を組み立てる
   */
  buildTargetOptions(
    status: MicInjectStatus,
    targets: MicInjectDeviceOption[],
    selectedTargetId: string,
  ): MicInjectSelectOption[] {
    if (status.platform === "windows") {
      const options: MicInjectSelectOption[] = [
        { value: "", label: "OS 既定の物理マイク（自動）" },
        {
          value: MIC_INJECT_NO_MIC_ID,
          label: "物理マイクを使わない（放送音声のみ）",
        },
        ...targets.map((t) => ({
          value: t.id,
          label: `${t.name}${t.isDefault ? " [既定]" : ""}${t.detail ? ` (${t.detail})` : ""}`,
        })),
      ];
      if (
        selectedTargetId &&
        !options.some((o) => o.value === selectedTargetId)
      ) {
        options.push({
          value: selectedTargetId,
          label: `前回のデバイス（未検出）`,
        });
      }
      return options;
    }

    if (status.platform === "linux") {
      const options: MicInjectSelectOption[] = [
        { value: "", label: "VRChat を自動検出（推奨）" },
        ...targets.map((t) => ({
          value: t.id,
          label: `${t.isRecommended ? "★ " : ""}${t.name}${t.detail ? ` (${t.detail})` : ""}`,
        })),
      ];
      if (
        selectedTargetId &&
        !options.some((o) => o.value === selectedTargetId)
      ) {
        options.push({
          value: selectedTargetId,
          label: `指定ノード #${selectedTargetId}（現在未起動）`,
        });
      }
      return options;
    }

    return [];
  },

  /**
   * 音量倍率 (0.0〜2.0) をパーセント表記に整形する
   */
  formatPercent(volume: number): string {
    return `${Math.round(volume * 100)}%`;
  },

  /**
   * 現在の設定オブジェクトから放送音量の有効性をチェックしつつ状態バッジ文言を返す
   */
  getStatusSummary(
    status: MicInjectStatus,
    settings: MicInjectSettings,
  ): { chipClass: string; label: string } {
    if (!status.isActive) {
      return { chipClass: "border", label: "停止中" };
    }
    if (status.platform === "linux" && !status.isConnected) {
      return { chipClass: "secondary", label: "VRChat 起動待ち" };
    }
    if (
      status.platform === "windows" &&
      settings.targetId === MIC_INJECT_NO_MIC_ID
    ) {
      return { chipClass: "primary", label: "稼働中（放送のみ）" };
    }
    return { chipClass: "primary", label: "稼働中・接続済み" };
  },
};
