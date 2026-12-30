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

  let directionFilterItems = $derived<
    readonly SegmentedItem<AudioDirectionFilter>[]
  >([
    { value: "both", label: "両方" },
    { value: "outbound", label: outboundLabel },
    { value: "inbound", label: inboundLabel },
  ]);

  let commonScopeItems = $derived<
    readonly SegmentedItem<"common" | DirectionId>[]
  >([
    { value: "common", label: "共通" },
    {
      value: "outbound",
      label: outboundLabel,
      badge: editor.hasDirectionalCommonOverride("outbound") ? "●" : undefined,
    },
    {
      value: "inbound",
      label: inboundLabel,
      badge: editor.hasDirectionalCommonOverride("inbound") ? "●" : undefined,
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

  const commonSlots = [
    {
      key: "arriveOpenAudioId" as const,
      label: "開け音",
      aria: "標準到着・開扉音",
    },
    {
      key: "departCloseAudioId" as const,
      label: "閉め音",
      aria: "標準発車・閉扉音",
    },
    {
      key: "chimeAudioId" as const,
      label: "チャイム",
      aria: "共通チャイム音",
    },
  ];
</script>

<!-- ワークスペース③：音声（Audio Library） -->
<div class="aq-stack aq-gap-4">
  <!-- VOICEVOX 連携・一括生成・手動セリフ合成・クレジット広告放送 -->
  <EditorAudioVoicevoxCard bind:preset {editor} />

  <!-- 標準共通音声スロット（開扉音・閉扉音・チャイム・既定LCD） -->
  <Card as="article" headingLevel={2} title="共通音・既定LCD" icon="campaign">
    {#snippet headerActions()}
      {#if !editor.isSingleDirectionRoute || editor.hasDirectionalCommonOverride("outbound") || editor.hasDirectionalCommonOverride("inbound")}
        <SegmentedButton
          value={editor.commonAudioScope}
          options={commonScopeItems}
          size="sm"
          ariaLabel="共通音の対象方向"
          onchange={(next) =>
            (editor.commonAudioScope = next as "common" | DirectionId)}
        />
      {/if}

      <Button
        variant="outlined"
        size="sm"
        icon="stop"
        onclick={() => editor.stopPreviewAudio()}
      >
        試聴停止
      </Button>
    {/snippet}

    <div class="aq-stack aq-gap-4">
      <div class="common-grid">
        {#each commonSlots as slot (slot.key)}
          <div class="aq-stack aq-gap-2 sub-card">
            <strong class="sub-card-title">{slot.label}</strong>
            <div class="aq-cluster inline-control-row">
              <div class="select-grow">
                <Select
                  value={editor.getScopedCommonAudio(slot.key)}
                  options={commonAudioTargetOptions}
                  searchable={commonAudioTargetOptions.length >= 10}
                  ariaLabel={slot.aria}
                  full
                  onchange={(val) =>
                    editor.setScopedCommonAudio(slot.key, String(val))}
                />
              </div>
              <FileTrigger
                buttonLabel="読込"
                icon="audio_file"
                accept="audio/*"
                variant="outlined"
                disabled={editor.isConverting}
                onFiles={(files) =>
                  void editor.assignCommonAudioFile(slot.key, files)}
              />
              <IconButton
                variant="outlined"
                size="sm"
                icon="play_arrow"
                ariaLabel={`${slot.label}を試聴`}
                disabled={!editor.getScopedCommonAudio(slot.key) ||
                  editor.getScopedCommonAudio(slot.key) === "__NONE__"}
                onclick={() =>
                  editor.playTargetAudio(
                    editor.getScopedCommonAudio(slot.key),
                    getCommonPreviewDirection(),
                  )}
              />
            </div>
          </div>
        {/each}
      </div>

      <div class="common-grid">
        <Select
          value={editor.getScopedCommonLcd("defaultAnnounceLcdGroupNo")}
          options={commonLcdOptions}
          label="案内 LCD"
          full
          onchange={(val) =>
            editor.setScopedCommonLcd("defaultAnnounceLcdGroupNo", String(val))}
        />
        <Select
          value={editor.getScopedCommonLcd("defaultArriveLcdGroupNo")}
          options={commonLcdOptions}
          label="開け LCD"
          full
          onchange={(val) =>
            editor.setScopedCommonLcd("defaultArriveLcdGroupNo", String(val))}
        />
        <Select
          value={editor.getScopedCommonLcd("defaultDepartLcdGroupNo")}
          options={commonLcdOptions}
          label="閉め LCD"
          full
          onchange={(val) =>
            editor.setScopedCommonLcd("defaultDepartLcdGroupNo", String(val))}
        />
      </div>
    </div>
  </Card>

  <!-- 音声グループ（連続再生シーケンス・上下方向別出し分け対応） -->
  <Card
    as="article"
    headingLevel={2}
    title="連続再生グループ"
    icon="queue_music"
  >
    {#snippet headerActions()}
      <Button
        variant="filled"
        size="sm"
        icon="add"
        onclick={() => editor.addAudioGroup()}
      >
        追加
      </Button>
    {/snippet}

    {#if editor.sortedAudioGroups.length === 0}
      <p class="aq-muted empty-note">連続再生グループは未登録です。</p>
    {:else}
      <div class="aq-stack aq-gap-3">
        {#each audioGroupViews as { groupNo, grp, items: groupItems, hasDirectionalSplit }, gIdx (groupNo)}
          <div class="aq-stack aq-gap-2 sub-card">
            <div class="aq-cluster inline-control-row">
              <Badge value={`#${groupNo}`} tone="secondary" />
              <div class="select-grow">
                <TextInput bind:value={grp.name} ariaLabel="音声グループ名" />
              </div>

              <IconButton
                icon="arrow_upward"
                size="sm"
                ariaLabel="上へ移動"
                disabled={gIdx === 0}
                onclick={() => editor.moveAudioGroup(groupNo, -1)}
              />
              <IconButton
                icon="arrow_downward"
                size="sm"
                ariaLabel="下へ移動"
                disabled={gIdx === editor.sortedAudioGroups.length - 1}
                onclick={() => editor.moveAudioGroup(groupNo, 1)}
              />

              {#if !editor.isSingleDirectionRoute && hasDirectionalSplit}
                <Button
                  variant="outlined"
                  size="sm"
                  icon="play_arrow"
                  ariaLabel={`${outboundLabel}としてグループを試聴`}
                  onclick={() =>
                    editor.playTargetAudio(`group:${groupNo}`, "outbound")}
                >
                  {outboundLabel}
                </Button>
                <Button
                  variant="outlined"
                  size="sm"
                  icon="play_arrow"
                  ariaLabel={`${inboundLabel}としてグループを試聴`}
                  onclick={() =>
                    editor.playTargetAudio(`group:${groupNo}`, "inbound")}
                >
                  {inboundLabel}
                </Button>
              {:else}
                <IconButton
                  variant="outlined"
                  size="sm"
                  icon="play_arrow"
                  ariaLabel="グループを試聴"
                  onclick={() => editor.playTargetAudio(`group:${groupNo}`)}
                />
              {/if}

              <IconButton
                icon="delete"
                size="sm"
                ariaLabel="音声グループを削除"
                onclick={() => editor.removeAudioGroup(groupNo)}
              />
            </div>

            {#if groupItems.length === 0}
              <p class="aq-muted empty-note">
                再生する音声が登録されていません。
              </p>
            {:else}
              <ul class="group-item-list">
                {#each groupItems as item, idx (`${item.audioId}-${idx}`)}
                  <li class="aq-cluster group-audio-item">
                    <span class="aq-muted mono-num item-order">{idx + 1}.</span>
                    <span class="aq-truncate item-filename">
                      {preset.audios[item.audioId]?.originalName ??
                        item.audioId}
                    </span>

                    {#if !editor.isSingleDirectionRoute || (item.direction && item.direction !== "both")}
                      <SegmentedButton
                        value={item.direction ?? "both"}
                        options={directionFilterItems}
                        size="sm"
                        ariaLabel="再生方向"
                        onchange={(dir) =>
                          editor.setGroupAudioDirection(
                            groupNo,
                            idx,
                            dir as AudioDirectionFilter,
                          )}
                      />
                    {/if}

                    <IconButton
                      icon="arrow_upward"
                      size="sm"
                      ariaLabel="上へ移動"
                      disabled={idx === 0}
                      onclick={() => editor.moveGroupAudio(groupNo, idx, -1)}
                    />
                    <IconButton
                      icon="arrow_downward"
                      size="sm"
                      ariaLabel="下へ移動"
                      disabled={idx === groupItems.length - 1}
                      onclick={() => editor.moveGroupAudio(groupNo, idx, 1)}
                    />
                    <IconButton
                      icon="close"
                      size="sm"
                      ariaLabel="除外"
                      onclick={() => editor.removeGroupAudioAt(groupNo, idx)}
                    />
                  </li>
                {/each}
              </ul>
            {/if}

            <div class="aq-cluster inline-control-row">
              <div class="select-grow">
                <Select
                  value={editor.pendingGroupAudioId[groupNo] ?? ""}
                  options={editor.singleAudioOptions}
                  searchable={editor.singleAudioOptions.length >= 10}
                  ariaLabel="追加する既存音声"
                  full
                  onchange={(val) => {
                    editor.pendingGroupAudioId[groupNo] = String(val);
                  }}
                />
              </div>

              <Button
                variant="outlined"
                size="sm"
                icon="add"
                disabled={!editor.pendingGroupAudioId[groupNo]}
                onclick={() => editor.appendExistingAudioToGroup(groupNo)}
              >
                追加
              </Button>

              <FileTrigger
                buttonLabel="読込"
                icon="audio_file"
                accept="audio/*"
                multiple
                variant="outlined"
                disabled={editor.isConverting}
                onFiles={(files) =>
                  void editor.appendFileAudioToGroup(groupNo, files)}
              />

              <Button
                variant="outlined"
                size="sm"
                icon="campaign"
                disabled={editor.voicevox.isSynthesizing ||
                  (!editor.voicevox.status.available &&
                    !editor.voicevox.hasCreditAdAsset)}
                title="クレジット広告放送音声をこのグループ末尾へ追加"
                onclick={() =>
                  void editor.voicevox.appendCreditAdToGroup(groupNo)}
              >
                クレジット広告を追加
              </Button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </Card>

  <!-- 音声アセット一覧（一括 Opus 変換＆未使用整理） -->
  <Card
    as="article"
    headingLevel={2}
    title={`音声一覧 (${editor.sortedAudioAssets.length})`}
    icon="library_music"
  >
    {#snippet headerActions()}
      <Button
        variant="outlined"
        size="sm"
        icon="cleaning_services"
        onclick={() => editor.pruneUnusedAudios(true)}
      >
        未使用を削除
      </Button>
    {/snippet}

    <div class="aq-stack aq-gap-3">
      <FileTrigger
        mode="dropzone"
        buttonLabel="音声ファイルを追加（48kHz Opus 自動変換）"
        icon="upload_file"
        accept="audio/*"
        multiple
        disabled={editor.isConverting}
        onFiles={(files) => void editor.importAudioFilesBatch(files)}
      />

      {#if editor.sortedAudioAssets.length === 0}
        <p class="aq-muted empty-note">音声アセットは未登録です。</p>
      {:else}
        <div class="asset-list">
          {#each audioAssetViews as { hashId, asset, refCount } (hashId)}
            <div class="aq-stack aq-gap-2 sub-card">
              <div class="aq-cluster inline-control-row">
                <IconButton
                  variant="outlined"
                  size="sm"
                  icon="play_arrow"
                  ariaLabel={`${asset.originalName} を試聴`}
                  onclick={() => editor.playTargetAudio(hashId)}
                />
                <strong class="aq-truncate item-filename">
                  {asset.originalName}
                </strong>
                <Chip
                  label={refCount > 0 ? `使用中 (${refCount})` : "未使用"}
                  tone={refCount > 0 ? "primary" : "neutral"}
                />
                <IconButton
                  icon="delete"
                  size="sm"
                  ariaLabel="音声アセットを削除"
                  title={refCount > 0 ? "使用中のため削除できません" : "削除"}
                  disabled={refCount > 0}
                  onclick={() => editor.removeAudioAsset(hashId)}
                />
              </div>

              <div class="aq-cluster inline-control-row">
                <div class="select-grow">
                  <TextInput
                    value={asset.credit?.label ?? ""}
                    ariaLabel={`${asset.originalName} のクレジット表記`}
                    placeholder="クレジット表記 (例: VOICEVOX:ずんだもん)"
                    onchange={(val) =>
                      editor.voicevox.setAssetCreditLabel(hashId, val)}
                  />
                </div>
                {#if asset.credit?.engine === "voicevox"}
                  <Badge value="VOICEVOX" tone="secondary" />
                {/if}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </Card>
</div>

<style>
  .asset-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr));
    gap: var(--aq-space-3);
  }

  .common-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    gap: var(--aq-space-3);
  }

  .empty-note {
    margin: 0;
    font-size: 0.85rem;
  }

  .group-audio-item {
    align-items: center;
    padding: 0.35rem 0.5rem;
    background-color: var(--surface-container);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-sm);
  }

  .group-item-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .inline-control-row {
    align-items: center;
  }

  .item-filename {
    flex: 1 1 auto;
    font-size: 0.86rem;
  }

  .item-order {
    font-size: 0.82rem;
  }

  .select-grow {
    flex: 1 1 10rem;
    min-inline-size: 0;
  }

  .sub-card {
    padding: var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .sub-card-title {
    font-size: 0.86rem;
  }
</style>
