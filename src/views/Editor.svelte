<script lang="ts">
  // --- Imports ---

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

  const workspaces: { id: EditorWorkspaceTab; label: string; icon: string }[] =
    [
      { id: "route", label: "運行", icon: "alt_route" },
      { id: "lcd", label: "LCD", icon: "tv" },
      { id: "audio", label: "音声", icon: "library_music" },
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
      if (document.querySelector("dialog[open], dialog.active")) return;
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
<div class="editor-shell">
  <!-- ワークスペース切替バー -->
  <nav
    class="workspace-bar surface-container border round"
    aria-label="エディタワークスペース切替"
  >
    <div class="workspace-tabs" role="tablist" aria-label="ワークスペース選択">
      {#each workspaces as ws (ws.id)}
        <button
          type="button"
          role="tab"
          aria-selected={editor.activeWorkspace === ws.id}
          class={editor.activeWorkspace === ws.id
            ? "primary ws-tab-btn"
            : "border ws-tab-btn"}
          onclick={() => (editor.activeWorkspace = ws.id)}
        >
          <i>{ws.icon}</i>
          <span>{ws.label}</span>
        </button>
      {/each}
    </div>

    <div class="workspace-meta">
      <h1 class="truncate preset-title">{item.preset.meta.name}</h1>
      {#if editor.isConverting}
        <span class="chip tiny primary no-margin">
          <i>sync</i>
          <span
            >変換中 (<span class="mono-num">{editor.convertingCount}</span
            >)</span
          >
        </span>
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
    gap: 0.75rem;
    padding-bottom: 2rem;
  }

  .preset-title {
    max-inline-size: 16rem;
    margin: 0;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.3;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .workspace-bar {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
    padding: 0.45rem 0.65rem;
  }

  .workspace-content {
    min-width: 0;
  }

  .workspace-meta {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .workspace-tabs {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
  }

  .ws-tab-btn {
    margin: 0;
    padding-inline: 1rem;
    font-size: 0.95rem;
  }
</style>
