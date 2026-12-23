<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import {
    DEFAULT_CUSTOM_COLOR,
    DEFAULT_ROUTE_COLOR,
    PresetService,
  } from "../core/preset.ts";
  import type {
    DirectionId,
    MasterStop,
    RoutePreset,
    StandardPhaseId,
  } from "../core/types.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";
  import EditorRouteInterruptsCard from "./EditorRouteInterruptsCard.svelte";
  import EditorRouteMapCard from "./EditorRouteMapCard.svelte";
  import EditorRouteTimetableCard from "./EditorRouteTimetableCard.svelte";

  // --- Props ---

  let {
    preset = $bindable(),
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();

  const phaseDefs: { id: StandardPhaseId; label: string }[] = [
    { id: "announce", label: "案内" },
    { id: "arrive_open", label: "開け" },
    { id: "depart_close", label: "閉め" },
  ];

  let activePhaseDefs = $derived(
    preset.doorOperationEnabled ? phaseDefs : [phaseDefs[0]],
  );

  let currentDirConfig = $derived(preset.directions[editor.editingDirection]);

  let isInheritingPreStartSteps = $derived(
    editor.editingDirection === "inbound" &&
      (currentDirConfig.preStartSteps?.length ?? 0) === 0 &&
      (preset.directions.outbound?.preStartSteps?.length ?? 0) > 0,
  );

  function hasStopOverrides(stop: MasterStop): boolean {
    return (
      Object.keys(stop.override?.phases ?? {}).length > 0 ||
      (stop.override?.afterSteps?.length ?? 0) > 0
    );
  }

  function resolvePhaseEnabledState(
    enabled: boolean | undefined,
  ): "on" | "off" | "auto" {
    if (enabled === true) return "on";
    if (enabled === false) return "off";
    return "auto";
  }
</script>

<!-- ワークスペース①：運行・ダイヤ -->
<div class="workspace-stack">
  <!-- 路線基本設定 -->
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h2 class="section-heading max no-margin">
        <i>directions_bus</i>
        <span>基本設定</span>
      </h2>
      <label class="switch">
        <input
          id="ws-door-operation-toggle"
          name="doorOperationEnabled"
          type="checkbox"
          bind:checked={preset.doorOperationEnabled}
        />
        <span>ドア開閉あり</span>
      </label>
    </div>

    <div class="small-space"></div>

    <div class="meta-grid">
      <div class="field label border small no-margin">
        <input
          id="ws-preset-name"
          name="presetName"
          type="text"
          bind:value={preset.meta.name}
        />
        <label for="ws-preset-name">プリセット名</label>
      </div>

      <div class="field label border small no-margin">
        <input
          id="ws-route-name"
          name="routeName"
          type="text"
          bind:value={preset.meta.routeName}
          placeholder=" "
        />
        <label for="ws-route-name">路線名</label>
      </div>

      <div class="color-card surface-container round small-padding">
        <span class="small-text bold">路線色</span>
        <div class="row compact-row">
          <button
            type="button"
            class="circle small border color-swatch"
            style:background-color={PresetService.normalizeHexColor(
              preset.meta.routeColor,
              DEFAULT_ROUTE_COLOR,
            )}
            aria-label="路線カラーを選択"
          >
            <input
              id="ws-route-color-picker"
              name="routeColorPicker"
              type="color"
              aria-label="路線カラーピッカー"
              value={PresetService.normalizeHexColor(
                preset.meta.routeColor,
                DEFAULT_ROUTE_COLOR,
              )}
              oninput={(e) => {
                preset.meta.routeColor = e.currentTarget.value;
              }}
            />
          </button>
          <div class="field border small max no-margin">
            <input
              id="ws-route-color-hex"
              name="routeColor"
              type="text"
              class="mono-num"
              aria-label="路線カラー HEX"
              bind:value={preset.meta.routeColor}
              onchange={() => {
                preset.meta.routeColor = PresetService.normalizeHexColor(
                  preset.meta.routeColor,
                  DEFAULT_ROUTE_COLOR,
                );
              }}
            />
          </div>
        </div>
      </div>

      <div class="color-card surface-container round small-padding">
        <span class="small-text bold">テーマ色</span>
        <div class="row compact-row">
          <button
            type="button"
            class="circle small border color-swatch"
            style:background-color={PresetService.normalizeHexColor(
              preset.meta.customColor,
              DEFAULT_CUSTOM_COLOR,
            )}
            aria-label="カスタムカラーを選択"
          >
            <input
              id="ws-custom-color-picker"
              name="customColorPicker"
              type="color"
              aria-label="カスタムカラーピッカー"
              value={PresetService.normalizeHexColor(
                preset.meta.customColor,
                DEFAULT_CUSTOM_COLOR,
              )}
              oninput={(e) => {
                preset.meta.customColor = e.currentTarget.value;
              }}
            />
          </button>
          <div class="field border small max no-margin">
            <input
              id="ws-custom-color-hex"
              name="customColor"
              type="text"
              class="mono-num"
              aria-label="カスタムカラー HEX"
              bind:value={preset.meta.customColor}
              onchange={() => {
                preset.meta.customColor = PresetService.normalizeHexColor(
                  preset.meta.customColor,
                  DEFAULT_CUSTOM_COLOR,
                );
              }}
            />
          </div>
        </div>
      </div>
    </div>
  </article>

  <!-- ダイヤ取込 & 運行パターン管理 -->
  <EditorRouteTimetableCard bind:preset {editor} />

  <!-- ルートマッププレビュー（@ankred/toolkit-machirun 統合） -->
  <EditorRouteMapCard
    {preset}
    direction={editor.editingDirection}
    directionLabel={currentDirConfig.label}
  />

  <!-- 編集方向切替 & 階層型停留所リスト -->
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h2 class="section-heading max no-margin">
        <i>alt_route</i>
        <span>停留所</span>
      </h2>

      <div class="dir-switch-group" role="group" aria-label="編集方向切替">
        {#each ["outbound", "inbound"] as DirectionId[] as dir (dir)}
          <button
            type="button"
            class={editor.editingDirection === dir
              ? "primary small no-margin"
              : "border small no-margin"}
            aria-pressed={editor.editingDirection === dir}
            onclick={() => (editor.editingDirection = dir)}
          >
            <span>{preset.directions[dir].label}</span>
            <span class="small-text mono-num">
              ({preset.directions[dir].stops.length})
            </span>
          </button>
        {/each}
      </div>

      <div class="field border small dir-label-input no-margin">
        <input
          id={`dir-label-${editor.editingDirection}`}
          name={`directionLabel_${editor.editingDirection}`}
          type="text"
          bind:value={currentDirConfig.label}
          aria-label="方向の表示名"
          placeholder="方向名（例: 下り）"
        />
      </div>

      {#if editor.outOfRangeStopData.totalCount > 0}
        <button
          type="button"
          class="border small"
          onclick={() => editor.cleanupOutOfRangeStopData()}
        >
          <i>cleaning_services</i>
          <span
            >範囲外整理 (<span class="mono-num"
              >{editor.outOfRangeStopData.totalCount}</span
            >)</span
          >
        </button>
      {/if}
    </div>

    <div class="small-space"></div>

    <!-- 始発前の例外差し込みステップ -->
    <div class="pre-start-box surface-container round small-padding">
      <div class="row wrap">
        <span class="small-text bold max">始発前の放送</span>
        <button
          type="button"
          class="border small no-margin"
          onclick={() => editor.addPreStartStep()}
        >
          <i>add</i>
          <span>追加</span>
        </button>
      </div>
      {#if (currentDirConfig.preStartSteps ?? []).length > 0}
        <div class="sub-step-list">
          {#each currentDirConfig.preStartSteps ?? [] as step, sIdx (step.id)}
            <div class="row wrap sub-step-row">
              <div class="field border small max no-margin">
                <input
                  id={`pre-start-label-${step.id}`}
                  name={`preStartLabel_${step.id}`}
                  type="text"
                  bind:value={step.label}
                  aria-label="始発前ステップ名"
                  placeholder="ステップ名"
                />
              </div>
              <div class="sub-step-dropdown">
                <FieldDropdown
                  value={step.playAudioId ?? ""}
                  options={editor.audioTargetOptions}
                  ariaLabel="始発前ステップの音声"
                  full={true}
                  onchange={(val) => {
                    step.playAudioId = val || undefined;
                  }}
                />
              </div>
              <div class="sub-step-dropdown">
                <FieldDropdown
                  value={step.setLcdGroupNo !== undefined
                    ? String(step.setLcdGroupNo)
                    : ""}
                  options={editor.lcdGroupOptions}
                  ariaLabel="始発前ステップのLCD"
                  full={true}
                  onchange={(val) => {
                    step.setLcdGroupNo = val ? Number(val) : undefined;
                  }}
                />
              </div>
              <button
                type="button"
                class="circle border small"
                disabled={!step.playAudioId || step.playAudioId === "__NONE__"}
                aria-label="始発前ステップを試聴"
                title="始発前ステップを試聴"
                onclick={() =>
                  editor.playTargetAudio(
                    step.playAudioId,
                    editor.editingDirection,
                  )}
              >
                <i>play_arrow</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                aria-label="始発前ステップを削除"
                onclick={() => editor.removePreStartStep(sIdx)}
              >
                <i>delete</i>
              </button>
            </div>
          {/each}
        </div>
      {:else if isInheritingPreStartSteps}
        <p class="small-text muted-text no-margin">
          {preset.directions.outbound
            .label}の始発前設定を共通使用中（追加すると{currentDirConfig.label}専用で上書き）
        </p>
      {/if}
    </div>

    <div class="small-space"></div>

    {#if editor.editingStops.length === 0}
      <p class="small-text muted-text">
        この方向の停留所がまだ登録されていません。上の「ダイヤ読込」または下の入力欄から停留所を追加してください。
      </p>
    {:else}
      <div class="stop-list">
        {#each editor.editingStops as stop, idx (stop.id)}
          <div
            class="stop-card surface-container round"
            role="region"
            aria-label={`${stop.name} の停留所設定`}
            ondragover={(e) => e.preventDefault()}
            ondrop={(e) =>
              editor.handleFileDrop(
                e,
                (files) => void editor.assignAudioFileToStop(stop, files),
              )}
          >
            <!-- 親行：停留所名・基本案内音声・試聴・展開トグル -->
            <div class="row wrap stop-main-row">
              <button
                type="button"
                class="circle transparent small"
                aria-expanded={Boolean(editor.expandedStopIds[stop.id])}
                aria-label={editor.expandedStopIds[stop.id]
                  ? "子階層を閉じる"
                  : "子階層を開く"}
                onclick={() => editor.toggleStopExpanded(stop.id)}
              >
                <i
                  >{editor.expandedStopIds[stop.id]
                    ? "expand_more"
                    : "chevron_right"}</i
                >
              </button>

              <span class="chip tiny border no-margin mono-num">#{idx + 1}</span
              >

              <div class="field border small stop-name-field no-margin">
                <input
                  id={`stop-name-${stop.id}`}
                  name={`stopName_${stop.id}`}
                  type="text"
                  bind:value={stop.name}
                  aria-label="停留所名"
                />
              </div>

              <div class="field border small stop-reading-field no-margin">
                <input
                  id={`stop-reading-${stop.id}`}
                  name={`stopReading_${stop.id}`}
                  type="text"
                  value={stop.reading ?? ""}
                  aria-label={`${stop.name} の読み仮名`}
                  placeholder="よみがな"
                  oninput={(e) => {
                    const val = e.currentTarget.value.trim();
                    stop.reading = val.length > 0 ? val : undefined;
                  }}
                />
              </div>

              <div class="stop-audio-field">
                <FieldDropdown
                  value={stop.announceAudioId ?? ""}
                  options={editor.audioTargetOptions}
                  ariaLabel={`${stop.name} の次停留所案内音声`}
                  full={true}
                  onchange={(val) => {
                    stop.announceAudioId = val || undefined;
                  }}
                />
              </div>

              <FieldFileButton
                label="音声"
                icon="audio_file"
                accept="audio/*"
                disabled={editor.isConverting}
                variant="border small"
                onselect={(files) =>
                  void editor.assignAudioFileToStop(stop, files)}
              />

              <button
                type="button"
                class="circle border small"
                disabled={!stop.announceAudioId ||
                  stop.announceAudioId === "__NONE__"}
                aria-label="案内音声を試聴"
                title="案内音声を試聴"
                onclick={() =>
                  editor.playTargetAudio(
                    stop.announceAudioId,
                    editor.editingDirection,
                  )}
              >
                <i>play_arrow</i>
              </button>

              {#if hasStopOverrides(stop)}
                <span class="chip tiny primary no-margin">個別</span>
              {/if}

              <button
                type="button"
                class="circle transparent small"
                disabled={idx === 0}
                aria-label="上へ移動"
                onclick={() => editor.moveMasterStop(idx, -1)}
              >
                <i>arrow_upward</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                disabled={idx === editor.editingStops.length - 1}
                aria-label="下へ移動"
                onclick={() => editor.moveMasterStop(idx, 1)}
              >
                <i>arrow_downward</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                aria-label="停留所を削除"
                onclick={() => editor.removeMasterStop(idx)}
              >
                <i>delete</i>
              </button>
            </div>

            <!-- 子階層：フェーズ別オーバーライドと停留所直後の例外ステップ -->
            {#if editor.expandedStopIds[stop.id]}
              <div class="stop-child-panel">
                {#each activePhaseDefs as ph (ph.id)}
                  <div class="row wrap phase-override-row">
                    <span class="chip tiny fill phase-badge no-margin">
                      {ph.label}
                    </span>

                    <FieldDropdown
                      value={resolvePhaseEnabledState(
                        stop.override?.phases?.[ph.id]?.enabled,
                      )}
                      ariaLabel={`${ph.label}の有効設定`}
                      options={[
                        { value: "auto", label: "標準" },
                        { value: "on", label: "あり" },
                        { value: "off", label: "なし" },
                      ]}
                      onchange={(val) => {
                        editor.setStopPhaseOverride(stop, ph.id, {
                          enabled:
                            val === "on"
                              ? true
                              : val === "off"
                                ? false
                                : undefined,
                        });
                      }}
                    />

                    <div class="phase-audio-dropdown">
                      <FieldDropdown
                        value={stop.override?.phases?.[ph.id]?.audioTargetId ??
                          ""}
                        options={editor.audioTargetOptions}
                        ariaLabel={`${ph.label}の音声上書き`}
                        full={true}
                        onchange={(val) => {
                          editor.setStopPhaseOverride(stop, ph.id, {
                            audioTargetId: val || undefined,
                          });
                        }}
                      />
                    </div>

                    <FieldFileButton
                      label="音声"
                      icon="audio_file"
                      accept="audio/*"
                      disabled={editor.isConverting}
                      variant="border small"
                      onselect={(files) =>
                        void editor.assignAudioFileToStop(stop, files, ph.id)}
                    />

                    <FieldDropdown
                      value={stop.override?.phases?.[ph.id]?.lcdGroupNo !==
                      undefined
                        ? String(stop.override?.phases?.[ph.id]?.lcdGroupNo)
                        : ""}
                      options={editor.lcdGroupOptions}
                      ariaLabel={`${ph.label}のLCD上書き`}
                      onchange={(val) => {
                        editor.setStopPhaseOverride(stop, ph.id, {
                          lcdGroupNo: val ? Number(val) : undefined,
                        });
                      }}
                    />
                  </div>
                {/each}

                <div class="small-space"></div>

                <div class="row wrap">
                  <span class="small-text bold max">直後の追加放送</span>
                  <button
                    type="button"
                    class="border small no-margin"
                    onclick={() => editor.addStopAfterStep(stop)}
                  >
                    <i>add</i>
                    <span>追加</span>
                  </button>
                </div>

                {#if (stop.override?.afterSteps ?? []).length > 0}
                  <div class="sub-step-list">
                    {#each stop.override?.afterSteps ?? [] as ex, exIdx (ex.id)}
                      <div class="row wrap sub-step-row">
                        <div class="field border small max no-margin">
                          <input
                            id={`after-step-label-${ex.id}`}
                            name={`afterStepLabel_${ex.id}`}
                            type="text"
                            bind:value={ex.label}
                            aria-label="例外ステップ名"
                            placeholder="例外ステップ名"
                          />
                        </div>
                        <div class="sub-step-dropdown">
                          <FieldDropdown
                            value={ex.playAudioId ?? ""}
                            options={editor.audioTargetOptions}
                            ariaLabel="例外ステップの音声"
                            full={true}
                            onchange={(val) => {
                              ex.playAudioId = val || undefined;
                            }}
                          />
                        </div>
                        <FieldFileButton
                          label="音声"
                          icon="audio_file"
                          accept="audio/*"
                          disabled={editor.isConverting}
                          variant="border small"
                          onselect={(files) =>
                            void editor.assignAudioFileToExceptionStep(
                              ex,
                              files,
                            )}
                        />
                        <div class="sub-step-dropdown">
                          <FieldDropdown
                            value={ex.setLcdGroupNo !== undefined
                              ? String(ex.setLcdGroupNo)
                              : ""}
                            options={editor.lcdGroupOptions}
                            ariaLabel="例外ステップのLCD"
                            full={true}
                            onchange={(val) => {
                              ex.setLcdGroupNo = val ? Number(val) : undefined;
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          class="circle transparent small"
                          aria-label="例外ステップを削除"
                          onclick={() =>
                            editor.removeStopAfterStep(stop, exIdx)}
                        >
                          <i>delete</i>
                        </button>
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}

    <div class="small-space"></div>
    <div class="row wrap">
      <div class="field border small max no-margin">
        <input
          id="new-stop-name-input"
          name="newStopName"
          type="text"
          bind:value={editor.newStopName}
          aria-label="追加する停留所名"
          placeholder="停留所名"
        />
      </div>
      <button
        type="button"
        class="border small"
        onclick={() => editor.addMasterStop()}
      >
        <i>add</i>
        <span>追加</span>
      </button>
    </div>
  </article>

  <!-- 割り込みアクション（降車ボタン等） -->
  <EditorRouteInterruptsCard bind:preset {editor} />
</div>

<style>
  .color-card {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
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
    height: 200%;
    left: -50%;
    opacity: 0;
    position: absolute;
    top: -50%;
    width: 200%;
  }

  .compact-row {
    align-items: center;
    gap: 0.45rem;
  }

  .dir-label-input {
    max-inline-size: 10rem;
  }

  .dir-switch-group {
    display: inline-flex;
    gap: 0.3rem;
  }

  .meta-grid {
    display: grid;
    gap: 0.75rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
  }

  .muted-text {
    opacity: 0.78;
  }

  .phase-audio-dropdown {
    flex: 1 1 12rem;
    min-width: 0;
  }

  .phase-badge {
    min-inline-size: 5.5rem;
  }

  .phase-override-row {
    align-items: center;
    gap: 0.45rem;
    padding-block: 0.2rem;
  }

  .pre-start-box {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .section-heading {
    align-items: center;
    display: inline-flex;
    font-size: 1rem;
    font-weight: 700;
    gap: 0.45rem;
    line-height: 1.35;
  }

  .stop-audio-field {
    flex: 1 1 13rem;
    min-width: 0;
  }

  .stop-card {
    padding: 0.45rem 0.65rem;
  }

  .stop-child-panel {
    border-top: 1px solid rgba(128, 128, 128, 0.25);
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-top: 0.5rem;
    padding-top: 0.6rem;
  }

  .stop-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .stop-main-row {
    align-items: center;
    gap: 0.4rem;
  }

  .stop-name-field {
    flex: 1 1 9.5rem;
    min-width: 0;
  }

  .stop-reading-field {
    flex: 0.85 1 8rem;
    min-width: 0;
  }

  .sub-step-dropdown {
    flex: 1 1 12rem;
    min-width: 0;
  }

  .sub-step-list {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .sub-step-row {
    align-items: center;
    gap: 0.4rem;
  }

  .sub-step-row .field.max {
    flex: 1 1 10rem;
    min-width: 0;
  }

  .workspace-stack {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
</style>
