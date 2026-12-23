<script lang="ts">
  // --- Imports ---

  import { IS_TAURI } from "../core/platform.ts";
  import {
    DEFAULT_OSC_POSE_PORT,
    MAX_OSC_POSE_PORT,
    MIN_OSC_POSE_PORT,
    parseOscPosePortInput,
  } from "../core/telemetry.ts";
  import type { OscPoseStatus, OscRelayMode } from "../core/telemetry.ts";

  // --- Constants ---

  const STATUS_BADGE_SPEC: Record<
    OscRelayMode,
    { label: string; chipClass: string; icon: string }
  > = {
    leader: {
      label: "直接受信中 (Leader)",
      chipClass: "primary",
      icon: "sensors",
    },
    follower: {
      label: "Machirun アプリ間共有受信中 (Follower)",
      chipClass: "secondary",
      icon: "hub",
    },
    conflict: {
      label: "ポート競合エラー",
      chipClass: "error",
      icon: "error",
    },
    stopped: {
      label: "停止中",
      chipClass: "border",
      icon: "sensors_off",
    },
  };

  // --- Props ---

  let {
    port = DEFAULT_OSC_POSE_PORT,
    status,
    localPoseError = "",
    isApplying = false,
    onapplyport,
    onresetport,
  }: {
    /** 現在の設定済み受信ポート番号（1〜65535） */
    port: number;
    /** Rust 側 OSC 受信リレーの現在状態 */
    status: OscPoseStatus;
    /** 直近の競合・待受エラー文言 */
    localPoseError?: string;
    /** 適用・再接続処理の実行中フラグ */
    isApplying?: boolean;
    /** ポート変更＆再接続コールバック */
    onapplyport?: (port: number) => void;
    /** 既定値（9001）復帰コールバック */
    onresetport?: () => void;
  } = $props();

  // --- Local State & Derived ---

  let portInput = $state<string>("");
  let validationError = $state<string>("");

  $effect(() => {
    portInput = String(port);
    validationError = "";
  });

  const badgeSpec = $derived(
    !IS_TAURI
      ? {
          label: "デスクトップ専用",
          chipClass: "border",
          icon: "desktop_windows",
        }
      : STATUS_BADGE_SPEC[status.mode],
  );

  const errorText = $derived(
    status.mode === "conflict"
      ? status.error || localPoseError
      : localPoseError,
  );

  // --- Handlers ---

  function handleApply(): void {
    const parsed = parseOscPosePortInput(portInput);
    if (parsed === null) {
      validationError = `ポート番号は ${MIN_OSC_POSE_PORT}〜${MAX_OSC_POSE_PORT} の整数で入力してください。`;
      return;
    }
    validationError = "";
    onapplyport?.(parsed);
  }

  function handleReset(): void {
    validationError = "";
    portInput = String(DEFAULT_OSC_POSE_PORT);
    onresetport?.();
  }
</script>

<!-- OSC 受信設定（VRChat 連携）独立カード -->
<article class="border round info-card" id="osc-pose-settings-card">
  <div class="row wrap card-header">
    <h4 class="max no-margin section-heading">
      <i>settings_input_antenna</i>
      <span>OSC 受信設定（VRChat 連携）</span>
    </h4>

    <span
      class={["chip small bold no-margin status-badge", badgeSpec.chipClass]}
    >
      <i class="tiny">{badgeSpec.icon}</i>
      <span>{badgeSpec.label}</span>
    </span>
  </div>

  {#if errorText}
    <div
      class="section-body error-banner round"
      role="alert"
      aria-live="assertive"
    >
      <div class="row compact-row error-banner-head">
        <i>error</i>
        <strong class="small-text">
          OSC ポート（<span class="mono-num">127.0.0.1:{status.port}</span
          >）で競合・接続エラーが発生しました
        </strong>
      </div>
      <p class="small-text no-margin wrap-anywhere">{errorText}</p>
    </div>
  {/if}

  <div class="section-body">
    <p class="small-text muted no-margin">
      VRChat の OSC 座標（<code>127.0.0.1:{port}</code>）を受信し、地図案内・VR
      ミニマップへ反映します。Navigator / Explorer / Beluga など他の Machirun
      アプリ起動中は自動でアプリ間共有受信へ切り替わります。
    </p>

    {#if IS_TAURI && status.mode === "leader" && status.subscriberCount > 0}
      <p class="small-text no-margin top-margin status-detail">
        <i>hub</i>
        <span>
          他 <span class="mono-num">{status.subscriberCount}</span> 件の Machirun
          アプリへ受信データを共有中
        </span>
      </p>
    {:else if IS_TAURI && status.mode === "follower" && status.leaderPort}
      <p class="small-text no-margin top-margin status-detail">
        <i>hub</i>
        <span>
          共有元ポート <code>127.0.0.1:{status.leaderPort}</code> から受信中
        </span>
      </p>
    {/if}
  </div>

  <div class="section-body port-controls">
    <div class="field label border small no-margin port-field">
      <input
        id="settings-osc-pose-port"
        name="oscPosePort"
        type="number"
        class="mono-num"
        min={MIN_OSC_POSE_PORT}
        max={MAX_OSC_POSE_PORT}
        step="1"
        inputmode="numeric"
        disabled={!IS_TAURI || isApplying}
        bind:value={portInput}
        oninput={() => {
          if (validationError) validationError = "";
        }}
        onkeydown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            handleApply();
          }
        }}
      />
      <label for="settings-osc-pose-port">
        OSC 受信ポート（{MIN_OSC_POSE_PORT}〜{MAX_OSC_POSE_PORT}）
      </label>
    </div>

    <div class="row wrap compact-row action-group">
      <button
        type="button"
        class="primary small action-btn"
        disabled={!IS_TAURI || isApplying}
        onclick={handleApply}
      >
        <i>{isApplying ? "sync" : "check"}</i>
        <span>{isApplying ? "再接続中..." : "適用して再接続"}</span>
      </button>

      <button
        type="button"
        class="border small action-btn"
        disabled={!IS_TAURI || isApplying}
        onclick={handleReset}
      >
        <i>restart_alt</i>
        <span>既定値 ({DEFAULT_OSC_POSE_PORT}) に戻す</span>
      </button>
    </div>
  </div>

  {#if validationError}
    <p class="small-text error-text no-margin top-margin">{validationError}</p>
  {/if}
</article>

<style>
  .action-btn {
    margin: 0;
  }

  .action-group {
    align-items: center;
    gap: 0.5rem;
  }

  .card-header {
    align-items: center;
    gap: 0.75rem;
  }

  .compact-row {
    align-items: center;
    gap: 0.5rem;
  }

  .error-banner {
    background-color: var(--error-container);
    border: 1px solid var(--error);
    color: var(--on-error-container);
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    line-height: 1.5;
    padding: 0.85rem 1rem;
  }

  .error-banner-head i {
    flex-shrink: 0;
  }

  .info-card {
    margin: 0;
    padding: 1.3rem 1.45rem;
  }

  .muted {
    opacity: 0.78;
  }

  .port-controls {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.65rem;
  }

  .port-field {
    flex: 1 1 13rem;
    max-inline-size: 18rem;
    min-width: 0;
  }

  .section-body {
    margin-top: 1rem;
  }

  .section-heading {
    align-items: center;
    display: inline-flex;
    font-size: 1.05rem;
    font-weight: 700;
    gap: 0.5rem;
    line-height: 1.35;
    min-width: 0;
  }

  .status-badge {
    align-items: center;
    display: inline-flex;
    gap: 0.3rem;
  }

  .status-detail {
    align-items: center;
    color: var(--primary);
    display: inline-flex;
    gap: 0.35rem;
  }

  .status-detail i {
    font-size: 1rem;
  }

  .top-margin {
    margin-top: 0.45rem;
  }

  .wrap-anywhere {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
