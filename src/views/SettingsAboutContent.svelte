<script lang="ts">
  // --- Imports ---

  import type { LicenseNoticeItem } from "aquarim";
  import { AboutPanel, Accordion, Button, UpdatePanel } from "aquarim/svelte";
  import { IS_TAURI } from "../core/platform.ts";
  import type {
    AvailableUpdateInfo,
    UpdateChannel,
    UpdateProgressEvent,
  } from "../core/types.ts";
  import type { InfoState } from "../states/infoState.svelte.ts";

  // --- Props ---

  let {
    infoState,
    availableUpdate = $bindable<AvailableUpdateInfo | null>(null),
    availableMajorUpdate = $bindable<AvailableUpdateInfo | null>(null),
    isUpdating = false,
    updateProgress = 0,
    updateProgressEvent = null,
    onupdate,
    onmajorupdate,
  }: {
    /** ソフトウェア情報状態インスタンス（メニューからの更新確認とも共有） */
    infoState: InfoState;
    /** 同一メジャーバージョンの利用可能更新情報 */
    availableUpdate?: AvailableUpdateInfo | null;
    /** メジャーバージョン引き上げの利用可能更新情報 */
    availableMajorUpdate?: AvailableUpdateInfo | null;
    /** アップデート適用処理中フラグ */
    isUpdating?: boolean;
    /** アップデートダウンロード進捗率（0〜100） */
    updateProgress?: number;
    /** アップデートダウンロード進捗詳細 */
    updateProgressEvent?: UpdateProgressEvent | null;
    /** 通常アップデート実行コールバック */
    onupdate?: () => void;
    /** メジャーアップデート実行コールバック */
    onmajorupdate?: () => void;
  } = $props();

  // --- Derived ---

  const downloadBytesLabel = $derived(
    infoState.formatDownloadBytes(updateProgressEvent),
  );

  const licenses = $derived<readonly LicenseNoticeItem[]>(
    infoState.licenseAttributions.map((item) => ({
      name: item.name,
      license: item.license,
      copyright: item.description,
      url: item.url,
    })),
  );

  /**
   * 内蔵 README およびリンクの外部遷移を OS 既定ブラウザ（openUrl）へ委譲し、 WebView
   * 内遷移でアプリ画面が失われるのを防ぐアタッチメント
   */
  function delegateExternalLinks(node: HTMLElement): () => void {
    const handleClick = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const href = anchor.getAttribute("href")?.trim() ?? "";
      if (/^https?:\/\//i.test(href)) {
        event.preventDefault();
        void infoState.openExternalUrl(href);
      }
    };
    node.addEventListener("click", handleClick);
    return () => {
      node.removeEventListener("click", handleClick);
    };
  }
</script>

<!-- 共通 AboutPanel + UpdatePanel + 内蔵使い方ガイド -->
<div class="aq-stack aq-gap-4" {@attach delegateExternalLinks}>
  <AboutPanel
    appName={infoState.title}
    version={infoState.version}
    description={infoState.description}
    license={infoState.license}
    author={infoState.authorName}
    authorUrl={infoState.authorUrl}
    repositoryUrl={infoState.repositoryUrl}
    repositoryLabel="GitHub リポジトリ"
    iconSrc={`${import.meta.env.BASE_URL}icon.svg`}
    iconAlt={infoState.title}
    {licenses}
    releases={infoState.aboutReleases}
  >
    {#snippet extraSection()}
      <div class="aq-cluster">
        {#if infoState.issuesUrl}
          <Button
            variant="outlined"
            size="sm"
            icon="bug_report"
            onclick={() => void infoState.openExternalUrl(infoState.issuesUrl)}
          >
            不具合報告・要望 (Issues)
          </Button>
        {/if}
        {#if infoState.homepageUrl && infoState.homepageUrl !== infoState.repositoryUrl}
          <Button
            variant="outlined"
            size="sm"
            icon="public"
            onclick={() =>
              void infoState.openExternalUrl(infoState.homepageUrl)}
          >
            公式サイト
          </Button>
        {/if}
      </div>

      <UpdatePanel
        currentVersion={infoState.version}
        channel={infoState.updateChannel}
        channels={infoState.channelOptions}
        isSupported={IS_TAURI}
        isChecking={infoState.isCheckingUpdate}
        {isUpdating}
        progressPercent={updateProgress}
        progressDetail={downloadBytesLabel || undefined}
        {availableUpdate}
        {availableMajorUpdate}
        errorMessage={infoState.updateErrorMessage || undefined}
        statusMessage={infoState.updateStatusMessage || undefined}
        onChannelChange={(next) => {
          const ch: UpdateChannel =
            next === "pre-release" ? "pre-release" : "stable";
          if (infoState.updateChannel !== ch) {
            void infoState.changeChannel(
              ch,
              (summary) => {
                availableUpdate = summary.sameMajor;
                availableMajorUpdate = summary.majorUpgrade;
              },
              isUpdating,
            );
          }
        }}
        onCheck={() =>
          void infoState.checkUpdate((summary) => {
            availableUpdate = summary.sameMajor;
            availableMajorUpdate = summary.majorUpgrade;
          }, isUpdating)}
        onInstall={(scope) => {
          if (scope === "major") {
            onmajorupdate?.();
          } else {
            onupdate?.();
          }
        }}
      />
    {/snippet}
  </AboutPanel>

  {#if infoState.readmeHtml}
    <Accordion title="使い方・概要ガイド" icon="menu_book">
      <div class="readme-content">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html infoState.readmeHtml}
      </div>
    </Accordion>
  {/if}
</div>

<style>
  .readme-content {
    line-height: 1.65;
    overflow-wrap: anywhere;
  }

  .readme-content :global(h1),
  .readme-content :global(h2),
  .readme-content :global(h3),
  .readme-content :global(h4) {
    margin: 1rem 0 0.45rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .readme-content :global(h1) {
    margin-block-start: 0;
    font-size: 1.15rem;
  }

  .readme-content :global(h2) {
    padding-block-end: 0.2rem;
    font-size: 1rem;
    border-block-end: 1px solid var(--outline-variant);
  }

  .readme-content :global(img) {
    display: block;
    max-inline-size: 100%;
    block-size: auto;
    margin-block: 0.65rem;
    border-radius: var(--aq-radius-sm);
  }

  .readme-content :global(pre) {
    padding: 0.75rem 0.9rem;
    overflow-x: auto;
    background-color: var(--surface-container-high);
    border-radius: var(--aq-radius-sm);
  }

  .readme-content :global(table) {
    display: block;
    max-inline-size: 100%;
    margin-block: 0.65rem;
    overflow-x: auto;
    border-collapse: collapse;
  }

  .readme-content :global(th),
  .readme-content :global(td) {
    padding: 0.35rem 0.6rem;
    text-align: start;
    border: 1px solid var(--outline-variant);
  }
</style>
