<script lang="ts">
  // --- Imports ---

  import { MicInjectService } from "../core/micInject.ts";
  import { IS_TAURI } from "../core/platform.ts";
  import { DEFAULT_CUSTOM_COLOR } from "../core/preset.ts";
  import { StreamService } from "../core/stream";
  import type {
    CoexistenceMode,
    MicInjectDeviceOption,
    MicInjectSettings,
    MicInjectStatus,
    MountPreset,
    PanelPlacement,
    StreamSettings,
    StreamStatus,
    VrOverlayConfig,
    VrOverlayStatus,
  } from "../core/types";
  import { DEFAULT_OSC_POSE_PORT } from "../core/telemetry.ts";
  import type { OscPoseStatus } from "../core/telemetry.ts";
  import { VrOverlayService } from "../core/vrOverlay";
  import { InfoState } from "../states/infoState.svelte";
  import { SettingsState } from "../states/settingsState.svelte";
  import SettingsMicInjectCard from "./SettingsMicInjectCard.svelte";
  import SettingsOscCard from "./SettingsOscCard.svelte";
  import SettingsVrOverlayCard from "./SettingsVrOverlayCard.svelte";

  // --- Props ---

  let {
    settingsState,
    colorMode = "dark",
    globalKeysEnabled = true,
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
    vrDiagnosticsLogPathInput = $bindable(""),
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
    oscPosePort = DEFAULT_OSC_POSE_PORT,
    oscPoseStatus = {
      mode: "stopped",
      port: DEFAULT_OSC_POSE_PORT,
      leaderPort: null,
      subscriberCount: 0,
      error: null,
    },
    isApplyingOscPort = false,
    localPoseError = "",
    onsetcolormode,
    onsetglobalkeysenabled,
    onapplyoscposeport,
    onresetoscposeport,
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
    ontogglevrautoevade,
    ontogglevrdiagnostics,
    ontogglevrshowmap,
    onapplyvroverlayconfig,
    onresetvroffset,
    onselectvrplacement,
    onresetvrheadlocked,
    onswitchvrpeer,
    onrefreshvrpreview,
    onvrpreviewvisibilitychange,
    onnotice,
  }: {
    settingsState: SettingsState;
    colorMode?: "dark" | "light";
    globalKeysEnabled?: boolean;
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
    vrDiagnosticsLogPathInput?: string;
    vrOverlayStatus?: VrOverlayStatus;
    vrPreviewDataUrl?: string;
    isVrOverlayAvailable?: boolean;
    isVrOverlayBusy?: boolean;
    isVrRenderingPreview?: boolean;
    isVrOverlayRunning?: boolean;
    isSteamVrConnected?: boolean;
    vrStatusBadgeLabel?: string;
    hasVrExternalConflicts?: boolean;
    oscPosePort?: number;
    oscPoseStatus?: OscPoseStatus;
    isApplyingOscPort?: boolean;
    localPoseError?: string;
    onsetcolormode?: (mode: "dark" | "light") => void;
    onsetglobalkeysenabled?: (enabled: boolean) => void;
    onapplyoscposeport?: (port: number) => void;
    onresetoscposeport?: () => void;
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
    ontogglevrautoevade?: (enabled: boolean) => void;
    ontogglevrdiagnostics?: (enabled: boolean) => void;
    ontogglevrshowmap?: (enabled: boolean) => void;
    onapplyvroverlayconfig?: () => void;
    onresetvroffset?: () => void;
    onselectvrplacement?: (placement: PanelPlacement) => void;
    onresetvrheadlocked?: () => void;
    onswitchvrpeer?: (appId: string) => void;
    onrefreshvrpreview?: () => void;
    onvrpreviewvisibilitychange?: (visible: boolean) => void;
    onnotice?: (message: string) => void;
  } = $props();

  // --- State & Derived ---

  const infoHelper = new InfoState();
  let showRtmpBaseUrl = $state(false);
  let showStreamKey = $state(false);
  let watchUrl = $derived(settingsState.getWatchUrl(streamSettings));
  let themeHexInput = $derived(settingsState.defaultThemeColor);
</script>

<!-- 設定画面（外観テーマ・配信・マイク割り込み・VR手首オーバーレイ） -->
<section class="settings-container">
  <!-- 1. 外観・テーマ設定カード -->
  <article class="border round info-card">
    <h6 class="no-margin section-heading">
      <i>palette</i>
      <span>外観・操作</span>
    </h6>

    <div class="section-body theme-grid">
      <div class="theme-block fill round">
        <div class="small-text bold">カラーモード</div>
        <div class="row wrap compact-row top-margin-sm">
          <button
            type="button"
            class={[
              "small max action-btn",
              colorMode === "dark" ? "primary" : "border",
            ]}
            onclick={() => onsetcolormode?.("dark")}
          >
            <i>dark_mode</i>
            <span>ダーク</span>
          </button>
          <button
            type="button"
            class={[
              "small max action-btn",
              colorMode === "light" ? "primary" : "border",
            ]}
            onclick={() => onsetcolormode?.("light")}
          >
            <i>light_mode</i>
            <span>ライト</span>
          </button>
        </div>
      </div>

      <div class="theme-block fill round">
        <div class="small-text bold">既定テーマカラー</div>
        <div class="row compact-row top-margin-sm">
          <button
            type="button"
            class="circle small border color-swatch"
            style:background-color={settingsState.defaultThemeColor}
            title="既定テーマカラーを選択"
            aria-label="既定テーマカラーを選択"
          >
            <input
              id="settings-default-theme-color-picker"
              name="defaultThemeColorPicker"
              type="color"
              aria-label="既定テーマカラーピッカー"
              value={settingsState.defaultThemeColor}
              oninput={(e) =>
                settingsState.setDefaultThemeColor(e.currentTarget.value)}
            />
          </button>
          <div class="field border small max no-margin">
            <input
              id="settings-default-theme-color-hex"
              name="defaultThemeColor"
              type="text"
              aria-label="既定テーマカラーHEX"
              value={themeHexInput}
              onchange={(e) => {
                settingsState.setDefaultThemeColor(e.currentTarget.value);
                e.currentTarget.value = settingsState.defaultThemeColor;
              }}
            />
          </div>
          <button
            type="button"
            class="border small action-btn"
            title={`既定色 (${DEFAULT_CUSTOM_COLOR}) に戻す`}
            onclick={() => settingsState.resetDefaultThemeColor()}
          >
            <i>restart_alt</i>
            <span>初期化</span>
          </button>
        </div>
      </div>
    </div>

    <div class="section-body">
      <div class="row preset-color-row fill round">
        <div class="max min-zero">
          <div class="small-text bold">プリセットのカスタムカラーを適用</div>
        </div>
        <label class="switch">
          <input
            id="settings-use-preset-custom-color"
            name="usePresetCustomColor"
            type="checkbox"
            aria-label="プリセットのカスタムカラーを適用"
            checked={settingsState.usePresetCustomColor}
            onchange={(e) =>
              settingsState.setUsePresetCustomColor(e.currentTarget.checked)}
          />
          <span></span>
        </label>
      </div>
    </div>

    {#if IS_TAURI}
      <div class="section-body">
        <div class="row preset-color-row fill round">
          <div class="max min-zero">
            <div class="small-text bold">グローバルキー監視</div>
            <div class="small-text muted">
              OFF 時は前面表示中のみショートカットに反応
            </div>
          </div>
          <label class="switch">
            <input
              id="driver-global-keys-toggle"
              name="globalKeysEnabled"
              type="checkbox"
              aria-label="グローバルキー監視のON/OFF"
              checked={globalKeysEnabled}
              onchange={(e) =>
                onsetglobalkeysenabled?.(e.currentTarget.checked)}
            />
            <span></span>
          </label>
        </div>
      </div>
    {/if}
  </article>

  <!-- 2. 直接配信カード -->
  <article class="border round info-card">
    <h6 class="no-margin section-heading">
      <i>sensors</i>
      <span>直接配信</span>
    </h6>

    {#if IS_TAURI && !streamStatus.ffmpegAvailable}
      <div class="section-body">
        <div class="status-panel error-container round small-text bold">
          FFmpeg が検出されていません。
        </div>
      </div>
    {/if}

    <div class="section-body">
      <div class="row wrap compact-row">
        <code class="url-box fill round max truncate">{watchUrl}</code>
        <button
          type="button"
          class="border small action-btn"
          onclick={async () => {
            const ok = await settingsState.copyWatchUrl(streamSettings);
            if (!ok) onnotice?.("クリップボードへのコピーに失敗しました");
          }}
        >
          <i>{settingsState.watchUrlCopied ? "check" : "content_copy"}</i>
          <span
            >{settingsState.watchUrlCopied
              ? "コピー完了"
              : "視聴URLをコピー"}</span
          >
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
        <p class="small-text error-text wrap-anywhere top-margin no-margin">
          エラー: {streamStatus.lastError}
        </p>
      {/if}
    </div>

    <details class="section-body stream-details fill round">
      <summary class="release-summary small-text bold"> 配信詳細設定 </summary>

      <div class="release-body">
        {#if streamStatus.isStreaming}
          <p class="small-text muted no-margin">配信中は変更できません。</p>
        {/if}
        <div class="row wrap compact-row">
          <div class="field label border small max no-margin">
            <input
              id="rtmp-base-url"
              name="rtmpBaseUrl"
              type={showRtmpBaseUrl ? "text" : "password"}
              autocomplete="off"
              disabled={streamStatus.isStreaming}
              bind:value={streamSettings.rtmpBaseUrl}
              onchange={() => onsavestreamsettings?.()}
            />
            <label for="rtmp-base-url">RTMP 配信先ベース URL</label>
          </div>
          <button
            type="button"
            class="border small circle action-btn"
            aria-label={showRtmpBaseUrl
              ? "RTMP 配信先ベース URL を非表示にする"
              : "RTMP 配信先ベース URL を表示する"}
            title={showRtmpBaseUrl ? "非表示にする" : "表示する"}
            onclick={() => (showRtmpBaseUrl = !showRtmpBaseUrl)}
          >
            <i>{showRtmpBaseUrl ? "visibility_off" : "visibility"}</i>
          </button>
        </div>

        <div class="field label border small no-margin">
          <input
            id="watch-base-url"
            name="watchBaseUrl"
            type="text"
            disabled={streamStatus.isStreaming}
            bind:value={streamSettings.watchBaseUrl}
            onchange={() => onsavestreamsettings?.()}
          />
          <label for="watch-base-url">視聴用ベース URL</label>
        </div>

        <div class="row wrap compact-row">
          <div class="field label border small max no-margin">
            <input
              id="stream-key-input"
              name="streamKey"
              type={showStreamKey ? "text" : "password"}
              autocomplete="off"
              disabled={streamStatus.isStreaming}
              bind:value={streamSettings.streamKey}
              onchange={() => onsavestreamsettings?.()}
            />
            <label for="stream-key-input">ストリームキー</label>
          </div>
          <button
            type="button"
            class="border small circle action-btn"
            aria-label={showStreamKey
              ? "ストリームキーを非表示にする"
              : "ストリームキーを表示する"}
            title={showStreamKey ? "非表示にする" : "表示する"}
            onclick={() => (showStreamKey = !showStreamKey)}
          >
            <i>{showStreamKey ? "visibility_off" : "visibility"}</i>
          </button>
          <button
            type="button"
            class="border small action-btn"
            disabled={streamStatus.isStreaming}
            onclick={() =>
              settingsState.regenerateStreamKey(
                streamSettings,
                onsavestreamsettings,
              )}
          >
            <i>autorenew</i>
            <span>キー再生成</span>
          </button>
        </div>
      </div>
    </details>
  </article>

  <!-- 3. マイク割り込み放送（補助モード）カード -->
  <SettingsMicInjectCard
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
    onopenurl={(url) => void infoHelper.openExternalUrl(url)}
  />

  <!-- 4. VR オーバーレイカード -->
  <SettingsVrOverlayCard
    bind:config={vrOverlayConfig}
    bind:openvrDllPathInput={vrOpenvrDllPathInput}
    bind:diagnosticsLogPathInput={vrDiagnosticsLogPathInput}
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
    ontoggleautoevade={ontogglevrautoevade}
    ontogglediagnostics={ontogglevrdiagnostics}
    ontoggleshowmap={ontogglevrshowmap}
    onapplyconfig={onapplyvroverlayconfig}
    onresetoffset={onresetvroffset}
    onselectplacement={onselectvrplacement}
    onresetheadlocked={onresetvrheadlocked}
    onswitchpeer={onswitchvrpeer}
    onrefreshpreview={onrefreshvrpreview}
    onpreviewvisibilitychange={onvrpreviewvisibilitychange}
  />

  <!-- 5. OSC 受信設定（VRChat 連携）独立カード -->
  <SettingsOscCard
    port={oscPosePort}
    status={oscPoseStatus}
    {localPoseError}
    isApplying={isApplyingOscPort}
    onapplyport={onapplyoscposeport}
    onresetport={onresetoscposeport}
  />

  <!-- 6. 匿名走行データ収集（オプトイン・既定 OFF） -->
  {#if IS_TAURI}
    <article class="border round info-card">
      <div class="row preset-color-row">
        <div class="max min-zero">
          <div class="row compact-row">
            <i>privacy_tip</i>
            <span class="small-text bold">匿名走行データ収集（開発協力）</span>
          </div>
          <div class="small-text muted top-margin">
            VRChat
            の移動座標を匿名化・暗号化して町林市の道路網マップ構築へ自動送信します（既定オフ・個人情報は送信されません）。地図案内用のローカル座標受信（127.0.0.1:{oscPosePort}）とは独立しており、オフ時も案内用の現在地追跡は継続します。
          </div>
          {#if settingsState.telemetryOptIn || settingsState.telemetryBufferedCount > 0}
            <div class="row wrap compact-row top-margin-sm">
              <div class="small-text muted max min-zero">
                未送信バッファ: {settingsState.telemetryBufferedCount} 件（60 秒ごとに自動送信）
              </div>
              <button
                type="button"
                class="border small action-btn"
                disabled={!settingsState.telemetryOptIn ||
                  settingsState.telemetryBufferedCount === 0 ||
                  settingsState.telemetryIsFlushing}
                onclick={() => void settingsState.flushTelemetryNow()}
              >
                <i>{settingsState.telemetryIsFlushing ? "sync" : "upload"}</i>
                <span>
                  {settingsState.telemetryIsFlushing
                    ? "送信中..."
                    : "今すぐ送信"}
                </span>
              </button>
            </div>
          {/if}
        </div>
        <label class="switch">
          <input
            id="settings-telemetry-opt-in"
            name="telemetryOptIn"
            type="checkbox"
            aria-label="匿名走行データ収集のON/OFF"
            checked={settingsState.telemetryOptIn}
            onchange={(e) =>
              void settingsState.setTelemetryOptIn(e.currentTarget.checked)}
          />
          <span></span>
        </label>
      </div>
      {#if settingsState.telemetryNotice}
        <p class="small-text muted wrap-anywhere top-margin no-margin">
          {settingsState.telemetryNotice}
        </p>
      {/if}
      {#if settingsState.telemetryError}
        <p class="small-text error-text wrap-anywhere top-margin no-margin">
          エラー: {settingsState.telemetryError}
        </p>
      {/if}
    </article>
  {/if}
</section>

<style>
  .action-btn {
    margin: 0;
  }

  .color-swatch {
    flex-shrink: 0;
    margin: 0;
    overflow: hidden;
    padding: 0;
    position: relative;
  }

  .color-swatch input[type="color"] {
    cursor: pointer;
    height: 100%;
    inset: 0;
    opacity: 0;
    position: absolute;
    width: 100%;
  }

  .compact-row {
    align-items: center;
    gap: 0.5rem;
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

  .preset-color-row {
    align-items: center;
    gap: 0.75rem;
    padding: 0.85rem 1rem;
  }

  .release-body {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    padding: 0.2rem 1.1rem 1.1rem;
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

  .settings-container {
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
    margin: 0 auto;
    max-inline-size: 64rem;
    padding-bottom: 2.5rem;
  }

  .status-panel {
    line-height: 1.5;
    padding: 0.95rem 1.15rem;
  }

  .stream-details {
    overflow: hidden;
  }

  .theme-block {
    padding: 0.85rem 1rem;
  }

  .theme-grid {
    display: grid;
    gap: 0.85rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  }

  .top-margin {
    margin-top: 0.3rem;
  }

  .top-margin-sm {
    margin-top: 0.45rem;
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

  .wrap-anywhere {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
