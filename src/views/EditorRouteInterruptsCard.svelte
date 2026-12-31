<script lang="ts">
  // --- Imports ---

  import {
    Button,
    Card,
    FileTrigger,
    IconButton,
    Select,
    TextInput,
  } from "aquarim/svelte";
  import type { AudioDirectionFilter, RoutePreset } from "../core/types.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";

  // --- Props ---

  let {
    preset = $bindable(),
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();

  let interruptDirectionOptions = $derived<
    { value: AudioDirectionFilter; label: string }[]
  >([
    { value: "both", label: "両方" },
    { value: "outbound", label: preset.directions.outbound?.label || "下り" },
    { value: "inbound", label: preset.directions.inbound?.label || "上り" },
  ]);
</script>

<!-- 割り込みアクション（降車ボタン等） -->
<Card
  as="article"
  headingLevel={2}
  title="割り込み（降車ボタン等）"
  icon="bolt"
>
  {#snippet headerActions()}
    <Button
      variant="filled"
      size="sm"
      icon="add"
      onclick={() => editor.addInterrupt()}
    >
      追加
    </Button>
  {/snippet}

  {#if preset.interrupts.length === 0}
    <p class="aq-muted empty-note">割り込みアクションは未登録です。</p>
  {:else}
    <div class="aq-stack aq-gap-2">
      {#each preset.interrupts as intr, idx (intr.id)}
        <div class="aq-cluster interrupt-row">
          <div class="label-grow">
            <TextInput
              bind:value={intr.label}
              ariaLabel="割り込みラベル"
              placeholder="ラベル"
            />
          </div>

          <Select
            value={intr.shortcutKey}
            options={editor.shortcutKeyOptions}
            ariaLabel="ショートカットキー"
            onchange={(val) => {
              intr.shortcutKey = String(val);
            }}
          />

          {#if !editor.isSingleDirectionRoute || (intr.direction && intr.direction !== "both")}
            <Select
              value={intr.direction ?? "both"}
              options={interruptDirectionOptions}
              ariaLabel="対象方向"
              onchange={(val) => {
                intr.direction = val as AudioDirectionFilter;
              }}
            />
          {/if}

          <div class="audio-grow">
            <Select
              value={intr.playAudioId ?? ""}
              options={editor.audioTargetOptions}
              searchable={editor.audioTargetOptions.length >= 10}
              ariaLabel="割り込み音声"
              full
              onchange={(val) => {
                intr.playAudioId = String(val) || undefined;
              }}
            />
          </div>

          <FileTrigger
            buttonLabel="音声"
            icon="audio_file"
            accept="audio/*"
            variant="outlined"
            disabled={editor.isConverting}
            onFiles={(files) => void editor.replaceInterruptAudio(idx, files)}
          />

          <Select
            value={intr.lcdGroupNo !== undefined ? String(intr.lcdGroupNo) : ""}
            options={editor.lcdGroupOptions}
            ariaLabel="割り込みLCD"
            onchange={(val) => {
              const s = String(val);
              intr.lcdGroupNo = s ? Number(s) : undefined;
            }}
          />

          <IconButton
            variant="outlined"
            size="sm"
            icon="play_arrow"
            ariaLabel="割り込み音声を試聴"
            disabled={!intr.playAudioId || intr.playAudioId === "__NONE__"}
            onclick={() =>
              editor.playTargetAudio(
                intr.playAudioId,
                intr.direction === "outbound" || intr.direction === "inbound"
                  ? intr.direction
                  : undefined,
              )}
          />

          <IconButton
            icon="delete"
            size="sm"
            ariaLabel="割り込みを削除"
            onclick={() => editor.removeInterrupt(idx)}
          />
        </div>
      {/each}
    </div>
  {/if}
</Card>

<style>
  .audio-grow {
    flex: 1 1 13rem;
    min-inline-size: 0;
  }

  .empty-note {
    margin: 0;
    font-size: 0.86rem;
  }

  .interrupt-row {
    align-items: center;
    padding: var(--aq-space-2) var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .label-grow {
    flex: 1 1 10rem;
    min-inline-size: 0;
  }
</style>
