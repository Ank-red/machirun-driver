<script lang="ts">
  // --- Imports ---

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

  const MOUNT_PRESET_OPTIONS: {
    id: MountPreset;
    label: string;
    hint: string;
  }[] = [
    { id: "leftInnerWrist", label: "左手首・内側", hint: "標準腕時計スタイル" },
    {
      id: "leftForearm",
      label: "左前腕・肘寄り",
      hint: "外部ツールから退避",
    },
    { id: "leftBackHand", label: "左手・甲側", hint: "手の甲に配置" },
    {
      id: "rightInnerWrist",
      label: "右手首・内側",
      hint: "左手で指して操作",
    },
  ];

  const PLACEMENT_OPTIONS: {
    id: PanelPlacement;
    label: string;
    hint: string;
  }[] = [
    { id: "wrist", label: "手首", hint: "腕を顔へ向けたときに表示" },
    {
      id: "headLocked",
      label: "視界に固定",
      hint: "運転中向け・常に表示",
    },
  ];

  const SIDE_OPTIONS: { id: ScreenSide; label: string; icon: string }[] = [
    { id: "left", label: "左", icon: "align_horizontal_left" },
    { id: "right", label: "右", icon: "align_horizontal_right" },
  ];

  const INFO_POSITION_OPTIONS: { id: HudInfoPosition; label: string }[] = [
    { id: "above", label: "ボタンの上" },
    { id: "below", label: "ボタンの下" },
    { id: "oppositeSide", label: "反対側" },
    { id: "hidden", label: "表示しない" },
  ];

  const POINTER_HAND_OPTIONS: { id: PointerHand; label: string }[] = [
    { id: "either", label: "左右どちらでも" },
    { id: "left", label: "左手だけ" },
    { id: "right", label: "右手だけ" },
  ];

  // --- Props ---

  let {
    config = $bindable(),
    openvrDllPathInput = $bindable(""),
    diagnosticsLogPathInput = $bindable(""),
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
    openvrDllPathInput: string;
    diagnosticsLogPathInput?: string;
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

  /**
   * 視界固定時の設定を 1 項目変更して反映する
   *
   * @param apply 設定を書き換える処理
   */
  function updateHeadLocked(apply: () => void): void {
    apply();
    onapplyconfig?.();
  }
</script>

<!-- VR オーバーレイ管理カード -->
<article id="vr-overlay-section" class="border round info-card">
  <div class="row wrap card-header">
    <h4 class="max no-margin section-heading">
      <i>vrpano</i>
      <span>VR オーバーレイ</span>
    </h4>

    <div class="row wrap compact-row">
      <span
        class={[
          "chip small bold no-margin",
          isRunning && isSteamVrConnected
            ? "primary"
            : isRunning
              ? "secondary"
              : "border",
        ]}
      >
        {statusBadgeLabel}
      </span>

      {#if status.autoEvaded}
        <span
          class="chip small secondary bold no-margin"
          title="外部オーバーレイとの干渉を検知したため自動で退避表示しています"
        >
          <i>swap_horiz</i>
          <span>
            自動退避中{status.effectiveMountPreset
              ? `（${VrOverlayService.mountPresetLabel(status.effectiveMountPreset)}）`
              : ""}
          </span>
        </span>
      {/if}

      <button
        type="button"
        class={["small action-btn", isRunning ? "error" : "primary"]}
        disabled={!isAvailable || isBusy}
        onclick={() => ontogglerunning?.()}
      >
        <i>{isRunning ? "stop_circle" : "play_arrow"}</i>
        <span>{isRunning ? "停止" : "開始"}</span>
      </button>
    </div>
  </div>

  {#if !isAvailable}
    <div class="section-body">
      <div class="status-panel fill round small-text muted">
        デスクトップ版専用です。
      </div>
    </div>
  {:else}
    <div class="section-body overlay-layout">
      <!-- 左カラム: ライブ PNG プレビュー & 競合情報 -->
      <div class="preview-column">
        <div class={["preview-frame fill round", isHeadLocked && "hud-frame"]}>
          {#if previewDataUrl}
            <img
              src={previewDataUrl}
              alt="VR オーバーレイの現在表示プレビュー"
              class="preview-image"
            />
          {:else}
            <div class="preview-placeholder small-text muted">
              プレビューを生成中...
            </div>
          {/if}
        </div>

        <div class="row preview-footer">
          <span
            class="small-text muted max truncate"
            title={status.backendName}
          >
            {status.backendName}
          </span>
          <button
            type="button"
            class="border small action-btn"
            disabled={isRenderingPreview}
            onclick={() => onrefreshpreview?.()}
          >
            <i>refresh</i>
            <span>更新</span>
          </button>
        </div>

        {#if hasExternalConflicts && !isHeadLocked}
          <div class="conflict-box round small-padding small-text">
            <div class="row compact-row">
              <i>warning</i>
              <strong class="truncate">
                外部オーバーレイ検知: {status.externalConflicts.join(", ")}
              </strong>
            </div>
            <p class="no-margin muted">
              {#if status.autoEvaded}
                外部オーバーレイを検知したため「{VrOverlayService.mountPresetLabel(
                  status.effectiveMountPreset ?? "leftForearm",
                )}」へ自動退避中です。
              {:else}
                重なる場合は「外部オーバーレイ自動退避」を ON
                にするか、装着位置を「左前腕・肘寄り」「右手首・内側」へ切り替えてください。
              {/if}
            </p>
          </div>
        {/if}

        {#if status.diagnosticsSummary}
          <div class="diag-box fill round small-padding small-text">
            <div class="bold">診断サマリー</div>
            <pre
              class="diag-summary no-margin">{status.diagnosticsSummary}</pre>
          </div>
        {/if}

        {#if status.peers.length >= 2}
          <div class="peers-box fill round small-padding">
            <div class="small-text bold">起動中の対応アプリ</div>
            <div class="row wrap peer-chips">
              {#each status.peers as peer (peer.appId)}
                <button
                  type="button"
                  class={[
                    "chip small no-margin",
                    status.activePeerId === peer.appId ? "primary" : "border",
                  ]}
                  onclick={() => onswitchpeer?.(peer.appId)}
                >
                  <span>{peer.shortLabel}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}

        {#if status.lastError}
          <div
            class={[
              "small-text wait-note round small-padding",
              isRunning && !isSteamVrConnected
                ? "muted fill"
                : "error-container",
            ]}
          >
            {#if isRunning && !isSteamVrConnected}
              接続待機中: {status.lastError}
            {:else}
              エラー: {status.lastError}
            {/if}
          </div>
        {/if}
      </div>

      <!-- 右カラム: 置き場所・装着プリセット・共存モード・詳細微調整 -->
      <div class="controls-column">
        <!-- パネルの置き場所 -->
        <div class="control-group">
          <div class="small-text bold">パネルの置き場所</div>
          <div class="preset-grid">
            {#each PLACEMENT_OPTIONS as opt (opt.id)}
              <button
                type="button"
                class={[
                  "preset-btn round",
                  config.placement === opt.id ? "primary" : "border",
                ]}
                disabled={isBusy}
                onclick={() => onselectplacement?.(opt.id)}
              >
                <span class="bold preset-title">{opt.label}</span>
                <span class="preset-hint">{opt.hint}</span>
              </button>
            {/each}
          </div>
        </div>

        {#if isHeadLocked}
          <!-- 視界固定: ボタン群の左右 -->
          <div class="control-group">
            <div class="small-text bold">ボタンを置く側</div>
            <div class="row wrap mode-row">
              {#each SIDE_OPTIONS as opt (opt.id)}
                <button
                  type="button"
                  class={[
                    "small max action-btn",
                    config.headLocked.side === opt.id ? "primary" : "border",
                  ]}
                  disabled={isBusy}
                  onclick={() =>
                    updateHeadLocked(() => (config.headLocked.side = opt.id))}
                >
                  <i>{opt.icon}</i>
                  <span>{opt.label}</span>
                </button>
              {/each}
            </div>
          </div>

          <!-- 視界固定: 情報欄の位置 -->
          <div class="control-group">
            <div class="small-text bold">停留所・時刻の表示位置</div>
            <div class="option-grid">
              {#each INFO_POSITION_OPTIONS as opt (opt.id)}
                <button
                  type="button"
                  class={[
                    "small action-btn",
                    config.headLocked.infoPosition === opt.id
                      ? "primary"
                      : "border",
                  ]}
                  disabled={isBusy}
                  onclick={() =>
                    updateHeadLocked(
                      () => (config.headLocked.infoPosition = opt.id),
                    )}
                >
                  <span>{opt.label}</span>
                </button>
              {/each}
            </div>
          </div>

          <!-- 視界固定: 押せる手 -->
          <div class="control-group">
            <div class="small-text bold">操作する手</div>
            <div class="row wrap mode-row">
              {#each POINTER_HAND_OPTIONS as opt (opt.id)}
                <button
                  type="button"
                  class={[
                    "small max action-btn",
                    config.headLocked.pointerHand === opt.id
                      ? "primary"
                      : "border",
                  ]}
                  disabled={isBusy}
                  onclick={() =>
                    updateHeadLocked(
                      () => (config.headLocked.pointerHand = opt.id),
                    )}
                >
                  <span>{opt.label}</span>
                </button>
              {/each}
            </div>
          </div>
        {:else}
          <!-- 装着プリセット -->
          <div class="control-group">
            <div class="small-text bold">装着位置</div>
            <div class="preset-grid">
              {#each MOUNT_PRESET_OPTIONS as opt (opt.id)}
                <button
                  type="button"
                  class={[
                    "preset-btn round",
                    config.mountPreset === opt.id ? "primary" : "border",
                  ]}
                  disabled={isBusy}
                  onclick={() => onselectmountpreset?.(opt.id)}
                >
                  <span class="bold preset-title">{opt.label}</span>
                  <span class="preset-hint">{opt.hint}</span>
                </button>
              {/each}
            </div>
          </div>

          <!-- 複数アプリ共存モード -->
          <div class="control-group">
            <div class="small-text bold">複数アプリ競合時の表示方式</div>
            <div class="row wrap mode-row">
              <button
                type="button"
                class={[
                  "small max action-btn",
                  config.coexistenceMode === "exclusiveTab"
                    ? "primary"
                    : "border",
                ]}
                disabled={isBusy}
                onclick={() => onselectcoexistencemode?.("exclusiveTab")}
              >
                <i>tab</i>
                <span>タブ切替</span>
              </button>
              <button
                type="button"
                class={[
                  "small max action-btn",
                  config.coexistenceMode === "stackedOffset"
                    ? "primary"
                    : "border",
                ]}
                disabled={isBusy}
                onclick={() => onselectcoexistencemode?.("stackedOffset")}
              >
                <i>view_agenda</i>
                <span>肘側並列表示</span>
              </button>
            </div>
          </div>

          <!-- 腕時計チラ見連動スイッチ -->
          <div class="row gesture-row fill round small-padding">
            <div class="max gesture-meta">
              <div class="small-text bold">腕時計チラ見ジェスチャー連動</div>
            </div>
            <label class="switch">
              <input
                id="driver-vr-watch-gesture-toggle"
                name="watchGestureEnabled"
                type="checkbox"
                aria-label="腕時計チラ見ジェスチャー連動のON/OFF"
                checked={config.watchGesture.enabled}
                disabled={isBusy}
                onchange={(e) =>
                  ontogglewatchgesture?.(e.currentTarget.checked)}
              />
              <span></span>
            </label>
          </div>

          <!-- 外部オーバーレイ自動退避スイッチ -->
          <div class="row gesture-row fill round small-padding">
            <div class="max gesture-meta">
              <div class="small-text bold">
                外部オーバーレイ競合時の自動退避
              </div>
            </div>
            <label class="switch">
              <input
                id="driver-vr-auto-evade-toggle"
                name="autoEvadeExternal"
                type="checkbox"
                aria-label="外部オーバーレイ競合時の自動退避のON/OFF"
                checked={config.autoEvadeExternal}
                disabled={isBusy}
                onchange={(e) => ontoggleautoevade?.(e.currentTarget.checked)}
              />
              <span></span>
            </label>
          </div>
        {/if}

        <!-- VR ミニマップ表示スイッチ（手首・視界固定共通） -->
        <div class="row gesture-row fill round small-padding">
          <div class="max gesture-meta">
            <div class="small-text bold">VR ミニマップ表示</div>
            <div class="small-text muted">
              手首パネルは 2
              列ボタン上、視界固定は運行情報の下に自動ズーム地図を表示
            </div>
          </div>
          <label class="switch">
            <input
              id="driver-vr-show-map-toggle"
              name="showMap"
              type="checkbox"
              aria-label="VR ミニマップ表示のON/OFF"
              checked={config.showMap !== false}
              disabled={isBusy}
              onchange={(e) => ontoggleshowmap?.(e.currentTarget.checked)}
            />
            <span></span>
          </label>
        </div>

        <!-- 詳細微調整アコーディオン -->
        <SettingsVrAdvancedDetails
          bind:config
          bind:diagnosticsLogPathInput
          bind:openvrDllPathInput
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

  .conflict-box {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    background-color: rgba(180, 83, 9, 0.22);
    border: 1px solid rgba(251, 191, 36, 0.45);
  }

  .control-group {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .controls-column {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
    min-width: 0;
  }

  .diag-box {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .diag-summary {
    max-block-size: 8rem;
    overflow: auto;
    font-size: 0.72rem;
    line-height: 1.4;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .gesture-meta {
    min-width: 0;
  }

  .gesture-row {
    align-items: center;
    gap: 0.75rem;
  }

  .info-card {
    margin: 0;
    padding: 1.3rem 1.45rem;
  }

  .mode-row {
    gap: 0.5rem;
  }

  .muted {
    opacity: 0.78;
  }

  .overlay-layout {
    display: grid;
    grid-template-columns: 14.5rem minmax(0, 1fr);
    gap: 1rem;
  }

  .peer-chips {
    gap: 0.4rem;
    margin-top: 0.35rem;
  }

  .peers-box {
    display: flex;
    flex-direction: column;
  }

  .preset-btn {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.1rem;
    block-size: auto;
    min-block-size: 3.1rem;
    margin: 0;
    padding: 0.45rem 0.65rem;
    text-align: left;
  }

  .preset-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }

  .preset-hint {
    font-size: 0.72rem;
    line-height: 1.2;
    opacity: 0.82;
  }

  .preset-title {
    font-size: 0.85rem;
    line-height: 1.2;
  }

  .preview-column {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }

  .preview-footer {
    align-items: center;
    gap: 0.4rem;
  }

  .preview-frame {
    display: flex;
    justify-content: center;
    align-items: center;
    aspect-ratio: 4 / 5;
    padding: 0.35rem;
    overflow: hidden;
  }

  .hud-frame {
    aspect-ratio: auto;
    min-block-size: 12rem;
    max-block-size: 22rem;
  }

  .option-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }

  .preview-image {
    inline-size: 100%;
    block-size: 100%;
    object-fit: contain;
  }

  .preview-placeholder {
    padding: 1rem;
    text-align: center;
  }

  .section-body {
    margin-top: 1rem;
  }

  .section-heading {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .status-panel {
    padding: 0.95rem 1.15rem;
    line-height: 1.5;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .wait-note {
    word-break: break-word;
  }

  @media (max-width: 760px) {
    .overlay-layout {
      grid-template-columns: minmax(0, 1fr);
    }

    .preview-frame {
      max-inline-size: 15rem;
      margin: 0 auto;
    }
  }
</style>
