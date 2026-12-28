# AGENTS.md — Machirun Driver

## 1. 共通規約の参照

- `../ankred-handler-one/README/agents.md`（ローカル並列配置時のみ参照）
- `../ankred-handler-one/README/common.md`（ローカル並列配置時のみ参照）
- `../ankred-handler-one/README/web-svelte.md`（ローカル並列配置時のみ参照）
- `../ankred-handler-one/README/rust-tauri.md`（ローカル並列配置時のみ参照）

---

## 2. プロジェクト概要とディレクトリ構成

**Machirun Driver** は、VRChat ワールド「町林市 - ドライブ＆フライト」のバス運転手向け車載器・停留所エディタ・LCD 同期・放送配信デスクトップアプリです（Tauri v2 + Rust / Svelte 5 + Vite + TypeScript + Bun、Public / `GPL-3.0-only`）。

- `README.md`: 利用者向け概要・使い方（アプリ内蔵ガイド兼用）
- `src/views/`: 画面層（親画面は `Starf.svelte` / `Editor.svelte` / `Settings.svelte`、専用サブ部品は `Editor*.svelte` / `Settings*.svelte`）
- `src/components/`: 汎用 UI 部品（`BarHeader.svelte`, `BarTitle.svelte`, `BrandWordmark.svelte`, `FieldDropdown.svelte`, `FieldFileButton.svelte`）
- `src/states/`: Svelte 5 Runes 状態管理（`*State.svelte.ts`）
- `src/core/`: ドメイン型定義、`.mchrn` アーカイブ検証、OptDia / OuDiaSecond パーサー、Canvas LCD 描画、音声再生、OSC・テレメトリ・VR オーバーレイ・アップデータ制御
- `scripts/fetchFfmpeg.ts`: 定期安定版自動解決・SHA-256 検証付きで OS 別 FFmpeg 静的ビルドを `src-tauri/binaries/`（Git 管理外）へ配置
- `scripts/buildMigrationManifest.ts`: 署名鍵ローテーション用 `latest.json` 再署名スクリプト（v2 系移行中は維持）
- `src-tauri/src/`: `commands/`・`services/`（`lcd_sync`, `stream`, `mic_inject`, `vr_overlay`, `osc_pose`, `updater`, `mchrn_file`, `unsaved`, `global_keys`）・`models/`・`error.rs`

---

## 3. リポジトリ固有の境界制約・セキュリティ不変条件

- **乗客向けポータルとの責務分離**: 総合ダウンロード案内（`https://machirun.ank.red/download/driver/`）および乗客向けマップは `machirun` ポータルが担当する。本リポジトリへ単独配布サイトや乗客向けマップ機能を持ち込まない。
- **単一 DOM・フォント・WASM 設定**:
  - `index.html` に `div#app` を置かず `document.body` 直下へマウントし、`@fontsource-variable/noto-sans-jp` と `@fontsource/monaspace-neon`（`.mono-num`・`calt`・`tnum`・`tabular-nums`）を同梱する（外部フォント CDN 参照禁止、`tests/uiBeauty.test.ts` で自動検証）。
  - `@jsquash/avif` および `wasm-media-encoders` は `vite.config.ts` の `optimizeDeps.exclude` を維持する。
- **将来予定定数の保持**: `BroadcastChannel` 名など将来使用予定として明示されている定数を勝手に削除しない。
- **セキュリティ不変条件**:
  - `.mchrn` アーカイブ展開では Zip Slip（パストラバーサル）検証、シンボリックリンク拒否、およびストリーミング実バイト上限検証（Zip Bomb 対策）を徹底する。
  - 音声デコード（`src-tauri/src/services/stream.rs`）は一時ファイルを作らず `pipe:0` / `pipe:1` で実行し、`stdout` 読み取りには `take(MAX_DECODED_PCM_BYTES + 1)`（64 MiB 上限）を強制する。
  - ローカル HTTP 待ち受けポートを開かず、RTMP ストリームキー等の秘匿値をログ・エラーメッセージ・平文表示へ露出させない。
  - Tauri CSP 最小権限、FFmpeg サイドカー SHA-256 検証、自動更新の新旧デュアル公開鍵検証（未知鍵の Fail-Closed 遮断）を維持する。

---

## 4. 検証ゲート

- FFmpeg サイドカー配置（未配置時）: `bun run fetch:ffmpeg`
- 整形・設定／CSS 自動ソート: `bun run fmt`
- 静的解析・型・Clippy・フォーマット検査: `bun run check`
- 単体テスト（TS / Rust）: `bun test` / `cargo test --manifest-path src-tauri/Cargo.toml --lib`
- 本番ビルド検証: `bun run build`
- UI 変更時は `chrome-devtools` MCP で PC（`1280×800`）・モバイル（`390×844`）・テーマ切替・コンソールエラー 0 件を実測確認すること。
