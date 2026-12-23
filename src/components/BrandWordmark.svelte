<script lang="ts">
  // --- Props ---

  let {
    alt = "Machirun Driver",
    height = "1.5rem",
    class: className = "",
  }: {
    /** スクリーンリーダー向けの代替テキスト（既定 "Machirun Driver"） */
    alt?: string;
    /** ワードマークの表示高さ（CSS 長さ指定、既定 "1.5rem"） */
    height?: string;
    /** 外側要素へ付与する追加クラス名 */
    class?: string;
  } = $props();

  // --- Constants ---

  /** `public/Machirun_Driver.svg` の公開 URL（BASE_URL 追従） */
  const maskUrl = `url("${import.meta.env.BASE_URL}Machirun_Driver.svg")`;
</script>

<!-- viewBox="0 0 1500 500" の余白を切り詰め、テーマに応じた単色マスクで鮮明に描画する -->
<span
  class={["brand-wordmark", className]}
  role="img"
  aria-label={alt}
  style:--wordmark-height={height}
  style:--wordmark-mask-url={maskUrl}
>
  <span class="brand-wordmark-mask" aria-hidden="true"></span>
</span>

<style>
  .brand-wordmark {
    aspect-ratio: 6 / 1;
    block-size: var(--wordmark-height, 1.5rem);
    display: inline-block;
    flex-shrink: 0;
    overflow: hidden;
    position: relative;
    vertical-align: middle;
  }

  .brand-wordmark-mask {
    background-color: #40804b;
    block-size: calc(500 / 204 * 100%);
    inline-size: calc(1500 / 1224 * 100%);
    inset-block-start: calc(-148 / 204 * 100%);
    inset-inline-start: calc(-138 / 1224 * 100%);
    -webkit-mask-image: var(--wordmark-mask-url);
    mask-image: var(--wordmark-mask-url);
    -webkit-mask-position: center;
    mask-position: center;
    -webkit-mask-repeat: no-repeat;
    mask-repeat: no-repeat;
    -webkit-mask-size: 100% 100%;
    mask-size: 100% 100%;
    position: absolute;
  }

  :global(body.dark) .brand-wordmark-mask {
    background-color: var(--primary);
  }
</style>
