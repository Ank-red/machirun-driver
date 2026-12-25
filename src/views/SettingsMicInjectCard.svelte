<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import { MIC_INJECT_NO_MIC_ID, MicInjectService } from "../core/micInject.ts";
  import { MicInjectCardPresenter } from "../core/micInjectPresenter.ts";
  import { IS_TAURI } from "../core/platform.ts";
  import type {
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
<article id="mic-inject-section" class="border round info-card">
  <div class="row wrap card-header">
    <h4 class="max no-margin section-heading">
      <i>mic</i>
      <span>マイク割り込み放送</span>
    </h4>

    <div class="row wrap compact-row">
      <span class={`chip small bold no-margin ${statusBadge.chipClass}`}>
        {statusBadge.label}
      </span>

      <button
        type="button"
        class="border small action-btn"
        disabled={isRefreshing}
        onclick={() => onrefresh?.()}
      >
        <i>refresh</i>
        <span>{isRefreshing ? "検出中..." : "再検出"}</span>
      </button>

      {#if status.isActive}
        <button
          type="button"
          class="border small action-btn"
          onclick={() => onplaytesttone?.()}
          title="VRChat 側でマイク反応を確認するためのチャイム音を鳴らします"
        >
          <i>notifications_active</i>
          <span>テスト音</span>
        </button>
      {/if}

      <button
        type="button"
        class={status.isActive
          ? "error small action-btn"
          : "primary small action-btn"}
        disabled={isToggling || (!status.isActive && !canStart)}
        onclick={() => ontoggle?.()}
      >
        <i>{status.isActive ? "mic_off" : "mic"}</i>
        <span>{status.isActive ? "停止" : "開始"}</span>
      </button>
    </div>
  </div>

  {#if IS_TAURI && !status.ffmpegAvailable}
    <div class="section-body">
      <div class="status-panel error-container round small-text bold">
        FFmpeg が検出されていません。
      </div>
    </div>
  {/if}

  {#if status.platform === "windows"}
    {#if !status.vbCableDetected}
      <!-- Windows: VB-Cable 未導入ガイド -->
      <div class="section-body">
        <div class="status-panel error-container round guide-box">
          <div class="row wrap card-header">
            <div class="max min-zero">
              <div class="bold">
                VB-Cable (CABLE Input) が検出されませんでした
              </div>
              <p class="small-text no-margin top-margin">
                Windows 環境で物理マイクと放送音声をミックスして VRChat
                へ届けるには、仮想オーディオケーブル「VB-CABLE」の導入が必要です。
              </p>
            </div>
            <button
              type="button"
              class="primary small action-btn"
              onclick={() =>
                onopenurl?.(MicInjectCardPresenter.vbCableDownloadUrl)}
            >
              <i>open_in_new</i>
              <span>VB-CABLE 公式ページを開く</span>
            </button>
          </div>

          <ol class="small-text setup-steps no-margin">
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
        </div>
      </div>
    {:else}
      <!-- Windows: VB-Cable 検出済み・ミキサー設定 -->
      <div class="section-body settings-stack">
        <div class="status-panel fill round small-text row wrap compact-row">
          <i class="primary-text">check_circle</i>
          <span class="max wrap-anywhere">
            出力先: <strong>{status.vbCableDeviceName}</strong>
            {#if status.isActive && status.connectedTargetName}
              / {status.connectedTargetName}
            {/if}
          </span>
          <span class="muted">VRChat マイク: <code>CABLE Output</code></span>
        </div>

        <FieldDropdown
          bind:value={settings.targetId}
          options={targetOptions}
          label="ミックスする物理マイク入力"
          ariaLabel="ミックスする物理マイク入力"
          full={true}
          onchange={() => onsavesettings?.(true)}
        />
      </div>
    {/if}
  {:else if status.platform === "linux"}
    <!-- Linux: PipeWire 直接リンク設定 -->
    {#if !status.pipewireAvailable}
      <div class="section-body">
        <div class="status-panel error-container round small-text">
          PipeWire CLI（<code>pw-cat</code> / <code>pw-dump</code> /
          <code>pw-link</code>）が検出されませんでした。ディストリビューションの
          <code>pipewire-utils</code> 等がインストールされているか確認してください。
        </div>
      </div>
    {:else}
      <div class="section-body settings-stack">
        <div class="status-panel fill round small-text row wrap compact-row">
          <i class={status.isConnected ? "primary-text" : "muted"}>
            {status.isConnected ? "link" : "hub"}
          </i>
          <span class="max wrap-anywhere">
            {#if status.isActive && status.isConnected}
              リンク済み: <strong>{status.connectedTargetName}</strong>
            {:else if status.isActive}
              VRChat の起動待機中...
            {:else}
              PipeWire 利用可能
            {/if}
          </span>
        </div>

        <FieldDropdown
          bind:value={settings.targetId}
          options={targetOptions}
          label="PipeWire 接続先入力ノード"
          ariaLabel="PipeWire 接続先入力ノード"
          full={true}
          onchange={() => onsavesettings?.(true)}
        />
      </div>
    {/if}
  {:else}
    <div class="section-body">
      <div class="status-panel fill round small-text muted">
        この環境では利用できません。
      </div>
    </div>
  {/if}

  {#if (status.platform === "windows" && status.vbCableDetected) || (status.platform === "linux" && status.pipewireAvailable)}
    <!-- 共通音量スライダー -->
    <div class="section-body volume-grid">
      <div class="volume-control fill round">
        <div class="row compact-row">
          <span class="small-text bold max">放送音声の音量</span>
          <span class="small-text muted mono-num">
            {MicInjectCardPresenter.formatPercent(settings.broadcastVolume)}
          </span>
        </div>
        <input
          id="mic-inject-broadcast-volume"
          name="broadcastVolume"
          type="range"
          min="0"
          max="1.5"
          step="0.05"
          class="volume-range"
          aria-label="放送音声の音量"
          bind:value={settings.broadcastVolume}
          oninput={() => onupdatevolumes?.()}
        />
      </div>

      {#if showMicGainSlider}
        <div class="volume-control fill round">
          <div class="row compact-row">
            <span class="small-text bold max">物理マイクの音量</span>
            <span class="small-text muted mono-num">
              {MicInjectCardPresenter.formatPercent(settings.micVolume)}
            </span>
          </div>
          <input
            id="mic-inject-mic-volume"
            name="micVolume"
            type="range"
            min="0"
            max="2"
            step="0.05"
            class="volume-range"
            aria-label="物理マイクの音量"
            bind:value={settings.micVolume}
            oninput={() => onupdatevolumes?.()}
          />
        </div>
      {/if}
    </div>

    {#if showMicGainSlider}
      <div class="section-body">
        <FieldDropdown
          bind:value={settings.duckingMode}
          options={MicInjectCardPresenter.duckingOptions}
          label="放送中の物理マイク自動ダッキング"
          ariaLabel="放送中の物理マイク自動ダッキング"
          full={true}
          onchange={() => onupdatevolumes?.()}
        />
      </div>
    {/if}
  {/if}

  {#if status.lastError}
    <p class="small-text error-text wrap-anywhere top-margin no-margin">
      エラー: {status.lastError}
    </p>
  {/if}
</article>

<style>
  .action-btn {
    margin: 0;
  }

  .card-header {
    align-items: center;
    gap: 0.75rem;
  }

  .compact-row {
    align-items: center;
    gap: 0.5rem;
  }

  .guide-box {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .info-card {
    margin: 0;
    padding: 1.3rem 1.45rem;
  }

  .min-zero {
    min-width: 0;
  }

  .muted {
    opacity: 0.78;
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

  .settings-stack {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }

  .setup-steps {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    line-height: 1.5;
    padding-left: 1.3rem;
  }

  .status-panel {
    line-height: 1.5;
    padding: 0.95rem 1.15rem;
  }

  .top-margin {
    margin-top: 0.3rem;
  }

  .volume-control {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.75rem 1rem;
  }

  .volume-grid {
    display: grid;
    gap: 0.75rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  }

  .volume-range {
    accent-color: var(--primary);
    cursor: pointer;
    width: 100%;
  }

  .wrap-anywhere {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
