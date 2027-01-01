<script lang="ts">
  // --- Imports ---

  import type { SegmentedItem, ToneRole } from "aquarim";
  import {
    Button,
    Callout,
    Card,
    Chip,
    SegmentedButton,
    Switch,
    TextInput,
  } from "aquarim/svelte";
  import {
    DEFAULT_OSC_BIND_MODE,
    DEFAULT_OSC_POSE_HOST,
    DEFAULT_OSC_POSE_PORT,
    MAX_OSC_POSE_PORT,
    MIN_OSC_POSE_PORT,
    parseOscLoopbackHost,
    parseOscPosePortInput,
  } from "../core/oscPose.ts";
  import type {
    OscBindMode,
    OscConnectionConfigInput,
    OscPoseStatus,
    OscRelayMode,
  } from "../core/oscPose.ts";
  import { IS_TAURI } from "../core/platform.ts";

  // --- Constants ---

  const STATUS_BADGE_SPEC: Record<
    OscRelayMode,
    { label: string; tone: ToneRole; icon: string }
  > = {
    oscquery: {
      label: "動的ポート受信中 (OSCQuery)",
      tone: "success",
      icon: "sensors",
    },
    leader: {
      label: "固定ポート受信中 (Leader)",
      tone: "primary",
      icon: "sensors",
    },
    follower: {
      label: "アプリ間共有受信中 (Follower)",
      tone: "secondary",
      icon: "hub",
    },
    conflict: {
      label: "ポート競合エラー",
      tone: "error",
      icon: "error",
    },
    stopped: {
      label: "停止中",
      tone: "neutral",
      icon: "sensors_off",
    },
  };

  const BIND_MODE_OPTIONS: readonly SegmentedItem<OscBindMode>[] = [
    { value: "auto", label: "自動（空きポート）", icon: "auto_fix_high" },
    { value: "manual", label: "固定ポート共有", icon: "hub" },
  ];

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

  const badgeSpec = $derived<{
    readonly label: string;
    readonly tone: ToneRole;
    readonly icon: string;
  }>(
    !IS_TAURI
      ? {
          label: "デスクトップ専用",
          tone: "neutral",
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
<Card
  as="article"
  headingLevel={3}
  title="OSC 受信設定（VRChat 連携）"
  icon="settings_input_antenna"
>
  {#snippet headerActions()}
    <Chip label={badgeSpec.label} icon={badgeSpec.icon} tone={badgeSpec.tone} />
    <Switch
      checked={IS_TAURI ? enabled : false}
      disabled={!IS_TAURI || isApplying}
      ariaLabel="OSC 座標受信のON/OFF"
      onChange={(checked) => ontoggleenabled?.(checked)}
    />
  {/snippet}

  <div class="aq-stack aq-gap-4">
    {#if errorText}
      <Callout
        tone="error"
        title={`OSC 接続（${status.host}:${status.port}）で競合・エラーが発生しました`}
      >
        {errorText}
      </Callout>
    {/if}

    <div class="aq-stack aq-gap-2">
      <p class="aq-muted osc-desc">
        VRChat の OSC カメラ座標（<code>/usercamera/Pose</code
        >）を受信し、地図案内・VR
        ミニマップへ反映します。既定の「自動（空きポート）」では OSCQuery
        により空きポートが割り当てられるため、Navigator / Explorer / Beluga
        や他の外部ツールと同時に起動しても 9001 番ポートの競合が発生しません。
      </p>

      <div class="aq-cluster endpoint-row">
        <span class="aq-muted">受信先:</span>
        <code class="mono-num endpoint-code">{endpointDisplay}</code>
      </div>

      {#if IS_TAURI && status.mode === "oscquery" && status.boundPort}
        <Callout tone="success" icon="check_circle">
          OSCQuery 動的ポート
          <code class="mono-num">UDP {status.boundPort}</code>
          で独立受信中（9001 番ポート非占有）
        </Callout>
      {:else if IS_TAURI && status.mode === "follower" && status.leaderPort}
        <Callout tone="info" icon="hub">
          共有元ポート
          <code class="mono-num">{status.host}:{status.leaderPort}</code>
          から中継受信中
        </Callout>
      {/if}
    </div>

    <SegmentedButton
      value={effectiveBindMode}
      options={BIND_MODE_OPTIONS}
      label="OSC ポート割当方式"
      description={effectiveBindMode === "auto"
        ? "OSCQuery で空きポートを自動割当し、固定ポート競合を回避します（推奨）。mDNS が利用できない環境ではフォールバックポートで共有受信します。"
        : "指定した固定ポートで待ち受け、対応する Machirun アプリ間で座標を共有中継します。"}
      disabled={!IS_TAURI || isApplying}
      onChange={(next) => handleSelectMode(next as OscBindMode)}
    />

    <form class="aq-stack aq-gap-3" onsubmit={handleApply} novalidate>
      <div class="port-fields-grid">
        <TextInput
          bind:value={hostInput}
          label="ホスト（127.0.0.1 / ::1）"
          error={hostValidationError || undefined}
          disabled={!IS_TAURI || isApplying}
          onInput={() => {
            if (hostValidationError) hostValidationError = "";
          }}
        />

        <TextInput
          bind:value={portInput}
          label={effectiveBindMode === "auto"
            ? `フォールバックポート（${MIN_OSC_POSE_PORT}〜${MAX_OSC_POSE_PORT}）`
            : `OSC 受信ポート（${MIN_OSC_POSE_PORT}〜${MAX_OSC_POSE_PORT}）`}
          error={portValidationError || undefined}
          disabled={!IS_TAURI || isApplying}
          onInput={() => {
            if (portValidationError) portValidationError = "";
          }}
        />
      </div>

      <div class="aq-cluster">
        <Button
          type="submit"
          variant="filled"
          size="sm"
          icon="check"
          loading={isApplying}
          disabled={!IS_TAURI || isApplying}
        >
          {applyButtonLabel}
        </Button>

        <Button
          variant="outlined"
          size="sm"
          icon="restart_alt"
          disabled={!IS_TAURI || isApplying}
          onClick={handleReset}
        >
          既定値に戻す
        </Button>
      </div>
    </form>
  </div>
</Card>

<style>
  .endpoint-code {
    padding: 0.15rem 0.5rem;
    font-size: 0.84rem;
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-xs);
  }

  .endpoint-row {
    font-size: 0.85rem;
  }

  .osc-desc {
    margin: 0;
    font-size: 0.86rem;
    line-height: 1.55;
  }

  .port-fields-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    gap: var(--aq-space-3);
  }
</style>
