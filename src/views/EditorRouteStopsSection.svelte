<script lang="ts">
  // --- Imports ---

  import type { SegmentedItem } from "aquarim";
  import {
    Badge,
    Button,
    Card,
    Chip,
    FileTrigger,
    IconButton,
    SegmentedButton,
    Select,
    TextInput,
  } from "aquarim/svelte";
  import type {
    DirectionId,
    MasterStop,
    RoutePreset,
    StandardPhaseId,
  } from "../core/types.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";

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
    preset.doorOperationEnabled ? phaseDefs : [phaseDefs[0]!],
  );

  let currentDirConfig = $derived(preset.directions[editor.editingDirection]);
  let fareSlotMap = $derived(
    preset.layerSlots["fare"]?.directionItems?.[editor.editingDirection] ??
      (editor.editingDirection === "outbound"
        ? preset.layerSlots["fare"]?.items
        : undefined) ??
      {},
  );

  let directionSegments = $derived<readonly SegmentedItem<DirectionId>[]>(
    (["outbound", "inbound"] as const).map((dir) => ({
      value: dir,
      label:
        preset.directions[dir].label.trim() ||
        (dir === "inbound" ? "上り" : "下り"),
      badge: preset.directions[dir].stops.length,
    })),
  );

  let oppositeDirection = $derived<DirectionId>(
    editor.editingDirection === "outbound" ? "inbound" : "outbound",
  );
  let oppositeDirectionLabel = $derived(
    preset.directions[oppositeDirection]?.label.trim() ||
      (oppositeDirection === "inbound" ? "上り" : "下り"),
  );

  let isInheritingPreStartSteps = $derived(
    editor.editingDirection === "inbound" &&
      (currentDirConfig.preStartSteps?.length ?? 0) === 0 &&
      (preset.directions.outbound?.preStartSteps?.length ?? 0) > 0,
  );

  let isAudioSearchable = $derived(editor.audioTargetOptions.length >= 10);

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

<!-- 編集方向切替 & 階層型停留所リスト -->
<Card as="article" headingLevel={2} title="停留所" icon="alt_route">
  {#snippet headerActions()}
    {#if !editor.isSingleDirectionRoute || editor.oppositeDirectionUnlocked}
      <SegmentedButton
        value={editor.editingDirection}
        options={directionSegments}
        size="sm"
        ariaLabel="編集方向切替"
        onchange={(dir) => editor.selectEditingDirection(dir as DirectionId)}
      />
    {:else}
      <Chip
        label={`${currentDirConfig.label.trim() || (editor.editingDirection === "inbound" ? "上り" : "下り")} (${currentDirConfig.stops.length})`}
        tone="secondary"
      />
    {/if}

    <div class="dir-label-box">
      <TextInput
        bind:value={currentDirConfig.label}
        ariaLabel="方向の表示名"
        placeholder="方向名（例: 下り）"
      />
    </div>

    {#if editor.isSingleDirectionRoute && !editor.oppositeDirectionUnlocked}
      <Button
        variant="outlined"
        size="sm"
        icon="add"
        onclick={() => editor.unlockOppositeDirection()}
      >
        {oppositeDirectionLabel}を追加
      </Button>
    {/if}

    <Button
      variant="outlined"
      size="sm"
      icon="table_chart"
      onclick={() =>
        editor.fareStage.openDialog({
          slotKey: "fare",
          direction: editor.editingDirection,
        })}
    >
      運賃ステージ設定
    </Button>

    {#if editor.outOfRangeStopData.totalCount > 0}
      <Button
        variant="outlined"
        size="sm"
        icon="cleaning_services"
        onclick={() => editor.cleanupOutOfRangeStopData()}
      >
        範囲外整理 ({editor.outOfRangeStopData.totalCount})
      </Button>
    {/if}
  {/snippet}

  <div class="aq-stack aq-gap-4">
    <!-- 始発前の例外差し込みステップ -->
    <div class="aq-stack aq-gap-2 sub-panel">
      <div class="aq-cluster sub-panel-head">
        <strong class="sub-panel-title">始発前の放送</strong>
        <Button
          variant="outlined"
          size="sm"
          icon="add"
          onclick={() => editor.addPreStartStep()}
        >
          追加
        </Button>
      </div>

      {#if (currentDirConfig.preStartSteps ?? []).length > 0}
        <div class="aq-stack aq-gap-2">
          {#each currentDirConfig.preStartSteps ?? [] as step, sIdx (step.id)}
            <div class="aq-cluster sub-step-row">
              <div class="step-label-grow">
                <TextInput
                  bind:value={step.label}
                  ariaLabel="始発前ステップ名"
                  placeholder="ステップ名"
                />
              </div>

              <div class="step-select-grow">
                <Select
                  value={step.playAudioId ?? ""}
                  options={editor.audioTargetOptions}
                  searchable={isAudioSearchable}
                  ariaLabel="始発前ステップの音声"
                  full
                  onchange={(val) => {
                    step.playAudioId = String(val) || undefined;
                  }}
                />
              </div>

              <FileTrigger
                buttonLabel="音声"
                icon="audio_file"
                accept="audio/*"
                variant="outlined"
                disabled={editor.isConverting}
                onFiles={(files) =>
                  void editor.assignAudioFileToExceptionStep(step, files)}
              />

              <div class="step-lcd-select">
                <Select
                  value={step.setLcdGroupNo !== undefined
                    ? String(step.setLcdGroupNo)
                    : ""}
                  options={editor.lcdGroupOptions}
                  ariaLabel="始発前ステップのLCD"
                  full
                  onchange={(val) => {
                    const s = String(val);
                    step.setLcdGroupNo = s ? Number(s) : undefined;
                  }}
                />
              </div>

              <IconButton
                variant="outlined"
                size="sm"
                icon="play_arrow"
                ariaLabel="始発前ステップを試聴"
                disabled={!step.playAudioId || step.playAudioId === "__NONE__"}
                onclick={() =>
                  editor.playTargetAudio(
                    step.playAudioId,
                    editor.editingDirection,
                  )}
              />

              {#if editor.voicevox.status.available}
                <Button
                  variant="outlined"
                  size="sm"
                  icon="record_voice_over"
                  disabled={editor.voicevox.isSynthesizing ||
                    editor.voicevox.batchProgress !== null}
                  title="VOICEVOX でこのステップの音声を合成"
                  onclick={() =>
                    void editor.voicevox.synthesizeExceptionStep(step)}
                >
                  合成
                </Button>
              {/if}

              <IconButton
                icon="delete"
                size="sm"
                ariaLabel="始発前ステップを削除"
                onclick={() => editor.removePreStartStep(sIdx)}
              />
            </div>
          {/each}
        </div>
      {:else if isInheritingPreStartSteps}
        <p class="aq-muted sub-note">
          {preset.directions.outbound
            .label}の始発前設定を共通使用中（追加すると{currentDirConfig.label}専用で上書き）
        </p>
      {/if}
    </div>

    {#if editor.editingStops.length === 0}
      <p class="aq-muted sub-note">
        この方向の停留所がまだ登録されていません。上の「ダイヤ読込」または下の入力欄から停留所を追加してください。
      </p>
    {:else}
      <div class="aq-stack aq-gap-2">
        {#each editor.editingStops as stop, idx (stop.id)}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <div
            class="stop-card"
            role="region"
            aria-label={`${stop.name} の停留所設定`}
            ondragover={(e) => e.preventDefault()}
            ondrop={(e) =>
              editor.handleFileDrop(
                e,
                (files) => void editor.assignAudioFileToStop(stop, files),
              )}
          >
            <div class="aq-cluster stop-main-row">
              <IconButton
                icon={editor.expandedStopIds[stop.id]
                  ? "expand_more"
                  : "chevron_right"}
                size="sm"
                ariaLabel={editor.expandedStopIds[stop.id]
                  ? "詳細設定を閉じる"
                  : "詳細設定を開く"}
                pressed={Boolean(editor.expandedStopIds[stop.id])}
                onclick={() => editor.toggleStopExpanded(stop.id)}
              />

              <Badge value={`#${idx + 1}`} tone="neutral" />

              <div class="stop-name-field">
                <TextInput bind:value={stop.name} ariaLabel="停留所名" />
              </div>

              <div class="stop-reading-field">
                <TextInput
                  value={stop.reading ?? ""}
                  ariaLabel={`${stop.name} の読み仮名`}
                  placeholder="よみがな"
                  oninput={(raw) => {
                    const val = raw.trim();
                    stop.reading = val.length > 0 ? val : undefined;
                  }}
                />
              </div>

              <div class="stop-audio-field">
                <Select
                  value={stop.announceAudioId ?? ""}
                  options={editor.audioTargetOptions}
                  searchable={isAudioSearchable}
                  ariaLabel={`${stop.name} の次停留所案内音声`}
                  full
                  onchange={(val) => {
                    stop.announceAudioId = String(val) || undefined;
                  }}
                />
              </div>

              <FileTrigger
                buttonLabel="音声"
                icon="audio_file"
                accept="audio/*"
                variant="outlined"
                disabled={editor.isConverting}
                onFiles={(files) =>
                  void editor.assignAudioFileToStop(stop, files)}
              />

              {#if editor.voicevox.status.available}
                <Button
                  variant="outlined"
                  size="sm"
                  icon="record_voice_over"
                  disabled={editor.voicevox.isSynthesizing ||
                    editor.voicevox.batchProgress !== null}
                  title="VOICEVOX でこの停留所の案内音声を合成"
                  onclick={() =>
                    void editor.voicevox.synthesizeStop(
                      editor.editingDirection,
                      stop,
                    )}
                >
                  合成
                </Button>
              {/if}

              <IconButton
                variant="outlined"
                size="sm"
                icon="play_arrow"
                ariaLabel="案内音声を試聴"
                disabled={!stop.announceAudioId ||
                  stop.announceAudioId === "__NONE__"}
                onclick={() =>
                  editor.playTargetAudio(
                    stop.announceAudioId,
                    editor.editingDirection,
                  )}
              />

              {#if fareSlotMap[String(idx)]}
                <Chip
                  label={preset.images[fareSlotMap[String(idx)] ?? ""]
                    ?.originalName ?? "運賃切替"}
                  icon="payments"
                  tone="secondary"
                  onclick={() =>
                    editor.fareStage.openDialog({
                      slotKey: "fare",
                      direction: editor.editingDirection,
                      tab: "transitions",
                    })}
                />
              {/if}

              {#if hasStopOverrides(stop)}
                <Badge value="個別" tone="primary" />
              {/if}

              <IconButton
                icon="arrow_upward"
                size="sm"
                ariaLabel="上へ移動"
                disabled={idx === 0}
                onclick={() => editor.moveMasterStop(idx, -1)}
              />
              <IconButton
                icon="arrow_downward"
                size="sm"
                ariaLabel="下へ移動"
                disabled={idx === editor.editingStops.length - 1}
                onclick={() => editor.moveMasterStop(idx, 1)}
              />
              <IconButton
                icon="delete"
                size="sm"
                ariaLabel="停留所を削除"
                onclick={() => editor.removeMasterStop(idx)}
              />
            </div>

            {#if editor.expandedStopIds[stop.id]}
              <div class="aq-stack aq-gap-2 stop-child-panel">
                {#each activePhaseDefs as ph (ph.id)}
                  <div class="aq-cluster phase-override-row">
                    <span class="phase-badge">
                      <Badge value={ph.label} tone="secondary" />
                    </span>

                    <Select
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

                    <div class="step-select-grow">
                      <Select
                        value={stop.override?.phases?.[ph.id]?.audioTargetId ??
                          ""}
                        options={editor.audioTargetOptions}
                        searchable={isAudioSearchable}
                        ariaLabel={`${ph.label}の音声上書き`}
                        full
                        onchange={(val) => {
                          editor.setStopPhaseOverride(stop, ph.id, {
                            audioTargetId: String(val) || undefined,
                          });
                        }}
                      />
                    </div>

                    <FileTrigger
                      buttonLabel="音声"
                      icon="audio_file"
                      accept="audio/*"
                      variant="outlined"
                      disabled={editor.isConverting}
                      onFiles={(files) =>
                        void editor.assignAudioFileToStop(stop, files, ph.id)}
                    />

                    <Select
                      value={stop.override?.phases?.[ph.id]?.lcdGroupNo !==
                      undefined
                        ? String(stop.override?.phases?.[ph.id]?.lcdGroupNo)
                        : ""}
                      options={editor.lcdGroupOptions}
                      ariaLabel={`${ph.label}のLCD上書き`}
                      onchange={(val) => {
                        const s = String(val);
                        editor.setStopPhaseOverride(stop, ph.id, {
                          lcdGroupNo: s ? Number(s) : undefined,
                        });
                      }}
                    />
                  </div>
                {/each}

                <div class="aq-cluster sub-panel-head">
                  <strong class="sub-panel-title">直後の追加放送</strong>
                  <Button
                    variant="outlined"
                    size="sm"
                    icon="add"
                    onclick={() => editor.addStopAfterStep(stop)}
                  >
                    追加
                  </Button>
                </div>

                {#if (stop.override?.afterSteps ?? []).length > 0}
                  <div class="aq-stack aq-gap-2">
                    {#each stop.override?.afterSteps ?? [] as ex, exIdx (ex.id)}
                      <div class="aq-cluster sub-step-row">
                        <div class="step-label-grow">
                          <TextInput
                            bind:value={ex.label}
                            ariaLabel="例外ステップ名"
                            placeholder="例外ステップ名"
                          />
                        </div>

                        <div class="step-select-grow">
                          <Select
                            value={ex.playAudioId ?? ""}
                            options={editor.audioTargetOptions}
                            searchable={isAudioSearchable}
                            ariaLabel="例外ステップの音声"
                            full
                            onchange={(val) => {
                              ex.playAudioId = String(val) || undefined;
                            }}
                          />
                        </div>

                        <FileTrigger
                          buttonLabel="音声"
                          icon="audio_file"
                          accept="audio/*"
                          variant="outlined"
                          disabled={editor.isConverting}
                          onFiles={(files) =>
                            void editor.assignAudioFileToExceptionStep(
                              ex,
                              files,
                            )}
                        />

                        <div class="step-lcd-select">
                          <Select
                            value={ex.setLcdGroupNo !== undefined
                              ? String(ex.setLcdGroupNo)
                              : ""}
                            options={editor.lcdGroupOptions}
                            ariaLabel="例外ステップのLCD"
                            full
                            onchange={(val) => {
                              const s = String(val);
                              ex.setLcdGroupNo = s ? Number(s) : undefined;
                            }}
                          />
                        </div>

                        <IconButton
                          variant="outlined"
                          size="sm"
                          icon="play_arrow"
                          ariaLabel="例外ステップを試聴"
                          disabled={!ex.playAudioId ||
                            ex.playAudioId === "__NONE__"}
                          onclick={() =>
                            editor.playTargetAudio(
                              ex.playAudioId,
                              editor.editingDirection,
                            )}
                        />

                        {#if editor.voicevox.status.available}
                          <Button
                            variant="outlined"
                            size="sm"
                            icon="record_voice_over"
                            disabled={editor.voicevox.isSynthesizing ||
                              editor.voicevox.batchProgress !== null}
                            title="VOICEVOX でこの例外ステップの音声を合成"
                            onclick={() =>
                              void editor.voicevox.synthesizeExceptionStep(ex)}
                          >
                            合成
                          </Button>
                        {/if}

                        <IconButton
                          icon="delete"
                          size="sm"
                          ariaLabel="例外ステップを削除"
                          onclick={() =>
                            editor.removeStopAfterStep(stop, exIdx)}
                        />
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

    <div class="aq-cluster add-stop-row">
      <div class="step-label-grow">
        <TextInput
          bind:value={editor.newStopName}
          ariaLabel="追加する停留所名"
          placeholder="新規追加する停留所名"
          onEnter={() => editor.addMasterStop()}
        />
      </div>
      <Button
        variant="outlined"
        size="sm"
        icon="add"
        onclick={() => editor.addMasterStop()}
      >
        停留所を追加
      </Button>
    </div>
  </div>
</Card>

<style>
  .add-stop-row,
  .phase-override-row,
  .stop-main-row,
  .sub-step-row {
    align-items: center;
  }

  .dir-label-box {
    max-inline-size: 9.5rem;
  }

  .phase-badge {
    min-inline-size: 4rem;
  }

  .step-label-grow {
    flex: 1 1 10rem;
    min-inline-size: 0;
  }

  .step-lcd-select {
    flex: 0.85 1 9.5rem;
    min-inline-size: 0;
  }

  .step-select-grow {
    flex: 1.2 1 12rem;
    min-inline-size: 0;
  }

  .stop-audio-field {
    flex: 1.3 1 13rem;
    min-inline-size: 0;
  }

  .stop-card,
  .sub-panel {
    padding: var(--aq-space-2) var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .stop-child-panel {
    margin-block-start: var(--aq-space-2);
    padding-block-start: var(--aq-space-2);
    border-block-start: 1px solid var(--outline-variant);
  }

  .stop-name-field {
    flex: 1 1 9.5rem;
    min-inline-size: 0;
  }

  .stop-reading-field {
    flex: 0.85 1 7.5rem;
    min-inline-size: 0;
  }

  .sub-note {
    margin: 0;
    font-size: 0.85rem;
  }

  .sub-panel-head {
    justify-content: space-between;
    align-items: center;
  }

  .sub-panel-title {
    font-size: 0.86rem;
  }
</style>
