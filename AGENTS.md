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

## 2. プロジェクト概要・開発運用

**Machirun Driver** は、VRChat ワールド「町林市 - ドライブ＆フライト」のバス運転手向け車載器・停留所エディタ・LCD 同期・放送配信デスクトップアプリ（Tauri v2 + Rust / Svelte 5 + Vite + TypeScript + Bun、Public / `GPL-3.0-only`）。

主要ドキュメント：

- エンドユーザー向け概要・使い方（アプリ内蔵ガイド兼用）: [`README.md`](./README.md)
- 開発手順・ビルド・検証・リリース運用: [`README/DEVELOPMENT.md`](./README/DEVELOPMENT.md)
- 固有コーディング規約: [`README/CODING_STANDARDS.md`](./README/CODING_STANDARDS.md)
- 構成仕様書: [`README/ARCHITECTURE.md`](./README/ARCHITECTURE.md)
- 更新履歴: [`README/CHANGELOG.md`](./README/CHANGELOG.md)
- ライセンス: [GNU General Public License v3.0 (`GPL-3.0-only`)](./LICENSE)

### ブランチ・PR・コミット運用

- **`develop` 統合 → `prime` PR 原則**: `prime` への直接コミット・直接 push を禁止し、開発・実機デバッグ修正は `develop` へ集約して全検証ゲート通過後に `develop` → `prime` の Pull Request を発行する。
- **LTS ブランチ**: 旧メジャーの LTS 保守を行う場合は保護ブランチ `lts/v<MAJOR>`（サポート終了時に削除）を用いる。
- **コミット・リリース**: 接頭辞は `Add:` / `Change:` / `Fix:` / `Remove:` / `Dev:` の 5 種のみとし、前 4 種の 1 行目には関数名・ファイル名・技術専門用語を書かない。バージョン更新・リリースは開発者が実施する（エージェントによる自動バージョンバンプ禁止）。
- **並列分離・ランタイム**: 並列作業時は `.worktrees/<branch>` を用いる。フロントエンドの `vite` / `svelte-check` 等は `bun --bun` 経由で実行する。

## 3. リポジトリ固有の境界制約・不変条件

- **乗客向けポータルとの責務分離**: 総合ダウンロード案内（`https://machirun.ank.red/download/driver/`）および乗客向けマップは `machirun` ポータルが担当する。本リポジトリはデスクトップアプリ本体・GitHub Releases 配布・自動更新マニフェスト配信に専念し、単独ダウンロードサイトや乗客向けマップ機能を持ち込まない。
- **内蔵 README 分離**: ルート `README.md` はエンドユーザー向けガイド（アプリ内蔵表示兼用）とし、ビルド手順や開発環境情報は `README/DEVELOPMENT.md` および `README/CODING_STANDARDS.md` へ分離維持する。
- **FFmpeg サイドカー**: `src-tauri/binaries/` は `.gitignore` 対象とし、バイナリを Git 管理しない。必要時に `bun run fetch:ffmpeg`（定期安定版自動解決・SHA-256 検証付き）で取得する。
- **将来予定定数の保持**: `BroadcastChannel` 名など将来使用予定として明示されている定数を勝手に削除しない。
- **秘匿値の非露出**: RTMP ストリームキー等の秘匿値をログ・エラーメッセージ・平文表示へ露出させない。
- **Public (`GPL-3.0-only`) 境界厳守**: Private リポジトリへ依存してはならない。また公開 Markdown 内に `../ankred-handler-one/` への Markdown リンク記法（404 原因）を書かず、非リンクのインラインコード表記とする。

## 4. 検証ゲート

変更時は完了前に以下がエラー・警告ゼロで通過することを確認する：

- **フロントエンド**:
  - `bun run check`
  - `bun test`
  - `bun run build`
- **バックエンド（`src-tauri/`）**:
  - `bun run fetch:ffmpeg`（未配置時）
  - `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
  - `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib`
- **UI 変更時**: `bun run dev` または `bun run preview` を起動し、`chrome-devtools` MCP で PC 幅（`1280×800`）・モバイル幅（`390×844`）・ライト／ダークテーマ切替・コンソールエラー 0 件を実測確認する。`window.__TAURI_INTERNALS__` 不在時の安全なブラウザモックフォールバックを維持し、検証後は起動したサーバープロセスを停止する。
