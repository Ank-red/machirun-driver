<script lang="ts">
  // --- Imports ---

  import type { Snippet } from "svelte";
  import BrandWordmark from "./BrandWordmark.svelte";

  // --- Props ---

  let {
    title = "Machirun Driver",
    children,
  }: {
    /** ブランドワードマークの代替テキスト */
    title?: string;
    /** ツールバー内に配置するナビゲーション・操作ボタン群 */
    children?: Snippet;
  } = $props();
</script>

<!-- タイトルバー直下にフロー配置されるツールバーヘッダー（スクロール領域外） -->
<header class="app-header">
  <nav
    class="toolbar elevate padding app-toolbar"
    aria-label="メインツールバー"
  >
    <span class="title-label">
      <BrandWordmark alt={title} height="1.4rem" />
    </span>

    {#if children}
      {@render children()}
    {/if}
  </nav>
</header>

<style>
  .app-header {
    z-index: var(--ank-z-header, 20);
    flex: 0 0 auto;
    box-sizing: border-box;
    inline-size: 100%;
    padding: 0.45rem 0.75rem 0.35rem;
  }

  .app-toolbar {
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 0.4rem;
    inline-size: 100%;
    max-inline-size: none;
    min-width: 0;
    block-size: auto;
    min-block-size: 3.15rem;
    padding: 0.35rem 0.7rem;
  }

  .title-label {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    user-select: none;
  }

  @media (max-width: 1380px) {
    .title-label {
      display: none;
    }
  }
</style>
