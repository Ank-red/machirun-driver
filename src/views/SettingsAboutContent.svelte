<script lang="ts">
  // --- Imports ---

  import { SettingsAboutPanel } from "@ankred/toolkit-ui/svelte";
  import type { SettingsLicenseItem } from "@ankred/toolkit-ui/types";
  import { IS_TAURI } from "../core/platform.ts";
  import type {
    AvailableUpdateInfo,
    UpdateProgressEvent,
  } from "../core/types.ts";
  import { InfoState } from "../states/infoState.svelte.ts";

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

  const licenses = $derived<readonly SettingsLicenseItem[]>(
    infoState.licenseAttributions.map((item) => ({
      name: item.name,
      license: item.license,
      copyright: item.description,
      url: item.url,
    })),
  );

  /**
   * 内蔵 README およびリンクの外部遷移を OS 既定ブラウザ（openUrl）へ委譲し、
   * WebView 内遷移でアプリ画面が失われるのを防ぐアタッチメント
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

<!-- 共通 SettingsAboutPanel + 自動更新・使い方ガイド -->
<div class="about-panel-wrap" {@attach delegateExternalLinks}>
  <SettingsAboutPanel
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
    changelog={infoState.aboutChangelog}
    includeDevCommits={false}
  >
    {#snippet updateSection()}
      <div class="about-links-row">
        {#if infoState.issuesUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() => void infoState.openExternalUrl(infoState.issuesUrl)}
          >
            <i>bug_report</i>
            <span>Issues</span>
          </button>
        {/if}
        {#if infoState.homepageUrl && infoState.homepageUrl !== infoState.repositoryUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() =>
              void infoState.openExternalUrl(infoState.homepageUrl)}
          >
            <i>public</i>
            <span>公式サイト</span>
          </button>
        {/if}
      </div>

      {#if IS_TAURI}
        <section class="update-box fill round" aria-label="ソフトウェア更新">
          <div class="update-header">
            <strong class="small-text update-heading">
              <i>system_update</i>
              <span>ソフトウェア更新</span>
            </strong>

            <div class="channel-controls">
              <div
                class="channel-toggle-group"
                role="group"
                aria-label="更新チャンネル"
              >
                {#each infoState.channelOptions as opt (opt.value)}
                  <button
                    type="button"
                    class={infoState.updateChannel === opt.value
                      ? "primary small action-btn"
                      : "border small action-btn"}
                    aria-pressed={infoState.updateChannel === opt.value}
                    disabled={infoState.isCheckingUpdate || isUpdating}
                    onclick={() => {
                      if (infoState.updateChannel !== opt.value) {
                        void infoState.changeChannel(
                          opt.value,
                          (summary) => {
                            availableUpdate = summary.sameMajor;
                            availableMajorUpdate = summary.majorUpgrade;
                          },
                          isUpdating,
                        );
                      }
                    }}
                  >
                    <span>{opt.label}</span>
                  </button>
                {/each}
              </div>

              <button
                type="button"
                class="border small action-btn"
                disabled={infoState.isCheckingUpdate || isUpdating}
                onclick={() =>
                  void infoState.checkUpdate((summary) => {
                    availableUpdate = summary.sameMajor;
                    availableMajorUpdate = summary.majorUpgrade;
                  }, isUpdating)}
              >
                <i>refresh</i>
                <span>
                  {infoState.isCheckingUpdate ? "確認中..." : "更新を確認"}
                </span>
              </button>
            </div>
          </div>

          {#if infoState.isCheckingUpdate}
            <div class="status-row small-text muted">
              <progress class="circle small"></progress>
              <span>最新リリースを確認しています...</span>
            </div>
          {:else if isUpdating}
            <div class="download-box">
              <div class="status-row">
                <span class="small-text bold max">
                  アップデートをダウンロード・適用しています...
                </span>
                <span class="small-text bold mono-num">{updateProgress}%</span>
              </div>
              <progress value={updateProgress} max="100"></progress>
              {#if downloadBytesLabel}
                <span class="small-text muted mono-num">
                  {downloadBytesLabel}
                </span>
              {/if}
            </div>
          {:else if availableUpdate}
            <div class="update-ready surface round">
              <div class="update-header">
                <div class="min-zero max">
                  <div class="bold">
                    新しいバージョン
                    <span class="mono-num">v{availableUpdate.version}</span>
                    が利用可能です
                  </div>
                  <div class="small-text muted top-margin">
                    現在: <span class="mono-num">v{infoState.version}</span>
                    {#if availableUpdate.date}
                      / 公開日:
                      <span class="mono-num">{availableUpdate.date}</span>
                    {/if}
                  </div>
                </div>
                <button
                  type="button"
                  class="primary small action-btn"
                  disabled={isUpdating}
                  onclick={() => onupdate?.()}
                >
                  <i>download</i>
                  <span>ダウンロードして更新・再起動</span>
                </button>
              </div>
              {#if availableUpdate.body}
                <pre
                  class="release-notes small-text">{availableUpdate.body}</pre>
              {/if}
            </div>
          {:else if infoState.updateErrorMessage}
            <div class="status-panel error-container round small-text">
              <i>error</i>
              <span class="wrap-anywhere">{infoState.updateErrorMessage}</span>
            </div>
          {:else if infoState.updateStatusMessage}
            <div class="status-row small-text">
              <i class="primary-text">check_circle</i>
              <span class="wrap-anywhere">{infoState.updateStatusMessage}</span>
            </div>
          {:else}
            <p class="small-text muted no-margin">
              「更新を確認」で最新リリースを確認できます。
            </p>
          {/if}

          {#if !infoState.isCheckingUpdate && !isUpdating && availableMajorUpdate}
            <div class="major-update-panel round">
              <div class="update-header">
                <div class="min-zero max">
                  <div class="status-row wrap">
                    <i class="major-warning-icon">warning</i>
                    <span class="chip tiny bold major-badge no-margin">
                      大型のアップデート
                    </span>
                    <span class="bold">
                      メジャーアップデート
                      <span class="mono-num">
                        v{availableMajorUpdate.version}
                      </span>
                      が利用可能です
                    </span>
                  </div>
                  <div class="small-text muted top-margin">
                    現在: <span class="mono-num">v{infoState.version}</span>
                    {#if availableMajorUpdate.date}
                      / 公開日:
                      <span class="mono-num">{availableMajorUpdate.date}</span>
                    {/if}
                  </div>
                </div>
                <button
                  type="button"
                  class={availableUpdate
                    ? "border small action-btn"
                    : "small action-btn major-apply-btn"}
                  disabled={isUpdating || availableUpdate !== null}
                  onclick={() => onmajorupdate?.()}
                >
                  <i>{availableUpdate ? "lock" : "upgrade"}</i>
                  <span>
                    {availableUpdate
                      ? `先に v${availableUpdate.version} を適用してください`
                      : `大型アップデート (v${availableMajorUpdate.version}) を適用・再起動`}
                  </span>
                </button>
              </div>
              <p class="small-text no-margin">
                メジャーバージョンの引き上げには、データ形式や操作方法などの大きな変更が含まれます。必ず変更内容をご確認のうえ適用してください。
              </p>
              {#if availableMajorUpdate.body}
                <pre
                  class="release-notes small-text">{availableMajorUpdate.body}</pre>
              {/if}
            </div>
          {/if}
        </section>
      {/if}
    {/snippet}
  </SettingsAboutPanel>

  {#if infoState.readmeHtml}
    <details class="readme-details border round">
      <summary class="readme-summary small-text bold">
        <i>menu_book</i>
        <span>使い方・概要ガイド</span>
      </summary>
      <div class="readme-content">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html infoState.readmeHtml}
      </div>
    </details>
  {/if}
</div>

<style>
  .about-links-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .about-panel-wrap {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  .action-btn {
    margin: 0;
  }

  .channel-controls {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
  }

  .channel-toggle-group {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .download-box {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .major-apply-btn {
    background-color: #d97706;
    border-color: #d97706;
    color: #fff;
  }

  .major-badge {
    background-color: rgb(245 158 11 / 22%);
    border: 1px solid rgb(245 158 11 / 65%);
    color: inherit;
  }

  .major-update-panel {
    background-color: color-mix(
      in srgb,
      #f59e0b 10%,
      var(--surface-container, transparent)
    );
    border: 1px solid rgb(245 158 11 / 55%);
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    padding: 0.85rem 1rem;
  }

  .major-warning-icon {
    color: #f59e0b;
  }

  .min-zero {
    min-width: 0;
  }

  .muted {
    opacity: 0.78;
  }

  .readme-content {
    line-height: 1.65;
    overflow-wrap: anywhere;
    padding: 0.25rem 1rem 1rem;
  }

  .readme-content :global(h1),
  .readme-content :global(h2),
  .readme-content :global(h3),
  .readme-content :global(h4) {
    font-weight: 700;
    line-height: 1.35;
    margin: 1rem 0 0.45rem;
  }

  .readme-content :global(h1) {
    font-size: 1.15rem;
    margin-top: 0;
  }

  .readme-content :global(h2) {
    border-bottom: 1px solid rgb(128 128 128 / 25%);
    font-size: 1rem;
    padding-bottom: 0.2rem;
  }

  .readme-content :global(img) {
    border-radius: 0.5rem;
    display: block;
    height: auto;
    margin: 0.65rem 0;
    max-width: 100%;
  }

  .readme-content :global(pre) {
    background-color: rgb(0 0 0 / 22%);
    border-radius: 0.5rem;
    overflow-x: auto;
    padding: 0.75rem 0.9rem;
  }

  .readme-content :global(table) {
    border-collapse: collapse;
    display: block;
    margin: 0.65rem 0;
    max-width: 100%;
    overflow-x: auto;
  }

  .readme-content :global(th),
  .readme-content :global(td) {
    border: 1px solid rgb(128 128 128 / 28%);
    padding: 0.35rem 0.6rem;
    text-align: left;
  }

  .readme-summary {
    align-items: center;
    cursor: pointer;
    display: inline-flex;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    user-select: none;
  }

  .release-notes {
    background-color: rgb(0 0 0 / 22%);
    border-radius: 0.45rem;
    line-height: 1.45;
    margin: 0;
    max-block-size: 12rem;
    overflow: auto;
    padding: 0.7rem 0.85rem;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .status-panel {
    align-items: center;
    display: flex;
    gap: 0.5rem;
    padding: 0.75rem 0.9rem;
  }

  .status-row {
    align-items: center;
    display: flex;
    gap: 0.5rem;
  }

  .status-row.wrap {
    flex-wrap: wrap;
  }

  .top-margin {
    margin-top: 0.25rem;
  }

  .update-box {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0.95rem 1.05rem;
  }

  .update-header {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.65rem;
    justify-content: space-between;
  }

  .update-heading {
    align-items: center;
    display: inline-flex;
    gap: 0.45rem;
  }

  .update-ready {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    padding: 0.85rem 0.95rem;
  }

  .wrap-anywhere {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
