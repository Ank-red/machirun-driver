# Machirun Driver (まちるん ドライバー)

VRChatワールド「町林市 - ドライブ＆フライト」バス運転手向けの車載器システム・停留所エディタ・LCD同期・放送配信デスクトップアプリケーション（Tauri v2 + Rust / Svelte 5 + TypeScript + Bun）。

※乗客向け運行位置案内・ダウンロードページ・マップ機能は [`machirun`](https://github.com/Ank-red/machirun) リポジトリへ分離されています。

## ドキュメント

- [コーディング規約 (Coding Standards)](./README/CODING_STANDARDS.md)

## 開発コマンド

```bash
# 依存パッケージのインストール
bun install

# FFmpeg サイドカーの取得
bun run fetch:ffmpeg

# デスクトップアプリ開発起動 (Tauri)
bun run tauri:dev

# フロントエンド型・構文チェック
bun run check

# Rust フォーマット・Lint・テスト (src-tauri/)
cargo fmt --check
cargo clippy -- -D warnings
cargo test --lib

# AIコンテキスト用Markdown出力 (context_machirun-driver.md)
bun run context
```
