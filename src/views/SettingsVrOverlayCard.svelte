<script lang="ts">
  // --- Imports ---

  import type { RadioOption, SegmentedItem, SelectOption } from "aquarim";
  import {
    Button,
    Callout,
    Card,
    Chip,
    RadioGroup,
    SegmentedButton,
    Select,
    Switch,
  } from "aquarim/svelte";
  import { onMount } from "svelte";
  import type {
    CoexistenceMode,
    HudInfoPosition,
    MountPreset,
    PanelPlacement,
    PointerHand,
    ScreenSide,
    VrOverlayConfig,
    VrOverlayStatus,
  } from "../core/typesRuntime.ts";
  import { VrOverlayService } from "../core/vrOverlay.ts";
  import SettingsVrAdvancedDetails from "./SettingsVrAdvancedDetails.svelte";

  // --- Constants ---

  const PLACEMENT_OPTIONS: readonly RadioOption<PanelPlacement>[] = [
    {
      value: "wrist",
      label: "手首",
      description: "腕を顔へ向けたときに表示",
    },
    {
      value: "headLocked",
      label: "視界に固定",
      description: "運転中向け・常に表示",
    },
  ];

  const MOUNT_PRESET_OPTIONS: readonly RadioOption<MountPreset>[] = [
    {
      value: "leftInnerWrist",
      label: "左手首・内側",
      description: "標準腕時計スタイル",
    },
    {
      value: "leftForearm",
      label: "左前腕・肘寄り",
      description: "外部ツールから退避",
    },
    {
      value: "leftBackHand",
      label: "左手・甲側",
      description: "手の甲に配置",
    },
    {
      value: "rightInnerWrist",
      label: "右手首・内側",
      description: "左手で指して操作",
    },
  ];

  const SIDE_OPTIONS: readonly SegmentedItem<ScreenSide>[] = [
    { value: "left", label: "左", icon: "align_horizontal_left" },
    { value: "right", label: "右", icon: "align_horizontal_right" },
  ];

  const INFO_POSITION_OPTIONS: readonly SelectOption<HudInfoPosition>[] = [
    { value: "above", label: "ボタンの上" },
    { value: "below", label: "ボタンの下" },
    { value: "oppositeSide", label: "反対側" },
    { value: "hidden", label: "表示しない" },
  ];

  const POINTER_HAND_OPTIONS: readonly SegmentedItem<PointerHand>[] = [
    { value: "either", label: "左右どちらでも" },
    { value: "left", label: "左手だけ" },
    { value: "right", label: "右手だけ" },
  ];

  const COEXISTENCE_OPTIONS: readonly SegmentedItem<CoexistenceMode>[] = [
    { value: "exclusiveTab", label: "タブ切替", icon: "tab" },
    { value: "stackedOffset", label: "肘側並列表示", icon: "view_agenda" },
  ];

  // --- Props ---

  let {
    config = $bindable(),
    status,
    previewDataUrl = "",
    isAvailable = true,
    isBusy = false,
    isRenderingPreview = false,
    isRunning = false,
    isSteamVrConnected = false,
    statusBadgeLabel = "停止中",
    hasExternalConflicts = false,
    ontogglerunning,
    onselectmountpreset,
    onselectcoexistencemode,
    ontogglewatchgesture,
    ontoggleautoevade,
    ontogglediagnostics,
    ontoggleshowmap,
    onapplyconfig,
    onresetoffset,
    onswitchpeer,
    onrefreshpreview,
    onselectplacement,
    onresetheadlocked,
    onpreviewvisibilitychange,
  }: {
    config: VrOverlayConfig;
    status: VrOverlayStatus;
    previewDataUrl?: string;
    isAvailable?: boolean;
    isBusy?: boolean;
    isRenderingPreview?: boolean;
    isRunning?: boolean;
    isSteamVrConnected?: boolean;
    statusBadgeLabel?: string;
    hasExternalConflicts?: boolean;
    ontogglerunning?: () => void;
    onselectmountpreset?: (preset: MountPreset) => void;
    onselectcoexistencemode?: (mode: CoexistenceMode) => void;
    ontogglewatchgesture?: (enabled: boolean) => void;
    ontoggleautoevade?: (enabled: boolean) => void;
    ontogglediagnostics?: (enabled: boolean) => void;
    ontoggleshowmap?: (enabled: boolean) => void;
    onapplyconfig?: () => void;
    onresetoffset?: () => void;
    onswitchpeer?: (appId: string) => void;
    onrefreshpreview?: () => void;
    onselectplacement?: (placement: PanelPlacement) => void;
    onresetheadlocked?: () => void;
    onpreviewvisibilitychange?: (visible: boolean) => void;
  } = $props();

  // --- Lifecycle ---

  onMount(() => {
    onpreviewvisibilitychange?.(true);
    return () => {
      onpreviewvisibilitychange?.(false);
    };
  });

  // --- Derived ---

  const isHeadLocked = $derived(config.placement === "headLocked");

  // --- Handlers ---

  function updateHeadLocked(apply: () => void): void {
    apply();
    onapplyconfig?.();
  }
</script>

<!-- VR オーバーレイ管理カード -->
<Card
  as="article"
  headingLevel={3}
  title="VR オーバーレイ"
  icon="head_mounted_device"
>
  {#snippet headerActions()}
    <Chip
      label={statusBadgeLabel}
      tone={isRunning && isSteamVrConnected
        ? "success"
        : isRunning
          ? "secondary"
          : "neutral"}
    />

    {#if status.autoEvaded}
      <Chip
        label={`自動退避中${status.effectiveMountPreset ? `（${VrOverlayService.mountPresetLabel(status.effectiveMountPreset)}）` : ""}`}
        icon="swap_horiz"
        tone="warning"
      />
    {/if}

    <Button
      variant="filled"
      size="sm"
      tone={isRunning ? "error" : "primary"}
      icon={isRunning ? "stop_circle" : "play_arrow"}
      loading={isBusy}
      disabled={!isAvailable || isBusy}
      onClick={() => ontogglerunning?.()}
    >
      {isRunning ? "停止" : "開始"}
    </Button>
  {/snippet}

  {#if !isAvailable}
    <Callout tone="info">デスクトップ版専用です。</Callout>
  {:else}
    <div class="overlay-layout">
      <!-- 左カラム: ライブ PNG プレビュー & 競合情報 -->
      <div class="aq-stack aq-gap-2 preview-column">
        <div class={["preview-frame", isHeadLocked && "is-hud"]}>
          {#if previewDataUrl}
            <img
              src={previewDataUrl}
              alt="VR オーバーレイの現在表示プレビュー"
              class="preview-image"
            />
          {:else}
            <div class="aq-muted preview-placeholder">
              プレビューを生成中...
            </div>
          {/if}
        </div>

        <div class="aq-cluster preview-footer">
          <span
            class="aq-muted aq-truncate backend-label"
            title={status.backendName}
          >
            {status.backendName}
          </span>
          <Button
            variant="outlined"
            size="sm"
            icon="refresh"
            disabled={isRenderingPreview}
            onClick={() => onrefreshpreview?.()}
          >
            更新
          </Button>
        </div>

        {#if hasExternalConflicts && !isHeadLocked}
          <Callout
            tone="warning"
            title={`外部オーバーレイ検知: ${status.externalConflicts.join(", ")}`}
          >
            {#if status.autoEvaded}
              外部オーバーレイを検知したため「{VrOverlayService.mountPresetLabel(
                status.effectiveMountPreset ?? "leftForearm",
              )}」へ自動退避中です。
            {:else}
              重なる場合は「外部オーバーレイ競合時の自動退避」を ON
              にするか、装着位置を「左前腕・肘寄り」「右手首・内側」へ切り替えてください。
            {/if}
          </Callout>
        {/if}

        {#if status.diagnosticsSummary}
          <div class="diag-box">
            <strong class="diag-title">診断サマリー</strong>
            <pre class="diag-summary">{status.diagnosticsSummary}</pre>
          </div>
        {/if}

        {#if status.peers.length >= 2}
          <div class="aq-stack aq-gap-1 peers-box">
            <strong class="diag-title">起動中の対応アプリ</strong>
            <div class="aq-cluster">
              {#each status.peers as peer (peer.appId)}
                <Chip
                  label={peer.shortLabel}
                  selected={status.activePeerId === peer.appId}
                  onClick={() => onswitchpeer?.(peer.appId)}
                />
              {/each}
            </div>
          </div>
        {/if}

        {#if status.lastError}
          <Callout
            tone={isRunning && !isSteamVrConnected ? "info" : "error"}
            title={isRunning && !isSteamVrConnected ? "接続待機中" : "エラー"}
          >
            {status.lastError}
          </Callout>
        {/if}
      </div>

      <!-- 右カラム: 置き場所・装着プリセット・共存モード・詳細微調整 -->
      <div class="aq-stack aq-gap-4 controls-column">
        <RadioGroup
          value={config.placement}
          options={PLACEMENT_OPTIONS}
          variant="card"
          orientation="horizontal"
          label="パネルの置き場所"
          disabled={isBusy}
          onChange={(next) => onselectplacement?.(next as PanelPlacement)}
        />

        {#if isHeadLocked}
          <SegmentedButton
            value={config.headLocked.side}
            options={SIDE_OPTIONS}
            label="ボタンを置く側"
            disabled={isBusy}
            onChange={(next) =>
              updateHeadLocked(
                () => (config.headLocked.side = next as ScreenSide),
              )}
          />

          <Select
            value={config.headLocked.infoPosition}
            options={INFO_POSITION_OPTIONS}
            label="停留所・時刻の表示位置"
            full
            disabled={isBusy}
            onChange={(next) =>
              updateHeadLocked(
                () =>
                  (config.headLocked.infoPosition = next as HudInfoPosition),
              )}
          />

          <SegmentedButton
            value={config.headLocked.pointerHand}
            options={POINTER_HAND_OPTIONS}
            label="操作する手"
            disabled={isBusy}
            onChange={(next) =>
              updateHeadLocked(
                () => (config.headLocked.pointerHand = next as PointerHand),
              )}
          />
        {:else}
          <RadioGroup
            value={config.mountPreset}
            options={MOUNT_PRESET_OPTIONS}
            variant="card"
            label="装着位置"
            disabled={isBusy}
            onChange={(next) => onselectmountpreset?.(next as MountPreset)}
          />

          <SegmentedButton
            value={config.coexistenceMode}
            options={COEXISTENCE_OPTIONS}
            label="複数アプリ競合時の表示方式"
            disabled={isBusy}
            onChange={(next) =>
              onselectcoexistencemode?.(next as CoexistenceMode)}
          />

          <Switch
            checked={config.watchGesture.enabled}
            disabled={isBusy}
            label="腕時計チラ見ジェスチャー連動"
            onChange={(checked) => ontogglewatchgesture?.(checked)}
          />

          <Switch
            checked={config.autoEvadeExternal}
            disabled={isBusy}
            label="外部オーバーレイ競合時の自動退避"
            onChange={(checked) => ontoggleautoevade?.(checked)}
          />
        {/if}

        <Switch
          checked={config.showMap !== false}
          disabled={isBusy}
          label="VR ミニマップ表示"
          description="手首パネルは 2 列ボタン上、視界固定は運行情報の下に自動ズーム地図を表示"
          onChange={(checked) => ontoggleshowmap?.(checked)}
        />

        <SettingsVrAdvancedDetails
          bind:config
          {isHeadLocked}
          {isBusy}
          {onapplyconfig}
          {ontogglediagnostics}
          {onresetheadlocked}
          {onresetoffset}
        />
      </div>
    </div>
  {/if}
</Card>

<style>
  .backend-label {
    flex: 1 1 auto;
    font-size: 0.8rem;
  }

  .controls-column {
    min-inline-size: 0;
  }

  .diag-box,
  .peers-box {
    padding: var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .diag-summary {
    max-block-size: 8rem;
    margin: 0.3rem 0 0;
    overflow: auto;
    font-size: 0.75rem;
    line-height: 1.4;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .diag-title {
    font-size: 0.82rem;
  }

  .overlay-layout {
    display: grid;
    grid-template-columns: 14.5rem minmax(0, 1fr);
    gap: var(--aq-space-4);
  }

  .preview-column {
    min-inline-size: 0;
  }

  .preview-footer {
    justify-content: space-between;
    align-items: center;
  }

  .preview-frame {
    display: flex;
    justify-content: center;
    align-items: center;
    aspect-ratio: 4 / 5;
    padding: 0.35rem;
    overflow: hidden;
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .preview-frame.is-hud {
    aspect-ratio: auto;
    min-block-size: 12rem;
    max-block-size: 22rem;
  }

  .preview-image {
    inline-size: 100%;
    block-size: 100%;
    object-fit: contain;
  }

  .preview-placeholder {
    padding: 1rem;
    font-size: 0.84rem;
    text-align: center;
  }

  @media (max-width: 760px) {
    .overlay-layout {
      grid-template-columns: minmax(0, 1fr);
    }

    .preview-frame {
      max-inline-size: 15rem;
      margin-inline: auto;
    }
  }
</style>
