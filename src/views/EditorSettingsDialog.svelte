<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import {
    DEFAULT_CUSTOM_COLOR,
    DEFAULT_ROUTE_COLOR,
    type OutOfRangeStopDataSummary,
    PresetService,
  } from "../core/preset";
  import type { RoutePreset } from "../core/types";
  import { EditorSettingsState } from "../states/editorSettingsState.svelte";

  // --- Props ---

  let {
    open = $bindable(false),
    preset = $bindable(),
    timetableCsv = $bindable(""),
    masterStops,
    outOfRangeStopData = {
      layerItemCount: 0,
      audioItemCount: 0,
      lcdOverrideCount: 0,
      ghostActionCount: 0,
      totalCount: 0,
    },
    isConverting = false,
    onloadcsv,
    oncleanupoutofrange,
    onregisteraudio,
    onplayaudio,
    onpruneimages,
    onpruneaudios,
  }: {
    open: boolean;
    preset: RoutePreset;
    timetableCsv: string;
    masterStops: string[];
    outOfRangeStopData?: OutOfRangeStopDataSummary;
    isConverting?: boolean;
    onloadcsv: (files: FileList) => void;
    oncleanupoutofrange?: () => void;
    onregisteraudio: (file: File) => Promise<string | null>;
    onplayaudio: (playAudioSlots?: string[], directAudioId?: string) => void;
    onpruneimages: () => void;
    onpruneaudios: () => void;
  } = $props();

  // --- State ---

  const state = new EditorSettingsState({
    getPreset: () => preset,
    getMasterStops: () => masterStops,
    onRegisterAudio: (file) => onregisteraudio(file),
    onPruneImages: () => onpruneimages(),
    onPruneAudios: () => onpruneaudios(),
  });

  // --- Derived ---

  let sortedLcdGroups = $derived(
    PresetService.getSortedGroupEntries(preset.lcdGroups),
  );
  let sortedAudioGroups = $derived(
    PresetService.getSortedGroupEntries(preset.audioGroups),
  );
</script>

<!-- プリセット詳細設定モーダル -->
<div
  class="overlay"
  class:active={open}
  role="presentation"
  onclick={() => (open = false)}
></div>

<dialog class="modal surface-container settings-modal" class:active={open}>
  <div class="row">
    <h6 class="small max no-margin">プリセット詳細設定</h6>
    <button
      type="button"
      class="circle transparent"
      aria-label="閉じる"
      onclick={() => (open = false)}
    >
      <i>close</i>
    </button>
  </div>

  <div class="tabs left-align scroll">
    <a
      href="#tab-general"
      class:active={state.activeTab === "general"}
      onclick={(e) => state.selectTab(e, "general")}
    >
      <i>tune</i>
      <span>基本・ダイヤ</span>
    </a>
    <a
      href="#tab-lcd"
      class:active={state.activeTab === "lcd"}
      onclick={(e) => state.selectTab(e, "lcd")}
    >
      <i>tv</i>
      <span>LCDグループ</span>
    </a>
    <a
      href="#tab-slots"
      class:active={state.activeTab === "slots"}
      onclick={(e) => state.selectTab(e, "slots")}
    >
      <i>layers</i>
      <span>レイヤー・音声枠</span>
    </a>
    <a
      href="#tab-audio-groups"
      class:active={state.activeTab === "audioGroups"}
      onclick={(e) => state.selectTab(e, "audioGroups")}
    >
      <i>queue_music</i>
      <span>音声グループ</span>
    </a>
    <a
      href="#tab-phases"
      class:active={state.activeTab === "phases"}
      onclick={(e) => state.selectTab(e, "phases")}
    >
      <i>route</i>
      <span>進行ルール</span>
    </a>
    <a
      href="#tab-actions"
      class:active={state.activeTab === "actions"}
      onclick={(e) => state.selectTab(e, "actions")}
    >
      <i>bolt</i>
      <span>例外・割り込み</span>
    </a>
  </div>

  <div class="small-space"></div>

  <div class="modal-body scroll">
    {#if state.activeTab === "general"}
      <!-- 基本設定・時刻表CSV -->
      <div class="general-meta-grid">
        <div class="field label border no-margin">
          <input
            id="editor-preset-name"
            type="text"
            bind:value={preset.meta.name}
          />
          <label for="editor-preset-name">プリセット名</label>
        </div>

        <div class="field label border no-margin">
          <input
            id="editor-preset-route-name"
            type="text"
            bind:value={preset.meta.routeName}
            placeholder="例: 町林循環線"
          />
          <label for="editor-preset-route-name">路線名（routeName）</label>
        </div>

        <div
          class="color-setting-card surface-container-low round small-padding"
        >
          <div class="small-text bold">路線カラー（routeColor）</div>
          <div class="row compact-row top-margin-sm">
            <button
              type="button"
              class="circle small border color-swatch"
              style:background-color={PresetService.normalizeHexColor(
                preset.meta.routeColor,
                DEFAULT_ROUTE_COLOR,
              )}
              title="路線カラーを選択"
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
                aria-label="路線カラー HEX コード"
                bind:value={preset.meta.routeColor}
                onchange={() => {
                  preset.meta.routeColor = PresetService.normalizeHexColor(
                    preset.meta.routeColor,
                    DEFAULT_ROUTE_COLOR,
                  );
                }}
              />
            </div>
            <button
              type="button"
              class="circle transparent small"
              title="既定色に戻す"
              aria-label="路線カラーを既定色に戻す"
              onclick={() => (preset.meta.routeColor = DEFAULT_ROUTE_COLOR)}
            >
              <i>restart_alt</i>
            </button>
          </div>
        </div>

        <div
          class="color-setting-card surface-container-low round small-padding"
        >
          <div class="small-text bold">カスタムテーマカラー（customColor）</div>
          <div class="row compact-row top-margin-sm">
            <button
              type="button"
              class="circle small border color-swatch"
              style:background-color={PresetService.normalizeHexColor(
                preset.meta.customColor,
                DEFAULT_CUSTOM_COLOR,
              )}
              title="カスタムテーマカラーを選択"
              aria-label="カスタムテーマカラーを選択"
            >
              <input
                type="color"
                aria-label="カスタムテーマカラーピッカー"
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
                aria-label="カスタムテーマカラー HEX コード"
                bind:value={preset.meta.customColor}
                onchange={() => {
                  preset.meta.customColor = PresetService.normalizeHexColor(
                    preset.meta.customColor,
                    DEFAULT_CUSTOM_COLOR,
                  );
                }}
              />
            </div>
            <button
              type="button"
              class="circle transparent small"
              title="既定色に戻す"
              aria-label="カスタムテーマカラーを既定色に戻す"
              onclick={() => (preset.meta.customColor = DEFAULT_CUSTOM_COLOR)}
            >
              <i>restart_alt</i>
            </button>
          </div>
        </div>
      </div>

      <div class="space"></div>

      <div class="row wrap">
        <span class="small-text bold max"
          >時刻表CSV（停留所数: {masterStops.length}）</span
        >
        {#if outOfRangeStopData.totalCount > 0 && oncleanupoutofrange}
          <button
            type="button"
            class="border small"
            onclick={() => oncleanupoutofrange()}
            title="現在の停留所数を超えているレイヤー・音声・LCD上書き・幽霊例外ステップを一括削除します"
          >
            <i>cleaning_services</i>
            <span>範囲外データを整理 ({outOfRangeStopData.totalCount}件)</span>
          </button>
        {/if}
        <FieldFileButton
          label="CSV読込"
          icon="upload_file"
          accept=".csv,text/csv"
          onselect={onloadcsv}
        />
      </div>

      {#if outOfRangeStopData.totalCount > 0}
        <div class="small-space"></div>
        <div class="surface-container-low round small-padding small-text">
          停留所数の減少により、範囲外の孤立データが {outOfRangeStopData.totalCount}
          件残っています（レイヤー {outOfRangeStopData.layerItemCount} / 音声 {outOfRangeStopData.audioItemCount}
          / LCD上書き {outOfRangeStopData.lcdOverrideCount} / 例外ステップ {outOfRangeStopData.ghostActionCount}）。「範囲外データを整理」で未使用アセットごと整理できます。
        </div>
      {/if}

      <div class="small-space"></div>

      <div class="field textarea border">
        <textarea
          rows="8"
          aria-label="時刻表 CSV"
          bind:value={timetableCsv}
          placeholder="OptDia形式のCSVを貼り付け、または上のボタンから読込"
        ></textarea>
      </div>
    {:else if state.activeTab === "lcd"}
      <!-- LCDグループ管理 -->
      <div class="row">
        <span class="small-text max"
          >車内LCDの表示パターン単位を管理します。スライド内容や画像はメイン画面の右ペインから編集できます。</span
        >
        <button
          type="button"
          class="primary small"
          onclick={() => state.addLcdGroup()}
        >
          <i>add</i>
          <span>グループ追加</span>
        </button>
      </div>

      <div class="small-space"></div>

      {#each sortedLcdGroups as [groupNo, grp], idx (groupNo)}
        <article
          class="surface-container-low round small-padding bottom-margin"
        >
          <div class="row wrap">
            <span class="chip fill small bold">#{groupNo}</span>
            <div class="field border small max no-margin">
              <input
                type="text"
                bind:value={grp.name}
                placeholder="グループ名"
              />
            </div>
            <label class="checkbox">
              <input type="checkbox" bind:checked={grp.loop} />
              <span class="small-text">ループ</span>
            </label>
            <span class="small-text">スライド {grp.slides.length} 枚</span>
            <button
              type="button"
              class="circle transparent small"
              disabled={idx === 0}
              aria-label="グループを上へ移動"
              title="上へ移動"
              onclick={() => state.moveLcdGroup(groupNo, -1)}
            >
              <i>arrow_upward</i>
            </button>
            <button
              type="button"
              class="circle transparent small"
              disabled={idx === sortedLcdGroups.length - 1}
              aria-label="グループを下へ移動"
              title="下へ移動"
              onclick={() => state.moveLcdGroup(groupNo, 1)}
            >
              <i>arrow_downward</i>
            </button>
            <button
              type="button"
              class="circle transparent small"
              disabled={sortedLcdGroups.length <= 1}
              aria-label="グループを削除"
              onclick={() => state.removeLcdGroup(groupNo)}
            >
              <i>delete</i>
            </button>
          </div>
        </article>
      {/each}
    {:else if state.activeTab === "slots"}
      <!-- 画像レイヤースロット管理 -->
      <div class="row">
        <h6 class="small max no-margin">画像レイヤー枠</h6>
        <div class="field border small no-margin">
          <input
            type="text"
            bind:value={state.newLayerName}
            placeholder="新規レイヤー名"
          />
        </div>
        <button
          type="button"
          class="primary small"
          onclick={() => state.addLayerSlot()}
        >
          <i>add</i>
          <span>追加</span>
        </button>
      </div>

      <div class="small-space"></div>

      {#each Object.entries(preset.layerSlots) as [slotKey, slot] (slotKey)}
        <article
          class="surface-container-low round small-padding bottom-margin"
        >
          <div class="row wrap">
            <code class="small-text">{slotKey}</code>
            <div class="field border small max no-margin">
              <input type="text" bind:value={slot.name} placeholder="表示名" />
            </div>
            <label class="checkbox">
              <input type="checkbox" bind:checked={slot.linkedToCsvStop} />
              <span class="small-text">停留所連動</span>
            </label>
            <FieldDropdown
              value={slot.defaultItemId ?? ""}
              options={state.imageOptions}
              label="既定画像"
              onchange={(val) => {
                slot.defaultItemId = val;
                onpruneimages();
              }}
            />
            <button
              type="button"
              class="circle transparent small"
              aria-label="レイヤー枠を削除"
              onclick={() => state.removeLayerSlot(slotKey)}
            >
              <i>delete</i>
            </button>
          </div>
        </article>
      {/each}

      <div class="space"></div>
      <hr />
      <div class="space"></div>

      <!-- 音声スロット管理 -->
      <div class="row">
        <h6 class="small max no-margin">音声スロット枠</h6>
        <div class="field border small no-margin">
          <input
            type="text"
            bind:value={state.newAudioSlotName}
            placeholder="新規音声枠名"
          />
        </div>
        <button
          type="button"
          class="primary small"
          onclick={() => state.addAudioSlot()}
        >
          <i>add</i>
          <span>追加</span>
        </button>
      </div>

      <div class="small-space"></div>

      {#each Object.entries(preset.audioSlots) as [slotKey, slot] (slotKey)}
        <article
          class="surface-container-low round small-padding bottom-margin"
        >
          <div class="row wrap">
            <code class="small-text">{slotKey}</code>
            <div class="field border small max no-margin">
              <input type="text" bind:value={slot.name} placeholder="表示名" />
            </div>
            <label class="checkbox">
              <input type="checkbox" bind:checked={slot.linkedToCsvStop} />
              <span class="small-text">停留所連動</span>
            </label>
            <label class="checkbox">
              <input type="checkbox" bind:checked={slot.inheritPrevious} />
              <span class="small-text">直前を継承</span>
            </label>
            <FieldDropdown
              value={slot.defaultItemId ?? ""}
              options={state.audioTargetOptions}
              label="既定音声"
              onchange={(val) => {
                slot.defaultItemId = val;
                onpruneaudios();
              }}
            />
            <button
              type="button"
              class="circle transparent small"
              aria-label="音声枠を削除"
              onclick={() => state.removeAudioSlot(slotKey)}
            >
              <i>delete</i>
            </button>
          </div>
        </article>
      {/each}
    {:else if state.activeTab === "audioGroups"}
      <!-- 音声グループ管理 -->
      <div class="row">
        <span class="small-text max"
          >複数の音声を順番に連続再生するグループ（例：チャイム＋案内放送）を定義します。</span
        >
        <button
          type="button"
          class="primary small"
          onclick={() => state.addAudioGroup()}
        >
          <i>add</i>
          <span>グループ追加</span>
        </button>
      </div>

      <div class="small-space"></div>

      {#if sortedAudioGroups.length === 0}
        <p class="small-text">音声グループはまだありません。</p>
      {:else}
        {#each sortedAudioGroups as [groupNo, grp], groupIdx (groupNo)}
          <article
            class="surface-container-low round small-padding bottom-margin"
          >
            <div class="row wrap">
              <span class="chip fill small bold">#{groupNo}</span>
              <div class="field border small max no-margin">
                <input
                  type="text"
                  bind:value={grp.name}
                  placeholder="グループ名"
                />
              </div>
              <button
                type="button"
                class="circle transparent small"
                disabled={groupIdx === 0}
                aria-label="音声グループを上へ移動"
                title="上へ移動"
                onclick={() => state.moveAudioGroup(groupNo, -1)}
              >
                <i>arrow_upward</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                disabled={groupIdx === sortedAudioGroups.length - 1}
                aria-label="音声グループを下へ移動"
                title="下へ移動"
                onclick={() => state.moveAudioGroup(groupNo, 1)}
              >
                <i>arrow_downward</i>
              </button>
              <button
                type="button"
                class="circle border small"
                title="グループを試聴"
                aria-label="グループを試聴"
                onclick={() => onplayaudio([], `group:${groupNo}`)}
              >
                <i>play_arrow</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                aria-label="音声グループを削除"
                onclick={() => state.removeAudioGroup(groupNo)}
              >
                <i>delete</i>
              </button>
            </div>

            <div class="small-space"></div>

            {#if grp.audioIds.length === 0}
              <p class="small-text no-margin">音声が登録されていません。</p>
            {:else}
              <ul class="list no-space">
                {#each grp.audioIds as audioId, idx (`${audioId}-${idx}`)}
                  <li class="row small-padding">
                    <span class="small-text">{idx + 1}.</span>
                    <span class="max truncate small-text"
                      >{preset.audios[audioId]?.originalName ?? audioId}</span
                    >
                    <button
                      type="button"
                      class="circle transparent small"
                      disabled={idx === 0}
                      aria-label="上へ移動"
                      onclick={() => state.moveGroupAudio(groupNo, idx, -1)}
                    >
                      <i>arrow_upward</i>
                    </button>
                    <button
                      type="button"
                      class="circle transparent small"
                      disabled={idx === grp.audioIds.length - 1}
                      aria-label="下へ移動"
                      onclick={() => state.moveGroupAudio(groupNo, idx, 1)}
                    >
                      <i>arrow_downward</i>
                    </button>
                    <button
                      type="button"
                      class="circle transparent small"
                      aria-label="除外"
                      onclick={() => state.removeGroupAudioAt(groupNo, idx)}
                    >
                      <i>close</i>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}

            <div class="small-space"></div>

            <div class="row wrap">
              <FieldDropdown
                value={state.pendingGroupAudioId[groupNo] ?? ""}
                options={state.singleAudioOptions}
                full={true}
                onchange={(val) => {
                  state.pendingGroupAudioId[groupNo] = val;
                }}
              />
              <button
                type="button"
                class="border small"
                disabled={!state.pendingGroupAudioId[groupNo]}
                onclick={() => state.appendExistingAudioToGroup(groupNo)}
              >
                <i>add</i>
                <span>既存を追加</span>
              </button>
              <FieldFileButton
                label="ファイルから追加"
                icon="audio_file"
                accept="audio/*"
                multiple={true}
                disabled={isConverting}
                onselect={(files) =>
                  state.appendFileAudioToGroup(groupNo, files)}
              />
            </div>
          </article>
        {/each}
      {/if}
    {:else if state.activeTab === "phases"}
      <!-- 進行フェーズ管理 -->
      <div class="row wrap">
        <span class="small-text max"
          >1停留所あたりの基本進行パターンを定義します。</span
        >
        <button
          type="button"
          class="border small"
          onclick={() => {
            preset.progressionPhases =
              PresetService.createPhaseTemplate("1-step");
          }}
        >
          1段階テンプレ
        </button>
        <button
          type="button"
          class="border small"
          onclick={() => {
            preset.progressionPhases =
              PresetService.createPhaseTemplate("3-step");
          }}
        >
          3段階テンプレ
        </button>
        <button
          type="button"
          class="primary small"
          onclick={() => state.addPhase()}
        >
          <i>add</i>
          <span>フェーズ追加</span>
        </button>
      </div>

      <div class="small-space"></div>

      {#each preset.progressionPhases as phase, idx (phase.id)}
        <article
          class="surface-container-low round small-padding bottom-margin"
        >
          <div class="row wrap">
            <span class="chip fill small bold">{idx + 1}</span>
            <div class="field border small max no-margin">
              <input
                type="text"
                bind:value={phase.label}
                placeholder="フェーズ名"
              />
            </div>
            <FieldDropdown
              value={phase.lcdGroupNo !== undefined
                ? String(phase.lcdGroupNo)
                : ""}
              options={state.lcdGroupOptions}
              label="既定LCD"
              onchange={(val) => {
                phase.lcdGroupNo = val ? Number(val) : undefined;
              }}
            />
            <button
              type="button"
              class="circle transparent small"
              disabled={idx === 0}
              aria-label="上へ"
              onclick={() => state.movePhase(idx, -1)}
            >
              <i>arrow_upward</i>
            </button>
            <button
              type="button"
              class="circle transparent small"
              disabled={idx === preset.progressionPhases.length - 1}
              aria-label="下へ"
              onclick={() => state.movePhase(idx, 1)}
            >
              <i>arrow_downward</i>
            </button>
            <button
              type="button"
              class="circle transparent small"
              disabled={preset.progressionPhases.length <= 1}
              aria-label="削除"
              onclick={() => state.removePhase(idx)}
            >
              <i>delete</i>
            </button>
          </div>

          <div class="small-space"></div>

          <div class="row wrap">
            <span class="small-text bold">適用停留所:</span>
            <label class="checkbox">
              <input type="checkbox" bind:checked={phase.applyAtFirstStop} />
              <span class="small-text">始発</span>
            </label>
            <label class="checkbox">
              <input type="checkbox" bind:checked={phase.applyAtMiddleStops} />
              <span class="small-text">途中</span>
            </label>
            <label class="checkbox">
              <input type="checkbox" bind:checked={phase.applyAtLastStop} />
              <span class="small-text">終点</span>
            </label>
          </div>

          {#if Object.keys(preset.audioSlots).length > 0}
            <div class="small-space"></div>
            <div class="row wrap">
              <span class="small-text bold">再生音声枠:</span>
              {#each Object.entries(preset.audioSlots) as [slotKey, slot] (slotKey)}
                <label class="checkbox">
                  <input
                    type="checkbox"
                    checked={phase.playAudioSlots.includes(slotKey)}
                    onchange={(e) => {
                      phase.playAudioSlots = PresetService.toggleKeyInList(
                        phase.playAudioSlots,
                        slotKey,
                        e.currentTarget.checked,
                      );
                    }}
                  />
                  <span class="small-text">{slot.name}</span>
                </label>
              {/each}
            </div>
          {/if}
        </article>
      {/each}
    {:else if state.activeTab === "actions"}
      <!-- 例外差し込みステップ管理 -->
      <div class="row">
        <h6 class="small max no-margin">
          例外差し込みステップ（業務放送など）
        </h6>
        <button
          type="button"
          class="primary small"
          onclick={() => PresetService.addExceptionStep(preset)}
        >
          <i>add</i>
          <span>ステップ追加</span>
        </button>
      </div>

      <div class="small-space"></div>

      {#if preset.actions.length === 0}
        <p class="small-text">例外ステップはありません。</p>
      {:else}
        {#each preset.actions as step, idx (`action-${idx}`)}
          <article
            class="surface-container-low round small-padding bottom-margin"
          >
            <div class="row wrap">
              <div class="field border small max no-margin">
                <input
                  type="text"
                  bind:value={step.label}
                  placeholder="ステップ名"
                />
              </div>
              <FieldDropdown
                value={String(step.insertAfterStopIdx ?? -1)}
                options={state.insertPositionOptions}
                label="差し込み位置"
                onchange={(val) => {
                  step.insertAfterStopIdx = Number(val);
                }}
              />
              <FieldDropdown
                value={step.setLcdGroupNo !== undefined
                  ? String(step.setLcdGroupNo)
                  : ""}
                options={state.lcdGroupOptions}
                label="LCDグループ"
                onchange={(val) => {
                  step.setLcdGroupNo = val ? Number(val) : undefined;
                }}
              />
              <button
                type="button"
                class="circle transparent small"
                title="複製"
                aria-label="複製"
                onclick={() => state.duplicateActionStep(idx)}
              >
                <i>content_copy</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                disabled={idx === 0}
                aria-label="上へ"
                onclick={() => PresetService.moveActionStep(preset, idx, -1)}
              >
                <i>arrow_upward</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                disabled={idx === preset.actions.length - 1}
                aria-label="下へ"
                onclick={() => PresetService.moveActionStep(preset, idx, 1)}
              >
                <i>arrow_downward</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                aria-label="削除"
                onclick={() => {
                  PresetService.removeActionStep(preset, idx);
                  onpruneaudios();
                }}
              >
                <i>delete</i>
              </button>
            </div>

            <div class="small-space"></div>

            <div class="row wrap">
              <FieldDropdown
                value={step.playAudioId ?? ""}
                options={state.audioTargetOptions}
                label="直接指定音声"
                full={true}
                onchange={(val) => {
                  step.playAudioId = val || undefined;
                  onpruneaudios();
                }}
              />
              <FieldFileButton
                label={step.playAudioId ? "差し替え" : "設定"}
                icon="audio_file"
                accept="audio/*"
                disabled={isConverting}
                onselect={(files) => state.replaceActionDirectAudio(idx, files)}
              />
              <button
                type="button"
                class="circle border small"
                title="試聴"
                aria-label="試聴"
                onclick={() =>
                  onplayaudio(step.playAudioSlots, step.playAudioId)}
              >
                <i>play_arrow</i>
              </button>
            </div>

            {#if Object.keys(preset.audioSlots).length > 0}
              <div class="small-space"></div>
              <div class="row wrap">
                <span class="small-text bold">併用音声枠:</span>
                {#each Object.entries(preset.audioSlots) as [slotKey, slot] (slotKey)}
                  <label class="checkbox">
                    <input
                      type="checkbox"
                      checked={(step.playAudioSlots ?? []).includes(slotKey)}
                      onchange={(e) => {
                        step.playAudioSlots = PresetService.toggleKeyInList(
                          step.playAudioSlots,
                          slotKey,
                          e.currentTarget.checked,
                        );
                      }}
                    />
                    <span class="small-text">{slot.name}</span>
                  </label>
                {/each}
              </div>
            {/if}

            {#if state.manualLayerSlots.length > 0}
              <div class="small-space"></div>
              <div class="manual-layer-ops">
                <span class="small-text bold">非連動レイヤー操作:</span>
                {#each state.manualLayerSlots as [slotKey, slot] (slotKey)}
                  {@const opMode = state.getExceptionLayerMode(step, slotKey)}
                  {@const opVal = step.setLayers?.[slotKey]}
                  <div class="row wrap compact-row">
                    <span class="small-text">{slot.name}</span>
                    <FieldDropdown
                      value={opMode}
                      options={state.layerOpModeOptions}
                      ariaLabel={`${slot.name} の操作`}
                      onchange={(mode) =>
                        state.setExceptionLayerMode(step, slotKey, mode)}
                    />
                    {#if opMode === "number"}
                      <div class="field border small no-margin layer-num-field">
                        <input
                          type="number"
                          min="0"
                          step="1"
                          aria-label={`${slot.name} の指定番号`}
                          value={typeof opVal === "number" ? opVal : 0}
                          onchange={(e) =>
                            state.setExceptionLayerNumber(
                              step,
                              slotKey,
                              e.currentTarget.value,
                            )}
                        />
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          </article>
        {/each}
      {/if}

      <div class="space"></div>
      <hr />
      <div class="space"></div>

      <!-- 割り込みアクション（降車ボタン等）管理 -->
      <div class="row">
        <h6 class="small max no-margin">割り込みアクション（降車ボタン等）</h6>
        <button
          type="button"
          class="primary small"
          onclick={() => state.addInterrupt()}
        >
          <i>add</i>
          <span>割り込み追加</span>
        </button>
      </div>

      <div class="small-space"></div>

      {#if preset.interrupts.length === 0}
        <p class="small-text">割り込みアクションはありません。</p>
      {:else}
        {#each preset.interrupts as intr, idx (intr.id)}
          <article
            class="surface-container-low round small-padding bottom-margin"
          >
            <div class="row wrap">
              <div class="field border small max no-margin">
                <input
                  type="text"
                  bind:value={intr.label}
                  placeholder="表示ラベル"
                />
              </div>
              <FieldDropdown
                bind:value={intr.shortcutKey}
                options={state.shortcutKeyOptions}
                label="キー"
              />
              <FieldDropdown
                value={intr.lcdGroupNo !== undefined
                  ? String(intr.lcdGroupNo)
                  : ""}
                options={state.lcdGroupOptions}
                label="LCDグループ"
                onchange={(val) => {
                  intr.lcdGroupNo = val ? Number(val) : undefined;
                }}
              />
              <button
                type="button"
                class="circle transparent small"
                aria-label="削除"
                onclick={() => state.removeInterrupt(idx)}
              >
                <i>delete</i>
              </button>
            </div>

            <div class="small-space"></div>

            <div class="row wrap">
              <FieldDropdown
                value={intr.playAudioId ?? ""}
                options={state.audioTargetOptions}
                label="直接指定音声"
                full={true}
                onchange={(val) => {
                  intr.playAudioId = val || undefined;
                  onpruneaudios();
                }}
              />
              <FieldFileButton
                label={intr.playAudioId ? "差し替え" : "設定"}
                icon="audio_file"
                accept="audio/*"
                disabled={isConverting}
                onselect={(files) =>
                  state.replaceInterruptDirectAudio(idx, files)}
              />
              <button
                type="button"
                class="circle border small"
                title="試聴"
                aria-label="試聴"
                onclick={() =>
                  onplayaudio(intr.playAudioSlots, intr.playAudioId)}
              >
                <i>play_arrow</i>
              </button>
            </div>

            {#if Object.keys(preset.audioSlots).length > 0}
              <div class="small-space"></div>
              <div class="row wrap">
                <span class="small-text bold">併用音声枠:</span>
                {#each Object.entries(preset.audioSlots) as [slotKey, slot] (slotKey)}
                  <label class="checkbox">
                    <input
                      type="checkbox"
                      checked={intr.playAudioSlots.includes(slotKey)}
                      onchange={(e) => {
                        intr.playAudioSlots = PresetService.toggleKeyInList(
                          intr.playAudioSlots,
                          slotKey,
                          e.currentTarget.checked,
                        );
                      }}
                    />
                    <span class="small-text">{slot.name}</span>
                  </label>
                {/each}
              </div>
            {/if}
          </article>
        {/each}
      {/if}
    {/if}
  </div>
</dialog>

<style>
  .color-setting-card {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .color-swatch {
    flex-shrink: 0;
    margin: 0;
    overflow: hidden;
    position: relative;
  }

  .compact-row {
    align-items: center;
    gap: 0.45rem;
  }

  .general-meta-grid {
    display: grid;
    gap: 0.85rem;
    grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
  }

  .layer-num-field {
    inline-size: 5.5rem;
  }

  .manual-layer-ops {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .modal-body {
    max-block-size: 65vh;
    overflow-y: auto;
    padding-block-end: 0.75rem;
    padding-inline-end: 0.25rem;
  }

  .settings-modal {
    inline-size: min(92vw, 56rem);
    max-block-size: 88vh;
  }

  .top-margin-sm {
    margin-top: 0.2rem;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
