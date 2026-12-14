<script lang="ts">
  // --- Imports ---

  import type {
    CoexistenceMode,
    HudInfoPosition,
    MountPreset,
    PanelPlacement,
    PointerHand,
    ScreenSide,
    VrOverlayConfig,
    VrOverlayStatus,
  } from "../core/types";
  import { VrOverlayService } from "../core/vrOverlay";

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
    onapplyconfig,
    onresetoffset,
    onswitchpeer,
    onrefreshpreview,
    onselectplacement,
    onresetheadlocked,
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
    onapplyconfig?: () => void;
    onresetoffset?: () => void;
    onswitchpeer?: (appId: string) => void;
    onrefreshpreview?: () => void;
    onselectplacement?: (placement: PanelPlacement) => void;
    onresetheadlocked?: () => void;
  } = $props();

  // --- Derived ---

  const isHeadLocked = $derived(config.placement === "headLocked");

  // --- Handlers ---

  /**
   * 視界固定時の設定を 1 項目変更して反映する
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
    <h6 class="max no-margin section-heading">
      <i>vrpano</i>
      <span>VR オーバーレイ（SteamVR / OpenVR）</span>
    </h6>

    <div class="row wrap compact-row">
      <span
        class="chip small bold no-margin"
        class:primary={isRunning && isSteamVrConnected}
        class:secondary={isRunning && !isSteamVrConnected}
        class:border={!isRunning}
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
        class="small action-btn"
        class:primary={!isRunning}
        class:error={isRunning}
        disabled={!isAvailable || isBusy}
        onclick={() => ontogglerunning?.()}
      >
        <i>{isRunning ? "stop_circle" : "play_arrow"}</i>
        <span>{isRunning ? "オーバーレイ停止" : "オーバーレイ開始"}</span>
      </button>
    </div>
  </div>

  <p class="small-text muted description-text no-margin">
    {#if isHeadLocked}
      視界の端に車載器のボタンと、停留所・予定時刻・現在時刻を常に表示します。コントローラでボタンを指すと不透明になり、トリガーを引くと次へ進む・前へ戻る・停留所スキップ・プリセット切替を操作できます。
    {:else}
      VR
      内で手首を覗き込み、反対の手のコントローラで指してトリガーを引くだけで、次へ進む・前へ戻る・停留所スキップ・プリセット切替を操作できます。
    {/if}
    初回起動時はオフになっています。上部バーまたはここからオン／オフを切り替えられ、選択は次回起動時にも記憶されます（オンの間も
    SteamVR が未起動なら強制起動せず待機します）。
  </p>

  {#if !isAvailable}
    <div class="section-body">
      <div class="status-panel fill round small-text muted">
        VR オーバーレイはデスクトップアプリ版（SteamVR
        環境）でのみ利用可能です。
      </div>
    </div>
  {:else}
    <div class="section-body overlay-layout">
      <!-- 左カラム: ライブ PNG プレビュー & 競合情報 -->
      <div class="preview-column">
        <div class="preview-frame fill round" class:hud-frame={isHeadLocked}>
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
            <div class="small-text bold">
              同一手で起動中の対応アプリ（タブ切替）
            </div>
            <div class="row wrap peer-chips">
              {#each status.peers as peer (peer.appId)}
                <button
                  type="button"
                  class="chip small no-margin"
                  class:primary={status.activePeerId === peer.appId}
                  class:border={status.activePeerId !== peer.appId}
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
            class="small-text wait-note round small-padding"
            class:muted={isRunning && !isSteamVrConnected}
            class:fill={isRunning && !isSteamVrConnected}
            class:error-container={!(isRunning && !isSteamVrConnected)}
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
                class="preset-btn round"
                class:primary={config.placement === opt.id}
                class:border={config.placement !== opt.id}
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
                  class="small max action-btn"
                  class:primary={config.headLocked.side === opt.id}
                  class:border={config.headLocked.side !== opt.id}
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
                  class="small action-btn"
                  class:primary={config.headLocked.infoPosition === opt.id}
                  class:border={config.headLocked.infoPosition !== opt.id}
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
            <div class="small-text bold">ボタンを押す手（トリガー）</div>
            <div class="row wrap mode-row">
              {#each POINTER_HAND_OPTIONS as opt (opt.id)}
                <button
                  type="button"
                  class="small max action-btn"
                  class:primary={config.headLocked.pointerHand === opt.id}
                  class:border={config.headLocked.pointerHand !== opt.id}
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
            <div class="small-text bold">
              装着位置プリセット（外部アプリ干渉回避）
            </div>
            <div class="preset-grid">
              {#each MOUNT_PRESET_OPTIONS as opt (opt.id)}
                <button
                  type="button"
                  class="preset-btn round"
                  class:primary={config.mountPreset === opt.id}
                  class:border={config.mountPreset !== opt.id}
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
                class="small max action-btn"
                class:primary={config.coexistenceMode === "exclusiveTab"}
                class:border={config.coexistenceMode !== "exclusiveTab"}
                disabled={isBusy}
                onclick={() => onselectcoexistencemode?.("exclusiveTab")}
              >
                <i>tab</i>
                <span>タブ切替（排他）</span>
              </button>
              <button
                type="button"
                class="small max action-btn"
                class:primary={config.coexistenceMode === "stackedOffset"}
                class:border={config.coexistenceMode !== "stackedOffset"}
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
              <div class="small-text muted">
                ON 時は手首を顔へ向けたときだけ表示・操作が有効になります。
              </div>
            </div>
            <label class="switch">
              <input
                id="driver-vr-watch-gesture-toggle"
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
              <div class="small-text muted">
                ON 時は VRCX / XSOverlay
                等を検知した際に左前腕へ自動退避し描画優先度を引き上げます。
              </div>
            </div>
            <label class="switch">
              <input
                id="driver-vr-auto-evade-toggle"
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

        <!-- 詳細微調整アコーディオン -->
        <details class="vr-details fill round">
          <summary class="small-text bold settings-summary">
            サイズ・位置・角度・ランタイム詳細設定
          </summary>

          <form
            class="vr-details-body"
            onsubmit={(e) => {
              e.preventDefault();
              onapplyconfig?.();
            }}
          >
            {#if isHeadLocked}
              <div class="tune-grid">
                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-hud-horizontal-input"
                    type="number"
                    min="0"
                    max="60"
                    step="1"
                    bind:value={config.headLocked.horizontalAngleDeg}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-hud-horizontal-input">
                    正面からの横角度 (度)
                  </label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-hud-vertical-input"
                    type="number"
                    min="-45"
                    max="45"
                    step="1"
                    bind:value={config.headLocked.verticalAngleDeg}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-hud-vertical-input">
                    上下の角度 (度・上が正)
                  </label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-hud-distance-input"
                    type="number"
                    min="0.3"
                    max="3"
                    step="0.05"
                    bind:value={config.headLocked.distanceM}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-hud-distance-input">距離 (m)</label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-hud-ray-input"
                    type="number"
                    min="0.3"
                    max="3"
                    step="0.1"
                    bind:value={config.headLocked.rayMaxDistanceM}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-hud-ray-input">
                    指して操作できる距離 (m)
                  </label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-hud-buttons-width-input"
                    type="number"
                    min="0.05"
                    max="1"
                    step="0.01"
                    bind:value={config.headLocked.buttonsWidthM}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-hud-buttons-width-input">
                    ボタンの横幅 (m)
                  </label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-hud-info-width-input"
                    type="number"
                    min="0.05"
                    max="1"
                    step="0.01"
                    bind:value={config.headLocked.infoWidthM}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-hud-info-width-input">
                    停留所・時刻欄の横幅 (m)
                  </label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-hud-idle-alpha-input"
                    type="number"
                    min="0.1"
                    max="1"
                    step="0.05"
                    bind:value={config.headLocked.idleAlpha}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-hud-idle-alpha-input">
                    ボタンの不透明度（指していない時）
                  </label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-hud-info-alpha-input"
                    type="number"
                    min="0.1"
                    max="1"
                    step="0.05"
                    bind:value={config.headLocked.infoAlpha}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-hud-info-alpha-input">
                    停留所・時刻欄の不透明度
                  </label>
                </div>
              </div>
            {:else}
              <div class="tune-grid">
                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-width-input"
                    type="number"
                    min="0.08"
                    max="0.35"
                    step="0.005"
                    bind:value={config.widthM}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-width-input">パネル横幅 (m)</label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-alpha-input"
                    type="number"
                    min="0.2"
                    max="1.0"
                    step="0.05"
                    bind:value={config.alpha}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-alpha-input">不透明度 (0.2〜1.0)</label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-offset-x-input"
                    type="number"
                    min="-0.3"
                    max="0.3"
                    step="0.01"
                    bind:value={config.customOffset.xM}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-offset-x-input">位置 X (m)</label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-offset-y-input"
                    type="number"
                    min="-0.3"
                    max="0.3"
                    step="0.01"
                    bind:value={config.customOffset.yM}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-offset-y-input">位置 Y (m)</label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-offset-z-input"
                    type="number"
                    min="-0.3"
                    max="0.3"
                    step="0.01"
                    bind:value={config.customOffset.zM}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-offset-z-input">位置 Z (m)</label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-pitch-input"
                    type="number"
                    min="-180"
                    max="180"
                    step="5"
                    bind:value={config.customOffset.pitchDeg}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-pitch-input">傾き Pitch (度)</label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-yaw-input"
                    type="number"
                    min="-180"
                    max="180"
                    step="5"
                    bind:value={config.customOffset.yawDeg}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-yaw-input">向き Yaw (度)</label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-roll-input"
                    type="number"
                    min="-180"
                    max="180"
                    step="5"
                    bind:value={config.customOffset.rollDeg}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-roll-input">回転 Roll (度)</label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-ray-max-distance-input"
                    type="number"
                    min="0.05"
                    max="3"
                    step="0.05"
                    bind:value={config.touch.rayMaxDistanceM}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-ray-max-distance-input">
                    指して操作できる距離 (m)
                  </label>
                </div>

                <div class="field label border small no-margin">
                  <input
                    id="driver-vr-evade-boost-input"
                    type="number"
                    min="0"
                    max="10000"
                    step="10"
                    bind:value={config.evadeSortOrderBoost}
                    disabled={isBusy}
                    onchange={() => onapplyconfig?.()}
                  />
                  <label for="driver-vr-evade-boost-input">
                    自動退避時 優先度ブースト
                  </label>
                </div>
              </div>
            {/if}

            <div class="row gesture-row surface-container round small-padding">
              <div class="max gesture-meta">
                <div class="small-text bold">実機デバッグ診断モード</div>
                <div class="small-text muted">
                  ON 時は OpenVR
                  接続・ジェスチャー・操作判定の診断サマリーを記録します。
                </div>
              </div>
              <label class="switch">
                <input
                  id="driver-vr-diagnostics-toggle"
                  type="checkbox"
                  aria-label="実機デバッグ診断モードのON/OFF"
                  checked={config.diagnosticsEnabled}
                  disabled={isBusy}
                  onchange={(e) =>
                    ontogglediagnostics?.(e.currentTarget.checked)}
                />
                <span></span>
              </label>
            </div>

            <div class="field label border small no-margin">
              <input
                id="driver-vr-diagnostics-log-path-input"
                type="text"
                bind:value={diagnosticsLogPathInput}
                disabled={isBusy}
                onchange={() => onapplyconfig?.()}
              />
              <label for="driver-vr-diagnostics-log-path-input">
                診断ログ出力先ファイルパス（空欄時はファイル出力なし）
              </label>
            </div>

            <div class="field label border small no-margin">
              <input
                id="driver-vr-dll-path-input"
                type="text"
                bind:value={openvrDllPathInput}
                disabled={isBusy}
                onchange={() => onapplyconfig?.()}
              />
              <label for="driver-vr-dll-path-input">
                OpenVR ライブラリパス（openvr_api.dll /
                libopenvr_api.so、空欄時は自動検出）
              </label>
            </div>

            <div class="row wrap compact-row">
              <button
                type="submit"
                class="primary small action-btn"
                disabled={isBusy}
              >
                <i>check</i>
                <span>詳細設定を反映</span>
              </button>
              <button
                type="button"
                class="border small action-btn"
                disabled={isBusy}
                onclick={() =>
                  isHeadLocked ? onresetheadlocked?.() : onresetoffset?.()}
              >
                <i>restart_alt</i>
                <span>
                  {isHeadLocked
                    ? "位置・大きさを既定値に戻す"
                    : "位置微調整をリセット"}
                </span>
              </button>
            </div>
          </form>
        </details>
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
    background-color: rgba(180, 83, 9, 0.22);
    border: 1px solid rgba(251, 191, 36, 0.45);
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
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

  .description-text {
    line-height: 1.55;
    margin-top: 0.85rem;
  }

  .diag-box {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .diag-summary {
    font-size: 0.72rem;
    line-height: 1.4;
    max-block-size: 8rem;
    overflow: auto;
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
    gap: 1rem;
    grid-template-columns: 14.5rem minmax(0, 1fr);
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
    align-items: flex-start;
    block-size: auto;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    margin: 0;
    min-block-size: 3.1rem;
    padding: 0.45rem 0.65rem;
    text-align: left;
  }

  .preset-grid {
    display: grid;
    gap: 0.5rem;
    grid-template-columns: repeat(2, minmax(0, 1fr));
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
    align-items: center;
    aspect-ratio: 4 / 5;
    display: flex;
    justify-content: center;
    overflow: hidden;
    padding: 0.35rem;
  }

  .hud-frame {
    aspect-ratio: auto;
    min-block-size: 12rem;
  }

  .option-grid {
    display: grid;
    gap: 0.5rem;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .preview-image {
    block-size: 100%;
    inline-size: 100%;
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
    align-items: center;
    display: inline-flex;
    gap: 0.5rem;
    min-width: 0;
  }

  .settings-summary {
    cursor: pointer;
    padding: 0.85rem 1.1rem;
    user-select: none;
  }

  .status-panel {
    line-height: 1.5;
    padding: 0.95rem 1.15rem;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tune-grid {
    display: grid;
    gap: 0.6rem;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .vr-details {
    overflow: hidden;
  }

  .vr-details-body {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
    padding: 0.2rem 1.1rem 1.1rem;
  }

  .wait-note {
    word-break: break-word;
  }

  @media (max-width: 760px) {
    .overlay-layout {
      grid-template-columns: minmax(0, 1fr);
    }

    .preview-frame {
      margin: 0 auto;
      max-inline-size: 15rem;
    }
  }
</style>
