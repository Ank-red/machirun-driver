<script lang="ts">
  // --- Imports ---

  import type { SegmentedItem } from "aquarim";
  import { Chip, SegmentedButton } from "aquarim/svelte";
  import { onDestroy, onMount } from "svelte";
  import { resolveGlobalUiShortcutAction } from "../core/driverFiles.ts";
  import { IS_TAURI } from "../core/platform.ts";
  import type { LoadedPresetItem } from "../core/types.ts";
  import { EditorState } from "../states/editorState.svelte.ts";
  import type { EditorWorkspaceTab } from "../states/editorState.svelte.ts";
  import EditorAudioWorkspace from "./EditorAudioWorkspace.svelte";
  import EditorLcdStageDialog from "./EditorLcdStageDialog.svelte";
  import EditorLcdWorkspace from "./EditorLcdWorkspace.svelte";
  import EditorRouteWorkspace from "./EditorRouteWorkspace.svelte";

  // --- Props ---

  let {
    item = $bindable(),
    onnotice,
  }: {
    item: LoadedPresetItem;
    onnotice?: (message: string) => void;
  } = $props();

  // --- State ---

  const boundItem = item;
  let disposed = false;

  const editor = new EditorState({
    getPreset: () => boundItem.preset,
    getImageBlobs: () => boundItem.imageBlobs,
    setImageBlobs: (val) => {
      if (!disposed) boundItem.imageBlobs = val;
    },
    getImageUrls: () => boundItem.imageUrls,
    setImageUrls: (val) => {
      if (!disposed) boundItem.imageUrls = val;
    },
    getAudioBlobs: () => boundItem.audioBlobs,
    setAudioBlobs: (val) => {
      if (!disposed) boundItem.audioBlobs = val;
    },
    getAudioUrls: () => boundItem.audioUrls,
    setAudioUrls: (val) => {
      if (!disposed) boundItem.audioUrls = val;
    },
    isDisposed: () => disposed,
    onNotice: (msg) => {
      if (!disposed) onnotice?.(msg);
    },
  });

  const WORKSPACE_OPTIONS: readonly SegmentedItem<EditorWorkspaceTab>[] = [
    { value: "route", label: "運行・ダイヤ", icon: "alt_route" },
    { value: "lcd", label: "LCD Studio", icon: "tv" },
    { value: "audio", label: "音声・VOICEVOX", icon: "library_music" },
  ];

  // --- Effects & Lifecycle ---

  $effect(() => {
    editor.clampIndices();
  });

  onMount(() => {
    if (IS_TAURI) {
      void editor.voicevox.refreshEngine(false);
    }
    const handleEditorKeyDown = (e: KeyboardEvent): void => {
      if (!editor.pendingOptDiaImport) return;
      if (resolveGlobalUiShortcutAction(e) !== "close-overlay") return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      editor.cancelOptDiaRouteImport();
    };
    window.addEventListener("keydown", handleEditorKeyDown);
    return () => {
      window.removeEventListener("keydown", handleEditorKeyDown);
    };
  });

  onDestroy(() => {
    disposed = true;
    editor.destroy();
  });
</script>

<!-- 3 ワークスペース構成エディタ -->
<div
  class={["editor-shell", editor.activeWorkspace !== "lcd" && "is-constrained"]}
>
  <!-- ワークスペース切替バー -->
  <nav class="workspace-bar" aria-label="エディタワークスペース切替">
    <SegmentedButton
      bind:value={editor.activeWorkspace}
      options={WORKSPACE_OPTIONS}
      ariaLabel="ワークスペース選択"
    />

    <div class="aq-cluster workspace-meta">
      <h1 class="aq-truncate preset-title">
        {item.preset.meta.name.trim() || item.fileName}
      </h1>
      {#if editor.isConverting}
        <Chip
          label={`変換中 (${editor.convertingCount})`}
          icon="sync"
          tone="primary"
        />
      {/if}
    </div>
  </nav>

  <!-- 選択中ワークスペース本体 -->
  <div class="workspace-content">
    {#if editor.activeWorkspace === "route"}
      <EditorRouteWorkspace bind:preset={item.preset} {editor} />
    {:else if editor.activeWorkspace === "lcd"}
      <EditorLcdWorkspace
        bind:preset={item.preset}
        imageUrls={item.imageUrls}
        {editor}
      />
    {:else}
      <EditorAudioWorkspace bind:preset={item.preset} {editor} />
    {/if}
  </div>

  <EditorLcdStageDialog preset={item.preset} {editor} />
</div>

<style>
  .editor-shell {
    display: flex;
    flex-direction: column;
    gap: var(--aq-space-4);
    inline-size: 100%;
  }

  .editor-shell.is-constrained {
    max-inline-size: 86rem;
    margin-inline: auto;
  }

  .preset-title {
    max-inline-size: 20rem;
    margin: 0;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.3;
  }

  .workspace-bar {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--aq-space-3);
    padding: var(--aq-space-2) var(--aq-space-3);
    background-color: var(--surface-container);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-lg);
  }

  .workspace-content {
    min-inline-size: 0;
  }

  .workspace-meta {
    min-inline-size: 0;
  }
</style>
