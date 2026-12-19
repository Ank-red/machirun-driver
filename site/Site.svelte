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

