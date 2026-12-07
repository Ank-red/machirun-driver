<script lang="ts">
  // --- Imports ---

  import Dropdown from "../components/Dropdown.svelte";
  import MicInjectCard from "../components/MicInjectCard.svelte";
  import VrOverlayCard from "../components/VrOverlayCard.svelte";
  import { MicInjectService } from "../core/micInject";
  import { StreamService } from "../core/stream";
  import type {
    AvailableUpdateInfo,
    CoexistenceMode,
    MicInjectDeviceOption,
    MicInjectSettings,
    MicInjectStatus,
    MountPreset,
    StreamSettings,
    StreamStatus,
    UpdateProgressEvent,
    VrOverlayConfig,
    VrOverlayStatus,
  } from "../core/types";
  import { VrOverlayService } from "../core/vrOverlay";
  import { InfoState } from "../states/infoState.svelte";

  // --- Props ---

  let {
    availableUpdate = $bindable<AvailableUpdateInfo | null>(null),
    streamSettings = $bindable<StreamSettings>(StreamService.loadSettings()),
    streamStatus = {
      isStreaming: false,
      rtmpUrl: "",
      lastError: "",
      ffmpegAvailable: false,
    },
    isTogglingStream = false,
    micInjectSettings = $bindable<MicInjectSettings>(
      MicInjectService.loadSettings(),
    ),
    micInjectStatus = MicInjectService.createInitialStatus(),
    micInjectTargets = [],
    isTogglingMicInject = false,
    isRefreshingMicInject = false,
    vrOverlayConfig = $bindable<VrOverlayConfig>(VrOverlayService.loadConfig()),
    vrOpenvrDllPathInput = $bindable(""),
    vrOverlayStatus = VrOverlayService.defaultStatus(
      VrOverlayService.loadConfig(),
    ),
    vrPreviewDataUrl = "",
    isVrOverlayAvailable = true,
    isVrOverlayBusy = false,
    isVrRenderingPreview = false,
    isVrOverlayRunning = false,
    isSteamVrConnected = false,
    vrStatusBadgeLabel = "停止中",
    hasVrExternalConflicts = false,
    isUpdating = false,
    updateProgress = 0,
    updateProgressEvent = null,
    ontogglestream,
    onsavestreamsettings,
    ontogglemicinject,
    onrefreshmicinject,
    onsavemicinjectsettings,
    onupdatemicinjectvolumes,
    onplaymicinjecttesttone,
    ontogglevroverlay,
    onselectvrmountpreset,
    onselectvrcoexistencemode,
    ontogglevrwatchgesture,
    onapplyvroverlayconfig,
    onresetvroffset,
    onswitchvrpeer,
    onrefreshvrpreview,
    onupdate,
  }: {
    availableUpdate?: AvailableUpdateInfo | null;
    streamSettings?: StreamSettings;
    streamStatus?: StreamStatus;
    isTogglingStream?: boolean;
    micInjectSettings?: MicInjectSettings;
    micInjectStatus?: MicInjectStatus;
    micInjectTargets?: MicInjectDeviceOption[];
    isTogglingMicInject?: boolean;
    isRefreshingMicInject?: boolean;
    vrOverlayConfig?: VrOverlayConfig;
    vrOpenvrDllPathInput?: string;
    vrOverlayStatus?: VrOverlayStatus;
    vrPreviewDataUrl?: string;
    isVrOverlayAvailable?: boolean;
    isVrOverlayBusy?: boolean;
    isVrRenderingPreview?: boolean;
    isVrOverlayRunning?: boolean;
    isSteamVrConnected?: boolean;
    vrStatusBadgeLabel?: string;
    hasVrExternalConflicts?: boolean;
    isUpdating?: boolean;
    updateProgress?: number;
    updateProgressEvent?: UpdateProgressEvent | null;
    ontogglestream?: () => void;
    onsavestreamsettings?: () => void;
    ontogglemicinject?: () => void;
    onrefreshmicinject?: () => void;
    onsavemicinjectsettings?: (reconnectIfActive?: boolean) => void;
    onupdatemicinjectvolumes?: () => void;
    onplaymicinjecttesttone?: () => void;
    ontogglevroverlay?: () => void;
    onselectvrmountpreset?: (preset: MountPreset) => void;
    onselectvrcoexistencemode?: (mode: CoexistenceMode) => void;
    ontogglevrwatchgesture?: (enabled: boolean) => void;
    onapplyvroverlayconfig?: () => void;
    onresetvroffset?: () => void;
    onswitchvrpeer?: (appId: string) => void;
    onrefreshvrpreview?: () => void;
    onupdate?: () => void;
  } = $props();

  // --- State ---

  const state = new InfoState();
  let watchUrl = $derived(state.getWatchUrl(streamSettings));
  let downloadBytesLabel = $derived(
    state.formatDownloadBytes(updateProgressEvent),
  );
</script>

<!-- ソフトウェア情報・自動更新・配信設定・ライセンス・変更履歴画面 -->
<section class="info-container">
  <!-- 1. アプリ概要・リンクカード -->
  <article class="border round info-card">
    <div class="row wrap card-header">
      <div class="title-area max">
        <div class="row compact-row">
          <i class="primary-text">directions_bus</i>
          <h5 class="no-margin bold truncate">{state.title}</h5>
        </div>
        <div class="row wrap badge-row">
          <span class="chip small primary bold">v{state.version}</span>
          <span class="chip small border">{state.license}</span>
          <span class="small-text muted">by {state.authorName}</span>
        </div>
      </div>

      <div class="row wrap link-actions">
        {#if state.repositoryUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() => state.openExternalUrl(state.repositoryUrl)}
          >
            <i>code</i>
            <span>GitHub</span>
          </button>
        {/if}

        {#if state.issuesUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() => state.openExternalUrl(state.issuesUrl)}
          >
            <i>bug_report</i>
            <span>Issues</span>
          </button>
        {/if}

        {#if state.homepageUrl && state.homepageUrl !== state.repositoryUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() => state.openExternalUrl(state.homepageUrl)}
          >
            <i>public</i>
            <span>公式サイト</span>
          </button>
        {/if}

        {#if state.authorUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() => state.openExternalUrl(state.authorUrl)}
          >
            <i>person</i>
            <span>{state.authorName}</span>
          </button>
        {/if}
      </div>
    </div>

    {#if state.description}
      <p class="no-margin small-text muted description-text">
        {state.description}
      </p>
    {/if}
  </article>

  <!-- 2. ソフトウェア自動更新カード -->
  <article class="border round info-card">
    <div class="row wrap card-header">
      <h6 class="max no-margin section-heading">
        <i>system_update</i>
        <span>ソフトウェア更新</span>
      </h6>

      <div class="row wrap channel-controls">
        <Dropdown
          value={state.updateChannel}
          options={state.channelOptions}
          ariaLabel="更新チャンネル"
          disabled={state.isCheckingUpdate || isUpdating}
          onchange={(ch) =>
            state.changeChannel(
              ch,
              (info) => (availableUpdate = info),
              isUpdating,
            )}
        />

        <button
          type="button"
          class="border small action-btn"
          disabled={state.isCheckingUpdate || isUpdating}
          onclick={() =>
            state.checkUpdate((info) => (availableUpdate = info), isUpdating)}
        >
          <i>refresh</i>
          <span>{state.isCheckingUpdate ? "確認中..." : "更新を確認"}</span>
        </button>
      </div>
    </div>

    <div class="section-body">
      {#if state.isCheckingUpdate}
        <div class="status-panel fill round row compact-row small-text muted">
          <progress class="circle small"></progress>
          <span>最新リリースを確認しています...</span>
        </div>
      {:else if isUpdating}
        <div class="status-panel fill round download-box">
          <div class="row compact-row">
            <span class="small-text bold max">
              アップデートをダウンロード・適用しています...
            </span>
            <span class="small-text bold tabular">{updateProgress}%</span>
          </div>
          <progress value={updateProgress} max="100"></progress>
          {#if downloadBytesLabel}
            <div class="small-text muted tabular">{downloadBytesLabel}</div>
          {/if}
        </div>
      {:else if availableUpdate}
        <div class="status-panel fill round update-ready">
          <div class="row wrap card-header">
            <div class="max min-zero">
              <div class="bold">
                新しいバージョン v{availableUpdate.version} が利用可能です
              </div>
              <div class="small-text muted top-margin">
                現在: v{state.version}
                {#if availableUpdate.date}
                  / 公開日: {availableUpdate.date}
                {/if}
              </div>
            </div>

            <button
              type="button"
              class="primary small action-btn"
              disabled={isUpdating}
              onclick={() => onupdate?.()}
            >
              <i>download</i>
              <span>ダウンロードして更新・再起動</span>
            </button>
          </div>

          {#if availableUpdate.body}
            <pre class="release-notes small-text">{availableUpdate.body}</pre>
          {/if}
        </div>
      {:else if state.updateErrorMessage}
        <div class="status-panel error-container round small-text">
          <div class="row compact-row">
            <i>error</i>
            <span class="max">{state.updateErrorMessage}</span>
          </div>
        </div>
      {:else if state.updateStatusMessage}
        <div class="status-panel fill round row compact-row small-text">
          <i class="primary-text">check_circle</i>
          <span>{state.updateStatusMessage}</span>
        </div>
      {:else}
        <div class="status-panel fill round small-text muted">
          「更新を確認」を押すと、選択中のチャンネルから最新リリースの有無を確認します。
        </div>
      {/if}
    </div>
  </article>

  <!-- 3. VRChat 動画プレイヤー直接配信 & OBS 連携カード -->
  <article class="border round info-card">
    <h6 class="no-margin section-heading">
      <i>sensors</i>
      <span>VRChat 動画プレイヤー直接配信（OBS 不要）</span>
    </h6>

    <p class="small-text muted description-text no-margin">
      「配信開始」を押して、下の URL を VRChat 内の動画プレイヤー（TopazChat
      対応プレイヤー等）に貼り付けるだけで車内 LCD
      映像と放送音声が再生されます。
    </p>

    {#if !streamStatus.ffmpegAvailable}
      <div class="section-body">
        <div class="status-panel error-container round small-text bold">
          FFmpeg が検出されていません。同梱バイナリまたはシステムの PATH
          を確認してください。
        </div>
      </div>
    {/if}

    <div class="section-body">
      <div class="row wrap compact-row">
        <code class="url-box fill round max truncate">{watchUrl}</code>
        <button
          type="button"
          class="border small action-btn"
          onclick={() => state.copyWatchUrl(streamSettings)}
        >
          <i>{state.watchUrlCopied ? "check" : "content_copy"}</i>
          <span>{state.watchUrlCopied ? "コピー完了" : "視聴URLをコピー"}</span>
        </button>
        <button
          type="button"
          class={streamStatus.isStreaming
            ? "error small action-btn"
            : "primary small action-btn"}
          disabled={isTogglingStream || !streamStatus.ffmpegAvailable}
          onclick={() => ontogglestream?.()}
        >
          <i>{streamStatus.isStreaming ? "stop_circle" : "sensors"}</i>
          <span>{streamStatus.isStreaming ? "配信停止" : "配信開始"}</span>
        </button>
      </div>

      {#if streamStatus.lastError}
        <p class="small-text error-text top-margin no-margin">
          エラー: {streamStatus.lastError}
        </p>
      {/if}
    </div>

    <details class="section-body stream-details fill round">
      <summary class="release-summary small-text bold">
        配信詳細設定・OBS ブラウザソース URL
      </summary>

      <div class="release-body">
        <div class="field label border small no-margin">
          <input
            id="rtmp-base-url"
            type="text"
            bind:value={streamSettings.rtmpBaseUrl}
            onchange={() => onsavestreamsettings?.()}
          />
          <label for="rtmp-base-url">RTMP 配信先ベース URL</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="watch-base-url"
            type="text"
            bind:value={streamSettings.watchBaseUrl}
            onchange={() => onsavestreamsettings?.()}
          />
          <label for="watch-base-url">視聴用ベース URL</label>
        </div>

        <div class="row wrap compact-row">
          <div class="field label border small max no-margin">
            <input
              id="stream-key-input"
              type="text"
              bind:value={streamSettings.streamKey}
              onchange={() => onsavestreamsettings?.()}
            />
            <label for="stream-key-input">ストリームキー</label>
          </div>
          <button
            type="button"
            class="border small action-btn"
            disabled={streamStatus.isStreaming}
            onclick={() =>
              state.regenerateStreamKey(streamSettings, onsavestreamsettings)}
          >
            <i>autorenew</i>
            <span>キー再生成</span>
          </button>
        </div>

        <hr class="small-divider" />

        <div class="small-text muted">
          OBS Studio ブラウザソース用 URL（従来方式）:
        </div>
        <div class="row wrap compact-row">
          <code class="url-box surface-container round max truncate">
            {state.obsUrl}
          </code>
          <button
            type="button"
            class="border small action-btn"
            onclick={() => state.copyObsUrl()}
          >
            <i>{state.obsUrlCopied ? "check" : "content_copy"}</i>
            <span>{state.obsUrlCopied ? "コピー完了" : "URLをコピー"}</span>
          </button>
        </div>
      </div>
    </details>
  </article>

  <!-- 4. マイク割り込み放送（補助モード）カード -->
  <MicInjectCard
    bind:settings={micInjectSettings}
    status={micInjectStatus}
    targets={micInjectTargets}
    isToggling={isTogglingMicInject}
    isRefreshing={isRefreshingMicInject}
    ontoggle={ontogglemicinject}
    onrefresh={onrefreshmicinject}
    onsavesettings={onsavemicinjectsettings}
    onupdatevolumes={onupdatemicinjectvolumes}
    onplaytesttone={onplaymicinjecttesttone}
    onopenurl={(url) => void state.openExternalUrl(url)}
  />

  <!-- 5. VR 手首オーバーレイカード -->
  <VrOverlayCard
    bind:config={vrOverlayConfig}
    bind:openvrDllPathInput={vrOpenvrDllPathInput}
    status={vrOverlayStatus}
    previewDataUrl={vrPreviewDataUrl}
    isAvailable={isVrOverlayAvailable}
    isBusy={isVrOverlayBusy}
    isRenderingPreview={isVrRenderingPreview}
    isRunning={isVrOverlayRunning}
    {isSteamVrConnected}
    statusBadgeLabel={vrStatusBadgeLabel}
    hasExternalConflicts={hasVrExternalConflicts}
    ontogglerunning={ontogglevroverlay}
    onselectmountpreset={onselectvrmountpreset}
    onselectcoexistencemode={onselectvrcoexistencemode}
    ontogglewatchgesture={ontogglevrwatchgesture}
    onapplyconfig={onapplyvroverlayconfig}
    onresetoffset={onresetvroffset}
    onswitchpeer={onswitchvrpeer}
    onrefreshpreview={onrefreshvrpreview}
  />

  <!-- 6. ライセンス & サードパーティ帰属カード -->
  <article class="border round info-card">
    <h6 class="no-margin section-heading">
      <i>gavel</i>
      <span>ライセンス・サードパーティ帰属表示</span>
    </h6>

    <div class="section-body attribution-list">
      {#each state.licenseAttributions as item (item.name)}
        <div class="attribution-row fill round">
          <div class="max min-zero">
            <div class="row wrap compact-row">
              <strong class="truncate">{item.name}</strong>
              <span class="chip tiny border">{item.license}</span>
            </div>
            <p class="small-text muted no-margin top-margin">
              {item.description}
            </p>
          </div>
          <button
            type="button"
            class="border small action-btn"
            aria-label="{item.name} の詳細ページを開く"
            onclick={() => state.openExternalUrl(item.url)}
          >
            <i>open_in_new</i>
            <span>詳細</span>
          </button>
        </div>
      {/each}
    </div>
  </article>

  <!-- 6. バージョン・変更履歴カード -->
  <article class="border round info-card">
    <h6 class="no-margin section-heading">
      <i>history</i>
      <span>バージョン・変更履歴</span>
    </h6>

    <div class="section-body">
      {#if state.sections.length === 0}
        <div class="status-panel fill round small-text muted">
          表示対象の変更履歴がありません。
        </div>
      {:else}
        <div class="changelog-list">
          {#each state.sections as sec, idx (`${sec.version}-${idx}`)}
            <details class="release-details fill round" open={idx === 0}>
              <summary class="release-summary">
                <span class="chip small primary bold no-margin">
                  {sec.version}
                </span>
                {#if sec.date}
                  <span class="small-text muted">{sec.date}</span>
                {/if}
              </summary>

              <div class="release-body">
                {#each sec.categories as cat (cat.key)}
                  <div class="changelog-group">
                    <span
                      class="chip tiny category-chip"
                      class:primary={cat.key === "add"}
                      class:secondary={cat.key === "change"}
                      class:tertiary={cat.key === "fix"}
                      class:error={cat.key === "remove"}
                      class:border={cat.key === "other"}
                    >
                      <i class="tiny">{cat.icon}</i>
                      <span>{cat.label}</span>
                    </span>

                    <ul class="commit-list no-margin">
                      {#each cat.commits as commit (commit.hash)}
                        <li class="commit-item small-text">
                          <span class="max commit-msg">{commit.message}</span>
                          <code class="commit-hash muted">{commit.hash}</code>
                        </li>
                      {/each}
                    </ul>
                  </div>
                {/each}
              </div>
            </details>
          {/each}
        </div>
      {/if}
    </div>
  </article>
</section>

<style>
  .action-btn {
    margin: 0;
  }

  .attribution-list {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }

  .attribution-row {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.85rem;
    padding: 0.9rem 1.1rem;
  }

  .badge-row {
    align-items: center;
    gap: 0.45rem;
    margin-top: 0.45rem;
  }

  .card-header {
    align-items: center;
    gap: 0.75rem;
  }

  .category-chip {
    align-self: flex-start;
    margin: 0;
  }

  .changelog-group {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .changelog-list {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .channel-controls {
    align-items: center;
    gap: 0.6rem;
  }

  .commit-hash {
    flex-shrink: 0;
    font-size: 0.74rem;
  }

  .commit-item {
    align-items: baseline;
    display: flex;
    gap: 0.75rem;
    justify-content: space-between;
    line-height: 1.45;
  }

  .commit-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    list-style: disc;
    padding-left: 1.35rem;
  }

  .commit-msg {
    word-break: break-word;
  }

  .compact-row {
    align-items: center;
    gap: 0.5rem;
  }

  .description-text {
    line-height: 1.55;
    margin-top: 0.85rem;
  }

  .download-box,
  .update-ready {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .info-card {
    margin: 0;
    padding: 1.3rem 1.45rem;
  }

  .info-container {
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
    margin: 0 auto;
    max-inline-size: 64rem;
    padding-bottom: 2.5rem;
  }

  .link-actions {
    gap: 0.5rem;
  }

  .min-zero {
    min-width: 0;
  }

  .muted {
    opacity: 0.78;
  }

  .release-body {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    padding: 0.2rem 1.1rem 1.1rem;
  }

  .release-details,
  .stream-details {
    overflow: hidden;
  }

  .release-notes {
    background-color: rgba(0, 0, 0, 0.22);
    border-radius: 0.45rem;
    line-height: 1.5;
    margin: 0;
    max-block-size: 14rem;
    overflow: auto;
    padding: 0.85rem 1rem;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .release-summary {
    align-items: center;
    cursor: pointer;
    display: flex;
    gap: 0.75rem;
    padding: 0.85rem 1.1rem;
    user-select: none;
  }

  .section-body {
    margin-top: 1rem;
  }

  .section-heading {
    align-items: center;
    display: inline-flex;
    gap: 0.5rem;
    min-width: 0;
  }

  .small-divider {
    margin: 0.25rem 0;
    opacity: 0.22;
  }

  .status-panel {
    line-height: 1.5;
    padding: 0.95rem 1.15rem;
  }

  .tabular {
    font-variant-numeric: tabular-nums;
  }

  .title-area {
    min-width: 0;
  }

  .top-margin {
    margin-top: 0.3rem;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .url-box {
    padding: 0.55rem 0.85rem;
  }
</style>
