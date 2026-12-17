<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import {
    DEFAULT_CUSTOM_COLOR,
    DEFAULT_ROUTE_COLOR,
    PresetService,
  } from "../core/preset";
  import type {
    AudioDirectionFilter,
    DirectionId,
    RoutePreset,
    StandardPhaseId,
  } from "../core/types";
  import type { EditorState } from "../states/editorState.svelte";

  // --- Props ---

  let {
    preset = $bindable(),
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();

  const weekDayLabels = ["日", "月", "火", "水", "木", "金", "土"];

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

  let interruptDirectionOptions = $derived<
    { value: AudioDirectionFilter; label: string }[]
  >([
    { value: "both", label: "両方" },
    { value: "outbound", label: preset.directions.outbound?.label || "下り" },
    { value: "inbound", label: preset.directions.inbound?.label || "上り" },
  ]);
</script>

<!-- ワークスペース①：運行・ダイヤ -->
<div class="workspace-stack">
  <!-- 路線基本設定 -->
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h6 class="small max no-margin">
        <i>directions_bus</i>
        <span>基本設定</span>
      </h6>
      <label class="switch">
        <input type="checkbox" bind:checked={preset.doorOperationEnabled} />
        <span>ドア開閉あり</span>
      </label>
    </div>

    <div class="small-space"></div>

    <div class="meta-grid">
      <div class="field label border small no-margin">
        <input id="ws-preset-name" type="text" bind:value={preset.meta.name} />
        <label for="ws-preset-name">プリセット名</label>
      </div>

      <div class="field label border small no-margin">
        <input
          id="ws-route-name"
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
              type="text"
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
              type="text"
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
  <article
    class="border round surface-container-low"
    ondragover={(e) => e.preventDefault()}
    ondrop={(e) =>
      editor.handleFileDrop(
        e,
        (files) =>
          void editor.importTimetableFiles(files, editor.editingDirection),
      )}
  >
    <div class="row wrap">
      <h6 class="small max no-margin">
        <i>calendar_month</i>
        <span>ダイヤ</span>
      </h6>
      <span class="chip small border no-margin">
        {preset.trips.length} 便
      </span>
      <FieldFileButton
        label="ダイヤ読込"
        icon="upload_file"
        accept=".optd,.oud,.oud2,.csv,application/gzip,application/json,text/csv,text/plain"
        variant="primary small"
        onselect={(files) =>
          void editor.importTimetableFiles(files, editor.editingDirection)}
      />
    </div>

    <p class="small-text muted-text">
      OptDia (<code>.optd</code>: スキーマ 2026.11.001 /
      <code>.csv</code>：{currentDirConfig.label}へ取込) と OuDia (<code
        >.oud</code
      >
      /
      <code>.oud2</code>) に対応
    </p>

    {#if editor.pendingOptDiaImport}
      <div class="surface-container round small-padding optdia-route-picker">
        <div class="row wrap">
          <span class="small-text bold max">
            取り込む路線を選択（{editor.pendingOptDiaImport.fileName}）
          </span>
          <button
            type="button"
            class="border small no-margin"
            onclick={() => editor.cancelOptDiaRouteImport()}
          >
            キャンセル
          </button>
        </div>
        <div class="optdia-route-list">
          {#each editor.pendingOptDiaImport.routes as route (route.routeId)}
            <button
              type="button"
              class="border small optdia-route-btn no-margin"
              onclick={() => editor.confirmOptDiaRouteImport(route.routeId)}
            >
              <span
                class="optdia-route-dot"
                style:background-color={route.routeColor ?? DEFAULT_ROUTE_COLOR}
              ></span>
              <span class="max left-align truncate">{route.routeName}</span>
              <span class="small-text muted-text">
                下り {route.outboundTripCount} / 上り {route.inboundTripCount}
              </span>
            </button>
          {/each}
        </div>
      </div>
      <div class="small-space"></div>
    {/if}

    <div class="pattern-list">
      {#each preset.servicePatterns as pattern (pattern.id)}
        {@const tripCount = preset.trips.filter(
          (t) => t.patternId === pattern.id,
        ).length}
        <div class="pattern-row surface-container round small-padding">
          <div class="row wrap">
            <div class="field border small max no-margin">
              <input
                type="text"
                bind:value={pattern.name}
                aria-label="運行パターン名"
                placeholder="パターン名"
              />
            </div>
            <span class="chip tiny border no-margin">{tripCount} 便</span>
            <button
              type="button"
              class="circle transparent small"
              disabled={preset.servicePatterns.length <= 1}
              aria-label="運行パターンを削除"
              onclick={() => editor.removeServicePattern(pattern.id)}
            >
              <i>delete</i>
            </button>
          </div>
          <div class="row wrap weekday-row">
            <span class="small-text muted-text">曜日:</span>
            {#each weekDayLabels as label, dayIdx (dayIdx)}
              {@const active = pattern.autoMatchDays.includes(dayIdx)}
              <button
                type="button"
                class={active
                  ? "chip tiny primary no-margin"
                  : "chip tiny border no-margin"}
                aria-pressed={active}
                onclick={() => editor.togglePatternDay(pattern.id, dayIdx)}
              >
                {label}
              </button>
            {/each}
            {#if pattern.autoMatchDays.length === 0}
              <span class="small-text muted-text">手動</span>
            {/if}
          </div>
        </div>
      {/each}
    </div>

    <div class="small-space"></div>
    <div class="row wrap">
      <div class="field border small max no-margin">
        <input
          type="text"
          bind:value={editor.newPatternName}
          placeholder="パターン名（例: 臨時）"
        />
      </div>
      <button
        type="button"
        class="border small"
        onclick={() => editor.addServicePattern()}
      >
        <i>add</i>
        <span>追加</span>
      </button>
    </div>
  </article>

  <!-- 編集方向切替 & 階層型停留所リスト -->
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h6 class="small max no-margin">
        <i>alt_route</i>
        <span>停留所</span>
      </h6>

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
            <span class="small-text">
              ({preset.directions[dir].stops.length})
            </span>
          </button>
        {/each}
      </div>

      <div class="field border small dir-label-input no-margin">
        <input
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
          <span>範囲外整理 ({editor.outOfRangeStopData.totalCount})</span>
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
                  type="text"
                  bind:value={step.label}
                  placeholder="ステップ名"
                />
              </div>
              <FieldDropdown
                value={step.playAudioId ?? ""}
                options={editor.audioTargetOptions}
                ariaLabel="始発前ステップの音声"
                onchange={(val) => {
                  step.playAudioId = val || undefined;
                }}
              />
              <FieldDropdown
                value={step.setLcdGroupNo !== undefined
                  ? String(step.setLcdGroupNo)
                  : ""}
                options={editor.lcdGroupOptions}
                ariaLabel="始発前ステップのLCD"
                onchange={(val) => {
                  step.setLcdGroupNo = val ? Number(val) : undefined;
                }}
              />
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
          {@const expanded = Boolean(editor.expandedStopIds[stop.id])}
          {@const hasOverrides =
            Object.keys(stop.override?.phases ?? {}).length > 0 ||
            (stop.override?.afterSteps?.length ?? 0) > 0}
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
                aria-expanded={expanded}
                aria-label={expanded ? "子階層を閉じる" : "子階層を開く"}
                onclick={() => editor.toggleStopExpanded(stop.id)}
              >
                <i>{expanded ? "expand_more" : "chevron_right"}</i>
              </button>

              <span class="chip tiny border no-margin">#{idx + 1}</span>

              <div class="field border small stop-name-field no-margin">
                <input
                  type="text"
                  bind:value={stop.name}
                  aria-label="停留所名"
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

              {#if hasOverrides}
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
            {#if expanded}
              <div class="stop-child-panel">
                {#each activePhaseDefs as ph (ph.id)}
                  {@const ov = stop.override?.phases?.[ph.id]}
                  {@const enabledState =
                    ov?.enabled === true
                      ? "on"
                      : ov?.enabled === false
                        ? "off"
                        : "auto"}
                  <div class="row wrap phase-override-row">
                    <span class="chip tiny fill phase-badge no-margin">
                      {ph.label}
                    </span>

                    <FieldDropdown
                      value={enabledState}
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
                        value={ov?.audioTargetId ?? ""}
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
                      value={ov?.lcdGroupNo !== undefined
                        ? String(ov.lcdGroupNo)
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
                            type="text"
                            bind:value={ex.label}
                            placeholder="例外ステップ名"
                          />
                        </div>
                        <FieldDropdown
                          value={ex.playAudioId ?? ""}
                          options={editor.audioTargetOptions}
                          ariaLabel="例外ステップの音声"
                          onchange={(val) => {
                            ex.playAudioId = val || undefined;
                          }}
                        />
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
                        <FieldDropdown
                          value={ex.setLcdGroupNo !== undefined
                            ? String(ex.setLcdGroupNo)
                            : ""}
                          options={editor.lcdGroupOptions}
                          ariaLabel="例外ステップのLCD"
                          onchange={(val) => {
                            ex.setLcdGroupNo = val ? Number(val) : undefined;
                          }}
                        />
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
          type="text"
          bind:value={editor.newStopName}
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
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h6 class="small max no-margin">
        <i>bolt</i>
        <span>割り込み（降車ボタン等）</span>
      </h6>
      <button
        type="button"
        class="primary small"
        onclick={() => editor.addInterrupt()}
      >
        <i>add</i>
        <span>追加</span>
      </button>
    </div>

    <div class="small-space"></div>

    {#if preset.interrupts.length === 0}
      <p class="small-text muted-text no-margin">未登録</p>
    {:else}
      <div class="sub-step-list">
        {#each preset.interrupts as intr, idx (intr.id)}
          <div class="row wrap surface-container round small-padding">
            <div class="field border small max no-margin">
              <input
                type="text"
                bind:value={intr.label}
                aria-label="割り込みラベル"
                placeholder="ラベル"
              />
            </div>
            <FieldDropdown
              bind:value={intr.shortcutKey}
              options={editor.shortcutKeyOptions}
              ariaLabel="ショートカットキー"
            />
            <FieldDropdown
              value={intr.direction ?? "both"}
              options={interruptDirectionOptions}
              ariaLabel="対象方向"
              onchange={(val) => {
                intr.direction = val as AudioDirectionFilter;
              }}
            />
            <FieldDropdown
              value={intr.playAudioId ?? ""}
              options={editor.audioTargetOptions}
              ariaLabel="割り込み音声"
              onchange={(val) => {
                intr.playAudioId = val || undefined;
              }}
            />
            <FieldFileButton
              label="音声"
              icon="audio_file"
              accept="audio/*"
              disabled={editor.isConverting}
              variant="border small"
              onselect={(files) =>
                void editor.replaceInterruptAudio(idx, files)}
            />
            <FieldDropdown
              value={intr.lcdGroupNo !== undefined
                ? String(intr.lcdGroupNo)
                : ""}
              options={editor.lcdGroupOptions}
              ariaLabel="割り込みLCD"
              onchange={(val) => {
                intr.lcdGroupNo = val ? Number(val) : undefined;
              }}
            />
            <button
              type="button"
              class="circle border small"
              disabled={!intr.playAudioId}
              aria-label="割り込み音声を試聴"
              onclick={() =>
                editor.playTargetAudio(
                  intr.playAudioId,
                  intr.direction === "outbound" || intr.direction === "inbound"
                    ? intr.direction
                    : undefined,
                )}
            >
              <i>play_arrow</i>
            </button>
            <button
              type="button"
              class="circle transparent small"
              aria-label="割り込みを削除"
              onclick={() => editor.removeInterrupt(idx)}
            >
              <i>delete</i>
            </button>
          </div>
        {/each}
      </div>
    {/if}
  </article>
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

  .pattern-list {
    display: grid;
    gap: 0.6rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 26rem), 1fr));
  }

  .pattern-row {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .phase-audio-dropdown {
    flex: 1 1 12rem;
    min-width: 0;
  }

  .optdia-route-btn {
    align-items: center;
    display: flex;
    gap: 0.5rem;
    justify-content: flex-start;
    padding-inline: 0.75rem;
    width: 100%;
  }

  .optdia-route-dot {
    border-radius: 50%;
    flex-shrink: 0;
    height: 0.7rem;
    width: 0.7rem;
  }

  .optdia-route-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .optdia-route-picker {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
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
    flex: 1 1 10rem;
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

  .weekday-row {
    align-items: center;
    gap: 0.3rem;
  }

  .workspace-stack {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
</style>
