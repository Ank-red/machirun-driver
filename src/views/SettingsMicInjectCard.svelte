<script lang="ts">
  // --- Imports ---

  import { Button, Callout, Card, Chip, Select, Slider } from "aquarim/svelte";
  import { MIC_INJECT_NO_MIC_ID, MicInjectService } from "../core/micInject.ts";
  import { MicInjectCardPresenter } from "../core/micInjectPresenter.ts";
  import { IS_TAURI } from "../core/platform.ts";
  import type {
    MicDuckingMode,
    MicInjectDeviceOption,
    MicInjectSettings,
    MicInjectStatus,
  } from "../core/typesRuntime.ts";

  // --- Props ---

  let {
    settings = $bindable<MicInjectSettings>(MicInjectService.loadSettings()),
    status = MicInjectService.createInitialStatus(),
    targets = [],
    isToggling = false,
    isRefreshing = false,
    ontoggle,
    onrefresh,
    onsavesettings,
    onupdatevolumes,
    onplaytesttone,
    onopenurl,
  }: {
    settings?: MicInjectSettings;
    status?: MicInjectStatus;
    targets?: MicInjectDeviceOption[];
    isToggling?: boolean;
    isRefreshing?: boolean;
    ontoggle?: () => void;
    onrefresh?: () => void;
    onsavesettings?: (reconnectIfActive?: boolean) => void;
    onupdatevolumes?: () => void;
    onplaytesttone?: () => void;
    onopenurl?: (url: string) => void;
  } = $props();

  // --- Derived ---

  let canStart = $derived(MicInjectCardPresenter.canStart(status));
  let targetOptions = $derived(
    MicInjectCardPresenter.buildTargetOptions(
      status,
      targets,
      settings.targetId,
    ),
  );
  let statusBadge = $derived(
    MicInjectCardPresenter.getStatusSummary(status, settings),
  );
  let showMicGainSlider = $derived(
    status.platform === "windows" && settings.targetId !== MIC_INJECT_NO_MIC_ID,
  );
</script>

<!-- マイク割り込み放送（補助モード）設定カード -->
<Card as="article" headingLevel={3} title="マイク割り込み放送" icon="mic">
  {#snippet headerActions()}
    <Chip label={statusBadge.label} tone={statusBadge.tone} />

    <Button
      variant="outlined"
      size="sm"
      icon="refresh"
      loading={isRefreshing}
      disabled={isRefreshing}
      onClick={() => onrefresh?.()}
    >
      {isRefreshing ? "検出中..." : "再検出"}
    </Button>

    {#if status.isActive}
      <Button
        variant="outlined"
        size="sm"
        icon="notifications_active"
        title="VRChat 側でマイク反応を確認するためのチャイム音を鳴らします"
        onClick={() => onplaytesttone?.()}
      >
        テスト音
      </Button>
    {/if}

    <Button
      variant="filled"
      size="sm"
      tone={status.isActive ? "error" : "primary"}
      icon={status.isActive ? "mic_off" : "mic"}
      loading={isToggling}
      disabled={isToggling || (!status.isActive && !canStart)}
      onClick={() => ontoggle?.()}
    >
      {status.isActive ? "停止" : "開始"}
    </Button>
  {/snippet}

  <div class="aq-stack aq-gap-4">
    {#if IS_TAURI && !status.ffmpegAvailable}
      <Callout tone="error" title="FFmpeg 未検出">
        FFmpeg が検出されていません。
      </Callout>
    {/if}

    {#if status.platform === "windows"}
      {#if !status.vbCableDetected}
        <!-- Windows: VB-Cable 未導入ガイド -->
        <Callout
          tone="error"
          title="VB-Cable (CABLE Input) が検出されませんでした"
        >
          <p class="guide-lead">
            Windows 環境で物理マイクと放送音声をミックスして VRChat
            へ届けるには、仮想オーディオケーブル「VB-CABLE」の導入が必要です。
          </p>
          <ol class="setup-steps">
            <li>
              VB-Audio 公式ページから Windows 版ドライバ ZIP
              をダウンロードして展開します。
            </li>
            <li>
              展開したフォルダ内の <code>VBCABLE_Setup_x64.exe</code> を右クリックし、「管理者として実行」からインストールして
              PC を再起動します。
            </li>
            <li>
              再起動後、この画面の「再検出」を押してマイク放送を開始し、VRChat
              側のマイク入力に <code>CABLE Output</code> を選択してください。
            </li>
          </ol>
          {#snippet actions()}
            <Button
              variant="filled"
              size="sm"
              icon="open_in_new"
              onClick={() =>
                onopenurl?.(MicInjectCardPresenter.vbCableDownloadUrl)}
            >
              VB-CABLE 公式ページを開く
            </Button>
          {/snippet}
        </Callout>
      {:else}
        <!-- Windows: VB-Cable 検出済み・ミキサー設定 -->
        <Callout tone="success" icon="check_circle">
          <div class="aq-cluster device-status-row">
            <span>
              出力先: <strong>{status.vbCableDeviceName}</strong>
              {#if status.isActive && status.connectedTargetName}
                / {status.connectedTargetName}
              {/if}
            </span>
            <span class="aq-muted"
              >VRChat マイク: <code>CABLE Output</code></span
            >
          </div>
        </Callout>

        <Select
          value={settings.targetId}
          options={targetOptions}
          label="ミックスする物理マイク入力"
          full
          onChange={(val) => {
            settings.targetId = String(val);
            onsavesettings?.(true);
          }}
        />
      {/if}
    {:else if status.platform === "linux"}
      <!-- Linux: PipeWire 直接リンク設定 -->
      {#if !status.pipewireAvailable}
        <Callout tone="error" title="PipeWire 未検出">
          PipeWire CLI（<code>pw-cat</code> / <code>pw-dump</code> /
          <code>pw-link</code>）が検出されませんでした。ディストリビューションの
          <code>pipewire-utils</code> 等がインストールされているか確認してください。
        </Callout>
      {:else}
        <Callout
          tone={status.isConnected ? "success" : "info"}
          icon={status.isConnected ? "link" : "hub"}
        >
          {#if status.isActive && status.isConnected}
            リンク済み: <strong>{status.connectedTargetName}</strong>
          {:else if status.isActive}
            VRChat の起動待機中...
          {:else}
            PipeWire 利用可能
          {/if}
        </Callout>

        <Select
          value={settings.targetId}
          options={targetOptions}
          label="PipeWire 接続先入力ノード"
          full
          onChange={(val) => {
            settings.targetId = String(val);
            onsavesettings?.(true);
          }}
        />
      {/if}
    {:else}
      <Callout tone="info">この環境では利用できません。</Callout>
    {/if}

    {#if (status.platform === "windows" && status.vbCableDetected) || (status.platform === "linux" && status.pipewireAvailable)}
      <div class="volume-grid">
        <Slider
          value={Math.round(settings.broadcastVolume * 100)}
          min={0}
          max={150}
          step={5}
          unit="%"
          label="放送音声の音量"
          onInput={(pct) => {
            settings.broadcastVolume = Number((pct / 100).toFixed(2));
            onupdatevolumes?.();
          }}
        />

        {#if showMicGainSlider}
          <Slider
            value={Math.round(settings.micVolume * 100)}
            min={0}
            max={200}
            step={5}
            unit="%"
            label="物理マイクの音量"
            onInput={(pct) => {
              settings.micVolume = Number((pct / 100).toFixed(2));
              onupdatevolumes?.();
            }}
          />
        {/if}
      </div>

      {#if showMicGainSlider}
        <Select
          value={settings.duckingMode}
          options={MicInjectCardPresenter.duckingOptions}
          label="放送中の物理マイク自動ダッキング"
          full
          onChange={(val) => {
            settings.duckingMode = val as MicDuckingMode;
            onupdatevolumes?.();
          }}
        />
      {/if}
    {/if}

    {#if status.lastError}
      <Callout tone="error" title="エラー">
        {status.lastError}
      </Callout>
    {/if}
  </div>
</Card>

<style>
  .device-status-row {
    justify-content: space-between;
  }

  .guide-lead {
    margin: 0;
  }

  .setup-steps {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    margin: 0.35rem 0 0;
    padding-inline-start: 1.25rem;
    font-size: 0.85rem;
  }

  .volume-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    gap: var(--aq-space-4);
  }
</style>
