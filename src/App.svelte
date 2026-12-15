<script lang="ts">
  // --- Imports ---

  import { openUrl } from "@tauri-apps/plugin-opener";
  import { onMount, type Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import BarHeader from "./components/BarHeader.svelte";
  import BarTitle from "./components/BarTitle.svelte";
  import FieldDropdown from "./components/FieldDropdown.svelte";
  import FieldFileButton from "./components/FieldFileButton.svelte";
  import { ArchiveService } from "./core/archive";
  import { IS_TAURI, LcdSyncService } from "./core/lcdSync";
  import { UpdaterService } from "./core/updater";
  import {
    DriverState,
    type DriverViewMode,
  } from "./states/driverState.svelte";
  import { SettingsState } from "./states/settingsState.svelte";
  import { VrOverlayState } from "./states/vrOverlayState.svelte";
  import { WindowState } from "./states/windowState.svelte";
  import Editor from "./views/Editor.svelte";
  import Info from "./views/Info.svelte";
  import Settings from "./views/Settings.svelte";
  import Starf from "./views/Starf.svelte";

  // --- Constants & State ---

  /** 3カラム常時表示のブレークポイント判定 */
  const isWide = new MediaQuery("(min-width: 1441px)");

  /** ボーダーレスウィンドウ操作・テーマ・タイトルバーメニュー状態 */
  const win = new WindowState();

  /** アプリケーション状態 */
  const driver = new DriverState();

  /** 設定画面状態（外観・テーマ・配信） */
  const settings = new SettingsState();

  /** VR オーバーレイ状態 */
  const vrOverlay = new VrOverlayState({
    onNotice: (message) => driver.showNotice(message),
    onAction: (action) => {
      switch (action) {
        case "step_next":
          driver.advanceStep();
          break;
        case "step_prev":
          driver.retreatStep();
          break;
        case "skip_stop":
          driver.skipToNextStop();
          break;
        case "cycle_preset":
          driver.cyclePreset();
          break;
      }
    },
  });

  /** 上部ナビゲーションタブの定義 */
  const viewTabs: { value: DriverViewMode; label: string; icon: string }[] = [
    { value: "driver", label: "車載器", icon: "directions_bus" },
    { value: "editor", label: "エディタ", icon: "edit_road" },
    { value: "settings", label: "設定", icon: "settings" },
    { value: "info", label: "情報", icon: "info" },
  ];

  // --- Editor Pane State ---

  let editorLeftPane = $state<Snippet | null>(null);
  let editorRightPane = $state<Snippet | null>(null);
  let editorLeftOpen = $state(false);
  let editorRightOpen = $state(false);

  // --- Effects & Lifecycle ---

  $effect(() => {
    const images = driver.imageBlobs;
    const audios = driver.audioBlobs;
    void LcdSyncService.enqueueAssets(images, audios);
  });

  $effect(() => {
    driver.clampOperationState();
  });

  $effect(() => {
    const keepLcdActive =
      driver.currentView === "driver" || driver.streamStatus.isStreaming;
    if (!keepLcdActive) return;
    // 運行準備中（currentActionIdx === -1）の裏でスライドが進まないよう抑止する
    if (driver.hasPresetActions && driver.currentActionIdx < 0) return;

    driver.clampLcdSlideIndex();
    const group = driver.preset.lcdGroups[driver.activeLcdGroupNo];
    if (!group || group.slides.length <= 1) return;

    const slide = group.slides[driver.activeLcdSlideIdx];
    const durationMs = Math.max(1, slide?.durationSec ?? 5) * 1000;

    const timer = setTimeout(() => {
      const nextIdx = driver.activeLcdSlideIdx + 1;
      if (nextIdx < group.slides.length) {
        driver.activeLcdSlideIdx = nextIdx;
      } else if (group.loop) {
        driver.activeLcdSlideIdx = 0;
      }
    }, durationMs);

    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (driver.currentView !== "driver" && !driver.streamStatus.isStreaming) {
      return;
    }
    driver.syncLcdState();
  });

  $effect(() => {
    ArchiveService.syncUnsavedState(driver.hasAnyDirtyPreset);
  });

  $effect(() => {
    vrOverlay.syncPanel(driver.vrPanelState);
  });

  $effect(() => {
    const nextColor =
      settings.usePresetCustomColor && driver.activeItem
        ? driver.preset.meta.customColor || settings.defaultThemeColor
        : settings.defaultThemeColor;
    win.setThemeColor(nextColor);
  });

  onMount(() => {
    const cleanupWin = win.mount();
    const cleanupDriver = driver.mount();
    const cleanupVrOverlay = vrOverlay.mount();
    return () => {
      cleanupWin();
      cleanupDriver();
      cleanupVrOverlay();
    };
  });

  // --- Menu Action Helpers ---

  async function openExternalUrl(url: string): Promise<void> {
    if (!url) return;
    try {
      await openUrl(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  async function handleCheckUpdatesFromMenu(): Promise<void> {
    await driver.handleViewChange("info");
    if (driver.currentView !== "info") return;
    try {
      const summary = await UpdaterService.checkAllUpdates(
        UpdaterService.getChannel(),
        true,
      );
      driver.availableUpdate = summary.sameMajor;
      driver.availableMajorUpdate = summary.majorUpgrade;
      if (summary.sameMajor) {
        driver.showNotice(
          `新しいバージョン v${summary.sameMajor.version} が利用可能です`,
        );
      } else if (summary.majorUpgrade) {
        driver.showNotice(
          `大型アップデート v${summary.majorUpgrade.version} が公開されています（情報画面から内容を確認して適用できます）`,
        );
      } else {
        const notice = UpdaterService.getLastCheckNotice();
        driver.showNotice(notice || "現在お使いのバージョンは最新です");
      }
    } catch (err) {
      driver.showNotice(
        `アップデートの確認に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
</script>

<!-- ヘッダーおよび左右カラムから完全独立した全幅固定カスタムタイトルバー -->
<BarTitle
  title={__APP_TITLE__}
  version={__APP_VERSION__}
  currentView={driver.currentView}
  hasActivePreset={driver.activeItem !== null}
  activeFileName={driver.activeItem?.fileName ?? ""}
  isDirty={driver.isDirty}
  hasAnyDirty={driver.hasAnyDirtyPreset}
  isMaximized={win.isMaximized}
  colorMode={win.colorMode}
  hasAvailableUpdate={driver.availableUpdate !== null}
  availableVersion={driver.availableUpdate?.version ?? null}
  windowAdapter={win.windowAdapter}
  ontogglemaximize={() => win.toggleMaximize()}
  onclose={() => win.close()}
  oncreatenew={() => void driver.handleCreateNewPreset()}
  onopenfiles={() => void driver.handleOpenNativeFiles(false)}
  onsave={() => void driver.handleSaveActivePreset(false)}
  onsaveas={() => void driver.handleSaveActivePreset(true)}
  onchangeview={(v) => driver.handleViewChange(v)}
  ontogglecolormode={() => win.toggleColorMode()}
  onreload={() => void driver.handleReloadApp()}
  oncheckupdates={() => void handleCheckUpdatesFromMenu()}
  onopenrepository={() => void openExternalUrl(__APP_REPOSITORY_URL__)}
  onopenissues={() =>
    void openExternalUrl(
      `${__APP_REPOSITORY_URL__.replace(/\/+$/, "")}/issues`,
    )}
/>

{#if driver.currentView === "editor" && driver.activeItem}
  {#if isWide.current}
    <nav
      class="left drawer top-align left-align scroll editor-pane padding surface-container"
    >
      <div class="pane-inner">{@render editorLeftPane?.()}</div>
    </nav>
    <nav
      class="right drawer top-align left-align scroll editor-pane padding surface-container"
    >
      <div class="pane-inner">{@render editorRightPane?.()}</div>
    </nav>
  {:else}
    <div
      class="overlay"
      class:active={editorLeftOpen || editorRightOpen}
      role="presentation"
      onclick={() => {
        editorLeftOpen = false;
        editorRightOpen = false;
      }}
    ></div>
    <dialog
      class="left scroll editor-pane surface-container"
      class:active={editorLeftOpen}
    >
      {@render editorLeftPane?.()}
    </dialog>
    <dialog
      class="right scroll editor-pane surface-container"
      class:active={editorRightOpen}
    >
      {@render editorRightPane?.()}
    </dialog>
  {/if}
{/if}

<!-- 共通ツールバーヘッダー（タイトルバーとは分離） -->
<BarHeader title="Machirun Driver">
  <div class="toolbar-nav-group" role="tablist" aria-label="表示画面切替">
    {#each viewTabs as tab (tab.value)}
      <button
        type="button"
        role="tab"
        aria-selected={driver.currentView === tab.value}
        aria-label={tab.label}
        class={driver.currentView === tab.value
          ? "primary small toolbar-btn"
          : "border small toolbar-btn"}
        onclick={() => void driver.handleViewChange(tab.value)}
        title={tab.label}
      >
        <i>{tab.icon}</i>
        <span class="toolbar-tab-label">{tab.label}</span>
      </button>
    {/each}
  </div>

  <div class="toolbar-right-group">
    {#if driver.availableUpdate}
      <button
        type="button"
        class="primary small toolbar-btn"
        disabled={driver.isUpdating}
        onclick={() => driver.handleApplyUpdate()}
        title={`最新バージョン v${driver.availableUpdate.version} が利用可能です`}
      >
        <i>system_update_alt</i>
        <span>
          {driver.isUpdating
            ? `更新中 (${driver.updateProgress}%)`
            : `v${driver.availableUpdate.version} に更新`}
        </span>
      </button>
    {/if}
    {#if driver.loadedPresets.length >= 2}
      <div class="toolbar-dropdown">
        <FieldDropdown
          value={driver.activePresetId}
          ariaLabel="プリセット"
          options={driver.presetOptions}
          onchange={(id) => driver.handlePresetChange(id)}
        />
      </div>
    {/if}
    {#if !IS_TAURI}
      {#if driver.hasAnyDirtyPreset}
        <span
          class="chip tiny dirty-header-chip"
          title="未保存の変更があります"
        >
          ● 未保存
        </span>
      {/if}
      {#if driver.activeItem && driver.currentView === "editor"}
        <button
          type="button"
          class="border small toolbar-btn"
          aria-label=".mchrn としてダウンロード保存"
          onclick={() => driver.handleSaveActivePreset(false)}
          title=".mchrn としてダウンロード保存"
        >
          <i>save</i>
          <span class="toolbar-btn-label">保存</span>
        </button>
      {/if}
    {/if}
    <div class="toolbar-action-group">
      <button
        type="button"
        class={driver.streamStatus.isStreaming
          ? "error small toolbar-btn"
          : "primary small toolbar-btn"}
        aria-label={driver.streamStatus.isStreaming ? "配信停止" : "配信開始"}
        disabled={driver.isTogglingStream ||
          !driver.streamStatus.ffmpegAvailable}
        onclick={() => driver.handleToggleStream()}
        title={!IS_TAURI
          ? "デスクトップ版専用"
          : driver.streamStatus.ffmpegAvailable
            ? driver.streamStatus.isStreaming
              ? "直接配信を停止"
              : "直接配信を開始"
            : "FFmpeg が見つかりません"}
      >
        <i>{driver.streamStatus.isStreaming ? "stop_circle" : "sensors"}</i>
        <span class="toolbar-btn-label"
          >{driver.streamStatus.isStreaming ? "配信停止" : "配信開始"}</span
        >
      </button>
      <button
        type="button"
        class="border circle small toolbar-icon-btn"
        aria-label="視聴URLをコピー"
        onclick={() => driver.handleCopyWatchUrl()}
        title="視聴URLをコピー"
      >
        <i>link</i>
      </button>
      <button
        type="button"
        class={`${vrOverlay.headerBadge.buttonClass} toolbar-btn`}
        aria-label={vrOverlay.headerBadge.tooltip}
        aria-pressed={vrOverlay.isRunning}
        disabled={!vrOverlay.isAvailable || vrOverlay.isBusy}
        onclick={() => void vrOverlay.handleToggleRunning()}
        title={!vrOverlay.isAvailable
          ? "デスクトップ版専用"
          : vrOverlay.headerBadge.tooltip}
      >
        <i>{vrOverlay.headerBadge.icon}</i>
        <span class="toolbar-btn-label">VR表示</span>
      </button>
      <button
        type="button"
        class={`${driver.globalKeysHeaderBadge.buttonClass} toolbar-btn`}
        aria-label={driver.globalKeysHeaderBadge.tooltip}
        aria-pressed={IS_TAURI ? driver.globalKeysEnabled : undefined}
        onclick={() => driver.toggleGlobalKeys()}
        title={driver.globalKeysHeaderBadge.tooltip}
      >
        <i>{driver.globalKeysHeaderBadge.icon}</i>
        <span class="toolbar-btn-label">キー監視</span>
      </button>
      <button
        type="button"
        class={`${driver.micInjectHeaderBadge.buttonClass} circle toolbar-icon-btn`}
        aria-label={driver.micInjectHeaderBadge.tooltip}
        aria-pressed={driver.micInjectStatus.isActive}
        disabled={driver.isTogglingMicInject}
        onclick={() => void driver.handleToggleMicInject()}
        title={driver.micInjectHeaderBadge.tooltip}
      >
        <i>{driver.micInjectHeaderBadge.icon}</i>
      </button>
      <button
        type="button"
        class={driver.isMuted
          ? "border circle small toolbar-icon-btn"
          : "primary circle small toolbar-icon-btn"}
        aria-label={driver.isMuted ? "消音中" : "モニター音 ON"}
        aria-pressed={!driver.isMuted}
        onclick={() => driver.toggleMute()}
        title={driver.isMuted ? "消音中" : "モニター音 ON"}
      >
        <i>{driver.isMuted ? "volume_off" : "volume_up"}</i>
      </button>
    </div>
  </div>
</BarHeader>

<main
  class={driver.currentView === "driver"
    ? "driver-main driver-view-main"
    : "responsive driver-main"}
>
  {#if driver.currentView === "driver"}
    <div class="driver-dialog-stage">
      <dialog open class="active driver-console-dialog" aria-label="車載器">
        <Starf
          isLoading={driver.isLoadingPresets}
          isTauri={IS_TAURI}
          hasLoadedPresets={driver.loadedPresets.length > 0}
          hasTimetable={driver.rawTrips.length > 0}
          presetName={driver.activeItem
            ? driver.preset.meta.name || driver.activeItem.fileName
            : ""}
          routeName={driver.preset.meta.routeName ?? ""}
          routeColor={driver.preset.meta.routeColor ?? ""}
          tripOptions={driver.tripOptions}
          selectedTripIdx={driver.selectedTripIdx}
          currentTrip={driver.currentTrip}
          currentStop={driver.currentStop}
          currentStopIdx={driver.currentStopIdx}
          currentActionIdx={driver.currentActionIdx}
          actions={driver.effectiveActions}
          now={driver.now}
          canSkipNextStop={driver.canSkipNextStop}
          nextSkipStopName={driver.nextSkipStopName}
          onselecttrip={(idx) => {
            driver.selectedTripIdx = idx;
            driver.applyStepAt(-1, false);
          }}
          onadvance={() => driver.advanceStep()}
          onretreat={() => driver.retreatStep()}
          onskipstop={() => driver.skipToNextStop()}
          onopennativefiles={() => driver.handleOpenNativeFiles(false)}
          onopenbrowserfiles={(files) =>
            driver.handleOpenBrowserFiles(files, false)}
        />
      </dialog>
    </div>
  {:else if driver.currentView === "editor"}
    {#if driver.isLoadingPresets}
      <article class="border round large-padding center-align">
        <progress class="circle large"></progress>
        <h6 class="top-margin">プリセットファイルを読み込み中...</h6>
      </article>
    {:else if driver.activeItem}
      {#key driver.activeItem.id}
        <Editor
          bind:leftPane={editorLeftPane}
          bind:rightPane={editorRightPane}
          bind:leftOpen={editorLeftOpen}
          bind:rightOpen={editorRightOpen}
          bind:preset={driver.activeItem.preset}
          bind:timetableCsv={driver.activeItem.timetableCsv}
          bind:imageBlobs={driver.activeItem.imageBlobs}
          bind:imageUrls={driver.activeItem.imageUrls}
          bind:audioBlobs={driver.activeItem.audioBlobs}
          bind:audioUrls={driver.activeItem.audioUrls}
          isWide={isWide.current}
          isMuted={driver.isMuted}
          onnotice={(msg) => driver.showNotice(msg)}
        />
      {/key}
    {:else}
      <article class="border round large-padding center-align">
        <p>プリセットが読み込まれていません。</p>
        <nav class="center-align">
          {#if IS_TAURI}
            <button
              type="button"
              class="border"
              onclick={() => driver.handleOpenNativeFiles(false)}
            >
              <i>folder_open</i>
              <span>ファイルを開く</span>
            </button>
          {:else}
            <FieldFileButton
              label="ファイルを開く"
              icon="upload_file"
              accept=".mchrn,.zip"
              multiple={true}
              variant="border"
              onselect={(files) => driver.handleOpenBrowserFiles(files, false)}
            />
          {/if}
          <button
            type="button"
            class="primary"
            onclick={() => driver.handleCreateNewPreset()}
          >
            <i>add</i>
            <span>新規作成</span>
          </button>
        </nav>
      </article>
    {/if}
  {:else if driver.currentView === "settings"}
    <Settings
      settingsState={settings}
      colorMode={win.colorMode}
      globalKeysEnabled={driver.globalKeysEnabled}
      bind:streamSettings={driver.streamSettings}
      streamStatus={driver.streamStatus}
      isTogglingStream={driver.isTogglingStream}
      bind:micInjectSettings={driver.micInjectSettings}
      micInjectStatus={driver.micInjectStatus}
      micInjectTargets={driver.micInjectTargets}
      isTogglingMicInject={driver.isTogglingMicInject}
      isRefreshingMicInject={driver.isRefreshingMicInject}
      bind:vrOverlayConfig={vrOverlay.config}
      bind:vrOpenvrDllPathInput={vrOverlay.openvrDllPathInput}
      bind:vrDiagnosticsLogPathInput={vrOverlay.diagnosticsLogPathInput}
      vrOverlayStatus={vrOverlay.status}
      vrPreviewDataUrl={vrOverlay.previewDataUrl}
      isVrOverlayAvailable={vrOverlay.isAvailable}
      isVrOverlayBusy={vrOverlay.isBusy}
      isVrRenderingPreview={vrOverlay.isRenderingPreview}
      isVrOverlayRunning={vrOverlay.isRunning}
      isSteamVrConnected={vrOverlay.isSteamVrConnected}
      vrStatusBadgeLabel={vrOverlay.statusBadgeLabel}
      hasVrExternalConflicts={vrOverlay.hasExternalConflicts}
      onsetcolormode={(mode) => win.setColorMode(mode)}
      onsetglobalkeysenabled={(enabled) => driver.setGlobalKeysEnabled(enabled)}
      ontogglestream={() => driver.handleToggleStream()}
      onsavestreamsettings={() => driver.handleSaveStreamSettings()}
      ontogglemicinject={() => void driver.handleToggleMicInject()}
      onrefreshmicinject={() => void driver.refreshMicInjectInfo()}
      onsavemicinjectsettings={(reconnect) =>
        void driver.handleSaveMicInjectSettings(reconnect)}
      onupdatemicinjectvolumes={() => driver.handleUpdateMicInjectVolumes()}
      onplaymicinjecttesttone={() => void driver.handlePlayMicInjectTestTone()}
      ontogglevroverlay={() => void vrOverlay.handleToggleRunning()}
      onselectvrmountpreset={(preset) =>
        void vrOverlay.handleSelectMountPreset(preset)}
      onselectvrcoexistencemode={(mode) =>
        void vrOverlay.handleSelectCoexistenceMode(mode)}
      ontogglevrwatchgesture={(enabled) =>
        void vrOverlay.handleToggleWatchGesture(enabled)}
      ontogglevrautoevade={(enabled) =>
        void vrOverlay.handleToggleAutoEvadeExternal(enabled)}
      ontogglevrdiagnostics={(enabled) =>
        void vrOverlay.handleToggleDiagnostics(enabled)}
      onapplyvroverlayconfig={() => void vrOverlay.handleApplyConfig()}
      onresetvroffset={() => void vrOverlay.handleResetOffset()}
      onselectvrplacement={(placement) =>
        void vrOverlay.handleSelectPlacement(placement)}
      onresetvrheadlocked={() => void vrOverlay.handleResetHeadLocked()}
      onswitchvrpeer={(appId) => void vrOverlay.handleSwitchPeer(appId)}
      onrefreshvrpreview={() => void vrOverlay.handleRefreshPreview()}
      onnotice={(msg) => driver.showNotice(msg)}
    />
  {:else if driver.currentView === "info"}
    <Info
      bind:availableUpdate={driver.availableUpdate}
      bind:availableMajorUpdate={driver.availableMajorUpdate}
      onupdate={() => driver.handleApplyUpdate()}
      onmajorupdate={() => driver.handleApplyMajorUpdate()}
      isUpdating={driver.isUpdating}
      updateProgress={driver.updateProgress}
      updateProgressEvent={driver.updateProgressEvent}
    />
  {/if}

  {#if driver.missingFilesNotice}
    <div class="snackbar active">
      <i>info</i>
      <div class="max">{driver.missingFilesNotice}</div>
    </div>
  {/if}
</main>

<style>
  .dirty-header-chip {
    background-color: rgba(245, 158, 11, 0.2);
    border: 1px solid rgba(245, 158, 11, 0.55);
    flex-shrink: 0;
    margin: 0;
  }

  .driver-main {
    padding-top: calc(var(--machirun-titlebar-height, 2.25rem) + 4.75rem);
  }

  .driver-dialog-stage {
    align-items: center;
    background-color: color-mix(in srgb, var(--scrim, #000) 42%, transparent);
    backdrop-filter: blur(4px);
    box-sizing: border-box;
    display: flex;
    inset-block-end: 0;
    inset-block-start: calc(var(--machirun-titlebar-height, 2.25rem) + 4.85rem);
    inset-inline: 0;
    justify-content: center;
    padding: clamp(0.65rem, 1.8vmin, 1.5rem);
    position: fixed;
    z-index: 40;
  }

  .driver-console-dialog {
    background-color: var(--surface-container-high, var(--surface));
    border: 1px solid var(--outline-variant, rgba(128, 128, 128, 0.3));
    border-radius: 1.25rem;
    box-shadow: var(--elevate3, 0 18px 42px rgba(0, 0, 0, 0.42));
    box-sizing: border-box;
    color: var(--on-surface);
    display: flex;
    flex-direction: column;
    inline-size: min(94vw, 88rem);
    inset: auto;
    margin: 0;
    max-block-size: 100%;
    max-inline-size: 100%;
    min-block-size: min(72vh, 42rem);
    overflow: auto;
    padding: 0;
    position: relative;
    transform: none;
    z-index: auto;
  }

  .driver-view-main {
    min-block-size: 100vh;
    padding: 0;
  }

  .editor-pane {
    block-size: calc(100vh - var(--machirun-titlebar-height, 2.25rem));
    inline-size: 20rem;
    inset-block-start: var(--machirun-titlebar-height, 2.25rem);
  }

  .pane-inner {
    inline-size: 100%;
  }

  .toolbar-action-group,
  .toolbar-nav-group {
    align-items: center;
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .toolbar-action-group {
    justify-content: flex-end;
  }

  .toolbar-btn {
    margin: 0;
    padding-inline: 0.65rem;
    white-space: nowrap;
  }

  .toolbar-dropdown {
    max-inline-size: 13.5rem;
    min-width: 0;
  }

  .toolbar-icon-btn {
    flex-shrink: 0;
    margin: 0;
  }

  .toolbar-right-group {
    align-items: center;
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    gap: 0.4rem;
    justify-content: flex-end;
    margin-inline-start: auto;
    min-width: 0;
  }

  @media (max-width: 900px) {
    .toolbar-btn {
      padding-inline: 0.5rem;
    }

    .toolbar-btn-label {
      display: none;
    }
  }

  @media (max-width: 960px) {
    .driver-main {
      padding-top: calc(var(--machirun-titlebar-height, 2.25rem) + 7.25rem);
    }

    .driver-dialog-stage {
      inset-block-start: calc(
        var(--machirun-titlebar-height, 2.25rem) + 7.25rem
      );
    }
  }

  @media (max-width: 780px) {
    .driver-console-dialog {
      inline-size: 100%;
      min-block-size: auto;
    }

    .toolbar-dropdown {
      max-inline-size: 11.5rem;
    }

    .toolbar-tab-label {
      display: none;
    }
  }
</style>
