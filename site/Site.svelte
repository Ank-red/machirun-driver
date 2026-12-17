<script lang="ts">
  // --- Imports ---

  import { onMount } from "svelte";
  import { formatAssetSize, formatReleaseDate } from "../src/core/siteReleases";
  import { SiteReleaseState } from "../src/states/siteReleaseState.svelte";

  // --- State ---

  const site = new SiteReleaseState();

  onMount(() => {
    site.mount();
  });
</script>

<!-- 独立公式ダウンロード＆使い方ガイドページ -->
<div class="site-shell">
  <!-- トップヘッダー -->
  <header class="site-header surface-container">
    <div class="site-header-inner">
      <div class="brand-group">
        <img
          src="./icon.svg"
          alt="Machirun Driver アイコン"
          class="brand-icon"
          width="32"
          height="32"
        />
        <div class="brand-titles">
          <span class="bold brand-name">{site.appTitle}</span>
          <span class="chip tiny border no-margin">v{site.appVersion}</span>
        </div>
      </div>

      <div class="header-actions">
        <a
          class="button border small action-btn"
          href={site.passengerPortalUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <i>directions_bus</i>
          <span>Machirun 乗客ポータル</span>
        </a>
        <button
          type="button"
          class="border circle small action-btn"
          aria-label={site.colorMode === "dark"
            ? "ライトテーマへ切り替え"
            : "ダークテーマへ切り替え"}
          title={site.colorMode === "dark"
            ? "ライトテーマへ切り替え"
            : "ダークテーマへ切り替え"}
          onclick={() => site.toggleColorMode()}
        >
          <i>{site.colorMode === "dark" ? "light_mode" : "dark_mode"}</i>
        </button>
      </div>
    </div>
  </header>

  <main class="site-main">
    <!-- ヒーローセクション -->
    <article class="border round hero-card surface-container-low">
      <div class="hero-content">
        <div class="hero-badges">
          <span class="chip small primary bold no-margin">
            <i>desktop_windows</i>
            <span>Windows / Linux 対応</span>
          </span>
          <span class="chip small border no-margin">
            <i>sensors</i>
            <span>OBS 不要・直接配信</span>
          </span>
          <span class="chip small border no-margin">
            <i>vrpano</i>
            <span>SteamVR 手首操作</span>
          </span>
          <span class="chip small border no-margin">{site.appLicense}</span>
        </div>

        <h1 class="hero-title no-margin">{site.appTitle}</h1>
        <p class="hero-description no-margin">
          {site.appDescription}
        </p>

        <div class="hero-links">
          <a
            class="button primary action-btn"
            href={site.releasesPageUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <i>download</i>
            <span>GitHub Releases を開く</span>
          </a>
          <a
            class="button border action-btn"
            href={site.repositoryUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <i>code</i>
            <span>ソースコード (GitHub)</span>
          </a>
        </div>
      </div>
    </article>

    <!-- セクション切替ナビゲーション -->
    <div
      class="section-tabs"
      role="tablist"
      aria-label="コンテンツセクション切替"
    >
      <button
        id="tab-download"
        type="button"
        role="tab"
        aria-selected={site.activeSection === "download"}
        aria-controls="panel-download"
        class="tab-btn"
        class:primary={site.activeSection === "download"}
        class:border={site.activeSection !== "download"}
        onclick={() => site.selectSection("download")}
      >
        <i>download</i>
        <span>ダウンロード</span>
      </button>

      <button
        id="tab-guide"
        type="button"
        role="tab"
        aria-selected={site.activeSection === "guide"}
        aria-controls="panel-guide"
        class="tab-btn"
        class:primary={site.activeSection === "guide"}
        class:border={site.activeSection !== "guide"}
        onclick={() => site.selectSection("guide")}
      >
        <i>menu_book</i>
        <span>運転手向け使い方ガイド</span>
      </button>

      <button
        id="tab-spec"
        type="button"
        role="tab"
        aria-selected={site.activeSection === "spec"}
        aria-controls="panel-spec"
        class="tab-btn"
        class:primary={site.activeSection === "spec"}
        class:border={site.activeSection !== "spec"}
        onclick={() => site.selectSection("spec")}
      >
        <i>folder_zip</i>
        <span>.mchrn 仕様・変更履歴</span>
      </button>
    </div>

    <!-- 1. ダウンロードセクション -->
    {#if site.activeSection === "download"}
      <div
        id="panel-download"
        role="tabpanel"
        aria-labelledby="tab-download"
        class="panel-stack"
      >
        <article class="border round site-card">
          <div class="card-header-row">
            <h2 class="section-heading no-margin">
              <i>install_desktop</i>
              <span>最新インストーラのダウンロード</span>
            </h2>

            <div
              class="channel-switch"
              role="group"
              aria-label="リリースチャンネル切替"
            >
              <button
                type="button"
                class="small action-btn"
                class:primary={site.selectedChannel === "stable"}
                class:border={site.selectedChannel !== "stable"}
                aria-pressed={site.selectedChannel === "stable"}
                onclick={() => site.selectChannel("stable")}
              >
                <span>安定版 (Stable)</span>
                {#if site.stableRelease}
                  <span class="tag-hint">{site.stableRelease.tagName}</span>
                {/if}
              </button>
              <button
                type="button"
                class="small action-btn"
                class:primary={site.selectedChannel === "pre-release"}
                class:border={site.selectedChannel !== "pre-release"}
                aria-pressed={site.selectedChannel === "pre-release"}
                onclick={() => site.selectChannel("pre-release")}
              >
                <span>プレリリース</span>
                {#if site.prerelease}
                  <span class="tag-hint">{site.prerelease.tagName}</span>
                {/if}
              </button>
            </div>
          </div>

          <div class="section-body">
            {#if site.isLoading}
              <div class="status-box fill round loading-row">
                <progress class="circle small"></progress>
                <span class="small-text muted">
                  GitHub Releases から最新配布情報を取得しています...
                </span>
              </div>
            {:else if site.errorMessage}
              <div class="status-box fill round error-guide">
                <div class="error-header">
                  <i>{site.isRateLimited ? "hourglass_top" : "cloud_off"}</i>
                  <strong>
                    {site.isRateLimited
                      ? "GitHub API レート制限のため自動取得を一時スキップしました"
                      : "リリース情報の自動取得に失敗しました"}
                  </strong>
                </div>
                <p class="small-text muted no-margin">{site.errorMessage}</p>
                <div class="fallback-actions">
                  <a
                    class="button primary small action-btn"
                    href={site.releasesPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <i>open_in_new</i>
                    <span>GitHub Releases から直接ダウンロード</span>
                  </a>
                </div>
              </div>
            {:else if site.activeRelease}
              <div class="release-meta-bar fill round">
                <div class="release-meta-main">
                  <span class="chip small primary bold no-margin">
                    {site.activeRelease.tagName}
                  </span>
                  {#if site.activeRelease.prerelease}
                    <span class="chip small secondary no-margin">
                      Pre-release
                    </span>
                  {:else}
                    <span class="chip small border no-margin">Stable</span>
                  {/if}
                  {#if site.activeRelease.publishedAt}
                    <span class="small-text muted">
                      公開日: {formatReleaseDate(
                        site.activeRelease.publishedAt,
                      )}
                    </span>
                  {/if}
                </div>
                <a
                  class="button border small action-btn"
                  href={site.activeRelease.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <i>open_in_new</i>
                  <span>リリースページ</span>
                </a>
              </div>

              {#if site.activeRelease.installers.length > 0}
                <div class="installer-grid">
                  {#each site.activeRelease.installers as asset (asset.name)}
                    <a
                      class="installer-card surface-container-low border round"
                      href={asset.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <div class="installer-top">
                        <i class="primary-text">{asset.icon}</i>
                        <div class="installer-info">
                          <span class="bold installer-title">
                            {asset.platformLabel}
                          </span>
                          <span class="small-text muted">{asset.hint}</span>
                        </div>
                      </div>
                      <div class="installer-footer">
                        <code class="installer-file">{asset.name}</code>
                        {#if asset.sizeBytes > 0}
                          <span class="chip tiny border no-margin">
                            {formatAssetSize(asset.sizeBytes)}
                          </span>
                        {/if}
                      </div>
                    </a>
                  {/each}
                </div>
              {:else}
                <div class="status-box fill round small-text muted">
                  このリリースには対応インストーラアセットが見つかりませんでした。
                  <a
                    href={site.activeRelease.htmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    GitHub リリースページ
                  </a>
                  をご確認ください。
                </div>
              {/if}

              {#if site.activeRelease.body}
                <details class="release-notes-details fill round">
                  <summary class="small-text bold details-summary">
                    {site.activeRelease.tagName} のリリースノートを見る
                  </summary>
                  <pre class="release-notes-pre small-text">{site.activeRelease
                      .body}</pre>
                </details>
              {/if}
            {:else}
              <div class="status-box fill round error-guide">
                <p class="small-text muted no-margin">
                  選択中のチャンネル（{site.selectedChannel === "stable"
                    ? "安定版"
                    : "プレリリース"}）には現在公開されているリリースがありません。もう一方のチャンネルまたは
                  GitHub Releases をご確認ください。
                </p>
                <div class="fallback-actions">
                  <a
                    class="button border small action-btn"
                    href={site.releasesPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <i>open_in_new</i>
                    <span>GitHub Releases 一覧を見る</span>
                  </a>
                </div>
              </div>
            {/if}
          </div>
        </article>

        <!-- 動作環境・導入案内カード -->
        <article class="border round site-card">
          <h2 class="section-heading no-margin">
            <i>checklist</i>
            <span>動作環境・セットアップのポイント</span>
          </h2>

          <div class="section-body env-grid">
            <div class="env-item fill round">
              <div class="bold env-title">
                <i>desktop_windows</i>
                <span>Windows 10 / 11 (x64)</span>
              </div>
              <p class="small-text muted no-margin">
                <code>*_x64-setup.exe</code>
                を実行してインストールします。アプリ内の自動アップデート機能により、以降の更新はワンクリックで適用できます。
              </p>
            </div>

            <div class="env-item fill round">
              <div class="bold env-title">
                <i>terminal</i>
                <span>Linux (x86_64)</span>
              </div>
              <p class="small-text muted no-margin">
                <code>.AppImage</code>・<code>.deb</code>・<code>.rpm</code>
                から環境に合わせて導入できます。マイク割り込み放送は PipeWire と直接リンクして仮想ケーブル不要で動作します。
              </p>
            </div>

            <div class="env-item fill round">
              <div class="bold env-title">
                <i>vrpano</i>
                <span>SteamVR / VRChat 連携</span>
              </div>
              <p class="small-text muted no-margin">
                VR オーバーレイ機能（手首チラ見・視界固定の 2
                モード対応）により、VRChat
                内でコントローラを使って指してトリガーを引くだけでドア開閉・次停留所への進行・路線切替を行えます。
              </p>
            </div>
          </div>
        </article>
      </div>

      <!-- 2. 運転手向け使い方ガイドセクション -->
    {:else if site.activeSection === "guide"}
      <div
        id="panel-guide"
        role="tabpanel"
        aria-labelledby="tab-guide"
        class="panel-stack"
      >
        <article class="border round site-card">
          <h2 class="section-heading no-margin">
            <i>menu_book</i>
            <span>運転手向け使い方ガイド</span>
          </h2>

          {#if site.guideTocItems.length > 0}
            <nav class="toc-bar" aria-label="ガイド目次">
              {#each site.guideTocItems as item (item.id)}
                <a class="chip small border no-margin" href={`#${item.id}`}>
                  {item.text}
                </a>
              {/each}
            </nav>
          {/if}

          <div class="section-body readme-content">
            {#if site.readmeHtml}
              <!-- eslint-disable-next-line svelte/no-at-html-tags -->
              {@html site.readmeHtml}
            {:else}
              <p class="small-text muted">
                使い方ガイドの読み込みデータがありません。
              </p>
            {/if}
          </div>
        </article>
      </div>

      <!-- 3. .mchrn 路線プリセット仕様・変更履歴セクション -->
    {:else}
      <div
        id="panel-spec"
        role="tabpanel"
        aria-labelledby="tab-spec"
        class="panel-stack"
      >
        <article class="border round site-card">
          <h2 class="section-heading no-margin">
            <i>folder_zip</i>
            <span>.mchrn 路線プリセット仕様概要</span>
          </h2>

          <p class="small-text muted section-body no-margin">
            <code>.mchrn</code>（v2 スキーマ）は Machirun Driver の 3
            ワークスペースエディタ（運行・ダイヤ / LCD /
            音声）で作成・共有できる ZIP 形式の単一パッケージです。OuDia（<code
              >.oud</code
            >）・OuDiaSecond（<code>.oud2</code>）・OptDia
            <code>.csv</code> から取り込んだ上下路線ダイヤ・Canvas LCD デザイン・車内放送音声を
            1 ファイルにまとめて配布・読み込みできます（旧 v1 アーカイブも自動マイグレーション対応）。
          </p>

          <div class="section-body spec-table-wrap">
            <table class="spec-table">
              <thead>
                <tr>
                  <th>アーカイブ内パス</th>
                  <th>形式</th>
                  <th>役割</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><code>preset.json</code></td>
                  <td>UTF-8 JSON (v2)</td>
                  <td>
                    路線メタ情報（路線名・カラー・開閉サイクル設定）、上下方向別マスター停留所とフェーズ別子階層オーバーライド、運行パターン（曜日自動選択）・正規化運行便、Canvas
                    LCD
                    要素（図形・画像・動的変数テキスト）、共通音声枠・音声グループ・割り込み定義
                  </td>
                </tr>
                <tr>
                  <td><code>image/*.avif</code></td>
                  <td>AVIF (透過対応)</td>
                  <td>
                    LCD
                    キャンバス要素の固定画像および停留所連動レイヤー用の透過画像（自動変換済み）
                  </td>
                </tr>
                <tr>
                  <td><code>audio/*.opus</code></td>
                  <td>Ogg Opus (48kHz)</td>
                  <td>
                    次停留所案内・開扉／閉扉音・チャイム・降車通知等の車内放送音声（自動変換済み）
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="section-body spec-notes fill round">
            <div class="bold small-text">安全・品質制約</div>
            <ul class="spec-list small-text muted no-margin">
              <li>
                単一エントリ最大 64 MiB・アーカイブ全体展開サイズ最大 512
                MiB・最大 2,000 エントリまでのストリーミング検証を実施。
              </li>
              <li>
                画像・音声ファイルは単一ファイル名のみ許可し、ディレクトリトラバーサルを含むアーカイブは読み込み時に拒否。
              </li>
              <li>
                アプリ内エディタで作成したプリセットは未保存変更を自動検知し、誤操作による編集内容の消失を防止。
              </li>
            </ul>
          </div>
        </article>

        <!-- 変更履歴カード -->
        <article class="border round site-card">
          <h2 class="section-heading no-margin">
            <i>history</i>
            <span>変更履歴 (Changelog)</span>
          </h2>

          <div class="section-body">
            {#if site.changelogSections.length === 0}
              <div class="status-box fill round small-text muted">
                表示可能な変更履歴がありません。
              </div>
            {:else}
              <div class="changelog-list">
                {#each site.changelogSections as sec, idx (`${sec.version}-${idx}`)}
                  <details
                    class="release-notes-details fill round"
                    open={idx === 0}
                  >
                    <summary class="details-summary">
                      <span class="chip small primary bold no-margin">
                        {sec.version}
                      </span>
                      {#if sec.date}
                        <span class="small-text muted">{sec.date}</span>
                      {/if}
                    </summary>

                    <div class="changelog-body">
                      {#each sec.categories as cat (cat.key)}
                        <div class="changelog-group">
                          <span
                            class="chip tiny category-chip"
                            class:primary={cat.key === "add"}
                            class:secondary={cat.key === "change"}
                            class:tertiary={cat.key === "fix"}
                            class:error={cat.key === "remove"}
                            class:border={cat.key === "other"}
                          >
                            <i class="tiny">{cat.icon}</i>
                            <span>{cat.label}</span>
                          </span>
                          <ul class="commit-list no-margin">
                            {#each cat.commits as commit (commit.hash)}
                              <li class="commit-item small-text">
                                <span class="commit-msg">{commit.message}</span>
                                <code class="commit-hash muted">
                                  {commit.hash}
                                </code>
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
      </div>
    {/if}
  </main>

  <!-- フッター -->
  <footer class="site-footer surface-container-low">
    <div class="site-footer-inner">
      <div class="footer-meta">
        <div class="bold">{site.appTitle} ({site.appLicense})</div>
        <div class="small-text muted">
          Copyleft 🄯 ANKRED All Rights Reversed.
        </div>
      </div>

      <nav class="footer-links" aria-label="関連リンク">
        <a
          href={site.passengerPortalUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="footer-link"
        >
          <i>directions_bus</i>
          <span>Machirun 乗客ポータルへ戻る</span>
        </a>
        <a
          href={site.releasesPageUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="footer-link"
        >
          <i>download</i>
          <span>Releases</span>
        </a>
        <a
          href={site.repositoryUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="footer-link"
        >
          <i>code</i>
          <span>GitHub</span>
        </a>
        <a
          href={site.issuesUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="footer-link"
        >
          <i>bug_report</i>
          <span>Issues</span>
        </a>
      </nav>
    </div>
  </footer>
</div>

<style>
  .action-btn {
    margin: 0;
  }

  .brand-group {
    align-items: center;
    display: flex;
    gap: 0.6rem;
    min-width: 0;
  }

  .brand-icon {
    border-radius: 0.45rem;
    flex-shrink: 0;
  }

  .brand-name {
    font-size: 1rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .brand-titles {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    min-width: 0;
  }

  .card-header-row {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    justify-content: space-between;
  }

  .category-chip {
    align-self: flex-start;
    margin: 0;
  }

  .changelog-body {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    padding: 0.2rem 1.1rem 1.1rem;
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

  .channel-switch {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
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
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .details-summary {
    align-items: center;
    cursor: pointer;
    display: flex;
    flex-wrap: wrap;
    gap: 0.65rem;
    padding: 0.85rem 1.1rem;
    user-select: none;
  }

  .env-grid {
    display: grid;
    gap: 0.85rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  }

  .env-item {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 1rem 1.1rem;
  }

  .env-title {
    align-items: center;
    display: flex;
    gap: 0.45rem;
  }

  .error-guide {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .error-header {
    align-items: center;
    display: flex;
    gap: 0.5rem;
  }

  .fallback-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .footer-link {
    align-items: center;
    color: inherit;
    display: inline-flex;
    font-size: 0.85rem;
    gap: 0.35rem;
    opacity: 0.88;
    text-decoration: none;
  }

  .footer-link:hover {
    opacity: 1;
    text-decoration: underline;
  }

  .footer-links {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.9rem;
  }

  .footer-meta {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 0;
  }

  .header-actions {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .hero-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
  }

  .hero-card {
    margin: 0;
    padding: 1.5rem 1.65rem;
  }

  .hero-content {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }

  .hero-description {
    line-height: 1.65;
    max-inline-size: 48rem;
    opacity: 0.88;
  }

  .hero-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin-top: 0.25rem;
  }

  .hero-title {
    font-size: clamp(1.5rem, 4vw, 2.2rem);
    font-weight: 700;
    line-height: 1.25;
  }

  .installer-card {
    color: inherit;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
    padding: 1rem 1.15rem;
    text-decoration: none;
    transition:
      transform 0.15s ease,
      border-color 0.15s ease;
  }

  .installer-card:hover {
    border-color: var(--primary);
    transform: translateY(-2px);
  }

  .installer-file {
    font-size: 0.76rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .installer-footer {
    align-items: center;
    display: flex;
    gap: 0.5rem;
    justify-content: space-between;
    min-width: 0;
  }

  .installer-grid {
    display: grid;
    gap: 0.85rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    margin-top: 0.9rem;
  }

  .installer-info {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
  }

  .installer-title {
    font-size: 0.95rem;
  }

  .installer-top {
    align-items: center;
    display: flex;
    gap: 0.75rem;
    min-width: 0;
  }

  .loading-row {
    align-items: center;
    display: flex;
    gap: 0.75rem;
  }

  .muted {
    opacity: 0.78;
  }

  .panel-stack {
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
  }

  .readme-content {
    line-height: 1.72;
    overflow-wrap: anywhere;
  }

  .readme-content :global(h1),
  .readme-content :global(h2),
  .readme-content :global(h3),
  .readme-content :global(h4) {
    font-weight: 700;
    line-height: 1.35;
    margin: 1.2rem 0 0.55rem;
  }

  .readme-content :global(h1) {
    font-size: 1.35rem;
    margin-top: 0;
  }

  .readme-content :global(h2) {
    border-bottom: 1px solid rgba(128, 128, 128, 0.25);
    font-size: 1.15rem;
    padding-bottom: 0.25rem;
  }

  .readme-content :global(h3) {
    font-size: 1rem;
  }

  .readme-content :global(p) {
    margin: 0.55rem 0;
  }

  .readme-content :global(ul),
  .readme-content :global(ol) {
    margin: 0.55rem 0;
    padding-left: 1.35rem;
  }

  .readme-content :global(pre) {
    background-color: rgba(0, 0, 0, 0.24);
    border-radius: 0.55rem;
    max-width: 100%;
    overflow-x: auto;
    padding: 0.85rem 1rem;
  }

  .readme-content :global(code) {
    font-size: 0.85rem;
  }

  .readme-content :global(img) {
    border-radius: 0.55rem;
    display: block;
    height: auto;
    margin: 0.85rem 0;
    max-width: 100%;
  }

  .readme-content :global(table) {
    border-collapse: collapse;
    display: block;
    margin: 0.8rem 0;
    max-width: 100%;
    overflow-x: auto;
  }

  .readme-content :global(th),
  .readme-content :global(td) {
    border: 1px solid rgba(128, 128, 128, 0.28);
    padding: 0.45rem 0.7rem;
    text-align: left;
  }

  .readme-content :global(blockquote),
  .readme-content :global(.markdown-alert) {
    border-left: 3px solid var(--primary);
    margin: 0.8rem 0;
    padding: 0.4rem 0.9rem;
  }

  .release-meta-bar {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    justify-content: space-between;
    padding: 0.75rem 1rem;
  }

  .release-meta-main {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    min-width: 0;
  }

  .release-notes-details {
    margin-top: 0.9rem;
    overflow: hidden;
  }

  .release-notes-pre {
    background-color: rgba(0, 0, 0, 0.2);
    border-radius: 0.45rem;
    line-height: 1.55;
    margin: 0 1.1rem 1.1rem;
    max-block-size: 16rem;
    overflow: auto;
    padding: 0.85rem 1rem;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .section-body {
    margin-top: 1rem;
  }

  .section-heading {
    align-items: center;
    display: inline-flex;
    font-size: 1.1rem;
    font-weight: 700;
    gap: 0.5rem;
    min-width: 0;
  }

  .section-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.55rem;
  }

  .site-card {
    margin: 0;
    padding: 1.3rem 1.45rem;
  }

  .site-footer {
    border-top: 1px solid rgba(128, 128, 128, 0.2);
    margin-top: auto;
    padding: 1.35rem 1rem;
  }

  .site-footer-inner {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
    justify-content: space-between;
    margin: 0 auto;
    max-inline-size: 64rem;
  }

  .site-header {
    border-bottom: 1px solid rgba(128, 128, 128, 0.2);
    padding: 0.65rem 1rem;
    position: sticky;
    top: 0;
    z-index: 100;
  }

  .site-header-inner {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.65rem;
    justify-content: space-between;
    margin: 0 auto;
    max-inline-size: 64rem;
  }

  .site-main {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
    margin: 0 auto;
    max-inline-size: 64rem;
    padding: 1.25rem 1rem 2.5rem;
    width: 100%;
  }

  .site-shell {
    display: flex;
    flex-direction: column;
    min-block-size: 100vh;
    overflow-x: clip;
  }

  .spec-list {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    line-height: 1.55;
    padding-left: 1.3rem;
  }

  .spec-notes {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.95rem 1.1rem;
  }

  .spec-table {
    border-collapse: collapse;
    font-size: 0.87rem;
    min-inline-size: 30rem;
    width: 100%;
  }

  .spec-table th,
  .spec-table td {
    border: 1px solid rgba(128, 128, 128, 0.26);
    line-height: 1.5;
    padding: 0.55rem 0.75rem;
    text-align: left;
    vertical-align: top;
  }

  .spec-table-wrap {
    max-width: 100%;
    overflow-x: auto;
  }

  .status-box {
    line-height: 1.55;
    padding: 1rem 1.15rem;
  }

  .tab-btn {
    flex: 1 1 auto;
    margin: 0;
    min-width: 0;
  }

  .tag-hint {
    font-size: 0.72rem;
    opacity: 0.85;
  }

  .toc-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
    margin-top: 0.85rem;
  }

  @media (max-width: 520px) {
    .hero-card,
    .site-card {
      padding: 1rem;
    }

    .site-main {
      padding: 0.9rem 0.75rem 2rem;
    }

    .tab-btn {
      flex: 1 1 100%;
    }
  }
</style>
