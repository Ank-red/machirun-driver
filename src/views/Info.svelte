<script lang="ts">
  // --- Imports ---

  import BrandWordmark from "../components/BrandWordmark.svelte";
  import { IS_TAURI } from "../core/platform.ts";
  import type {
    AvailableUpdateInfo,
    UpdateProgressEvent,
  } from "../core/types.ts";
  import { InfoState } from "../states/infoState.svelte.ts";

  // --- Props ---

  let {
    availableUpdate = $bindable<AvailableUpdateInfo | null>(null),
    availableMajorUpdate = $bindable<AvailableUpdateInfo | null>(null),
    isUpdating = false,
    updateProgress = 0,
    updateProgressEvent = null,
    onupdate,
    onmajorupdate,
  }: {
    availableUpdate?: AvailableUpdateInfo | null;
    availableMajorUpdate?: AvailableUpdateInfo | null;
    isUpdating?: boolean;
    updateProgress?: number;
    updateProgressEvent?: UpdateProgressEvent | null;
    onupdate?: () => void;
    onmajorupdate?: () => void;
  } = $props();

  // --- State ---

  const state = new InfoState();
  let downloadBytesLabel = $derived(
    state.formatDownloadBytes(updateProgressEvent),
  );

  const CATEGORY_CHIP_CLASS: Record<string, string> = {
    add: "primary",
    change: "secondary",
    fix: "tertiary",
    remove: "error",
    other: "border",
  };

  /**
   * 内蔵 README 内の外部リンククリックを OS 既定ブラウザ（openUrl）へ委譲し、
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
        void state.openExternalUrl(href);
      }
    };
    node.addEventListener("click", handleClick);
    return () => {
      node.removeEventListener("click", handleClick);
    };
  }
</script>

<!-- ソフトウェア情報・自動更新・ライセンス・変更履歴画面 -->
<section class="info-container">
  <!-- 1. アプリ概要・リンクカード -->
  <article class="border round info-card">
    <div class="row wrap card-header">
      <div class="title-area max">
        <div class="row compact-row">
          <i class="primary-text">directions_bus</i>
          <h5 class="no-margin brand-heading">
            <BrandWordmark alt={state.title} height="1.75rem" />
          </h5>
        </div>
        <div class="row wrap badge-row">
          <span class="chip small primary bold">v{state.version}</span>
          <span class="chip small border">{state.license}</span>
          <span class="small-text muted">by {state.authorName}</span>
        </div>
      </div>

      <div class="row wrap link-actions">
        {#if state.repositoryUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() => state.openExternalUrl(state.repositoryUrl)}
          >
            <i>code</i>
            <span>GitHub</span>
          </button>
        {/if}

        {#if state.issuesUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() => state.openExternalUrl(state.issuesUrl)}
          >
            <i>bug_report</i>
            <span>Issues</span>
          </button>
        {/if}

        {#if state.homepageUrl && state.homepageUrl !== state.repositoryUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() => state.openExternalUrl(state.homepageUrl)}
          >
            <i>public</i>
            <span>公式サイト</span>
          </button>
        {/if}

        {#if state.authorUrl}
          <button
            type="button"
            class="border small action-btn"
            onclick={() => state.openExternalUrl(state.authorUrl)}
          >
            <i>person</i>
            <span>{state.authorName}</span>
          </button>
        {/if}
      </div>
    </div>

    {#if state.description}
      <p class="no-margin small-text muted description-text">
        {state.description}
      </p>
    {/if}
  </article>

  <!-- 2. ソフトウェア自動更新カード（デスクトップ版専用） -->
  {#if IS_TAURI}
    <article class="border round info-card">
      <div class="row wrap card-header">
        <h6 class="max no-margin section-heading">
          <i>system_update</i>
          <span>ソフトウェア更新</span>
        </h6>

        <div class="row wrap channel-controls">
          <div
            class="channel-toggle-group"
            role="group"
            aria-label="更新チャンネル"
          >
            {#each state.channelOptions as opt (opt.value)}
              <button
                type="button"
                class={state.updateChannel === opt.value
                  ? "primary small action-btn"
                  : "border small action-btn"}
                aria-pressed={state.updateChannel === opt.value}
                disabled={state.isCheckingUpdate || isUpdating}
                onclick={() => {
                  if (state.updateChannel !== opt.value) {
                    void state.changeChannel(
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
            disabled={state.isCheckingUpdate || isUpdating}
            onclick={() =>
              state.checkUpdate((summary) => {
                availableUpdate = summary.sameMajor;
                availableMajorUpdate = summary.majorUpgrade;
              }, isUpdating)}
          >
            <i>refresh</i>
            <span>{state.isCheckingUpdate ? "確認中..." : "更新を確認"}</span>
          </button>
        </div>
      </div>

      <div class="section-body">
        {#if state.isCheckingUpdate}
          <div class="status-panel fill round row compact-row small-text muted">
            <progress class="circle small"></progress>
            <span>最新リリースを確認しています...</span>
          </div>
        {:else if isUpdating}
          <div class="status-panel fill round download-box">
            <div class="row compact-row">
              <span class="small-text bold max">
                アップデートをダウンロード・適用しています...
              </span>
              <span class="small-text bold tabular">{updateProgress}%</span>
            </div>
            <progress value={updateProgress} max="100"></progress>
            {#if downloadBytesLabel}
              <div class="small-text muted tabular">{downloadBytesLabel}</div>
            {/if}
          </div>
        {:else if availableUpdate}
          <div class="status-panel fill round update-ready">
            <div class="row wrap card-header">
              <div class="max min-zero">
                <div class="bold">
                  新しいバージョン v{availableUpdate.version} が利用可能です
                </div>
                <div class="small-text muted top-margin">
                  現在: v{state.version}
                  {#if availableUpdate.date}
                    / 公開日: {availableUpdate.date}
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
              <pre class="release-notes small-text">{availableUpdate.body}</pre>
            {/if}
          </div>
        {:else if state.updateErrorMessage}
          <div class="status-panel error-container round small-text">
            <div class="row compact-row">
              <i>error</i>
              <span class="max wrap-anywhere">{state.updateErrorMessage}</span>
            </div>
          </div>
        {:else if state.updateStatusMessage}
          <div class="status-panel fill round row compact-row small-text">
            <i class="primary-text">check_circle</i>
            <span class="max wrap-anywhere">{state.updateStatusMessage}</span>
          </div>
        {:else}
          <div class="status-panel fill round small-text muted">
            「更新を確認」で最新リリースを確認できます。
          </div>
        {/if}

        {#if !state.isCheckingUpdate && !isUpdating && availableMajorUpdate}
          <div class="status-panel round major-update-panel">
            <div class="row wrap card-header">
              <div class="max min-zero">
                <div class="row wrap compact-row">
                  <i class="major-warning-icon">warning</i>
                  <span class="chip tiny bold major-badge no-margin">
                    大型のアップデート
                  </span>
                  <span class="bold">
                    メジャーアップデート v{availableMajorUpdate.version} が利用可能です
                  </span>
                </div>
                <div class="small-text muted top-margin">
                  現在: v{state.version}
                  {#if availableMajorUpdate.date}
                    / 公開日: {availableMajorUpdate.date}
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

            <p class="small-text no-margin major-notice-text">
              メジャーバージョンの引き上げには、データ形式や操作方法などの大きな変更が含まれます。必ず変更内容をご確認のうえ適用してください。
            </p>

            {#if availableUpdate}
              <p class="small-text bold no-margin major-priority-note">
                同じメジャーバージョンの更新 (v{availableUpdate.version})
                が公開されています。事故防止のため、先に上の通常アップデートを優先適用してください。
              </p>
            {/if}

            {#if availableMajorUpdate.body}
              <pre
                class="release-notes small-text">{availableMajorUpdate.body}</pre>
            {/if}
          </div>
        {/if}
      </div>
    </article>
  {/if}

  <!-- 3. 使い方・概要ガイドカード（ビルド時に README.md から無害化生成） -->
  {#if state.readmeHtml}
    <article class="border round info-card">
      <h6 class="no-margin section-heading">
        <i>menu_book</i>
        <span>使い方・概要ガイド</span>
      </h6>

      <div class="section-body readme-content" {@attach delegateExternalLinks}>
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html state.readmeHtml}
      </div>
    </article>
  {/if}

  <!-- 4. ライセンス & サードパーティ帰属カード -->
  <article class="border round info-card">
    <h6 class="no-margin section-heading">
      <i>gavel</i>
      <span>ライセンス・サードパーティ帰属表示</span>
    </h6>

    <div class="section-body attribution-list">
      {#each state.licenseAttributions as item (item.name)}
        <div class="attribution-row fill round">
          <div class="max min-zero">
            <div class="row wrap compact-row">
              <strong class="truncate">{item.name}</strong>
              <span class="chip tiny border">{item.license}</span>
            </div>
            <p class="small-text muted no-margin top-margin">
              {item.description}
            </p>
          </div>
          <button
            type="button"
            class="border small action-btn"
            aria-label="{item.name} の詳細ページを開く"
            onclick={() => state.openExternalUrl(item.url)}
          >
            <i>open_in_new</i>
            <span>詳細</span>
          </button>
        </div>
      {/each}
    </div>
  </article>

  <!-- 4. バージョン・変更履歴カード -->
  <article class="border round info-card">
    <h6 class="no-margin section-heading">
      <i>history</i>
      <span>バージョン・変更履歴</span>
    </h6>

    <div class="section-body">
      {#if state.sections.length === 0}
        <div class="status-panel fill round small-text muted">
          表示対象の変更履歴がありません。
        </div>
      {:else}
        <div class="changelog-list">
          {#each state.sections as sec, idx (`${sec.version}-${idx}`)}
            <details class="release-details fill round" open={idx === 0}>
              <summary class="release-summary">
                <span class="chip small primary bold no-margin">
                  {sec.version}
                </span>
                {#if sec.date}
                  <span class="small-text muted">{sec.date}</span>
                {/if}
              </summary>

              <div class="release-body">
                {#each sec.categories as cat (cat.key)}
                  <div class="changelog-group">
                    <span
                      class={[
                        "chip tiny category-chip",
                        CATEGORY_CHIP_CLASS[cat.key],
                      ]}
                    >
                      <i class="tiny">{cat.icon}</i>
                      <span>{cat.label}</span>
                    </span>

                    <ul class="commit-list no-margin">
                      {#each cat.commits as commit, commitIdx (`${commit.hash}-${commitIdx}`)}
                        <li class="commit-item small-text">
                          <span class="max commit-msg">{commit.message}</span>
                          <code class="commit-hash muted">{commit.hash}</code>
                        </li>
                      {/each}
                    </ul>
                  </div>
                {/each}
              </div>
            </details>
          {/each}
        </div>
      {/if}
    </div>
  </article>
</section>

<style>
  .action-btn {
    margin: 0;
  }

  .attribution-list {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }

  .attribution-row {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.85rem;
    padding: 0.9rem 1.1rem;
  }

  .badge-row {
    align-items: center;
    gap: 0.45rem;
    margin-top: 0.45rem;
  }

  .brand-heading {
    align-items: center;
    display: inline-flex;
    min-width: 0;
  }

  .card-header {
    align-items: center;
    gap: 0.75rem;
  }

  .category-chip {
    align-self: flex-start;
    margin: 0;
  }

  .changelog-group {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .changelog-list {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .channel-controls {
    align-items: center;
    gap: 0.6rem;
  }

  .channel-toggle-group {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .commit-hash {
    flex-shrink: 0;
    font-size: 0.74rem;
  }

  .commit-item {
    align-items: baseline;
    display: flex;
    gap: 0.75rem;
    justify-content: space-between;
    line-height: 1.45;
  }

  .commit-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    list-style: disc;
    padding-left: 1.35rem;
  }

  .commit-msg {
    word-break: break-word;
  }

  .compact-row {
    align-items: center;
    gap: 0.5rem;
  }

  .description-text {
    line-height: 1.55;
    margin-top: 0.85rem;
  }

  .download-box,
  .update-ready {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .info-card {
    margin: 0;
    padding: 1.3rem 1.45rem;
  }

  .info-container {
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
    margin: 0 auto;
    max-inline-size: 64rem;
    padding-bottom: 2.5rem;
  }

  .link-actions {
    gap: 0.5rem;
  }

  .major-apply-btn {
    background-color: #d97706;
    border-color: #d97706;
    color: #ffffff;
  }

  .major-badge {
    background-color: rgba(245, 158, 11, 0.22);
    border: 1px solid rgba(245, 158, 11, 0.65);
    color: inherit;
  }

  .major-notice-text {
    line-height: 1.55;
  }

  .major-priority-note {
    color: #d97706;
    line-height: 1.5;
  }

  .major-update-panel {
    background-color: color-mix(
      in srgb,
      #f59e0b 10%,
      var(--surface-container, transparent)
    );
    border: 1px solid rgba(245, 158, 11, 0.55);
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    margin-top: 0.85rem;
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
    line-height: 1.7;
    overflow-wrap: anywhere;
  }

  .readme-content :global(h1),
  .readme-content :global(h2),
  .readme-content :global(h3),
  .readme-content :global(h4) {
    font-weight: 700;
    line-height: 1.35;
    margin: 1.15rem 0 0.5rem;
  }

  .readme-content :global(h1) {
    font-size: 1.25rem;
    margin-top: 0;
  }

  .readme-content :global(h2) {
    border-bottom: 1px solid rgba(128, 128, 128, 0.25);
    font-size: 1.08rem;
    padding-bottom: 0.25rem;
  }

  .readme-content :global(h3) {
    font-size: 0.96rem;
  }

  .readme-content :global(p) {
    margin: 0.5rem 0;
  }

  .readme-content :global(ul),
  .readme-content :global(ol) {
    margin: 0.5rem 0;
    padding-left: 1.35rem;
  }

  .readme-content :global(pre) {
    background-color: rgba(0, 0, 0, 0.22);
    border-radius: 0.5rem;
    overflow-x: auto;
    padding: 0.85rem 1rem;
  }

  .readme-content :global(code) {
    font-size: 0.84rem;
  }

  .readme-content :global(img) {
    border-radius: 0.5rem;
    display: block;
    height: auto;
    margin: 0.75rem 0;
    max-width: 100%;
  }

  .readme-content :global(table) {
    border-collapse: collapse;
    display: block;
    margin: 0.75rem 0;
    max-width: 100%;
    overflow-x: auto;
  }

  .readme-content :global(th),
  .readme-content :global(td) {
    border: 1px solid rgba(128, 128, 128, 0.28);
    padding: 0.4rem 0.65rem;
    text-align: left;
  }

  .readme-content :global(blockquote),
  .readme-content :global(.markdown-alert) {
    border-left: 3px solid var(--primary);
    margin: 0.75rem 0;
    padding: 0.35rem 0.85rem;
  }

  .release-body {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    padding: 0.2rem 1.1rem 1.1rem;
  }

  .release-details {
    overflow: hidden;
  }

  .release-notes {
    background-color: rgba(0, 0, 0, 0.22);
    border-radius: 0.45rem;
    line-height: 1.5;
    margin: 0;
    max-block-size: 14rem;
    overflow: auto;
    padding: 0.85rem 1rem;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .release-summary {
    align-items: center;
    cursor: pointer;
    display: flex;
    gap: 0.75rem;
    padding: 0.85rem 1.1rem;
    user-select: none;
  }

  .section-body {
    margin-top: 1rem;
  }

  .section-heading {
    align-items: center;
    display: inline-flex;
    gap: 0.5rem;
    min-width: 0;
  }

  .status-panel {
    line-height: 1.5;
    padding: 0.95rem 1.15rem;
  }

  .tabular {
    font-variant-numeric: tabular-nums;
  }

  .title-area {
    min-width: 0;
  }

  .top-margin {
    margin-top: 0.3rem;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .wrap-anywhere {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
