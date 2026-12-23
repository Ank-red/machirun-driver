# Machirun Driver 固有コーディング規約

本プロジェクト（バス運転手向け車載器・LCD 同期・放送配信デスクトップアプリ）に固有のディレクトリ構成と設計ルールを定めます。

## 適用する共通規約

共通の運用ルールおよび各技術スタックの基本原則は、ワークスペース並列配置の共通規約ファイルを参照してください（リポジトリルート基準・ローカル並列配置時のみ参照）：

- 行動・運用ルール: `../ankred-handler-one/COMMON_AGENTS.md`（ローカル並列配置時のみ参照）
- 全プロジェクト共通規約: `../ankred-handler-one/standards/common.md`（ローカル並列配置時のみ参照）
- Svelte 5 / TypeScript / BeerCSS 規約: `../ankred-handler-one/standards/stack-svelte-ts.md`（ローカル並列配置時のみ参照）
- Rust / Tauri v2 規約: `../ankred-handler-one/standards/stack-rust-tauri.md`（ローカル並列配置時のみ参照）

※開発手順・コマンド・リリースフローの詳細は [開発ガイド (`DEVELOPMENT.md`)](./DEVELOPMENT.md) を参照してください。

---

## 1. ディレクトリ構成と責務（Driver 固有）

### 1.1 フロントエンド・補助スクリプト・テスト

- `index.html`・`src/main.ts`・`src/App.svelte`・`src/app.css`・`src/app.d.ts`: デスクトップアプリの HTML エントリー、起動スクリプト、アプリシェル、最小 CSS、グローバル型宣言（ビルド設定 `vite.config.ts` / 出力先 `dist/`）。
- `src/views/`: 画面層（親画面は `View` 接尾辞なしの `Starf.svelte` / `Editor.svelte` / `Settings.svelte`、1 画面専用サブ部品は `EditorRouteWorkspace.svelte` / `EditorRouteTimetableCard.svelte` / `EditorRouteMapCard.svelte` / `EditorRouteInterruptsCard.svelte` / `EditorLcdWorkspace.svelte` / `EditorLcdCanvas.svelte` / `EditorLcdInspector.svelte` / `EditorAudioWorkspace.svelte` / `SettingsAboutContent.svelte` / `SettingsMicInjectCard.svelte` / `SettingsOscCard.svelte` / `SettingsVrOverlayCard.svelte` / `SettingsVrAdvancedDetails.svelte` として直下にフラット配置）。
- `src/components/`: 2 画面以上（または `App.svelte` シェル）で再利用する汎用 UI 部品（`BarHeader.svelte`, `BarTitle.svelte`, `BrandWordmark.svelte`, `FieldDropdown.svelte`, `FieldFileButton.svelte`）。
- `src/states/`: Svelte 5 Runes を用いた画面・機能別状態管理（`editorState.svelte.ts`, `editorPreviewState.svelte.ts`, `driverState.svelte.ts`, `driverBroadcastState.svelte.ts`, `driverUpdateState.svelte.ts`, `windowState.svelte.ts`, `settingsState.svelte.ts`, `infoState.svelte.ts`, `vrOverlayState.svelte.ts`）。
- `src/core/`: ドメイン型定義（`types.ts` / `typesRuntime.ts`）、環境判定・永続化基盤（`platform.ts`）、変更履歴整形（`changelog.ts`）、および UI 非依存の純粋ロジック・サービス群（`preset.ts` と `preset*.ts` 群、`timetable.ts`, `oudiaParser.ts`, `optdiaParser.ts`, `lcdRenderer.ts`, `archive.ts` / `archiveValidation.ts`, `audioPlayer.ts`, `lcdSync.ts`, `stream.ts`, `micInject.ts`, `micInjectPresenter.ts`, `oscPose.ts`, `telemetry.ts`, `routeMapPreview.ts`, `releaseSemver.ts`, `vrOverlay.ts`, `updater.ts`, `driverViewModels.ts`, `driverFileOps.ts`, `driverRouteGuide.ts`, `driverStepOps.ts`, `editor*Ops.ts` 等）。
- `README/ARCHITECTURE.md`: `ank-architecture` による自動生成構成・公開 API 仕様書（固有データフローは `<!-- manual:start -->` 〜 `<!-- manual:end -->` に保持）。
- `scripts/`:
  - `fetchFfmpeg.ts`: 定期安定版自動解決・SHA-256 検証付きで OS 別 FFmpeg 静的ビルドを取得し `src-tauri/binaries/` へ配置
  - `buildMigrationManifest.ts`: 署名鍵ローテーション用 `latest.json` 再署名スクリプト（2 系移行中は維持）
  - `viteBeerCssFonts.ts`: BeerCSS の CSS から外部 CDN フォールバックと未使用アイコンフォントを除去する Vite プラグイン
  - `viteReadmeAssets.ts`: Vite ビルド時に README 内ローカル画像パスおよび相対リンクを解決する補助
- `tests/`: TypeScript 側の単体テストを一括集約（`archive.test.ts`, `audioPlayer.test.ts`, `buildMigrationManifest.test.ts`, `driverEnhancements.test.ts`, `driverRouteGuide.test.ts`, `fetchFfmpeg.test.ts`, `lcdSync.test.ts`, `lcdVariablesAndRenderer.test.ts`, `nextTripAndDirectionAudio.test.ts`, `optdiaParser.test.ts`, `oudiaParser.test.ts`, `preset.test.ts`, `presetMigration.test.ts`, `proxyBoundary.test.ts`, `releaseSemver.test.ts`, `routeMapAndTelemetry.test.ts`, `uiBeauty.test.ts`, `viteBeerCssFonts.test.ts`, `vrMiniMapPerformance.test.ts`, `vrOverlay.test.ts`）。

### 1.2 バックエンド（`src-tauri/`）

- `src/lib.rs`: アプリの初期化とコマンド登録のみを行うエントリーポイント。
- `src/commands/`: `#[tauri::command]` を付与した薄い窓口。引数を受け取り `services/` へ委譲して結果を返すだけにとどめる。
- `src/services/`: 実処理（LCD 状態同期 `lcd_sync`・配信 `stream`・マイク割り込み放送 `mic_inject`・VR 手首オーバーレイ `vr_overlay`・ループバック OSC 共有リレー `osc_pose`・アップデータ検証 `updater`・`.mchrn` ファイル入出力 `mchrn_file`・未保存変更 `unsaved`・グローバル入力 `global_keys`）。
- `src/models/`: フロントエンドとやり取りするデータ構造。
- `src/error.rs`: アプリ共通のエラー型（フロントエンドへはメッセージ文字列として返す）。
- `linux/machirun-driver.desktop`: Linux `.deb` / `.rpm` 用デスクトップエントリテンプレート（表示名は日本語「まちるん ドライバー」、起動コマンド・アイコン名は英字 `machirun-driver`）。
- `tauri.linux.conf.json`: Linux ビルド時のみ `productName` を英字 `machirun-driver` に上書きし、パッケージ名・成果物ファイル名を英字に揃える。

---

## 2. プロジェクト固有ルール

- **Bun ランタイム固定（`bun --bun`）**: フロントエンドの `vite`・`svelte-check` 等はすべて `bun --bun` 経由で実行し、Node.js 共存環境での設定読込差異を防ぐ。
- **Svelte 5 `$state.snapshot()` 徹底**: `$state` Proxy をそのまま `structuredClone()` や Tauri IPC 境界へ渡すと実ブラウザで `DataCloneError` を起こすため、複製・IPC 送信・永続化前に必ず `$state.snapshot()` でプレーン値へ変換する。
- **WASM 依存の Vite 設定**: `@jsquash/avif` および `wasm-media-encoders` は `vite.config.ts` の `optimizeDeps.exclude` を維持し、バンドル破損を防ぐ。
- **単一 DOM レスポンシブ・構造美・見出し階層**:
  - `index.html` に `<div id="app"></div>` を置かず、`src/main.ts` で `document.body` 直下へ直接マウントする。
  - PC / モバイルでナビゲーション・ツールバー・ダイアログ等を二重 DOM 化せず、単一のセマンティック DOM を CSS Grid / 属性・状態遷移（`SettingsDialog` の単一 DOM ドリルダウン含む）で組み替える。
  - 見出し階層は飛び越しなく統一する（メイン画面・エディタは `h1` → `h2`、共通 `SettingsDialog` 配下は `h2` → `h3` → カード内 `h4`）。
- **ローカルフォント統一と数値整列**:
  - UI 本文は `@fontsource-variable/noto-sans-jp`（`"Noto Sans JP Variable"` 単体）を使用し、等幅・数値表示は `@fontsource/monaspace-neon`（`"Monaspace Neon"`、`font-feature-settings: "calt" 1, "tnum" 1`）を適用する。
  - 外部フォント CDN（`fonts.googleapis.com` / `fonts.gstatic.com` / `cdn.jsdelivr.net`）の参照を禁止し、時刻・ダイヤ・速度・バージョン・件数・数値入力欄には `.mono-num`（`tabular-nums`＋`Monaspace Neon`＋日本語フォールバック）を適用する。
- **キーボード操作・アクセシビリティ規約**:
  - `src/app.css` に `:focus-visible` キーボードフォーカスリングと `@media (prefers-reduced-motion: reduce)` を維持する。
  - `Ctrl+,`（Mac `Meta+,`）で設定ダイアログを開閉し（設定ボタンへ `aria-keyshortcuts="Control+, Meta+,"` を付与）、`Escape` で設定ダイアログおよび開いているサブパネル（ルートマッププレビュー・OptDia 路線選択）を安全に閉じる。
  - テキスト入力・`<textarea>`・`<select>`・`contentEditable` フォーカス中およびドロップダウン展開中はグローバルショートカットを誤爆させず、`isShortcutBlockedByUi()` は BeerCSS `dialog.active` とネイティブ `dialog[open]` の双方を検出する。
- **MPL-2.0 基盤利用境界と GPL 境界の維持**:
  - 本リポジトリは Public（`GPL-3.0-only`）であり、汎用ツールキット群（`@ankred/toolkit-dev` / `@ankred/toolkit-ui` / `@ankred/toolkit-machirun`）は `MPL-2.0` 単一ライセンスのファイル単位コピーレフト境界で参照する。
  - Private リポジトリへ依存せず、単体で完全ビルド・テスト可能な状態を維持する。
- **セキュリティ不変条件**:
  - `.mchrn` アーカイブ展開では Zip Slip（パストラバーサル）検証、シンボリックリンク拒否、およびストリーミング実バイト上限検証（Zip Bomb 対策）を徹底する。
  - 音声デコード（`src-tauri/src/services/stream.rs`）は一時ファイルを作成せず `pipe:0` / `pipe:1` で実行し、`stdout` 読み取りには `take(MAX_DECODED_PCM_BYTES + 1)`（64 MiB 上限）を強制して過大出力による OOM を防止する。
  - ローカル HTTP サーバー等の待ち受けポートを開かない（外部出力は FFmpeg による RTMP 直接配信とマイク割り込み放送に限る）。
  - RTMP ストリームキー等の秘匿値はログ・エラーメッセージ・平文表示で露出させない。
  - `src-tauri/tauri.conf.json` の最小権限 CSP 明示、FFmpeg サイドカーの定期安定版自動解決＆ SHA-256 検証、自動更新の新旧デュアル公開鍵検証（未知鍵の Fail-Closed 遮断）を維持する。
- **構造美・アクセシビリティの自動検証**: 上記マウント・見出し階層・単一 DOM・フォーカスリング／モーション軽減・ローカルフォント／外部 CDN 不在・ショートカットガードは `tests/uiBeauty.test.ts` で自動検査する。
- **将来予定定数の明示保持**: 拡張予定として置かれている `BroadcastChannel` 名等の定数は未使用警告対応などで安易に削除しない。
- **非 Tauri ブラウザ検証の維持**: `window.__TAURI_INTERNALS__` 不在時にも安全なモック／フォールバックで描画できるよう維持し、UI 変更時は `chrome-devtools` MCP で実ブラウザ検収を行う。
- **ローカル検証用ビルド**: 署名なし・NSIS のみでローカル動作確認を行う場合は `bun run tauri:build:local` を使用する（通常の開発起動は `bun tauri dev`）。
- **ドキュメントのリンク規約**: 本リポジトリは Public（`GPL-3.0-only`）のため、`../ankred-handler-one/` 等リポジトリ外パスは Markdown リンクにせずインラインコード表記とする。
