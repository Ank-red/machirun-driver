<script lang="ts">
  // --- Imports ---

  import { IS_TAURI } from "../core/platform.ts";
  import {
    DEFAULT_OSC_BIND_MODE,
    DEFAULT_OSC_POSE_HOST,
    DEFAULT_OSC_POSE_PORT,
    MAX_OSC_POSE_PORT,
    MIN_OSC_POSE_PORT,
    parseOscLoopbackHost,
    parseOscPosePortInput,
  } from "../core/telemetry.ts";
  import type {
    OscBindMode,
    OscConnectionConfigInput,
    OscPoseStatus,
    OscRelayMode,
  } from "../core/telemetry.ts";

  // --- Constants ---

  const STATUS_BADGE_SPEC: Record<
    OscRelayMode,
    { label: string; chipClass: string; icon: string }
  > = {
    oscquery: {
      label: "動的ポート受信中 (OSCQuery)",
      chipClass: "primary",
      icon: "sensors",
    },
    leader: {
      label: "固定ポート受信中 (Leader)",
      chipClass: "primary",
      icon: "sensors",
    },
    follower: {
      label: "アプリ間共有受信中 (Follower)",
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
    enabled = true,
    bindMode = DEFAULT_OSC_BIND_MODE,
    host = DEFAULT_OSC_POSE_HOST,
    port = DEFAULT_OSC_POSE_PORT,
    status,
    localPoseError = "",
    isApplying = false,
    ontoggleenabled,
    onselectbindmode,
    onapplyconfig,
    onresetconfig,
  }: {
    /** OSC 座標受信が有効かどうか */
    enabled?: boolean;
    /** 現在のポート割当方式（`"auto"` / `"manual"`） */
    bindMode?: OscBindMode;
    /** 現在のループバックホスト設定 */
    host?: string;
    /** 現在の固定またはフォールバック受信ポート番号（1〜65535） */
    port: number;
    /** Rust 側 OSC 受信・リレーの現在状態 */
    status: OscPoseStatus;
    /** 直近の競合・待受エラー文言 */
    localPoseError?: string;
    /** 適用・再接続処理の実行中フラグ */
    isApplying?: boolean;
    /** OSC 座標受信 ON/OFF 切替コールバック */
    ontoggleenabled?: (enabled: boolean) => void;
    /** ポート割当方式切替コールバック */
    onselectbindmode?: (bindMode: OscBindMode) => void;
    /** 接続設定変更＆再接続コールバック */
    onapplyconfig?: (config: OscConnectionConfigInput) => void;
    /** 既定値（自動空きポート・127.0.0.1・9001）復帰コールバック */
    onresetconfig?: () => void;
  } = $props();

  // --- Local State & Derived ---

  let hostInput = $state<string>("");
  let portInput = $state<string>("");
  let hostValidationError = $state<string>("");
  let portValidationError = $state<string>("");

  $effect(() => {
    hostInput = host;
    portInput = String(port);
    hostValidationError = "";
    portValidationError = "";
  });

  const effectiveBindMode = $derived<OscBindMode>(
    bindMode === "manual" ? "manual" : "auto",
  );

  const badgeSpec = $derived(
    !IS_TAURI
      ? {
          label: "デスクトップ専用",
          chipClass: "border",
          icon: "desktop_windows",
        }
      : STATUS_BADGE_SPEC[status.mode],
  );

  const endpointDisplay = $derived.by(() => {
    if (status.listening && status.boundPort) {
      return `${status.host}:${status.boundPort}`;
    }
    if (effectiveBindMode === "auto") {
      return `${host}:自動割当 (OSCQuery)`;
    }
    return `${host}:${port}`;
  });

  const applyButtonLabel = $derived.by(() => {
    if (isApplying) return "再接続中...";
    return enabled ? "適用して再接続" : "設定を保存";
  });

  const errorText = $derived(
    status.mode === "conflict"
      ? status.error || localPoseError
      : localPoseError,
  );

  const validationError = $derived(hostValidationError || portValidationError);

  // --- Handlers ---

  function handleSelectMode(nextMode: OscBindMode): void {
    if (nextMode === effectiveBindMode || isApplying) return;
    hostValidationError = "";
    portValidationError = "";
    onselectbindmode?.(nextMode);
  }

  function handleApply(e?: SubmitEvent): void {
    e?.preventDefault();
    const parsedHost = parseOscLoopbackHost(hostInput);
    if (parsedHost === null) {
      hostValidationError =
        "ホストはループバック（127.0.0.1 / localhost / ::1）のみ指定できます。";
      return;
    }
    hostValidationError = "";

    const parsedPort = parseOscPosePortInput(portInput);
    if (parsedPort === null) {
      portValidationError = `ポート番号は ${MIN_OSC_POSE_PORT}〜${MAX_OSC_POSE_PORT} の整数で入力してください。`;
      return;
    }
    portValidationError = "";

    onapplyconfig?.({
      bindMode: effectiveBindMode,
      host: parsedHost,
      port: parsedPort,
    });
  }

  function handleReset(): void {
    hostValidationError = "";
    portValidationError = "";
    hostInput = DEFAULT_OSC_POSE_HOST;
    portInput = String(DEFAULT_OSC_POSE_PORT);
    onresetconfig?.();
  }
</script>

<!-- OSC 受信設定（VRChat 連携）独立カード -->
<article class="border round info-card" id="osc-pose-settings-card">
  <div class="card-header">
    <h4 class="no-margin section-heading">
      <i>settings_input_antenna</i>
      <span>OSC 受信設定（VRChat 連携）</span>
    </h4>

    <div class="header-controls">
      <span
        class={["chip small bold no-margin status-badge", badgeSpec.chipClass]}
      >
        <i class="tiny">{badgeSpec.icon}</i>
        <span>{badgeSpec.label}</span>
      </span>

      <label class="switch">
        <input
          id="settings-osc-pose-enabled"
          name="oscPoseEnabled"
          type="checkbox"
          aria-label="OSC 座標受信のON/OFF"
          checked={IS_TAURI ? enabled : false}
          disabled={!IS_TAURI || isApplying}
          onchange={(ev) => ontoggleenabled?.(ev.currentTarget.checked)}
        />
        <span></span>
      </label>
    </div>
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
          OSC 接続（<span class="mono-num">{status.host}:{status.port}</span
          >）で競合・エラーが発生しました
        </strong>
      </div>
      <p class="small-text no-margin wrap-anywhere">{errorText}</p>
    </div>
  {/if}

  <div class="section-body">
    <p class="small-text muted no-margin">
      VRChat の OSC カメラ座標（<code>/usercamera/Pose</code
      >）を受信し、地図案内・VR
      ミニマップへ反映します。既定の「自動（空きポート）」では OSCQuery
      により空きポートが割り当てられるため、Navigator / Explorer / Beluga
      や他の外部ツールと同時に起動しても 9001 番ポートの競合が発生しません。
    </p>

    <div class="row wrap compact-row top-margin endpoint-row small-text">
      <span class="muted">受信先:</span>
      <code class="mono-num">{endpointDisplay}</code>
    </div>

    {#if IS_TAURI && status.mode === "oscquery" && status.boundPort}
      <p class="small-text no-margin top-margin status-detail">
        <i>check_circle</i>
        <span>
          OSCQuery 動的ポート <code class="mono-num"
            >UDP {status.boundPort}</code
          >
          で独立受信中（9001 番ポート非占有）
        </span>
      </p>
    {:else if IS_TAURI && status.mode === "follower" && status.leaderPort}
      <p class="small-text no-margin top-margin status-detail">
        <i>hub</i>
        <span>
          共有元ポート <code class="mono-num"
            >{status.host}:{status.leaderPort}</code
          >
          から中継受信中
        </span>
      </p>
    {/if}
  </div>

  <div class="section-body mode-section">
    <div class="mode-row" role="group" aria-label="OSC ポート割当方式">
      <button
        type="button"
        class={[
          "small max action-btn",
          effectiveBindMode === "auto" ? "primary" : "border",
        ]}
        aria-pressed={effectiveBindMode === "auto"}
        disabled={!IS_TAURI || isApplying}
        onclick={() => handleSelectMode("auto")}
      >
        <i>auto_fix_high</i>
        <span>自動（空きポート）</span>
      </button>
      <button
        type="button"
        class={[
          "small max action-btn",
          effectiveBindMode === "manual" ? "primary" : "border",
        ]}
        aria-pressed={effectiveBindMode === "manual"}
        disabled={!IS_TAURI || isApplying}
        onclick={() => handleSelectMode("manual")}
      >
        <i>hub</i>
        <span>固定ポート共有</span>
      </button>
    </div>
    <p class="small-text muted no-margin">
      {effectiveBindMode === "auto"
        ? "OSCQuery で空きポートを自動割当し、固定ポート競合を回避します（推奨）。mDNS が利用できない環境ではフォールバックポートで共有受信します。"
        : "指定した固定ポートで待ち受け、対応する Machirun アプリ間で座標を共有中継します。"}
    </p>
  </div>

  <form class="section-body port-form" onsubmit={handleApply} novalidate>
    <div class="port-fields-grid">
      <div class="field label border small no-margin">
        <input
          id="settings-osc-pose-host"
          name="oscPoseHost"
          type="text"
          autocorrect="off"
          autocapitalize="none"
          spellcheck="false"
          aria-invalid={hostValidationError ? "true" : undefined}
          aria-describedby={validationError
            ? "settings-osc-validation-error"
            : undefined}
          disabled={!IS_TAURI || isApplying}
          bind:value={hostInput}
          oninput={() => {
            if (hostValidationError) hostValidationError = "";
          }}
        />
        <label for="settings-osc-pose-host"> ホスト（127.0.0.1 / ::1） </label>
      </div>

      <div class="field label border small no-margin">
        <input
          id="settings-osc-pose-port"
          name="oscPosePort"
          type="number"
          class="mono-num"
          min={MIN_OSC_POSE_PORT}
          max={MAX_OSC_POSE_PORT}
          step="1"
          inputmode="numeric"
          aria-invalid={portValidationError ? "true" : undefined}
          aria-describedby={validationError
            ? "settings-osc-validation-error"
            : undefined}
          disabled={!IS_TAURI || isApplying}
          bind:value={portInput}
          oninput={() => {
            if (portValidationError) portValidationError = "";
          }}
          onkeydown={(e) => {
            if (e.key === "Enter" && !e.isComposing) {
              e.preventDefault();
              handleApply();
            }
          }}
        />
        <label for="settings-osc-pose-port">
          {effectiveBindMode === "auto"
            ? `フォールバックポート（${MIN_OSC_POSE_PORT}〜${MAX_OSC_POSE_PORT}）`
            : `OSC 受信ポート（${MIN_OSC_POSE_PORT}〜${MAX_OSC_POSE_PORT}）`}
        </label>
      </div>
    </div>

    <div class="row wrap compact-row action-group">
      <button
        type="submit"
        class="primary small action-btn"
        disabled={!IS_TAURI || isApplying}
      >
        <i>{isApplying ? "sync" : "check"}</i>
        <span>{applyButtonLabel}</span>
      </button>

      <button
        type="button"
        class="border small action-btn"
        disabled={!IS_TAURI || isApplying}
        onclick={handleReset}
      >
        <i>restart_alt</i>
        <span>既定値に戻す</span>
      </button>
    </div>
  </form>

  {#if validationError}
    <p
      id="settings-osc-validation-error"
      class="small-text error-text no-margin top-margin"
      role="alert"
    >
      {validationError}
    </p>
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
    display: flex;
    flex-wrap: wrap;
    gap: 0.65rem 0.75rem;
    justify-content: space-between;
  }

  .compact-row {
    align-items: center;
    gap: 0.5rem;
  }

  .endpoint-row code {
    padding: 0.15rem 0.45rem;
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

  .header-controls {
    align-items: center;
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }

  .info-card {
    margin: 0;
    padding: 1.3rem 1.45rem;
  }

  .mode-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .mode-section {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .muted {
    opacity: 0.78;
  }

  .port-fields-grid {
    display: grid;
    gap: 0.65rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14.5rem), 1fr));
  }

  .port-form {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .section-body {
    margin-top: 1rem;
  }

  .section-heading {
    align-items: center;
    display: inline-flex;
    flex: 1 1 13.5rem;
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
    align-items: flex-start;
    color: var(--primary);
    display: flex;
    gap: 0.35rem;
    line-height: 1.45;
  }

  .status-detail i {
    flex-shrink: 0;
    font-size: 1rem;
    margin-top: 0.12rem;
  }

  .top-margin {
    margin-top: 0.45rem;
  }

  .wrap-anywhere {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
