# Machirun Driver 開発ガイド

本ドキュメントでは、`Machirun Driver` のローカル開発環境構築、ビルド・テストコマンド、FFmpeg サイドカー取得、独立公式配布サイトのビルド、検証ゲートおよびリリース運用手順をまとめます。  
ディレクトリ構成と実装ルールは [コーディング規約 (`CODING_STANDARDS.md`)](./CODING_STANDARDS.md) を参照してください。

---

## 1. 開発環境の前提

| ツール       | 要件                              | 備考                                                                       |
| :----------- | :-------------------------------- | :------------------------------------------------------------------------- |
| **Bun**      | 最新安定版                        | パッケージ管理・テスト・フォーマット・Vite / `svelte-check` 実行ランタイム |
| **Rust**     | `1.92` 以上（`edition = "2024"`） | `rustfmt` / `clippy` コンポーネントを含む安定版ツールチェーン              |
| **Tauri v2** | `@tauri-apps/cli` 2.x             | デスクトップアプリ開発・バンドルビルド                                     |

### Linux（Ubuntu 24.04）開発時のシステム依存パッケージ

Tauri v2 とグローバルキー監視（`device_query`）のビルドに以下が必要です。

```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  patchelf \
  libx11-dev \
  libssl-dev \
  libgtk-3-dev \
  build-essential
```

パッケージバンドル（`.rpm` / AppImage 等）をローカルで生成する場合は、加えて `curl`, `wget`, `file`, `rpm` を導入します。

---

## 2. 主要コマンド一覧（`bun --bun` 統一）

Node.js が共存する CI / 開発環境で `vite` や `svelte-check` が意図せず Node.js 側で起動するのを防ぐため、フロントエンド系スクリプトは **`bun --bun`** ランタイム固定で実行します。

```bash
# 依存パッケージのインストール（CI では --frozen-lockfile を使用）
bun install

# FFmpeg サイドカーの取得（定期安定版自動解決・SHA-256 検証付き）
bun run fetch:ffmpeg

# フロントエンド開発サーバー起動（非 Tauri ブラウザ UI 検証用）
bun run dev

# デスクトップアプリ開発起動 (Tauri v2)
bun tauri dev

# フロントエンド本番ビルド（出力先: dist/）
bun run build

# 独立公式ダウンロード＆使い方サイトのビルド（出力先: dist-site/）
bun run build:site

# 独立公式ダウンロード＆使い方サイトのローカルプレビュー
bun run preview:site

# ローカル向け NSIS 単体ビルド（アップデータ署名なし）
bun run tauri:build:local

# フロントエンド型・Svelte・フォーマット検証（自動整形あり）
bun run check

# フロントエンドユニットテスト
bun test

# Rust フォーマット・Clippy・ユニットテスト
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --lib

# 各種ユーティリティ（@ankred/toolkit-dev）
bun run update      # 自社リポジトリ参照先追従 ＋ 依存パッケージ更新
bun run changelog   # README/CHANGELOG.md 再生成
```

---

## 3. SHA-256 検証付き FFmpeg サイドカー取得

直接 RTMP 配信・マイク割り込み放送の音声デコード用 FFmpeg バイナリは、リポジトリにコミットせず `src-tauri/binaries/`（`.gitignore` 対象）へオンデマンド配置します。

- 取得コマンド: `bun run fetch:ffmpeg`（既存配置済みの再取得時は `bun run fetch:ffmpeg -- --force`）
- 配置ファイル名:
  - Windows (x64): `src-tauri/binaries/ffmpeg-x86_64-pc-windows-msvc.exe`
  - Linux (x64): `src-tauri/binaries/ffmpeg-x86_64-unknown-linux-gnu`
- サプライチェーン保護のため、スクリプト（`scripts/fetchFfmpeg.ts`）は GitHub Releases API（`FFmpeg-Builds` `tags/latest`、必要時は直近リリース一覧走査）から最新の定期安定版（`n<major>.<minor>`）GPL 静的ビルドを自動解決し、API の SHA-256 `digest`（未提供時は同リリースの `checksums.sha256`）とダウンロード後の実測 **SHA-256 ハッシュ値** を厳格照合してから展開・配置します（ハッシュ未確定時は失敗として中断します）。
- `tauri::generate_context!()` はコンパイル時に `src-tauri/binaries/ffmpeg*` の存在を検査するため、`cargo clippy` / `cargo test` や `bun tauri build` の前に必ず `bun run fetch:ffmpeg` を実行してください。

---

## 4. 独立公式ダウンロード＆使い方サイト（GitHub Pages）

乗客ポータル（`machirun`）は運行案内・マップを担当し、**`Machirun Driver` の公式ダウンロード＆使い方ページは本リポジトリ自身が配信責務を持ちます**。

- **ビルド設定**: `vite.site.config.ts`
- **ビルドコマンド**: `bun run build:site`（出力先: `dist-site/`、`.gitignore` 対象）
- **ローカル確認**: `bun run preview:site`
- **自動デプロイ**: `.github/workflows/ci.yml` の `deploy-site` ジョブにより、安定版の GitHub Release 公開後（プレリリースは対象外）または手動実行（`workflow_dispatch` の `deploy_site` 指定時）に `https://machirun-driver.ank.red/`（GitHub Pages・カスタムドメイン）へ公開されます。`prime` への push のみでは公開しません。

---

## 5. 検証ゲートと UI 実測確認

変更完了・PR 提出前に、以下すべてがエラー・警告ゼロで通過することを確認します。

1. **フロントエンド静的検証・テスト・ビルド**:
   - `bun run check`
   - `bun test`
   - `bun run build`
   - `bun run build:site`
2. **Rust バックエンド検証**:
   - `bun run fetch:ffmpeg`
   - `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
   - `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
   - `cargo test --manifest-path src-tauri/Cargo.toml --lib`
3. **UI 変更時の実ブラウザ実測（`chrome-devtools` MCP）**:
   - デスクトップ UI（`bun run dev` / `bun run preview`）または公式配布サイト（`bun run preview:site`）を起動し、`chrome-devtools` MCP（`bunx` 構成・直列実行）で PC 幅（`1280×800`）・モバイル幅（`390×844`）・ライト／ダークテーマ切替・コンソールエラー 0 件を確認します。
   - Tauri アプリは `window.__TAURI_INTERNALS__` 不在時にも安全にモック／フォールバック動作する構成を維持します。検証後は起動したサーバーを必ず終了します。

---

## 6. ブランチ運用・PR・リリースフロー

### ブランチ・Worktree・PR 運用

- **`prime` ブランチへの直接コミット／push は禁止**です。
- 日常の機能開発・デバッグ修正は **`develop`** ブランチへ集約します。作業ブランチ（`add/*`, `change/*`, `fix/*`, `dev/*`）を切った場合も PR を発行せずローカルで `develop` へ直接マージし、全検証ゲート通過後に `origin/develop` へ push して実機デバッグを行います（並列作業時は `.worktrees/<branch>` を使用）。
- `develop` での実機デバッグおよび追加修正が完了し、概ね完成した段階で初めて `develop` → `prime` の Pull Request を発行します。
- `develop` / `prime` への push および PR 作成時は `.github/workflows/ci.yml` が自動実行され、フロント・配布サイト・Rust 全ゲートを検証します。
- コミットメッセージ先頭は `Add: ` / `Change: ` / `Fix: ` / `Remove: ` / `Dev: ` の 5 プレフィックスで統一します。

### プレリリース・安定版リリース（`.github/workflows/ci.yml`）

- **リリース操作は人間主導で実施**: プレリリース（`*-pre.*`）および安定版（`vX.Y.Z`）のバージョン更新・タグ作成・公開は開発者が手動で判断・実行します（エージェントによる自動バージョンバンプは行いません）。
- **プレリリース（`prime` 反映後）**:
  1. 開発者が `bun run release` 等を用いて `package.json`・`src-tauri/Cargo.toml`・`src-tauri/tauri.conf.json` を `X.Y.Z-pre.N` へ更新し、`README/CHANGELOG.md` を生成して `prime` へ反映します。
  2. `.github/workflows/ci.yml` が `verify` 通過後に `prepare-release` で単一 Draft Release 作成 → `build-tauri` で Windows（x64 NSIS）＆ Linux（x64 `.deb`/`.rpm`/AppImage）署名付き並列ビルド（`includeUpdaterJson: true`）→ `finalize-release`（`--fix-updater-json`）でアトミック公開まで完走します。
- **安定版リリース**:
  - 開発者が安定版（`vX.Y.Z`）の注釈付きタグを作成・push して公開します。安定版の公開成功後に `deploy-site` ジョブが GitHub Pages を自動更新します。
- **手動再実行（`workflow_dispatch`）**:
  - `prerelease` 入力は `auto`（既定・タグ名から自動判定）/ `true` / `false` の選択式で、既存プレリリースが誤って安定版へ昇格することを防止しています。
  - `deploy_site` 入力を `true` にすると、公式ダウンロードページ（GitHub Pages）を手動で再配備できます。

### 自動アップデート署名鍵（共通鍵運用・鍵ローテーション）

ANKRED の公開 Tauri アプリでは共通の minisign 署名鍵を使用します。

- **秘密鍵パス**: `~/.tauri/ankred-tauri-updater.key`（ローカル保管・Git 管理外）
- **公開鍵パス**: `~/.tauri/ankred-tauri-updater.key.pub`（内容を `src-tauri/tauri.conf.json` の `plugins.updater.pubkey` に設定）
- **GitHub Actions Secrets**: `TAURI_SIGNING_PRIVATE_KEY`（秘密鍵本文） / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`（パスワード）
- 秘密鍵およびパスワードは絶対にリポジトリへコミット・公開しないでください。
- **新旧デュアル公開鍵検証**: `src-tauri/src/services/updater.rs` は更新署名の minisign Key ID を解析し、新共通鍵（`FA5C594C87CC6045`）と旧専用鍵（`5A5B97A3BFD0324C`）の双方を検証対象として受け付けます（一致しない未知の鍵による署名は遮断します）。

旧署名鍵（`machirun-driver.key`）で導入済みの既存ユーザーを新共通署名鍵へ移行させる場合は、新鍵でビルド・公開されたリリース（`<TAG>`）に対して同一リポジトリ内の鍵ローテーション用 `latest.json` を生成して差し替えます。

```bash
# 対象 URL の事前確認（ダウンロード・署名なし）
bun run build:migration -- --key-rotation --tag <TAG> --key "$HOME\.tauri\machirun-driver.key" --dry-run

# 旧秘密鍵で再署名した latest.json を生成（Linux / macOS / Git Bash は "$HOME/.tauri/machirun-driver.key"）
bun run build:migration -- --key-rotation --tag <TAG> --key "$HOME\.tauri\machirun-driver.key"
```

生成後は出力案内に従い、対象リリースの `latest.json` を上書きアップロードします（`Ank-red/machirun` からの旧リポジトリ移行では `--key-rotation` を外した従来モードを使用します）。

```bash
gh release upload <TAG> dist-migration/latest.json --clobber --repo Ank-red/machirun-driver
```
