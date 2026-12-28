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
    box-sizing: border-box;
    flex: 0 0 auto;
    inline-size: 100%;
    padding: 0.45rem 0.75rem 0.35rem;
    z-index: var(--ank-z-header, 20);
  }

  .app-toolbar {
    align-items: center;
    block-size: auto;
    flex-wrap: wrap;
    gap: 0.4rem;
    inline-size: 100%;
    justify-content: space-between;
    max-inline-size: none;
    min-block-size: 3.15rem;
    min-width: 0;
    padding: 0.35rem 0.7rem;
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
