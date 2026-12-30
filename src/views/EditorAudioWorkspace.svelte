<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import { PresetService } from "../core/preset.ts";
  import type {
    AudioDirectionFilter,
    DirectionId,
    RoutePreset,
  } from "../core/types.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";
  import EditorAudioVoicevoxCard from "./EditorAudioVoicevoxCard.svelte";

  // --- Props ---

  let {
    preset = $bindable(),
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();

  // --- Derived ---

  let outboundLabel = $derived(
    preset.directions.outbound?.label.trim() || "下り",
  );
  let inboundLabel = $derived(
    preset.directions.inbound?.label.trim() || "上り",
  );

  let commonAudioTargetOptions = $derived(
    editor.commonAudioScope === "common"
      ? editor.audioTargetOptions
      : [
          { value: "", label: "共通と同じ" },
          ...editor.audioTargetOptions.slice(1),
        ],
  );

  let commonLcdOptions = $derived(
    editor.commonAudioScope === "common"
      ? editor.lcdGroupOptions
      : [
          { value: "", label: "共通と同じ" },
          ...editor.lcdGroupOptions.slice(1),
        ],
  );

  let directionFilterButtons = $derived<
    { value: AudioDirectionFilter; label: string }[]
  >([
    { value: "both", label: "両方" },
    { value: "outbound", label: outboundLabel },
    { value: "inbound", label: inboundLabel },
  ]);

  let commonScopeButtons = $derived<
    { value: "common" | DirectionId; label: string; hasOverride: boolean }[]
  >([
    { value: "common", label: "共通", hasOverride: false },
    {
      value: "outbound",
      label: outboundLabel,
      hasOverride: editor.hasDirectionalCommonOverride("outbound"),
    },
    {
      value: "inbound",
      label: inboundLabel,
      hasOverride: editor.hasDirectionalCommonOverride("inbound"),
    },
  ]);

  function getCommonPreviewDirection(): DirectionId | undefined {
    return editor.commonAudioScope === "common"
      ? undefined
      : editor.commonAudioScope;
  }

  let audioGroupViews = $derived(
    editor.sortedAudioGroups.map(([groupNo, grp]) => {
      const items = PresetService.getAudioGroupItems(grp);
      const hasDirectionalSplit = items.some(
        (it) => it.direction === "outbound" || it.direction === "inbound",
      );
      return { groupNo, grp, items, hasDirectionalSplit };
    }),
  );

  let audioAssetViews = $derived(
    editor.sortedAudioAssets.map(([hashId, asset]) => ({
      hashId,
      asset,
      refCount: PresetService.countAudioReferences(preset, hashId),
    })),
  );
</script>

<!-- ワークスペース③：音声（Audio Library） -->
<div class="workspace-stack">
  <!-- VOICEVOX 連携・一括生成・手動セリフ合成・クレジット広告放送 -->
  <EditorAudioVoicevoxCard bind:preset {editor} />

  <!-- 標準共通音声スロット（開扉音・閉扉音・チャイム・既定LCD） -->
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h2 class="section-heading max no-margin">
        <i>campaign</i>
        <span>共通音・LCD</span>
      </h2>

      {#if !editor.isSingleDirectionRoute || editor.hasDirectionalCommonOverride("outbound") || editor.hasDirectionalCommonOverride("inbound")}
        <div
          class="scope-switch-group"
          role="group"
          aria-label="共通音の対象方向"
        >
          {#each commonScopeButtons as btn (btn.value)}
            <button
              type="button"
              class={editor.commonAudioScope === btn.value
                ? "primary small no-margin scope-btn"
                : "border small no-margin scope-btn"}
              aria-pressed={editor.commonAudioScope === btn.value}
              onclick={() => (editor.commonAudioScope = btn.value)}
            >
              <span>{btn.label}</span>
              {#if btn.hasOverride}
                <span class="override-dot" aria-label="個別設定あり">●</span>
              {/if}
            </button>
          {/each}
        </div>
      {/if}

      <button
        type="button"
        class="border small no-margin"
        onclick={() => editor.stopPreviewAudio()}
      >
        <i>stop</i>
        <span>停止</span>
      </button>
    </div>

    <div class="small-space"></div>

    <div class="common-audio-grid">
      <div class="surface-container round small-padding common-card">
        <span class="small-text bold">開け音</span>
        <div class="row compact-row">
          <FieldDropdown
            value={editor.getScopedCommonAudio("arriveOpenAudioId")}
            options={commonAudioTargetOptions}
            ariaLabel="標準到着・開扉音"
            full={true}
            onchange={(val) =>
              editor.setScopedCommonAudio("arriveOpenAudioId", val)}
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
            disabled={!editor.getScopedCommonAudio("arriveOpenAudioId") ||
              editor.getScopedCommonAudio("arriveOpenAudioId") === "__NONE__"}
            aria-label="開扉音を試聴"
            onclick={() =>
              editor.playTargetAudio(
                editor.getScopedCommonAudio("arriveOpenAudioId"),
                getCommonPreviewDirection(),
              )}
          >
            <i>play_arrow</i>
          </button>
        </div>
      </div>

      <div class="surface-container round small-padding common-card">
        <span class="small-text bold">閉め音</span>
        <div class="row compact-row">
          <FieldDropdown
            value={editor.getScopedCommonAudio("departCloseAudioId")}
            options={commonAudioTargetOptions}
            ariaLabel="標準発車・閉扉音"
            full={true}
            onchange={(val) =>
              editor.setScopedCommonAudio("departCloseAudioId", val)}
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
            disabled={!editor.getScopedCommonAudio("departCloseAudioId") ||
              editor.getScopedCommonAudio("departCloseAudioId") === "__NONE__"}
            aria-label="閉扉音を試聴"
            onclick={() =>
              editor.playTargetAudio(
                editor.getScopedCommonAudio("departCloseAudioId"),
                getCommonPreviewDirection(),
              )}
          >
            <i>play_arrow</i>
          </button>
        </div>
      </div>

      <div class="surface-container round small-padding common-card">
        <span class="small-text bold">チャイム</span>
        <div class="row compact-row">
          <FieldDropdown
            value={editor.getScopedCommonAudio("chimeAudioId")}
            options={commonAudioTargetOptions}
            ariaLabel="共通チャイム音"
            full={true}
            onchange={(val) => editor.setScopedCommonAudio("chimeAudioId", val)}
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
            disabled={!editor.getScopedCommonAudio("chimeAudioId") ||
              editor.getScopedCommonAudio("chimeAudioId") === "__NONE__"}
            aria-label="チャイム音を試聴"
            onclick={() =>
              editor.playTargetAudio(
                editor.getScopedCommonAudio("chimeAudioId"),
                getCommonPreviewDirection(),
              )}
          >
            <i>play_arrow</i>
          </button>
        </div>
      </div>
    </div>

    <div class="small-space"></div>

    <div class="common-audio-grid">
      <FieldDropdown
        value={editor.getScopedCommonLcd("defaultAnnounceLcdGroupNo")}
        options={commonLcdOptions}
        label="案内 LCD"
        full={true}
        onchange={(val) =>
          editor.setScopedCommonLcd("defaultAnnounceLcdGroupNo", val)}
      />
      <FieldDropdown
        value={editor.getScopedCommonLcd("defaultArriveLcdGroupNo")}
        options={commonLcdOptions}
        label="開け LCD"
        full={true}
        onchange={(val) =>
          editor.setScopedCommonLcd("defaultArriveLcdGroupNo", val)}
      />
      <FieldDropdown
        value={editor.getScopedCommonLcd("defaultDepartLcdGroupNo")}
        options={commonLcdOptions}
        label="閉め LCD"
        full={true}
        onchange={(val) =>
          editor.setScopedCommonLcd("defaultDepartLcdGroupNo", val)}
      />
    </div>
  </article>

  <!-- 音声グループ（連続再生シーケンス・上下方向別出し分け対応） -->
  <article class="border round surface-container-low">
    <div class="row wrap">
      <h2 class="section-heading max no-margin">
        <i>queue_music</i>
        <span>連続再生グループ</span>
      </h2>
      <button
        type="button"
        class="primary small"
        onclick={() => editor.addAudioGroup()}
      >
        <i>add</i>
        <span>追加</span>
      </button>
    </div>

    <div class="small-space"></div>

    {#if editor.sortedAudioGroups.length === 0}
      <p class="small-text muted-text no-margin">未登録</p>
    {:else}
      <div class="group-stack">
        {#each audioGroupViews as { groupNo, grp, items: groupItems, hasDirectionalSplit }, gIdx (groupNo)}
          <div class="surface-container round small-padding group-card">
            <div class="row wrap">
              <span class="chip tiny fill bold no-margin mono-num"
                >#{groupNo}</span
              >
              <div class="field border small max no-margin">
                <input
                  id={`audio-group-name-${groupNo}`}
                  name={`audioGroupName_${groupNo}`}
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
              {#if !editor.isSingleDirectionRoute && hasDirectionalSplit}
                <button
                  type="button"
                  class="border small no-margin dir-preview-btn"
                  title={`${outboundLabel}として試聴`}
                  aria-label={`${outboundLabel}としてグループを試聴`}
                  onclick={() =>
                    editor.playTargetAudio(`group:${groupNo}`, "outbound")}
                >
                  <i>play_arrow</i>
                  <span>{outboundLabel}</span>
                </button>
                <button
                  type="button"
                  class="border small no-margin dir-preview-btn"
                  title={`${inboundLabel}として試聴`}
                  aria-label={`${inboundLabel}としてグループを試聴`}
                  onclick={() =>
                    editor.playTargetAudio(`group:${groupNo}`, "inbound")}
                >
                  <i>play_arrow</i>
                  <span>{inboundLabel}</span>
                </button>
              {:else}
                <button
                  type="button"
                  class="circle border small"
                  aria-label="グループを試聴"
                  onclick={() => editor.playTargetAudio(`group:${groupNo}`)}
                >
                  <i>play_arrow</i>
                </button>
              {/if}
              <button
                type="button"
                class="circle transparent small"
                aria-label="音声グループを削除"
                onclick={() => editor.removeAudioGroup(groupNo)}
              >
                <i>delete</i>
              </button>
            </div>

            {#if groupItems.length === 0}
              <p class="small-text muted-text no-margin">
                再生する音声が登録されていません。
              </p>
            {:else}
              <ul class="list no-space">
                {#each groupItems as item, idx (`${item.audioId}-${idx}`)}
                  <li class="row wrap small-padding group-audio-item">
                    <span class="small-text mono-num">{idx + 1}.</span>
                    <span class="max truncate small-text">
                      {preset.audios[item.audioId]?.originalName ??
                        item.audioId}
                    </span>
                    {#if !editor.isSingleDirectionRoute || (item.direction && item.direction !== "both")}
                      <div
                        class="dir-filter-group"
                        role="group"
                        aria-label="再生方向"
                      >
                        {#each directionFilterButtons as dirBtn (dirBtn.value)}
                          <button
                            type="button"
                            class={(item.direction ?? "both") === dirBtn.value
                              ? "chip tiny primary no-margin dir-filter-chip"
                              : "chip tiny border no-margin dir-filter-chip"}
                            aria-pressed={(item.direction ?? "both") ===
                              dirBtn.value}
                            onclick={() =>
                              editor.setGroupAudioDirection(
                                groupNo,
                                idx,
                                dirBtn.value,
                              )}
                          >
                            {dirBtn.label}
                          </button>
                        {/each}
                      </div>
                    {/if}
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
                      disabled={idx === groupItems.length - 1}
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
                <span>追加</span>
              </button>
              <FieldFileButton
                label="読込"
                icon="audio_file"
                accept="audio/*"
                multiple={true}
                disabled={editor.isConverting}
                variant="border small"
                onselect={(files) =>
                  void editor.appendFileAudioToGroup(groupNo, files)}
              />
              <button
                type="button"
                class="border small no-margin"
                disabled={editor.voicevox.isSynthesizing ||
                  (!editor.voicevox.status.available &&
                    !editor.voicevox.hasCreditAdAsset)}
                title="クレジット広告放送音声をこのグループ末尾へ追加"
                onclick={() =>
                  void editor.voicevox.appendCreditAdToGroup(groupNo)}
              >
                <i>campaign</i>
                <span>クレジット広告を追加</span>
              </button>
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
      <h2 class="section-heading max no-margin">
        <i>library_music</i>
        <span
          >音声一覧 (<span class="mono-num"
            >{editor.sortedAudioAssets.length}</span
          >)</span
        >
      </h2>
      <button
        type="button"
        class="border small"
        onclick={() => editor.pruneUnusedAudios(true)}
      >
        <i>cleaning_services</i>
        <span>未使用を削除</span>
      </button>
      <FieldFileButton
        label="音声を追加"
        icon="upload_file"
        accept="audio/*"
        multiple={true}
        disabled={editor.isConverting}
        variant="primary small"
        onselect={(files) => void editor.importAudioFilesBatch(files)}
      />
    </div>

    <p class="small-text muted-text">
      音声ファイルをドロップすると自動で変換・登録します
    </p>

    {#if editor.sortedAudioAssets.length === 0}
      <p class="small-text muted-text no-margin">未登録</p>
    {:else}
      <div class="asset-list">
        {#each audioAssetViews as { hashId, asset, refCount } (hashId)}
          <div class="surface-container round small-padding audio-asset-card">
            <div class="row wrap">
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
                  ? "chip tiny primary no-margin mono-num"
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
            <div class="row compact-row">
              <div class="field border small max no-margin">
                <input
                  id={`audio-credit-${hashId}`}
                  name={`audioCredit_${hashId}`}
                  type="text"
                  value={asset.credit?.label ?? ""}
                  aria-label={`${asset.originalName} のクレジット表記`}
                  placeholder="クレジット表記 (例: VOICEVOX:ずんだもん)"
                  onchange={(e) =>
                    editor.voicevox.setAssetCreditLabel(
                      hashId,
                      e.currentTarget.value,
                    )}
                />
              </div>
              {#if asset.credit?.engine === "voicevox"}
                <span class="chip tiny fill no-margin">VOICEVOX</span>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </article>
</div>

<style>
  .asset-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
    gap: 0.55rem;
  }

  .audio-asset-card {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .common-audio-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    gap: 0.65rem;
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

  .dir-filter-chip {
    padding-inline: 0.5rem;
  }

  .dir-filter-group {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.2rem;
  }

  .dir-preview-btn {
    gap: 0.15rem;
    padding-inline: 0.55rem;
    white-space: nowrap;
  }

  .group-audio-item {
    align-items: center;
    gap: 0.35rem;
  }

  .group-stack,
  .workspace-stack {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .muted-text {
    opacity: 0.78;
  }

  .override-dot {
    font-size: 0.65rem;
    line-height: 1;
  }

  .scope-btn {
    gap: 0.3rem;
    padding-inline: 0.7rem;
  }

  .scope-switch-group {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }

  .section-heading {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
