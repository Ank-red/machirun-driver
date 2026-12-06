# AGENTS.md — Machirun Driver

## 1. 共通規約の参照（作業開始前に必読）

本リポジトリでは、ワークスペース先頭の共通フォルダ `ankred-handler-one`（並列パス `../ankred-handler-one/`）の以下ルールを適用する。
※個別ルールと競合する場合は、本ファイルおよび本リポジトリ内の仕様書を優先する。

- 行動・運用ルール: [`../ankred-handler-one/COMMON_AGENTS.md`](../ankred-handler-one/COMMON_AGENTS.md)
- 共通コーディング規約: [`../ankred-handler-one/standards/common.md`](../ankred-handler-one/standards/common.md)
- 適用スタック規約:
  - [`../ankred-handler-one/standards/stack-svelte-ts.md`](../ankred-handler-one/standards/stack-svelte-ts.md)
  - [`../ankred-handler-one/standards/stack-rust-tauri.md`](../ankred-handler-one/standards/stack-rust-tauri.md)

※単体リポジトリのみを開いており `../ankred-handler-one/` が存在しない場合は、本ファイルと [`README/CODING_STANDARDS.md`](./README/CODING_STANDARDS.md) に従って作業すること。

## 2. プロジェクト概要・固有ドキュメント

**Machirun Driver** は、VRChat ワールド「町林市 - ドライブ＆フライト」のバス運転手向け車載器・停留所エディタ・LCD 同期・放送配信デスクトップアプリ（Tauri v2 + Rust / Svelte 5 + Vite + TypeScript + Bun）。

- 概要・開発コマンド: [`README.md`](./README.md)
- 固有コーディング規約: [`README/CODING_STANDARDS.md`](./README/CODING_STANDARDS.md)

## 3. リポジトリ固有の境界制約

- **乗客向けポータルとの分離**: 乗客向け運行案内・マップ・配布ページ機能は別リポジトリ `machirun` へ分離済みのため、本リポジトリへ持ち込まない。
- **FFmpeg サイドカーの扱い**: `src-tauri/binaries/` は `.gitignore` 対象とし、必要時に `bun run fetch:ffmpeg` で取得する（バイナリを Git 管理しない）。
- **将来予定定数の保持**: `BroadcastChannel` 名など将来使用予定として明示されている定数を勝手に削除しない。

## 4. 検証ゲート（完了報告前に必須実行）

コードを変更したら、完了報告前に以下がエラー・警告ゼロで通過することを確認する：

- フロントエンド: `bun run check`（CI 同等検証: `bun run check:ci`）
- バックエンド（`src-tauri/`）: `cargo fmt --check` / `cargo clippy -- -D warnings` / `cargo test --lib`
