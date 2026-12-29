<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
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
<article class="border round surface-container-low">
  <div class="row wrap">
    <h2 class="section-heading max no-margin">
      <i>bolt</i>
      <span>割り込み（降車ボタン等）</span>
    </h2>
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
              id={`interrupt-label-${intr.id}`}
              name={`interruptLabel_${intr.id}`}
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
          {#if !editor.isSingleDirectionRoute || (intr.direction && intr.direction !== "both")}
            <FieldDropdown
              value={intr.direction ?? "both"}
              options={interruptDirectionOptions}
              ariaLabel="対象方向"
              onchange={(val) => {
                intr.direction = val as AudioDirectionFilter;
              }}
            />
          {/if}
          <div class="interrupt-audio-dropdown">
            <FieldDropdown
              value={intr.playAudioId ?? ""}
              options={editor.audioTargetOptions}
              ariaLabel="割り込み音声"
              full={true}
              onchange={(val) => {
                intr.playAudioId = val || undefined;
              }}
            />
          </div>
          <FieldFileButton
            label="音声"
            icon="audio_file"
            accept="audio/*"
            disabled={editor.isConverting}
            variant="border small"
            onselect={(files) => void editor.replaceInterruptAudio(idx, files)}
          />
          <FieldDropdown
            value={intr.lcdGroupNo !== undefined ? String(intr.lcdGroupNo) : ""}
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

<style>
  .interrupt-audio-dropdown {
    flex: 1 1 12rem;
    min-width: 0;
  }

  .muted-text {
    opacity: 0.78;
  }

  .section-heading {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .sub-step-list {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }
</style>
