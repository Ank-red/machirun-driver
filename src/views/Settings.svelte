<script lang="ts">
  // --- Imports ---

  import type { SegmentedItem, SettingsCategoryItem, ThemeMode } from "aquarim";
  import {
    Accordion,
    Button,
    Callout,
    Card,
    ControlField,
    IconButton,
    SegmentedButton,
    SettingsDialog,
    Slider,
    Switch,
    TextInput,
  } from "aquarim/svelte";
  import { MicInjectService } from "../core/micInject.ts";
  import {
    createStoppedOscPoseStatus,
    DEFAULT_OSC_BIND_MODE,
    DEFAULT_OSC_POSE_HOST,
    DEFAULT_OSC_POSE_PORT,
  } from "../core/oscPose.ts";
  import type {
    OscBindMode,
    OscConnectionConfigInput,
    OscPoseStatus,
  } from "../core/oscPose.ts";
  import { IS_TAURI } from "../core/platform.ts";
  import { DEFAULT_CUSTOM_COLOR } from "../core/preset.ts";
  import {
    DEFAULT_STREAM_AUDIO_VOLUME,
    MAX_STREAM_AUDIO_VOLUME,
    StreamService,
  } from "../core/stream.ts";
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
  import { VrOverlayService } from "../core/vrOverlay.ts";
  import type { InfoState } from "../states/infoState.svelte.ts";
  import type { SettingsState } from "../states/settingsState.svelte.ts";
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
      description: "直接配信の開始・音量・接続設定",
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

  const THEME_MODE_OPTIONS: readonly SegmentedItem<ThemeMode>[] = [
    { value: "dark", label: "ダーク", icon: "dark_mode" },
    { value: "light", label: "ライト", icon: "light_mode" },
    { value: "system", label: "自動", icon: "brightness_auto" },
  ];

  // --- Props ---

  let {
    open = $bindable(false),
    activeCategoryId = $bindable("appearance"),
    settingsState,
    infoState,
    themeMode = "dark",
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
    onupdatestreamvolume,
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
    themeMode?: ThemeMode;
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
    onsetcolormode?: (mode: ThemeMode) => void;
    onsetglobalkeysenabled?: (enabled: boolean) => void;
    ontoggleoscenabled?: (enabled: boolean) => void;
    onselectoscbindmode?: (bindMode: OscBindMode) => void;
    onapplyoscconfig?: (config: OscConnectionConfigInput) => void;
    onresetoscconfig?: () => void;
    ontogglestream?: () => void;
    onsavestreamsettings?: () => void;
    onupdatestreamvolume?: () => void;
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
  let themeHexDraft = $state("");
  let streamVolumeSliderWrap = $state<HTMLDivElement | null>(null);

  $effect(() => {
    themeHexDraft = settingsState.defaultThemeColor;
  });

  // <input type="range"> 初期マウント時に max=300 適用前の既定上限 (100) で値が丸まる現象を補正する
  $effect(() => {
    const pct = String(Math.round(streamSettings.audioVolume * 100));
    const input = streamVolumeSliderWrap?.querySelector<HTMLInputElement>(
      'input[type="range"]',
    );
    if (input && input.value !== pct) {
      input.value = pct;
    }
  });

  const watchUrl = $derived(settingsState.getWatchUrl(streamSettings));
</script>

<!-- 共通 SettingsDialog（PC: 左カテゴリ / モバイル: 単一 DOM ドリルダウン） -->
<SettingsDialog
  bind:open
  bind:activeCategoryId
  categories={SETTINGS_CATEGORIES}
  title="設定"
  dismissible={!isUpdating}
>
  {#snippet panel(category)}
    {#if category.id === "appearance"}
      <div class="aq-stack aq-gap-4">
        <Card headingLevel={3} title="テーマとカラー" icon="palette">
          <div class="aq-stack aq-gap-4">
            <SegmentedButton
              value={themeMode}
              options={THEME_MODE_OPTIONS}
              label="カラーモード"
              onchange={(mode) => onsetcolormode?.(mode as ThemeMode)}
            />

            <ControlField
              label="既定テーマカラー（Material 3 シード色）"
              htmlFor="settings-default-theme-color-picker"
            >
              <div class="aq-cluster color-picker-row">
                <label
                  class="color-swatch"
                  style:background-color={settingsState.defaultThemeColor}
                  title="既定テーマカラーを選択"
                >
                  <input
                    id="settings-default-theme-color-picker"
                    type="color"
                    aria-label="既定テーマカラーピッカー"
                    value={settingsState.defaultThemeColor}
                    oninput={(e) =>
                      settingsState.setDefaultThemeColor(e.currentTarget.value)}
                  />
                </label>

                <div class="hex-input-wrap">
                  <TextInput
                    bind:value={themeHexDraft}
                    ariaLabel="既定テーマカラー HEX"
                    onchange={(val) => {
                      settingsState.setDefaultThemeColor(val);
                      themeHexDraft = settingsState.defaultThemeColor;
                    }}
                  />
                </div>

                <Button
                  variant="outlined"
                  size="sm"
                  icon="restart_alt"
                  title={`既定色 (${DEFAULT_CUSTOM_COLOR}) に戻す`}
                  onclick={() => settingsState.resetDefaultThemeColor()}
                >
                  初期化
                </Button>
              </div>
            </ControlField>

            <Switch
              checked={settingsState.usePresetCustomColor}
              label="プリセットのカスタムカラーを適用"
              description="読み込んだプリセットに個別のテーマ色が設定されている場合、その色を優先して適用します"
              onchange={(checked) =>
                settingsState.setUsePresetCustomColor(checked)}
            />
          </div>
        </Card>

        <Card
          headingLevel={3}
          title="操作とショートカット"
          icon="desktop_windows"
        >
          <Switch
            checked={IS_TAURI ? globalKeysEnabled : false}
            disabled={!IS_TAURI}
            label="グローバルキーボードショートカット"
            description={IS_TAURI
              ? "ON 時は VRChat など他アプリ操作中も矢印・割り込みキーが反応します（OFF 時は前面表示中のみ）"
              : "デスクトップ版専用（ブラウザ表示では画面フォーカス中のみ有効）"}
            onchange={(checked) => onsetglobalkeysenabled?.(checked)}
          />
        </Card>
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
      <div class="aq-stack aq-gap-4">
        {#if IS_TAURI && !streamStatus.ffmpegAvailable}
          <Callout tone="error" title="FFmpeg 未検出">
            FFmpeg
            が検出されていません。サイドカーバイナリの配置を確認してください。
          </Callout>
        {/if}

        <Card
          headingLevel={3}
          title="直接 RTMP 配信"
          subtitle="VRChat 動画プレイヤー向けの視聴 URL と配信制御"
          icon="sensors"
        >
          <div class="aq-stack aq-gap-4">
            <div class="aq-cluster watch-url-row">
              <code class="watch-url-box aq-mono aq-truncate">{watchUrl}</code>
              <Button
                variant="outlined"
                size="sm"
                icon={settingsState.watchUrlCopied ? "check" : "content_copy"}
                onclick={async () => {
                  const ok = await settingsState.copyWatchUrl(streamSettings);
                  if (!ok) onnotice?.("クリップボードへのコピーに失敗しました");
                }}
              >
                {settingsState.watchUrlCopied
                  ? "コピー完了"
                  : "視聴URLをコピー"}
              </Button>
              <Button
                variant="filled"
                size="sm"
                tone={streamStatus.isStreaming ? "error" : "primary"}
                icon={streamStatus.isStreaming ? "stop_circle" : "sensors"}
                loading={isTogglingStream}
                disabled={isTogglingStream || !streamStatus.ffmpegAvailable}
                onclick={() => ontogglestream?.()}
              >
                {streamStatus.isStreaming ? "配信停止" : "配信開始"}
              </Button>
            </div>

            <div class="stream-volume-row">
              <div
                class="stream-volume-slider"
                bind:this={streamVolumeSliderWrap}
              >
                <Slider
                  value={Math.round(streamSettings.audioVolume * 100)}
                  min={0}
                  max={Math.round(MAX_STREAM_AUDIO_VOLUME * 100)}
                  step={5}
                  unit="%"
                  label="配信音声の音量"
                  description="配信中もリアルタイムに反映されます。元音声が小さい場合は 100% を超えて増幅でき、ピーク時の音割れは自動で抑えます。"
                  oninput={(pct) => {
                    streamSettings.audioVolume = Number((pct / 100).toFixed(2));
                    onupdatestreamvolume?.();
                  }}
                />
              </div>
              <Button
                variant="outlined"
                size="sm"
                icon="restart_alt"
                title="配信音声の音量を標準 (100%) に戻す"
                disabled={Math.round(streamSettings.audioVolume * 100) ===
                  Math.round(DEFAULT_STREAM_AUDIO_VOLUME * 100)}
                onclick={() => {
                  streamSettings.audioVolume = DEFAULT_STREAM_AUDIO_VOLUME;
                  onupdatestreamvolume?.();
                }}
              >
                標準 (100%)
              </Button>
            </div>

            {#if streamStatus.lastError}
              <Callout tone="error" title="配信エラー">
                {streamStatus.lastError}
              </Callout>
            {/if}
          </div>
        </Card>

        <Accordion title="配信詳細設定" icon="tune" open>
          <div class="aq-stack aq-gap-3">
            {#if streamStatus.isStreaming}
              <Callout tone="info">配信中は接続先設定を変更できません。</Callout
              >
            {/if}

            <div class="secret-field-row">
              <div class="secret-input-grow">
                <TextInput
                  bind:value={streamSettings.rtmpBaseUrl}
                  type={showRtmpBaseUrl ? "text" : "password"}
                  autocomplete="off"
                  label="RTMP 配信先ベース URL"
                  disabled={streamStatus.isStreaming}
                  onchange={() => onsavestreamsettings?.()}
                />
              </div>
              <IconButton
                variant="outlined"
                icon={showRtmpBaseUrl ? "visibility_off" : "visibility"}
                ariaLabel={showRtmpBaseUrl
                  ? "RTMP 配信先ベース URL を非表示にする"
                  : "RTMP 配信先ベース URL を表示する"}
                onclick={() => (showRtmpBaseUrl = !showRtmpBaseUrl)}
              />
            </div>

            <TextInput
              bind:value={streamSettings.watchBaseUrl}
              label="視聴用ベース URL"
              disabled={streamStatus.isStreaming}
              onchange={() => onsavestreamsettings?.()}
            />

            <div class="secret-field-row">
              <div class="secret-input-grow">
                <TextInput
                  bind:value={streamSettings.streamKey}
                  type={showStreamKey ? "text" : "password"}
                  autocomplete="off"
                  label="ストリームキー"
                  disabled={streamStatus.isStreaming}
                  onchange={() => onsavestreamsettings?.()}
                />
              </div>
              <IconButton
                variant="outlined"
                icon={showStreamKey ? "visibility_off" : "visibility"}
                ariaLabel={showStreamKey
                  ? "ストリームキーを非表示にする"
                  : "ストリームキーを表示する"}
                onclick={() => (showStreamKey = !showStreamKey)}
              />
              <Button
                variant="outlined"
                size="sm"
                icon="refresh"
                disabled={streamStatus.isStreaming}
                onclick={() =>
                  settingsState.regenerateStreamKey(
                    streamSettings,
                    onsavestreamsettings,
                  )}
              >
                キー再生成
              </Button>
            </div>
          </div>
        </Accordion>
      </div>
    {:else if category.id === "vr"}
      <SettingsVrOverlayCard
        bind:config={vrOverlayConfig}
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
      <div class="aq-stack aq-gap-4">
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
          <Card
            headingLevel={3}
            title="匿名走行データ収集（開発協力）"
            icon="privacy_tip"
          >
            <Switch
              checked={settingsState.telemetryOptIn}
              label="匿名化した移動座標の自動送信に協力する"
              description="VRChat の移動座標を匿名化・暗号化して町林市の道路網マップ構築へ自動送信します（既定オフ・個人情報は送信されません）。地図案内用のローカル座標受信とは独立しており、オフ時も案内用の現在地追跡は継続します。"
              onchange={(checked) =>
                void settingsState.setTelemetryOptIn(checked)}
            />

            {#if settingsState.telemetryOptIn || settingsState.telemetryBufferedCount > 0}
              <div class="aq-cluster telemetry-buffer-row">
                <span class="aq-muted telemetry-buffer-label">
                  未送信バッファ:
                  <strong class="mono-num">
                    {settingsState.telemetryBufferedCount}
                  </strong>
                  件（60 秒ごとに自動送信）
                </span>
                <Button
                  variant="outlined"
                  size="sm"
                  icon="upload"
                  loading={settingsState.telemetryIsFlushing}
                  disabled={!settingsState.telemetryOptIn ||
                    settingsState.telemetryOwnerRole === "standby" ||
                    settingsState.telemetryBufferedCount === 0 ||
                    settingsState.telemetryIsFlushing}
                  onclick={() => void settingsState.flushTelemetryNow()}
                >
                  {settingsState.telemetryIsFlushing
                    ? "送信中..."
                    : "今すぐ送信"}
                </Button>
              </div>
            {/if}

            {#if settingsState.telemetryOptIn && settingsState.telemetryOwnerRole === "standby"}
              <Callout tone="info">
                現在 {settingsState.telemetryOwnerName ?? "他の対応アプリ"} が代表して送信を担当しているため、このアプリからの重複送信は自動待機中です。
              </Callout>
            {/if}

            {#if settingsState.telemetryNotice}
              <Callout tone="success">{settingsState.telemetryNotice}</Callout>
            {/if}

            {#if settingsState.telemetryError}
              <Callout tone="error" title="送信エラー">
                {settingsState.telemetryError}
              </Callout>
            {/if}
          </Card>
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
  .color-picker-row {
    align-items: center;
  }

  .color-swatch {
    position: relative;
    flex-shrink: 0;
    inline-size: 2.35rem;
    block-size: 2.35rem;
    overflow: hidden;
    border: 1px solid var(--outline);
    border-radius: var(--aq-radius-full);
    cursor: pointer;
  }

  .color-swatch input[type="color"] {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    opacity: 0;
    cursor: pointer;
  }

  .hex-input-wrap {
    flex: 1 1 9rem;
    max-inline-size: 13rem;
  }

  .secret-field-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--aq-space-2);
  }

  .secret-input-grow {
    flex: 1 1 14rem;
    min-inline-size: 0;
  }

  .stream-volume-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--aq-space-3);
  }

  .stream-volume-slider {
    flex: 1 1 16rem;
    min-inline-size: 0;
  }

  .telemetry-buffer-label {
    flex: 1 1 auto;
    font-size: 0.85rem;
  }

  .telemetry-buffer-row {
    justify-content: space-between;
    align-items: center;
    padding: var(--aq-space-2) var(--aq-space-3);
    background-color: var(--surface-container-low);
    border-radius: var(--aq-radius-md);
  }

  .watch-url-box {
    flex: 1 1 14rem;
    padding: 0.5rem 0.85rem;
    font-size: 0.85rem;
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-sm);
  }

  .watch-url-row {
    align-items: center;
  }
</style>
