<script lang="ts">
  // --- Imports ---

  import { openUrl } from "@tauri-apps/plugin-opener";
  import { onMount } from "svelte";
  import BarHeader from "./components/BarHeader.svelte";
  import BarTitle from "./components/BarTitle.svelte";
  import FieldDropdown from "./components/FieldDropdown.svelte";
  import FieldFileButton from "./components/FieldFileButton.svelte";
  import {
    closeTopmostSubPanel,
    resolveGlobalUiShortcutAction,
  } from "./core/driverFiles.ts";
  import { ArchiveService } from "./core/archive.ts";
  import { LcdSyncService } from "./core/lcdSync.ts";
  import { IS_TAURI } from "./core/platform.ts";
  import {
    buildRouteMapPreview,
    buildRoutePlanFromGuideGeometry,
  } from "./core/routeMapPreview.ts";
  import {
    checkAllUpdates,
    getLastUpdateCheckNotice,
    getUpdateChannel,
  } from "./core/updater.ts";
  import { DriverState } from "./states/driverState.svelte";
  import type { DriverViewMode } from "./states/driverState.svelte";
  import { InfoState } from "./states/infoState.svelte.ts";
  import { SettingsState } from "./states/settingsState.svelte";
  import { VrOverlayState } from "./states/vrOverlayState.svelte";
  import { WindowState } from "./states/windowState.svelte";
  import Editor from "./views/Editor.svelte";
  import Settings from "./views/Settings.svelte";
  import Starf from "./views/Starf.svelte";

  // --- Constants & State ---

  /** ボーダーレスウィンドウ操作・テーマ・タイトルバーメニュー状態 */
  const win = new WindowState();

  /** アプリケーション状態 */
  const driver = new DriverState();

  /** 設定画面状態（外観・テーマ・配信） */
  const settings = new SettingsState();

  /** ソフトウェア情報・更新確認状態（ダイアログ・メニュー共有） */
  const infoState = new InfoState();

  /** 共通設定ダイアログの開閉状態と選択中カテゴリ */
  let settingsOpen = $state(false);
  let settingsCategoryId = $state("appearance");

  /** VR オーバーレイ状態 */
  const vrOverlay = new VrOverlayState({
    onNotice: (message) => driver.showNotice(message),
    onAction: (action) => {
      switch (action) {
        case "door_open":
          driver.triggerDoorOpen();
          break;
        case "door_close":
          driver.triggerDoorClose();
          break;
        case "step_next":
          driver.triggerPrimaryNext();
          break;
        case "step_prev":
          driver.retreatToPreviousStop();
          break;
        case "skip_stop":
          driver.triggerPrimaryNext();
          break;
        case "cycle_preset":
          driver.cyclePreset();
          break;
      }
    },
  });

  /** 上部ナビゲーションタブの定義（設定・情報は SettingsDialog へ統合） */
  const viewTabs: { value: DriverViewMode; label: string; icon: string }[] = [
    { value: "driver", label: "車載器", icon: "directions_bus" },
    { value: "editor", label: "エディタ", icon: "edit_road" },
  ];

  /** 運転画面の簡易ルートマッププレビュー（現在地・次停留所ハイライト付き、1 Hz 時計更新から分離） */
  const routeMapPreview = $derived(
    driver.activeItem
      ? buildRouteMapPreview(driver.preset, driver.selectedDirection, {
          currentPosition: driver.currentPose,
          targetStopIdx: driver.routeGuideSnapshot.targetStopIndex,
          tripStops: driver.currentTrip?.stops,
          activeRoute: driver.routeGuideSnapshot.activeRoute,
          coordinateTransform:
            driver.routeGuideSnapshot.cloudMapBundle?.coordinateTransform,
          nextGuidanceText: driver.routeGuideSnapshot.nextGuidanceText,
        })
      : null,
  );

  // --- Effects & Lifecycle ---

  $effect(() => {
    void LcdSyncService.registerAudioBlobs(driver.audioBlobs);
  });

  $effect(() => {
    driver.syncImageCache();
  });

  $effect(() => {
    driver.clampOperationState();
  });

  // スライド自動切替タイマー（バックグラウンド動作保証のため setTimeout 駆動）
  $effect(() => {
    const keepLcdActive =
      driver.currentView === "driver" || driver.streamStatus.isStreaming;
    if (!keepLcdActive) return;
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

  // イベント駆動 LCD フレーム同期（RTMP 配信中かつ描画状態キー変化時のみ Raw IPC 送出）
  $effect(() => {
    if (!driver.streamStatus.isStreaming) return;
    void driver.syncLcdFrame(false);
  });

  $effect(() => {
    ArchiveService.syncUnsavedState(driver.hasAnyDirtyPreset);
  });

  $effect(() => {
    driver.syncRouteGuide();
  });

  $effect(() => {
    const fallbackRoutePlan =
      !driver.routeGuideSnapshot.activeRoute && routeMapPreview?.activeGuide
        ? buildRoutePlanFromGuideGeometry(routeMapPreview.activeGuide)
        : null;
    vrOverlay.syncPanel(driver.vrPanelState, {
      routeGuide: driver.routeGuideSnapshot,
      fallbackRoutePlan,
      position: driver.currentPose,
      previewVisible: settingsOpen && settingsCategoryId === "vr",
    });
  });

  $effect(() => {
    const nextColor =
      settings.usePresetCustomColor && driver.activeItem
        ? driver.preset.meta.customColor || settings.defaultThemeColor
        : settings.defaultThemeColor;
    win.setThemeColor(nextColor);
  });

  onMount(() => {
    driver.setTelemetrySampleSink((snapshot) => {
      settings.recordTelemetrySample(snapshot);
    });
    driver.setTelemetryBoundsSink((bounds) => {
      settings.setTelemetryValidBounds(bounds);
    });
    const handleGlobalUiKeyDown = (e: KeyboardEvent): void => {
      const action = resolveGlobalUiShortcutAction(e);
      if (action === "toggle-settings") {
        e.preventDefault();
        settingsOpen = !settingsOpen;
      } else if (action === "close-overlay") {
        if (settingsOpen) {
          e.preventDefault();
          settingsOpen = false;
        } else if (closeTopmostSubPanel()) {
          e.preventDefault();
        }
      }
    };
    window.addEventListener("keydown", handleGlobalUiKeyDown);
    const cleanupWin = win.mount();
    const cleanupDriver = driver.mount();
    const cleanupVrOverlay = vrOverlay.mount();
    const cleanupTelemetry = settings.mountTelemetry();
    return () => {
      window.removeEventListener("keydown", handleGlobalUiKeyDown);
      driver.setTelemetrySampleSink(null);
      driver.setTelemetryBoundsSink(null);
      cleanupWin();
      cleanupDriver();
      cleanupVrOverlay();
      cleanupTelemetry();
    };
  });

  // --- Menu & Dialog Action Helpers ---

  function openSettings(categoryId: string = "appearance"): void {
    settingsCategoryId = categoryId;
    settingsOpen = true;
  }

  async function openExternalUrl(url: string): Promise<void> {
    if (!url) return;
    try {
      await openUrl(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  async function handleCheckUpdatesFromMenu(): Promise<void> {
    openSettings("about");
    try {
      const outcome = await checkAllUpdates(getUpdateChannel(), true);
      if (outcome.stale) return;
      const { summary } = outcome;
      driver.availableUpdate = summary.sameMajor;
      driver.availableMajorUpdate = summary.majorUpgrade;
      if (summary.sameMajor) {
        driver.showNotice(
          `新しいバージョン v${summary.sameMajor.version} が利用可能です`,
        );
      } else if (summary.majorUpgrade) {
        driver.showNotice(
          `大型アップデート v${summary.majorUpgrade.version} が公開されています（ソフトウェア情報から確認して適用できます）`,
        );
      } else {
        const notice = outcome.notice || getLastUpdateCheckNotice();
        driver.showNotice(notice || "現在お使いのバージョンは最新です");
      }
    } catch (err) {
      driver.showNotice(
        `アップデートの確認に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
</script>

<!-- タイトルバー外の独立スクロールを実現するフル高アプリシェル -->
<div class="ank-app-shell">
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
    onchangeview={(v) => void driver.handleViewChange(v)}
    onopensettings={(cat) => openSettings(cat)}
    ontogglecolormode={() => win.toggleColorMode()}
    onreload={() => void driver.handleReloadApp()}
    oncheckupdates={() => void handleCheckUpdatesFromMenu()}
    onopenrepository={() => void openExternalUrl(__APP_REPOSITORY_URL__)}
    onopenissues={() =>
      void openExternalUrl(
        `${__APP_REPOSITORY_URL__.replace(/\/+$/, "")}/issues`,
      )}
  />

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
          onclick={() => void driver.handleApplyUpdate()}
          title={`最新バージョン v${driver.availableUpdate.version} が利用可能です`}
        >
          <i>system_update_alt</i>
          <span class="mono-num">
            {driver.isUpdating
              ? `更新中 (${driver.updateProgress}%)`
              : `v${driver.availableUpdate.version} に更新`}
          </span>
        </button>
      {/if}
      {#if driver.loadedPresets.length >= 2}
        <span class="toolbar-dropdown">
          <FieldDropdown
            value={driver.activePresetId}
            ariaLabel="プリセット"
            options={driver.presetOptions}
            onchange={(id) => void driver.handlePresetChange(id)}
          />
        </span>
      {/if}
      {#if !IS_TAURI}
        {#if driver.hasAnyDirtyPreset}
          <span
            class="chip tiny dirty-header-chip"
            title="未保存の変更があります"
          >
            未保存
          </span>
        {/if}
        {#if driver.activeItem && driver.currentView === "editor"}
          <button
            type="button"
            class="border small toolbar-btn"
            aria-label=".mchrn としてダウンロード保存"
            onclick={() => void driver.handleSaveActivePreset(false)}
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
          onclick={() => void driver.handleToggleStream()}
          title={!IS_TAURI
            ? "デスクトップ版専用"
            : driver.streamStatus.ffmpegAvailable
              ? driver.streamStatus.isStreaming
                ? "直接配信を停止"
                : "直接配信を開始"
              : "FFmpeg が見つかりません"}
        >
          <i>{driver.streamStatus.isStreaming ? "stop_circle" : "sensors"}</i>
          <span class="toolbar-btn-label">
            {driver.streamStatus.isStreaming ? "配信中" : "配信"}
          </span>
        </button>
        <button
          type="button"
          class="border circle small toolbar-icon-btn"
          aria-label="視聴URLをコピー"
          onclick={() => void driver.handleCopyWatchUrl()}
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
          <span class="toolbar-btn-label">VR</span>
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
          <span class="toolbar-btn-label">キー</span>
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
        <button
          type="button"
          class={settingsOpen
            ? "primary small toolbar-btn"
            : "border small toolbar-btn"}
          aria-label="設定を開く"
          aria-haspopup="dialog"
          aria-expanded={settingsOpen}
          aria-keyshortcuts="Control+, Meta+,"
          onclick={() => openSettings(settingsCategoryId)}
          title="設定・ソフトウェア情報 (Ctrl+,)"
        >
          <i>settings</i>
          <span class="toolbar-tab-label">設定</span>
        </button>
      </div>
    </div>
  </BarHeader>

  <div class="ank-app-scroll">
    <main
      class={driver.currentView === "driver"
        ? "driver-main driver-view-main"
        : "driver-main editor-view-main"}
    >
      {#if driver.currentView === "driver"}
        <Starf
          isLoading={driver.isLoadingPresets}
          isTauri={IS_TAURI}
          hasLoadedPresets={driver.loadedPresets.length > 0}
          hasTimetable={driver.preset.trips.length > 0}
          presetName={driver.activeItem
            ? driver.preset.meta.name || driver.activeItem.fileName
            : ""}
          routeName={driver.preset.meta.routeName ?? ""}
          routeColor={driver.preset.meta.routeColor ?? ""}
          patternOptions={driver.patternOptions}
          patternSelectValue={driver.patternSelectValue}
          directionOptions={driver.directionOptions}
          selectedDirection={driver.selectedDirection}
          tripOptions={driver.tripOptions}
          selectedTripIdx={driver.selectedTripIdx}
          currentTrip={driver.currentTrip}
          currentStop={driver.currentStop}
          currentStopIdx={driver.currentStopIdx}
          controlState={driver.controlState}
          canPrevStop={driver.canRetreatStop}
          prevStopLabel={driver.prevStopLabel}
          now={driver.now}
          {routeMapPreview}
          onselectpattern={(val) => driver.selectServicePattern(val)}
          onselectdirection={(dir) => driver.selectDirection(dir)}
          onselecttrip={(idx) => {
            driver.selectedTripIdx = idx;
            driver.applyStepAt(-1, false, true);
          }}
          ondooropen={() => driver.triggerDoorOpen()}
          ondoorclose={() => driver.triggerDoorClose()}
          onprevstop={() => driver.retreatToPreviousStop()}
          onprimarynext={() => driver.triggerPrimaryNext()}
          onopennativefiles={() => void driver.handleOpenNativeFiles(false)}
          onopenbrowserfiles={(files) =>
            void driver.handleOpenBrowserFiles(files, false)}
        />
      {:else if driver.isLoadingPresets}
        <section class="editor-empty-state" aria-label="エディタ">
          <article class="border round large-padding center-align">
            <progress class="circle large"></progress>
            <h1 class="state-heading top-margin">
              プリセットファイルを読み込み中...
            </h1>
          </article>
        </section>
      {:else if driver.activeItem}
        <section aria-label="エディタ">
          {#key driver.activeItem.id}
            <Editor
              bind:preset={driver.activeItem.preset}
              bind:imageBlobs={driver.activeItem.imageBlobs}
              bind:imageUrls={driver.activeItem.imageUrls}
              bind:audioBlobs={driver.activeItem.audioBlobs}
              bind:audioUrls={driver.activeItem.audioUrls}
              isMuted={driver.isMuted}
              onnotice={(msg) => driver.showNotice(msg)}
            />
          {/key}
        </section>
      {:else}
        <section class="editor-empty-state" aria-label="エディタ">
          <article class="border round large-padding center-align">
            <h1 class="state-heading">プリセットが読み込まれていません</h1>
            <nav class="center-align">
              {#if IS_TAURI}
                <button
                  type="button"
                  class="border"
                  onclick={() => void driver.handleOpenNativeFiles(false)}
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
                  onselect={(files) =>
                    void driver.handleOpenBrowserFiles(files, false)}
                />
              {/if}
              <button
                type="button"
                class="primary"
                onclick={() => void driver.handleCreateNewPreset()}
              >
                <i>add</i>
                <span>新規作成</span>
              </button>
            </nav>
          </article>
        </section>
      {/if}
    </main>
  </div>
</div>

<!-- 共通設定・ソフトウェア情報ダイアログ -->
<Settings
  bind:open={settingsOpen}
  bind:activeCategoryId={settingsCategoryId}
  settingsState={settings}
  {infoState}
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
  oscPosePort={driver.oscPosePort}
  oscPoseStatus={driver.oscPoseStatus}
  isApplyingOscPort={driver.isApplyingOscPort}
  localPoseError={driver.localPoseError}
  bind:availableUpdate={driver.availableUpdate}
  bind:availableMajorUpdate={driver.availableMajorUpdate}
  isUpdating={driver.isUpdating}
  updateProgress={driver.updateProgress}
  updateProgressEvent={driver.updateProgressEvent}
  onsetcolormode={(mode) => win.setColorMode(mode)}
  onsetglobalkeysenabled={(enabled) => driver.setGlobalKeysEnabled(enabled)}
  onapplyoscposeport={(port) => void driver.applyOscPosePort(port)}
  onresetoscposeport={() => void driver.resetOscPosePort()}
  ontogglestream={() => void driver.handleToggleStream()}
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
  ontogglevrshowmap={(enabled) => void vrOverlay.handleToggleShowMap(enabled)}
  onapplyvroverlayconfig={() => void vrOverlay.handleApplyConfig()}
  onresetvroffset={() => void vrOverlay.handleResetOffset()}
  onselectvrplacement={(placement) =>
    void vrOverlay.handleSelectPlacement(placement)}
  onresetvrheadlocked={() => void vrOverlay.handleResetHeadLocked()}
  onswitchvrpeer={(appId) => void vrOverlay.handleSwitchPeer(appId)}
  onrefreshvrpreview={() => void vrOverlay.handleRefreshPreview()}
  onvrpreviewvisibilitychange={(visible) =>
    vrOverlay.setPreviewVisible(visible)}
  onupdate={() => void driver.handleApplyUpdate()}
  onmajorupdate={() => void driver.handleApplyMajorUpdate()}
  onnotice={(msg) => driver.showNotice(msg)}
/>

{#if driver.missingFilesNotice}
  <div
    class={[
      "snackbar active",
      driver.noticeTone === "error" && "error-container",
    ]}
    role={driver.noticeTone === "error" ? "alert" : "status"}
  >
    <i>{driver.noticeTone === "error" ? "error" : "info"}</i>
    <span class="max snackbar-message">{driver.missingFilesNotice}</span>
  </div>
{/if}

<style>
  .dirty-header-chip {
    background-color: rgb(245 158 11 / 20%);
    border: 1px solid rgb(245 158 11 / 55%);
    flex-shrink: 0;
    margin: 0;
  }

  .driver-main {
    box-sizing: border-box;
    inline-size: 100%;
    margin-inline: 0;
    max-inline-size: none;
    padding-block-start: 0.25rem;
  }

  .driver-view-main {
    display: flex;
    flex-direction: column;
    min-block-size: 100%;
  }

  .editor-empty-state {
    padding-block: 1rem;
  }

  .editor-view-main {
    padding-inline: 0.75rem;
  }

  .snackbar-message {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .state-heading {
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1.35;
    margin: 0;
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

  @media (max-width: 780px) {
    .toolbar-dropdown {
      max-inline-size: 11.5rem;
    }

    .toolbar-tab-label {
      display: none;
    }
  }
</style>
