<script lang="ts">
  // --- Imports ---

  import { openUrl } from "@tauri-apps/plugin-opener";
  import {
    AppNav,
    Button,
    Card,
    Dialog,
    FileTrigger,
    Progress,
    runViewTransition,
    TectPane,
    TectShell,
    ToastRegion,
  } from "aquarim/svelte";
  import { onMount } from "svelte";
  import BarTitle from "./components/BarTitle.svelte";
  import { ArchiveService } from "./core/archive.ts";
  import {
    resolveGlobalUiShortcutAction,
    resolveSaveShortcutAction,
  } from "./core/driverFiles.ts";
  import { syncDriverGlobalKeysToRust } from "./core/driverRuntimeActions.ts";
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
  import { DriverState } from "./states/driverState.svelte.ts";
  import type { DriverViewMode } from "./states/driverState.svelte.ts";
  import { InfoState } from "./states/infoState.svelte.ts";
  import { SettingsState } from "./states/settingsState.svelte.ts";
  import { VrOverlayState } from "./states/vrOverlayState.svelte.ts";
  import { WindowState } from "./states/windowState.svelte.ts";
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

  /** 編集中プリセットへの双方向バインディング用配列インデックス */
  const activePresetIdx = $derived(
    driver.loadedPresets.findIndex((p) => p.id === driver.activePresetId),
  );

  /** 運転画面の簡易ルートマッププレビュー（現在地・次停留所・クラウド地図補完付き、1 Hz 時計更新から分離） */
  const routeMapPreview = $derived(
    driver.activeItem
      ? buildRouteMapPreview(driver.preset, driver.selectedDirection, {
          currentPosition: driver.currentPose,
          targetStopIdx: driver.routeGuideSnapshot.targetStopIndex,
          tripStops: driver.currentTrip?.stops,
          activeRoute: driver.routeGuideSnapshot.activeRoute,
          cloudMapBundle: driver.routeGuideSnapshot.cloudMapBundle,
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

  // RTMP 配信中は車載器のローカルスピーカー出力を自動停止し、配信出力のみに限定する
  $effect(() => {
    const streaming = driver.streamStatus.isStreaming;
    driver.driverAudioPlayer.setMuted(streaming);
    if (streaming) {
      driver.driverAudioPlayer.stop();
    }
  });

  $effect(() => {
    void ArchiveService.syncUnsavedState(driver.hasAnyDirtyPreset);
  });

  // エディタ編集中または設定ダイアログ表示中はグローバルキー監視を停止し、文字入力中の誤爆を防ぐ
  $effect(() => {
    if (!IS_TAURI) return;
    const effectiveGlobalKeys =
      driver.globalKeysEnabled &&
      driver.currentView === "driver" &&
      !settingsOpen &&
      !driver.confirmDialogOpen;
    void syncDriverGlobalKeysToRust(effectiveGlobalKeys);
  });

  $effect(() => {
    driver.syncRouteGuide();
  });

  $effect(() => {
    const fallbackRoutePlan =
      !driver.routeGuideSnapshot.activeRoute && routeMapPreview?.activeGuide
        ? buildRoutePlanFromGuideGeometry(routeMapPreview.activeGuide)
        : (routeMapPreview?.routePlan ?? null);
    vrOverlay.syncPanel(driver.vrPanelState, {
      routeGuide: driver.routeGuideSnapshot,
      fallbackRoutePlan,
      position: driver.currentPose,
      previewVisible: settingsOpen && settingsCategoryId === "vr",
    });
  });

  $effect(() => {
    const _oscMode = driver.oscPoseStatus.mode;
    const _oscListening = driver.oscPoseStatus.listening;
    void _oscMode;
    void _oscListening;
    void settings.refreshTelemetryOwnership();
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
      if (e.defaultPrevented) return;
      const saveAction = resolveSaveShortcutAction(e);
      if (saveAction !== null) {
        e.preventDefault();
        if (!e.repeat && driver.activeItem) {
          void driver.handleSaveActivePreset(saveAction === "save-as");
        }
        return;
      }
      const openDialogCount = document.querySelectorAll("dialog[open]").length;
      const blockingDialogOpen = settingsOpen
        ? openDialogCount > 1
        : openDialogCount > 0;
      const action = resolveGlobalUiShortcutAction(e, { blockingDialogOpen });
      if (action === "toggle-settings") {
        e.preventDefault();
        settingsOpen = !settingsOpen;
      } else if (
        action === "close-overlay" &&
        settingsOpen &&
        !driver.isUpdating
      ) {
        e.preventDefault();
        settingsOpen = false;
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

  function openSettings(categoryId?: string): void {
    if (categoryId === undefined) {
      if (settingsOpen) {
        settingsOpen = false;
        return;
      }
      settingsCategoryId = "appearance";
      settingsOpen = true;
      return;
    }
    settingsCategoryId = categoryId;
    settingsOpen = true;
  }

  async function switchMainView(nextView: DriverViewMode): Promise<void> {
    if (driver.currentView === nextView) return;
    if (driver.currentView === "editor" && driver.isDirty) {
      await driver.handleViewChange(nextView);
      return;
    }
    runViewTransition(() => {
      void driver.handleViewChange(nextView);
    });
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
        "error",
      );
    }
  }
</script>

<!-- 自律構造シェル（100dvh タイトルバー + AppNav 左レール/下バー + 独立ワークスペーススクロール） -->
<TectShell navMode="rail" skipToId="driver-main-workspace">
  {#snippet titlebar()}
    <BarTitle
      title={__APP_TITLE__}
      version={__APP_VERSION__}
      isTauri={IS_TAURI}
      currentView={driver.currentView}
      hasActivePreset={driver.activeItem !== null}
      hasActiveDiskFile={Boolean(driver.activeItem?.filePath)}
      isDirty={driver.isDirty}
      hasAnyDirty={driver.hasAnyDirtyPreset}
      isStreaming={driver.streamStatus.isStreaming}
      isTogglingStream={driver.isTogglingStream}
      ffmpegAvailable={driver.streamStatus.ffmpegAvailable}
      isVrAvailable={vrOverlay.isAvailable}
      isVrBusy={vrOverlay.isBusy}
      isVrRunning={vrOverlay.isRunning}
      isSteamVrConnected={vrOverlay.isSteamVrConnected}
      vrStatusLabel={vrOverlay.statusBadgeLabel}
      isMicActive={driver.micInjectStatus.isActive}
      isTogglingMic={driver.isTogglingMicInject}
      isMaximized={win.isMaximized}
      hasAvailableUpdate={driver.availableUpdate !== null}
      availableVersion={driver.availableUpdate?.version ?? null}
      windowAdapter={win.windowAdapter}
      ontogglemaximize={() => win.toggleMaximize()}
      onclose={() => win.close()}
      oncreatenew={() => void driver.handleCreateNewPreset()}
      onopenfiles={() => void driver.handleOpenNativeFiles(false)}
      onopenbrowserfiles={(files) =>
        void driver.handleOpenBrowserFiles(files, false)}
      onsave={() => void driver.handleSaveActivePreset(false)}
      onsaveas={() => void driver.handleSaveActivePreset(true)}
      ontrashactive={() => void driver.handleTrashActivePreset()}
      onchangeview={(v) => void switchMainView(v)}
      ontogglestream={() => void driver.handleToggleStream()}
      oncopywatchurl={() => void driver.handleCopyWatchUrl()}
      ontogglevr={() => void vrOverlay.handleToggleRunning()}
      ontogglemic={() => void driver.handleToggleMicInject()}
      onopensettings={(cat) => openSettings(cat)}
      onreload={() => void driver.handleReloadApp()}
      oncheckupdates={() => void handleCheckUpdatesFromMenu()}
      onopenrepository={() => void openExternalUrl(__APP_REPOSITORY_URL__)}
      onopenissues={() =>
        void openExternalUrl(
          `${__APP_REPOSITORY_URL__.replace(/\/+$/, "")}/issues`,
        )}
    />
  {/snippet}

  {#snippet nav()}
    <AppNav
      bind:activeId={() => driver.currentView, () => {}}
      items={[
        {
          id: "driver",
          label: "車載器",
          icon: "directions_bus",
        },
        {
          id: "editor",
          label: "エディタ",
          icon: "edit_road",
        },
      ]}
      utilityItems={[
        {
          id: "settings",
          label: "設定",
          icon: "settings",
          kind: "action",
          active: settingsOpen,
          badge: driver.availableUpdate !== null ? "1" : undefined,
          onSelect: () => openSettings(),
        },
      ]}
      onSelect={(id) => {
        if (id === "driver" || id === "editor") {
          void switchMainView(id);
        }
      }}
    />
  {/snippet}

  {#if driver.currentView === "driver"}
    <TectPane id="driver-main-workspace" as="main" scrollable={false} flush>
      <Starf
        isLoading={driver.isLoadingPresets}
        isTauri={IS_TAURI}
        hasLoadedPresets={driver.loadedPresets.length > 0}
        hasTimetable={driver.preset.trips.length > 0}
        activePresetId={driver.activeItem?.id ?? driver.activePresetId}
        hasActiveDiskFile={Boolean(driver.activeItem?.filePath)}
        isDirty={driver.isDirty}
        presetName={driver.activeItem
          ? driver.preset.meta.name || driver.activeItem.fileName
          : ""}
        routeName={driver.preset.meta.routeName ?? ""}
        presetOptions={driver.presetOptions}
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
        routeGuide={driver.routeGuideSnapshot}
        {routeMapPreview}
        currentPose={driver.currentPose}
        onselectpreset={(id) => void driver.handlePresetChange(id)}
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
        oncreatenew={() => void driver.handleCreateNewPreset()}
        ontrashactive={() => void driver.handleTrashActivePreset()}
      />
    </TectPane>
  {:else}
    <TectPane id="driver-main-workspace" as="main" maxWidth="full" flush>
      <div class="workspace-frame is-editor">
        {#if activePresetIdx >= 0 && driver.loadedPresets[activePresetIdx]}
          <section aria-label="エディタ">
            {#key driver.loadedPresets[activePresetIdx].id}
              <Editor
                bind:item={driver.loadedPresets[activePresetIdx]}
                presetOptions={driver.presetOptions}
                isDirty={driver.isDirty}
                onnotice={(msg) => driver.showNotice(msg)}
                onselectpreset={(id) => void driver.handlePresetChange(id)}
                onopennativefiles={() =>
                  void driver.handleOpenNativeFiles(false)}
                onopenbrowserfiles={(files) =>
                  void driver.handleOpenBrowserFiles(files, false)}
                oncreatenew={() => void driver.handleCreateNewPreset()}
                ontrashactive={() => void driver.handleTrashActivePreset()}
              />
            {/key}
          </section>
        {:else if driver.isLoadingPresets}
          <section class="editor-empty-wrap" aria-label="エディタ">
            <Card variant="filled">
              <div class="empty-card-body">
                <Progress variant="ring" ariaLabel="プリセット読み込み中" />
                <h1 class="state-heading">プリセットファイルを読み込み中...</h1>
              </div>
            </Card>
          </section>
        {:else}
          <section class="editor-empty-wrap" aria-label="エディタ">
            <Card variant="filled">
              <div class="empty-card-body">
                <h1 class="state-heading">プリセットが読み込まれていません</h1>
                <p class="aq-muted state-subtext">
                  既存の <code>.mchrn</code> ファイルを開くか、新しい路線プリセットを作成してください。
                </p>
                <nav
                  class="aq-cluster empty-actions"
                  aria-label="プリセット開始操作"
                >
                  {#if IS_TAURI}
                    <Button
                      variant="outlined"
                      icon="folder_open"
                      onClick={() => void driver.handleOpenNativeFiles(false)}
                    >
                      ファイルを開く
                    </Button>
                  {:else}
                    <FileTrigger
                      buttonLabel="ファイルを開く"
                      icon="upload_file"
                      accept=".mchrn,.zip"
                      multiple
                      variant="outlined"
                      onFiles={(files) =>
                        void driver.handleOpenBrowserFiles(files, false)}
                    />
                  {/if}
                  <Button
                    variant="filled"
                    icon="add"
                    onClick={() => void driver.handleCreateNewPreset()}
                  >
                    新規作成
                  </Button>
                </nav>
              </div>
            </Card>
          </section>
        {/if}
      </div>
    </TectPane>
  {/if}
</TectShell>

<!-- 共通設定・ソフトウェア情報ダイアログ -->
<Settings
  bind:open={settingsOpen}
  bind:activeCategoryId={settingsCategoryId}
  settingsState={settings}
  {infoState}
  themeMode={win.themeMode}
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
  vrOverlayStatus={vrOverlay.status}
  vrPreviewDataUrl={vrOverlay.previewDataUrl}
  isVrOverlayAvailable={vrOverlay.isAvailable}
  isVrOverlayBusy={vrOverlay.isBusy}
  isVrRenderingPreview={vrOverlay.isRenderingPreview}
  isVrOverlayRunning={vrOverlay.isRunning}
  isSteamVrConnected={vrOverlay.isSteamVrConnected}
  vrStatusBadgeLabel={vrOverlay.statusBadgeLabel}
  hasVrExternalConflicts={vrOverlay.hasExternalConflicts}
  oscEnabled={driver.oscEnabled}
  oscBindMode={driver.oscBindMode}
  oscHost={driver.oscHost}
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
  ontoggleoscenabled={(enabled) => void driver.toggleOscEnabled(enabled)}
  onselectoscbindmode={(mode) => void driver.selectOscBindMode(mode)}
  onapplyoscconfig={(cfg) => void driver.applyOscConfig(cfg)}
  onresetoscconfig={() => void driver.resetOscConfig()}
  ontogglestream={() => void driver.handleToggleStream()}
  onsavestreamsettings={() => driver.handleSaveStreamSettings()}
  onupdatestreamvolume={() => driver.handleUpdateStreamVolume()}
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

<!-- アプリ内統一確認モーダル（プリセットゴミ箱移動・未保存変更破棄確認） -->
<Dialog
  bind:open={driver.confirmDialogOpen}
  title={driver.confirmDialogRequest?.title ?? "確認"}
  icon={driver.confirmDialogRequest?.icon ?? "warning"}
  tone={driver.confirmDialogRequest?.tone ?? "default"}
  size="sm"
  confirmLabel={driver.confirmDialogRequest?.confirmLabel ?? "OK"}
  cancelLabel={driver.confirmDialogRequest?.cancelLabel ?? "キャンセル"}
  onConfirm={() => driver.settleConfirmDialog(true)}
  onClose={() => driver.settleConfirmDialog(false)}
>
  <p class="confirm-dialog-message">
    {driver.confirmDialogRequest?.message ?? ""}
  </p>
</Dialog>

<!-- Top Layer 自動消去トースト通知リージョン -->
<ToastRegion store={driver.toasts} />

<style>
  .confirm-dialog-message {
    margin: 0;
    line-height: 1.6;
    white-space: pre-line;
  }

  .editor-empty-wrap {
    max-inline-size: 36rem;
    margin-block: var(--aq-space-8);
    margin-inline: auto;
  }

  .empty-actions {
    justify-content: center;
  }

  .empty-card-body {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--aq-space-3);
    padding-block: var(--aq-space-6);
    text-align: center;
  }

  .state-heading {
    margin: 0;
    font-size: 1.2rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .state-subtext {
    margin: 0;
    font-size: 0.9rem;
  }

  .workspace-frame {
    inline-size: 100%;
    min-inline-size: 0;
  }

  .workspace-frame.is-editor {
    padding: var(--aq-space-3) var(--aq-space-4) var(--aq-space-8);
  }
</style>
