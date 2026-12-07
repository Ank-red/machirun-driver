# Machirun Driver 固有コーディング規約

本プロジェクト（バス運転手向け車載器・LCD 同期・放送配信デスクトップアプリ）に固有のディレクトリ構成と設計ルールを定めます。

## 適用する共通規約

共通の運用ルールおよび各技術スタックの基本原則は、以下を参照してください：

- 全プロジェクト共通規約: [`../ankred-handler-one/standards/common.md`](../ankred-handler-one/standards/common.md)
- Svelte 5 / TypeScript / BeerCSS 規約: [`../ankred-handler-one/standards/stack-svelte-ts.md`](../ankred-handler-one/standards/stack-svelte-ts.md)
- Rust / Tauri v2 規約: [`../ankred-handler-one/standards/stack-rust-tauri.md`](../ankred-handler-one/standards/stack-rust-tauri.md)

---

## 1. ディレクトリ構成と責務（Driver 固有）

### 1.1 フロントエンド（`src/`：Vite SPA）

- `src/core/`: ドメイン型定義（`types.ts`）および用途別サービスクラス群（`PresetService`, `TimetableService`, `ArchiveService`, `AudioPlayerService`, `LcdSyncService`, `StreamService` 等）。
- `src/states/`: Svelte 5 Runes を用いた画面・機能別状態管理（`editorState.svelte.ts`, `driverState.svelte.ts`, `windowState.svelte.ts`, `infoState.svelte.ts` 等）。
- `src/components/`: 汎用 UI パーツ（タイトルバー、ヘッダー、ドロップダウン、LCD スクリーン等）。
- `src/views/`: 画面単位コンポーネント（車載器画面、エディタ画面、ソフトウェア情報画面等。エディタ専用パーツは `src/views/editor/` へ整理）。
- `src/pages/driver/`: デスクトップアプリのエントリーポイントおよびルートコンポーネント（ビルド出力先 `dist/`）。
- `bunScript/`:
  - `fetchffmpeg.ts`: OS 別 FFmpeg 静的ビルドの取得（`src-tauri/binaries/` へ配置）
  - `buildMigrationManifest.ts`: 旧リポジトリ（`Ank-red/machirun`）からの移行用 `latest.json` 再署名スクリプト

### 1.2 バックエンド（`src-tauri/`）

- `src/`: Tauri コマンド・配信（`stream`）・アップデータ検証（`updater`）・グローバル入力・ローカル HTTP 配信などのネイティブ処理。
- `hooks.nsh`: Windows NSIS インストーラ用の旧版移行フック（v1.3.1 移行完了後は不要箇所を整理）。
- `linux/machirun-driver.desktop`: Linux `.deb` / `.rpm` 用デスクトップエントリテンプレート。

---

## 2. プロジェクト固有ルール

- **WASM 依存の Vite 設定**: `@jsquash/avif` および `wasm-media-encoders` は `vite.config.ts` の `optimizeDeps.exclude` を維持し、バンドル破損を防ぐ。
- **将来予定定数の明示保持**: 拡張予定として置かれている `BroadcastChannel` 名等の定数は未使用警告対応などで安易に削除しない。
- **ローカル検証用ビルド**: 署名なし・NSIS のみでローカル動作確認を行う場合は `bun run tauri:build:local` を使用する（通常の開発起動は `bun tauri dev`）。
