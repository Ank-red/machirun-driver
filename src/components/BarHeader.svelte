<script lang="ts">
  // --- Imports ---

  import type { Snippet } from "svelte";
  import BrandWordmark from "./BrandWordmark.svelte";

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
  <nav class="toolbar elevate padding app-toolbar">
    <div class="left-margin title-label">
      <BrandWordmark alt={title} height="1.4rem" />
    </div>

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
    align-items: center;
    align-self: center;
    block-size: auto;
    flex-wrap: wrap;
    gap: 0.4rem;
    justify-content: space-between;
    max-inline-size: none;
    min-block-size: 3.35rem;
    min-width: 0;
    padding: 0.4rem 0.7rem;
    width: 100%;
  }

  .title-label {
    align-items: center;
    display: inline-flex;
    flex-shrink: 0;
    user-select: none;
  }

  @media (max-width: 1380px) {
    .title-label {
      display: none;
    }
  }
</style>
