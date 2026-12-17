# AGENTS.md — Machirun Driver

## 1. 共通規約の参照（作業開始前に必読）

本リポジトリでは、ワークスペース先頭の共通フォルダ `ankred-handler-one`（ローカル並列配置時のみ参照）の以下ルールを適用する。  
※個別ルールと競合する場合は、本ファイルおよび本リポジトリ内の仕様書を優先する。

- 行動・運用ルール: `../ankred-handler-one/COMMON_AGENTS.md`（ローカル並列配置時のみ参照）
- 共通コーディング規約: `../ankred-handler-one/standards/common.md`（ローカル並列配置時のみ参照）
- 適用スタック規約:
  - `../ankred-handler-one/standards/stack-svelte-ts.md`（ローカル並列配置時のみ参照）
  - `../ankred-handler-one/standards/stack-rust-tauri.md`（ローカル並列配置時のみ参照）

※単体リポジトリのみを開いており `../ankred-handler-one/` が存在しない場合は、本ファイル・[`README/DEVELOPMENT.md`](./README/DEVELOPMENT.md)・[`README/CODING_STANDARDS.md`](./README/CODING_STANDARDS.md) に従って作業すること。

## 2. プロジェクト概要・固有ドキュメント

**Machirun Driver** は、VRChat ワールド「町林市 - ドライブ＆フライト」のバス運転手向け車載器・停留所エディタ・LCD 同期・放送配信デスクトップアプリ（Tauri v2 + Rust / Svelte 5 + Vite + TypeScript + Bun）。

- エンドユーザー向け概要・使い方（アプリ内蔵ガイド兼用）: [`README.md`](./README.md)
- 開発手順・ビルド・検証・リリース運用: [`README/DEVELOPMENT.md`](./README/DEVELOPMENT.md)
- 固有コーディング規約: [`README/CODING_STANDARDS.md`](./README/CODING_STANDARDS.md)

## 3. リポジトリ固有の境界制約

- **乗客向けポータルとの責務分離と公式配布ページの自前配信**:
  - 乗客向けポータル（`machirun`）は **運行案内・マップ** を担当し、それらを本リポジトリへ持ち込まない。
  - 一方、**`Machirun Driver` 公式ダウンロード＆使い方ページ（`dist-site/` → GitHub Pages `https://machirun-driver.ank.red/`）は本リポジトリ自身が配信責務を持つ**（ビルド設定 `vite.site.config.ts` / デプロイ `.github/workflows/deploy-site.yml`）。
- **ドキュメント責務の分離**: ルート `README.md` はエンドユーザー向けガイド（アプリ内蔵表示兼用）とし、ビルド手順や開発環境情報は `README/DEVELOPMENT.md` および `README/CODING_STANDARDS.md` へ分離維持する。
- **FFmpeg サイドカーの扱い**: `src-tauri/binaries/` は `.gitignore` 対象とし、バイナリを Git 管理しない。必要時に `bun run fetch:ffmpeg`（固定リリースタグ・SHA-256 検証付き）で取得する。
- **将来予定定数の保持**: `BroadcastChannel` 名など将来使用予定として明示されている定数を勝手に削除しない。
- **秘匿値の非露出**: RTMP ストリームキー等の秘匿値をログ・エラーメッセージ・平文表示へ露出させない。
- **Public (`GPL-3.0-only`) 境界厳守**: 本リポジトリのコード・ビルド・CI から Private リポジトリへ依存してはならない。また公開 Markdown 内に `../ankred-handler-one/` への Markdown リンク記法（404 原因）を書かず、非リンクのインラインコード表記とする。

## 4. ブランチ・Worktree・開発運用

- **`develop` 統合デバッグ ＋ 完成後 `develop` → `prime` PR 運用（`prime` 直コミット／直 push 禁止）**:
  - 機能追加・バグ修正・セキュリティ修正・ドキュメント更新を問わず、`prime` への直接コミットおよび直接 push を禁止する。
  - 日常の開発および実機デバッグに伴う修正は **`develop`** ブランチへ統合する。作業ブランチ（`add/*`, `change/*`, `fix/*`, `remove/*`, `dev/*`）を切った場合も PR を介さずローカルで `develop` へ直接マージ（または `develop` 上で論理単位ごとにコミット分割）し、全検証ゲート通過後に `origin/develop` へ push する。
  - 実機デバッグおよび追加修正が完了し、概ね完成した段階で初めて `develop` → `prime` の Pull Request（`--base prime --head develop`）を発行する。
  - プレリリースおよび安定版リリース処理（バージョン更新・タグ作成・公開）は開発者（人間）が実施する。エージェントは自動バージョンバンプを行わない。
- **コミット規約**:
  - 接頭辞は `Add:` / `Change:` / `Fix:` / `Remove:` / `Dev:` の 5 種のみを使用し、使う人から見た変化で選ぶ。
  - 前 4 種の 1 行目には関数名・ファイル名・技術用語を書かず平易な日本語で書き、使う人から見た挙動が変わらない変更（テスト・リファクタ・CI・規約・依存更新・バージョン更新）は `Dev:` とする。
- **`.worktrees/` による並列作業分離**:
  - 単一リポジトリ内で複数ブランチを並列実装する場合は `.worktrees/<branch>`（`.gitignore` 対象）で物理ディレクトリを分離し、PR 統合後に不要な Worktree を整理する。
- **Bun ランタイム固定（`bun --bun`）**:
  - Node.js が共存する CI / 開発環境での実行差異を防ぐため、`vite` / `svelte-check` 等のフロントエンドスクリプトは `bun --bun` 経由で実行する。

## 5. 検証ゲート（完了報告前に必須実行）

コード・ワークフロー・UI・ドキュメントを変更したら、完了報告前に以下がエラー・警告ゼロで通過することを確認する：

- **フロントエンド & 独立公式配布サイト**:
  - `bun run check`（CI 同等検証: `bun run check:ci`）
  - `bun test`
  - `bun run build`
  - `bun run build:site`
- **バックエンド（`src-tauri/`）**:
  - `bun run fetch:ffmpeg`（未配置時）
  - `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
  - `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib`
- **UI 変更時の実ブラウザ検証（`chrome-devtools` MCP 必須ゲート）**:
  - Svelte / CSS 等の UI（デスクトップ本体または公式配布サイト）を変更した場合は、`bun run dev` / `bun run preview` / `bun run preview:site` を起動し、**`chrome-devtools` MCP（`bunx` 構成・ポート競合回避のため直列実行）** で PC 幅（`1280×800`）・モバイル幅（`390×844`）の実描画崩れ有無・ライト／ダークテーマ切替・コンソールエラー 0 件を実測確認すること。
  - `window.__TAURI_INTERNALS__` 不在時の安全なブラウザモックフォールバックを維持し、検証完了後は起動したサーバープロセスを必ず終了させること。
