<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import { PresetService } from "../core/preset";
  import type { RoutePreset } from "../core/types";
  import type { EditorState } from "../states/editorState.svelte";

  // --- Props ---

  let {
    preset = $bindable(),
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();
</script>

<!-- ワークスペース③：音声（Audio Library） -->
<div class="workspace-stack">
  <!-- 標準共通音声スロット（開扉音・閉扉音・チャイム・既定LCD） -->
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h6 class="small max no-margin">
        <i>campaign</i>
        <span>標準サイクル共通音声・既定 LCD</span>
      </h6>
      <button
        type="button"
        class="border small no-margin"
        onclick={() => editor.stopPreviewAudio()}
      >
        <i>stop</i>
        <span>試聴停止</span>
      </button>
    </div>

    <div class="small-space"></div>

    <div class="common-audio-grid">
      <div class="surface-container round small-padding common-card">
        <span class="small-text bold">標準 到着・開扉音</span>
        <div class="row compact-row">
          <FieldDropdown
            value={preset.commonAudio.arriveOpenAudioId ?? ""}
            options={editor.audioTargetOptions}
            ariaLabel="標準到着・開扉音"
            full={true}
            onchange={(val) => {
              preset.commonAudio.arriveOpenAudioId = val;
            }}
          />
          <FieldFileButton
            label="読込"
            icon="audio_file"
            accept="audio/*"
            disabled={editor.isConverting}
            variant="border small"
            onselect={(files) =>
              void editor.assignCommonAudioFile("arriveOpenAudioId", files)}
          />
          <button
            type="button"
            class="circle border small"
            disabled={!preset.commonAudio.arriveOpenAudioId}
            aria-label="開扉音を試聴"
            onclick={() =>
              editor.playTargetAudio(preset.commonAudio.arriveOpenAudioId)}
          >
            <i>play_arrow</i>
          </button>
        </div>
      </div>

      <div class="surface-container round small-padding common-card">
        <span class="small-text bold">標準 発車・閉扉音</span>
        <div class="row compact-row">
          <FieldDropdown
            value={preset.commonAudio.departCloseAudioId ?? ""}
            options={editor.audioTargetOptions}
            ariaLabel="標準発車・閉扉音"
            full={true}
            onchange={(val) => {
              preset.commonAudio.departCloseAudioId = val;
            }}
          />
          <FieldFileButton
            label="読込"
            icon="audio_file"
            accept="audio/*"
            disabled={editor.isConverting}
            variant="border small"
            onselect={(files) =>
              void editor.assignCommonAudioFile("departCloseAudioId", files)}
          />
          <button
            type="button"
            class="circle border small"
            disabled={!preset.commonAudio.departCloseAudioId}
            aria-label="閉扉音を試聴"
            onclick={() =>
              editor.playTargetAudio(preset.commonAudio.departCloseAudioId)}
          >
            <i>play_arrow</i>
          </button>
        </div>
      </div>

      <div class="surface-container round small-padding common-card">
        <span class="small-text bold">共通チャイム音</span>
        <div class="row compact-row">
          <FieldDropdown
            value={preset.commonAudio.chimeAudioId ?? ""}
            options={editor.audioTargetOptions}
            ariaLabel="共通チャイム音"
            full={true}
            onchange={(val) => {
              preset.commonAudio.chimeAudioId = val;
            }}
          />
          <FieldFileButton
            label="読込"
            icon="audio_file"
            accept="audio/*"
            disabled={editor.isConverting}
            variant="border small"
            onselect={(files) =>
              void editor.assignCommonAudioFile("chimeAudioId", files)}
          />
          <button
            type="button"
            class="circle border small"
            disabled={!preset.commonAudio.chimeAudioId}
            aria-label="チャイム音を試聴"
            onclick={() =>
              editor.playTargetAudio(preset.commonAudio.chimeAudioId)}
          >
            <i>play_arrow</i>
          </button>
        </div>
      </div>
    </div>

    <div class="small-space"></div>

    <div class="common-audio-grid">
      <FieldDropdown
        value={preset.commonAudio.defaultAnnounceLcdGroupNo !== undefined
          ? String(preset.commonAudio.defaultAnnounceLcdGroupNo)
          : ""}
        options={editor.lcdGroupOptions}
        label="案内時の既定 LCD"
        full={true}
        onchange={(val) => {
          preset.commonAudio.defaultAnnounceLcdGroupNo = val
            ? Number(val)
            : undefined;
        }}
      />
      <FieldDropdown
        value={preset.commonAudio.defaultArriveLcdGroupNo !== undefined
          ? String(preset.commonAudio.defaultArriveLcdGroupNo)
          : ""}
        options={editor.lcdGroupOptions}
        label="到着・開扉時の既定 LCD"
        full={true}
        onchange={(val) => {
          preset.commonAudio.defaultArriveLcdGroupNo = val
            ? Number(val)
            : undefined;
        }}
      />
      <FieldDropdown
        value={preset.commonAudio.defaultDepartLcdGroupNo !== undefined
          ? String(preset.commonAudio.defaultDepartLcdGroupNo)
          : ""}
        options={editor.lcdGroupOptions}
        label="発車・閉扉時の既定 LCD"
        full={true}
        onchange={(val) => {
          preset.commonAudio.defaultDepartLcdGroupNo = val
            ? Number(val)
            : undefined;
        }}
      />
    </div>
  </article>

  <!-- 音声グループ（連続再生シーケンス） -->
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h6 class="small max no-margin">
        <i>queue_music</i>
        <span>音声グループ（チャイム＋案内音声などの連続再生）</span>
      </h6>
      <button
        type="button"
        class="primary small"
        onclick={() => editor.addAudioGroup()}
      >
        <i>add</i>
        <span>グループ追加</span>
      </button>
    </div>

    <div class="small-space"></div>

    {#if editor.sortedAudioGroups.length === 0}
      <p class="small-text muted-text no-margin">
        音声グループはまだ登録されていません。
      </p>
    {:else}
      <div class="group-stack">
        {#each editor.sortedAudioGroups as [groupNo, grp], gIdx (groupNo)}
          <div class="surface-container round small-padding group-card">
            <div class="row wrap">
              <span class="chip tiny fill bold no-margin">#{groupNo}</span>
              <div class="field border small max no-margin">
                <input
                  type="text"
                  bind:value={grp.name}
                  aria-label="音声グループ名"
                />
              </div>
              <button
                type="button"
                class="circle transparent small"
                disabled={gIdx === 0}
                aria-label="上へ移動"
                onclick={() => editor.moveAudioGroup(groupNo, -1)}
              >
                <i>arrow_upward</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                disabled={gIdx === editor.sortedAudioGroups.length - 1}
                aria-label="下へ移動"
                onclick={() => editor.moveAudioGroup(groupNo, 1)}
              >
                <i>arrow_downward</i>
              </button>
              <button
                type="button"
                class="circle border small"
                aria-label="グループを試聴"
                onclick={() => editor.playTargetAudio(`group:${groupNo}`)}
              >
                <i>play_arrow</i>
              </button>
              <button
                type="button"
                class="circle transparent small"
                aria-label="音声グループを削除"
                onclick={() => editor.removeAudioGroup(groupNo)}
              >
                <i>delete</i>
              </button>
            </div>

            {#if grp.audioIds.length === 0}
              <p class="small-text muted-text no-margin">
                再生する音声が登録されていません。
              </p>
            {:else}
              <ul class="list no-space">
                {#each grp.audioIds as audioId, idx (`${audioId}-${idx}`)}
                  <li class="row small-padding">
                    <span class="small-text">{idx + 1}.</span>
                    <span class="max truncate small-text">
                      {preset.audios[audioId]?.originalName ?? audioId}
                    </span>
                    <button
                      type="button"
                      class="circle transparent small"
                      disabled={idx === 0}
                      aria-label="上へ移動"
                      onclick={() => editor.moveGroupAudio(groupNo, idx, -1)}
                    >
                      <i>arrow_upward</i>
                    </button>
                    <button
                      type="button"
                      class="circle transparent small"
                      disabled={idx === grp.audioIds.length - 1}
                      aria-label="下へ移動"
                      onclick={() => editor.moveGroupAudio(groupNo, idx, 1)}
                    >
                      <i>arrow_downward</i>
                    </button>
                    <button
                      type="button"
                      class="circle transparent small"
                      aria-label="除外"
                      onclick={() => editor.removeGroupAudioAt(groupNo, idx)}
                    >
                      <i>close</i>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}

            <div class="row wrap">
              <FieldDropdown
                value={editor.pendingGroupAudioId[groupNo] ?? ""}
                options={editor.singleAudioOptions}
                ariaLabel="追加する既存音声"
                full={true}
                onchange={(val) => {
                  editor.pendingGroupAudioId[groupNo] = val;
                }}
              />
              <button
                type="button"
                class="border small"
                disabled={!editor.pendingGroupAudioId[groupNo]}
                onclick={() => editor.appendExistingAudioToGroup(groupNo)}
              >
                <i>add</i>
                <span>既存を追加</span>
              </button>
              <FieldFileButton
                label="ファイルから追加"
                icon="audio_file"
                accept="audio/*"
                multiple={true}
                disabled={editor.isConverting}
                variant="border small"
                onselect={(files) =>
                  void editor.appendFileAudioToGroup(groupNo, files)}
              />
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </article>

  <!-- 音声アセット一覧（一括 Opus 変換＆未使用整理） -->
  <article
    class="border round surface-container-low"
    ondragover={(e) => e.preventDefault()}
    ondrop={(e) =>
      editor.handleFileDrop(
        e,
        (files) => void editor.importAudioFilesBatch(files),
      )}
  >
    <div class="row wrap">
      <h6 class="small max no-margin">
        <i>library_music</i>
        <span>音声アセット一覧 ({editor.sortedAudioAssets.length} 件)</span>
      </h6>
      <button
        type="button"
        class="border small"
        onclick={() => editor.pruneUnusedAudios(true)}
      >
        <i>cleaning_services</i>
        <span>未使用音声を整理</span>
      </button>
      <FieldFileButton
        label="音声を一括追加 (48kHz Opus自動変換)"
        icon="upload_file"
        accept="audio/*"
        multiple={true}
        disabled={editor.isConverting}
        variant="primary small"
        onselect={(files) => void editor.importAudioFilesBatch(files)}
      />
    </div>

    <p class="small-text muted-text">
      WAV / MP3 / FLAC / Ogg
      等の音声ファイルをここへドラッグ＆ドロップすると、自動で 48kHz Ogg Opus
      へ変換して登録します。
    </p>

    {#if editor.sortedAudioAssets.length === 0}
      <p class="small-text muted-text no-margin">
        登録されている音声アセットはまだありません。
      </p>
    {:else}
      <div class="asset-list">
        {#each editor.sortedAudioAssets as [hashId, asset] (hashId)}
          {@const refCount = PresetService.countAudioReferences(preset, hashId)}
          <div class="row wrap surface-container round small-padding">
            <button
              type="button"
              class="circle border small no-margin"
              aria-label={`${asset.originalName} を試聴`}
              onclick={() => editor.playTargetAudio(hashId)}
            >
              <i>play_arrow</i>
            </button>
            <div class="max truncate">
              <span class="small-text bold">{asset.originalName}</span>
            </div>
            <span
              class={refCount > 0
                ? "chip tiny primary no-margin"
                : "chip tiny border no-margin"}
            >
              {refCount > 0 ? `使用中 (${refCount})` : "未使用"}
            </span>
            <button
              type="button"
              class="circle transparent small no-margin"
              disabled={refCount > 0}
              aria-label="音声アセットを削除"
              title={refCount > 0 ? "使用中のため削除できません" : "削除"}
              onclick={() => editor.removeAudioAsset(hashId)}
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
  .asset-list {
    display: grid;
    gap: 0.55rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
  }

  .group-stack,
  .workspace-stack {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .common-audio-grid {
    display: grid;
    gap: 0.65rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  }

  .common-card,
  .group-card {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .compact-row {
    align-items: center;
    gap: 0.4rem;
  }

  .muted-text {
    opacity: 0.78;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
