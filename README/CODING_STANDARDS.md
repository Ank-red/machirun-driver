# Machirun Driver 固有コーディング規約

本プロジェクト（バス運転手向け車載器・LCD 同期・放送配信デスクトップアプリおよび公式ダウンロード＆使い方ページ）に固有のディレクトリ構成と設計ルールを定めます。

## 適用する共通規約

共通の運用ルールおよび各技術スタックの基本原則は、ワークスペース並列配置の共通規約ファイルを参照してください（リポジトリルート基準・ローカル並列配置時のみ参照）：

- 行動・運用ルール: `../ankred-handler-one/COMMON_AGENTS.md`（ローカル並列配置時のみ参照）
- 全プロジェクト共通規約: `../ankred-handler-one/standards/common.md`（ローカル並列配置時のみ参照）
- Svelte 5 / TypeScript / BeerCSS 規約: `../ankred-handler-one/standards/stack-svelte-ts.md`（ローカル並列配置時のみ参照）
- Rust / Tauri v2 規約: `../ankred-handler-one/standards/stack-rust-tauri.md`（ローカル並列配置時のみ参照）

※開発手順・コマンド・リリースフローの詳細は [開発ガイド (`DEVELOPMENT.md`)](./DEVELOPMENT.md) を参照してください。

---

## 1. ディレクトリ構成と責務（Driver 固有）

### 1.1 フロントエンド・配布サイト・補助スクリプト・テスト

- `index.html`・`src/main.ts`・`src/App.svelte`・`src/app.css`・`src/app.d.ts`: デスクトップアプリの HTML エントリー、起動スクリプト（旧 Service Worker・キャッシュの解除を含む）、アプリシェル、最小 CSS、グローバル型宣言（ビルド設定 `vite.config.ts` / 出力先 `dist/`）。
- `src/views/`: 画面層（親画面は `View` 接尾辞なしの `Starf.svelte` / `Editor.svelte` / `Settings.svelte` / `Info.svelte`、1 画面専用サブ部品は `EditorRouteWorkspace.svelte` / `EditorRouteTimetableCard.svelte` / `EditorRouteInterruptsCard.svelte` / `EditorLcdWorkspace.svelte` / `EditorLcdCanvas.svelte` / `EditorLcdInspector.svelte` / `EditorAudioWorkspace.svelte` / `SettingsMicInjectCard.svelte` / `SettingsVrOverlayCard.svelte` / `SettingsVrAdvancedDetails.svelte` として直下にフラット配置）。
- `src/components/`: 2 画面以上（または `App.svelte` シェル）で再利用する汎用 UI 部品（`BarHeader.svelte`, `BarTitle.svelte`, `FieldDropdown.svelte`, `FieldFileButton.svelte`）。
- `src/states/`: Svelte 5 Runes を用いた画面・機能別状態管理（`editorState.svelte.ts`, `driverState.svelte.ts`, `windowState.svelte.ts`, `settingsState.svelte.ts`, `infoState.svelte.ts`, `siteReleaseState.svelte.ts`, `vrOverlayState.svelte.ts`）。
- `src/core/`: ドメイン型定義（`types.ts` / `typesRuntime.ts`）、環境判定・永続化基盤（`platform.ts`）、変更履歴整形（`changelog.ts`）、および UI 非依存の純粋ロジック・サービス群（`preset.ts` と `preset*.ts` 群、`timetable.ts`, `oudiaParser.ts`, `optdiaParser.ts`, `lcdRenderer.ts`, `archive.ts` / `archiveValidation.ts`, `audioPlayer.ts`, `lcdSync.ts`, `stream.ts`, `micInject.ts`, `micInjectPresenter.ts`, `vrOverlay.ts`, `updater.ts`, `driverViewModels.ts`, `editor*Ops.ts` 等）。
- `README/ARCHITECTURE.md`: `ank-architecture` による自動生成構成・公開 API 仕様書（固有データフローは `<!-- manual:start -->` 〜 `<!-- manual:end -->` に保持）。
- `site/`: 公式ダウンロード＆使い方ページ（`site/index.html`, `site/site.ts`, `site/Site.svelte`）。`vite.site.config.ts`（`bun run build:site`）により静的サイトを `dist-site/` へ生成し、`.github/workflows/deploy-site.yml` で GitHub Pages（`https://machirun-driver.ank.red/`）へ公開する（安定版リリース公開時のみ）（乗客ポータル `machirun` は運行案内・マップを担当）。
- `scripts/`:
  - `fetchFfmpeg.ts`: 固定リリースタグ＆ SHA-256 検証付きで OS 別 FFmpeg 静的ビルドを取得し `src-tauri/binaries/` へ配置
  - `buildMigrationManifest.ts`: 旧リポジトリ（`Ank-red/machirun`）からの移行用 `latest.json` 再署名スクリプト
- `tests/`: TypeScript 側の単体テストを一括集約（`archive.test.ts`, `audioPlayer.test.ts`, `fetchFfmpeg.test.ts`, `lcdVariablesAndRenderer.test.ts`, `migrationAndNextTrip.test.ts`, `optdiaParser.test.ts`, `oudiaParser.test.ts`, `preset.test.ts`, `proxyBoundary.test.ts`, `siteReleases.test.ts`, `vrOverlay.test.ts`）。

### 1.2 バックエンド（`src-tauri/`）

- `src/lib.rs`: アプリの初期化とコマンド登録のみを行うエントリーポイント。
- `src/commands/`: `#[tauri::command]` を付与した薄い窓口。引数を受け取り `services/` へ委譲して結果を返すだけにとどめる。
- `src/services/`: 実処理（LCD 状態同期 `lcd_sync`・配信 `stream`・マイク割り込み放送 `mic_inject`・VR 手首オーバーレイ `vr_overlay`・アップデータ検証 `updater`・`.mchrn` ファイル入出力 `mchrn_file`・未保存変更 `unsaved`・グローバル入力 `global_keys`）。
- `src/models/`: フロントエンドとやり取りするデータ構造。
- `src/error.rs`: アプリ共通のエラー型（フロントエンドへはメッセージ文字列として返す）。
- `linux/machirun-driver.desktop`: Linux `.deb` / `.rpm` 用デスクトップエントリテンプレート（表示名は日本語「まちるん ドライバー」、起動コマンド・アイコン名は英字 `machirun-driver`）。
- `tauri.linux.conf.json`: Linux ビルド時のみ `productName` を英字 `machirun-driver` に上書きし、パッケージ名・成果物ファイル名を英字に揃える。

---

## 2. プロジェクト固有ルール

- **Bun ランタイム固定（`bun --bun`）**: フロントエンドの `vite`・`svelte-check` 等はすべて `bun --bun` 経由で実行し、Node.js 共存環境での設定読込差異を防ぐ。
- **Svelte 5 `$state.snapshot()` 徹底**: `$state` Proxy をそのまま `structuredClone()` や Tauri IPC 境界へ渡すと実ブラウザで `DataCloneError` を起こすため、複製・IPC 送信・永続化前に必ず `$state.snapshot()` でプレーン値へ変換する。
- **WASM 依存の Vite 設定**: `@jsquash/avif` および `wasm-media-encoders` は `vite.config.ts` の `optimizeDeps.exclude` を維持し、バンドル破損を防ぐ。
- **セキュリティ境界の維持**:
  - `.mchrn` アーカイブ展開では Zip Slip 検証とストリーミング実バイト上限検証（Zip Bomb 対策）を徹底する。
  - ローカル HTTP サーバー等の待ち受けポートを開かない（LCD 映像・放送音声の外部出力は FFmpeg による RTMP 直接配信とマイク割り込み放送に限る）。
  - RTMP ストリームキー等の秘匿値はエラーメッセージや平文表示で露出させない。
- **将来予定定数の明示保持**: 拡張予定として置かれている `BroadcastChannel` 名等の定数は未使用警告対応などで安易に削除しない。
- **非 Tauri ブラウザ検証の維持**: `window.__TAURI_INTERNALS__` 不在時にも安全なモック／フォールバックで描画できるよう維持し、UI 変更時は `chrome-devtools` MCP で実ブラウザ検収を行う。
- **ローカル検証用ビルド**: 署名なし・NSIS のみでローカル動作確認を行う場合は `bun run tauri:build:local` を使用する（通常の開発起動は `bun tauri dev`）。
- **ドキュメントのリンク規約**: 本リポジトリは Public（`GPL-3.0-only`）のため、`../ankred-handler-one/` 等リポジトリ外パスは Markdown リンクにせずインラインコード表記とする。
