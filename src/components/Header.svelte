<script lang="ts">
  // --- Imports ---

  import type { Snippet } from "svelte";

  // --- Props ---

  let {
    title = "Machirun Driver",
    children,
  }: {
    title?: string;
    children?: Snippet;
  } = $props();
</script>

<!-- タイトルバーとは完全分離された固定ツールバーヘッダー -->
<header class="fixed transparent app-header">
  <nav class="responsive toolbar elevate padding app-toolbar">
    <span class="large-text bold left-margin title-label truncate">
      {title}
    </span>

    {#if children}
      {@render children()}
    {/if}
  </nav>
</header>

<style>
  .app-header {
    align-items: center;
    block-size: auto;
    display: flex;
    flex-direction: column;
    inset-block-start: var(--machirun-titlebar-height, 2.25rem);
    padding: 0.45rem 0.75rem 0;
    z-index: 100;
  }

  .app-toolbar {
    align-self: center;
    gap: 0.5rem;
    max-inline-size: 75rem;
    width: 100%;
  }

  .title-label {
    user-select: none;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
