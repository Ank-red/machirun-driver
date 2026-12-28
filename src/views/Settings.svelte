<script lang="ts">
  // --- Imports ---

  import { SettingsDialog } from "@ankred/toolkit-ui/svelte";
  import type { SettingsCategoryItem } from "@ankred/toolkit-ui/types";
  import { MicInjectService } from "../core/micInject.ts";
  import { IS_TAURI } from "../core/platform.ts";
  import { DEFAULT_CUSTOM_COLOR } from "../core/preset.ts";
  import { StreamService } from "../core/stream";
  import {
    createStoppedOscPoseStatus,
    DEFAULT_OSC_BIND_MODE,
    DEFAULT_OSC_POSE_HOST,
    DEFAULT_OSC_POSE_PORT,
  } from "../core/telemetry.ts";
  import type {
    OscBindMode,
    OscConnectionConfigInput,
    OscPoseStatus,
  } from "../core/telemetry.ts";
  import type {
    AvailableUpdateInfo,
    UpdateProgressEvent,
  } from "../core/types.ts";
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
  } from "../core/typesRuntime.ts";
  import { VrOverlayService } from "../core/vrOverlay";
  import type { InfoState } from "../states/infoState.svelte.ts";
  import type { SettingsState } from "../states/settingsState.svelte";
  import SettingsAboutContent from "./SettingsAboutContent.svelte";
  import SettingsMicInjectCard from "./SettingsMicInjectCard.svelte";
  import SettingsOscCard from "./SettingsOscCard.svelte";
  import SettingsVrOverlayCard from "./SettingsVrOverlayCard.svelte";

  // --- Constants ---

  /** 共通設定ダイアログの 6 カテゴリ定義 */
  const SETTINGS_CATEGORIES: readonly SettingsCategoryItem[] = [
    {
      id: "appearance",
      label: "外観・表示",
      icon: "palette",
      description: "カラーモード・テーマ色・キー操作",
    },
    {
      id: "audio",
      label: "音声・マイク割り込み",
      icon: "mic",
      description: "マイク放送の接続先・音量調整",
    },
    {
      id: "stream",
      label: "配信（RTMP）",
      icon: "sensors",
      description: "直接配信の開始・接続設定",
    },
    {
      id: "vr",
      label: "VR オーバーレイ",
      icon: "vrpano",
      description: "手首・視界固定パネルとミニマップ",
    },
    {
      id: "osc",
      label: "OSC・テレメトリ",
      icon: "settings_input_antenna",
      description: "座標受信ポートと匿名走行データ",
    },
    {
      id: "about",
      label: "ソフトウェア情報",
      icon: "info",
      description: "更新・ライセンス・変更履歴・ガイド",
    },
  ];

  // --- Props ---

  let {
    open = $bindable(false),
    activeCategoryId = $bindable("appearance"),
    settingsState,
    infoState,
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
    oscEnabled = true,
    oscBindMode = DEFAULT_OSC_BIND_MODE,
    oscHost = DEFAULT_OSC_POSE_HOST,
    oscPosePort = DEFAULT_OSC_POSE_PORT,
    oscPoseStatus = createStoppedOscPoseStatus(),
    isApplyingOscPort = false,
    localPoseError = "",
    availableUpdate = $bindable<AvailableUpdateInfo | null>(null),
    availableMajorUpdate = $bindable<AvailableUpdateInfo | null>(null),
    isUpdating = false,
    updateProgress = 0,
    updateProgressEvent = null,
    onsetcolormode,
    onsetglobalkeysenabled,
    ontoggleoscenabled,
    onselectoscbindmode,
    onapplyoscconfig,
    onresetoscconfig,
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
    onupdate,
    onmajorupdate,
    onnotice,
  }: {
    open?: boolean;
    activeCategoryId?: string;
    settingsState: SettingsState;
    infoState: InfoState;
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
    oscEnabled?: boolean;
    oscBindMode?: OscBindMode;
    oscHost?: string;
    oscPosePort?: number;
    oscPoseStatus?: OscPoseStatus;
    isApplyingOscPort?: boolean;
    localPoseError?: string;
    availableUpdate?: AvailableUpdateInfo | null;
    availableMajorUpdate?: AvailableUpdateInfo | null;
    isUpdating?: boolean;
    updateProgress?: number;
    updateProgressEvent?: UpdateProgressEvent | null;
    onsetcolormode?: (mode: "dark" | "light") => void;
    onsetglobalkeysenabled?: (enabled: boolean) => void;
    ontoggleoscenabled?: (enabled: boolean) => void;
    onselectoscbindmode?: (bindMode: OscBindMode) => void;
    onapplyoscconfig?: (config: OscConnectionConfigInput) => void;
    onresetoscconfig?: () => void;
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
    onupdate?: () => void;
    onmajorupdate?: () => void;
    onnotice?: (message: string) => void;
  } = $props();

  // --- Local State & Derived ---

  let showRtmpBaseUrl = $state(false);
  let showStreamKey = $state(false);
  const watchUrl = $derived(settingsState.getWatchUrl(streamSettings));
  const themeHexInput = $derived(settingsState.defaultThemeColor);
</script>

<!-- 共通 SettingsDialog（PC: 左カテゴリ / モバイル: 単一 DOM ドリルダウン） -->
<SettingsDialog
  bind:open
  bind:activeCategoryId
  categories={SETTINGS_CATEGORIES}
  title="設定"
>
  {#snippet panel(category)}
    {#if category.id === "appearance"}
      <div class="panel-stack">
        <div class="theme-grid">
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
                  class="mono-num"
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

        <div class="row preset-color-row fill round">
          <div class="max min-zero">
            <div class="small-text bold">
              グローバルキーボードショートカット
            </div>
            <div class="small-text muted">
              {IS_TAURI
                ? "ON 時は他アプリ操作中も矢印・割り込みキーが反応します（OFF 時は前面表示中のみ）"
                : "デスクトップ版専用（ブラウザ表示では画面フォーカス中のみ有効）"}
            </div>
          </div>
          <label class="switch">
            <input
              id="driver-global-keys-toggle"
              name="globalKeysEnabled"
              type="checkbox"
              aria-label="グローバルキーボードショートカットのON/OFF"
              checked={IS_TAURI ? globalKeysEnabled : false}
              disabled={!IS_TAURI}
              onchange={(e) =>
                onsetglobalkeysenabled?.(e.currentTarget.checked)}
            />
            <span></span>
          </label>
        </div>
      </div>
    {:else if category.id === "audio"}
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
        onopenurl={(url) => void infoState.openExternalUrl(url)}
      />
    {:else if category.id === "stream"}
      <div class="panel-stack">
        {#if IS_TAURI && !streamStatus.ffmpegAvailable}
          <div class="status-panel error-container round small-text bold">
            FFmpeg が検出されていません。
          </div>
        {/if}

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
            <span>
              {settingsState.watchUrlCopied ? "コピー完了" : "視聴URLをコピー"}
            </span>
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
          <p class="small-text error-text wrap-anywhere no-margin">
            エラー: {streamStatus.lastError}
          </p>
        {/if}

        <details class="stream-details fill round" open>
          <summary class="release-summary small-text bold">
            配信詳細設定
          </summary>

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
      </div>
    {:else if category.id === "vr"}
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
    {:else if category.id === "osc"}
      <div class="panel-stack">
        <SettingsOscCard
          enabled={oscEnabled}
          bindMode={oscBindMode}
          host={oscHost}
          port={oscPosePort}
          status={oscPoseStatus}
          {localPoseError}
          isApplying={isApplyingOscPort}
          ontoggleenabled={ontoggleoscenabled}
          onselectbindmode={onselectoscbindmode}
          onapplyconfig={onapplyoscconfig}
          onresetconfig={onresetoscconfig}
        />

        {#if IS_TAURI}
          <article class="border round info-card">
            <div class="row preset-color-row">
              <div class="max min-zero">
                <div class="row compact-row">
                  <i>privacy_tip</i>
                  <span class="small-text bold">
                    匿名走行データ収集（開発協力）
                  </span>
                </div>
                <div class="small-text muted top-margin">
                  VRChat
                  の移動座標を匿名化・暗号化して町林市の道路網マップ構築へ自動送信します（既定オフ・個人情報は送信されません）。地図案内用のローカル座標受信とは独立しており、オフ時も案内用の現在地追跡は継続します。
                </div>
                {#if settingsState.telemetryOptIn || settingsState.telemetryBufferedCount > 0}
                  <div class="row wrap compact-row top-margin-sm">
                    <div class="small-text muted max min-zero">
                      未送信バッファ:
                      <span class="mono-num">
                        {settingsState.telemetryBufferedCount}
                      </span>
                      件（60 秒ごとに自動送信）
                    </div>
                    <button
                      type="button"
                      class="border small action-btn"
                      disabled={!settingsState.telemetryOptIn ||
                        settingsState.telemetryOwnerRole === "standby" ||
                        settingsState.telemetryBufferedCount === 0 ||
                        settingsState.telemetryIsFlushing}
                      onclick={() => void settingsState.flushTelemetryNow()}
                    >
                      <i>
                        {settingsState.telemetryIsFlushing ? "sync" : "upload"}
                      </i>
                      <span>
                        {settingsState.telemetryIsFlushing
                          ? "送信中..."
                          : "今すぐ送信"}
                      </span>
                    </button>
                  </div>
                {/if}
                {#if settingsState.telemetryOptIn && settingsState.telemetryOwnerRole === "standby"}
                  <p
                    class="small-text muted wrap-anywhere top-margin no-margin"
                  >
                    現在 {settingsState.telemetryOwnerName ?? "他の対応アプリ"} が代表して送信を担当しているため、このアプリからの重複送信は自動待機中です。
                  </p>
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
                    void settingsState.setTelemetryOptIn(
                      e.currentTarget.checked,
                    )}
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
              <p
                class="small-text error-text wrap-anywhere top-margin no-margin"
              >
                エラー: {settingsState.telemetryError}
              </p>
            {/if}
          </article>
        {/if}
      </div>
    {:else if category.id === "about"}
      <SettingsAboutContent
        {infoState}
        bind:availableUpdate
        bind:availableMajorUpdate
        {isUpdating}
        {updateProgress}
        {updateProgressEvent}
        {onupdate}
        {onmajorupdate}
      />
    {/if}
  {/snippet}
</SettingsDialog>

<style>
  .action-btn {
    margin: 0;
  }

  .color-swatch {
    position: relative;
    flex-shrink: 0;
    margin: 0;
    padding: 0;
    overflow: hidden;
  }

  .color-swatch input[type="color"] {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }

  .compact-row {
    align-items: center;
    gap: 0.5rem;
  }

  .info-card {
    margin: 0;
    padding: 0.35rem 0.5rem;
  }

  .min-zero {
    min-width: 0;
  }

  .muted {
    opacity: 0.78;
  }

  .panel-stack {
    display: flex;
    flex-direction: column;
    gap: 1rem;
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
    padding: 0.2rem 1rem 1rem;
  }

  .release-summary {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.8rem 1rem;
    cursor: pointer;
    user-select: none;
  }

  .status-panel {
    padding: 0.85rem 1rem;
    line-height: 1.5;
  }

  .stream-details {
    overflow: hidden;
  }

  .theme-block {
    padding: 0.85rem 1rem;
  }

  .theme-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    gap: 0.85rem;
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
