# ARCHITECTURE — machirun-driver

> 本ドキュメントは `ank-architecture` により自動生成されます。手動追記は `<!-- manual:start -->` 〜 `<!-- manual:end -->` 内に記載してください。

## 1. 戦区サマリー & レイヤー別モジュール一覧

- 解析対象モジュール数: **90**
- 総行数: **24,371** 行
- 800 行超ファイル数: **2**
- doc 未記載の公開要素数: **3**

| レイヤー | ファイル | 行数 | 要約 |
| :--- | :--- | ---: | :--- |
| `dist-site` | `dist-site/assets/index.EsJ73f8w.js` | 139 | — |
| `scripts` | `scripts/buildMigrationManifest.ts` | 301 | 旧リポジトリ (Ank-red/machirun) 向け 橋渡し latest.json 生成スクリプト |
| `scripts` | `scripts/fetchFfmpeg.ts` | 146 | 固定タグ・SHA-256 検証付きで OS 別 FFmpeg サイドカーを取得するスクリプト |
| `scripts` | `scripts/viteReadmeAssets.ts` | 180 | Vite ビルド時に README 内ローカル画像パスおよび相対リンクを解決する補助 |
| `site` | `site/site.ts` | 15 | 公式ダウンロード＆使い方ガイドページのマウントエントリ |
| `src` | `src/app.d.ts` | 13 | アプリ全体のグローバル型宣言（@ankred/toolkit-dev/env および BeerCSS） |
| `src/core` | `src/core/archive.ts` | 544 | .mchrn アーカイブの読み書き・検証・画像/音声アセット変換サービス |
| `src/core` | `src/core/archiveValidation.ts` | 432 | .mchrn アーカイブの安全性検証・ストリーミング展開・バイナリパッキング補助 |
| `src/core` | `src/core/audioPlayer.ts` | 370 | Web Audio API / HTMLAudioElement による順次音声再生プレイヤー |
| `src/core` | `src/core/changelog.ts` | 189 | コミット履歴のバージョン・カテゴリ別整形ヘルパー |
| `src/core` | `src/core/driverFileOps.ts` | 140 | 車載器のファイル読込・URL 解放・新規プリセット生成・UI ショートカット判定ヘルパー |
| `src/core` | `src/core/driverStepOps.ts` | 207 | 車載器のステップ適用・割り込み解決・プリセット循環・クランプ計算ヘルパー |
| `src/core` | `src/core/driverViewModels.ts` | 228 | 車載器ヘッダーバッジ・選択肢・次便ラベル・VR オーバーレイ表示モデルの純粋ビルダー |
| `src/core` | `src/core/editorAudioOps.ts` | 241 | エディタのドロップダウン選択肢ビルダーおよびアセット・音声グループ操作 |
| `src/core` | `src/core/editorControllerOps.ts` | 113 | エディタのメディア変換登録およびスライド要素境界・レイヤースロット操作 |
| `src/core` | `src/core/editorLcdOps.ts` | 125 | エディタ Workspace 2（LCD Studio）の純粋データ操作関数 |
| `src/core` | `src/core/editorPresetOps.ts` | 202 | エディタのプリセット編集操作（要素生成・方向別共通設定・未使用アセット整理・停留所上書き） |
| `src/core` | `src/core/editorRouteOps.ts` | 187 | エディタ Workspace 1（運行・ダイヤ・停留所・割り込み）の純粋データ操作関数 |
| `src/core` | `src/core/lcdRenderer.ts` | 684 | 1280×720 仮想 LCD キャンバスの描画キー生成および OffscreenCanvas ラスタライザ |
| `src/core` | `src/core/lcdSync.ts` | 211 | Rust 側への LCD RGBA フレーム送出および放送音声差分同期サービス |
| `src/core` | `src/core/micInject.ts` | 184 | VRChat 向けマイク割り込み放送（補助モード）の設定管理と Rust 連携サービス |
| `src/core` | `src/core/micInjectPresenter.ts` | 128 | マイク割り込み放送カードの UI 表示文言・状態判定プレゼンター |
| `src/core` | `src/core/optdiaParser.ts` | 699 | OptDia (.optd) プロジェクト形式のダイヤデータ解析パーサー（バージョン分岐アダプタ構造） |
| `src/core` | `src/core/oudiaParser.ts` | 666 | OuDiaSecond (.oud2 / 1.18) 形式のダイヤデータ解析パーサー |
| `src/core` | `src/core/platform.ts` | 114 | 実行環境判定および安全な localStorage 永続化ヘルパー |
| `src/core` | `src/core/preset.ts` | 128 | 路線プリセット操作ファサード（PresetService および共通定数・型の公開入口） |
| `src/core` | `src/core/presetActions.ts` | 694 | プリセットからのアクションステップ合成・状態畳み込み・車載器操作状態解決 |
| `src/core` | `src/core/presetAudioAndVars.ts` | 327 | プリセットの音声解決および LCD 動的変数展開ヘルパー |
| `src/core` | `src/core/presetCleanup.ts` | 325 | プリセット内のアセット参照集計・範囲外データ整理・停留所並び替え追従ヘルパー |
| `src/core` | `src/core/presetDefaults.ts` | 551 | 路線プリセット（v2）の既定定数・ID 生成・クローン・初期 LCD 要素ファクトリ |
| `src/core` | `src/core/presetGroups.ts` | 404 | プリセットの連番グループ・アセット並び替え・参照リマップ・削除ヘルパー |
| `src/core` | `src/core/presetMigration.ts` | 678 | v1→v2 プリセット自動マイグレーションおよびダイヤ取込反映処理 |
| `src/core` | `src/core/presetMigrationLegacyCsv.ts` | 200 | 旧 v1 .mchrn アーカイブ移行専用の内部 CSV 変換ヘルパー（新規取込 UI では使用しない） |
| `src/core` | `src/core/presetMigrationV2Fields.ts` | 161 | .mchrn v2.0 拡張オプショナルフィールドの正規化ヘルパー |
| `src/core` | `src/core/routeMapPreview.ts` | 263 | — |
| `src/core` | `src/core/siteReleases.ts` | 444 | GitHub Releases 一覧 API エンドポイント |
| `src/core` | `src/core/stream.ts` | 130 | FFmpeg による直接 RTMP 配信の設定管理および Rust 連携サービス |
| `src/core` | `src/core/telemetry.ts` | 180 | オプトイン式・E2EE 匿名移動ログ収集サービス（Navigator と完全同一形式） |
| `src/core` | `src/core/timetable.ts` | 388 | ダイヤファイル自動判別取込（.optd / .oud2）・営業日パターン選択・次便継続検索サービス |
| `src/core` | `src/core/types.ts` | 650 | 路線プリセット（.mchrn v2）・アーカイブ・更新情報のドメイン型定義 |
| `src/core` | `src/core/typesRuntime.ts` | 278 | 配信・マイク割り込み・VR オーバーレイ・車載器操作状態の型定義 |
| `src/core` | `src/core/updater.ts` | 532 | アプリケーション自動アップデートの確認・ダウンロード・適用サービス |
| `src/core` | `src/core/vrOverlay.ts` | 521 | OpenVR 手首・視界固定オーバーレイの設定管理および Tauri IPC 連携サービス |
| `src` | `src/main.ts` | 44 | デスクトップアプリの起動エントリポイント（テーマ・マウント・旧 Service Worker 掃除） |
| `src/states` | `src/states/driverBroadcastState.svelte.ts` | 283 | 車載器の直接 RTMP 配信およびマイク割り込み放送の状態管理スライス |
| `src/states` | `src/states/driverState.svelte.ts` | 1091 | 車載器アプリケーション全体の状態管理・運行ロジック・Canvas LCD フレーム同期・Tauri 連携 |
| `src/states` | `src/states/driverUpdateState.svelte.ts` | 111 | 車載器の自動アップデート確認・ダウンロード進捗・適用状態スライス |
| `src/states` | `src/states/editorPreviewState.svelte.ts` | 218 | エディタ Workspace 2（LCD Studio）の選択・プレビュー検証バー状態スライス |
| `src/states` | `src/states/editorState.svelte.ts` | 874 | 3 ワークスペース構成エディタの状態管理・アセット変換・Canvas 編集・プレビュー検証 |
| `src/states` | `src/states/infoState.svelte.ts` | 191 | ソフトウェア情報画面の状態管理・アップデート確認・変更履歴整形 |
| `src/states` | `src/states/settingsState.svelte.ts` | 143 | 設定画面（外観・配信・オーディオ・VRオーバーレイ連携）の状態管理 |
| `src/states` | `src/states/siteReleaseState.svelte.ts` | 171 | 独立公式ダウンロード＆使い方ガイドページの状態管理 |
| `src/states` | `src/states/vrOverlayState.svelte.ts` | 571 | VR オーバーレイ（手首・視界固定パネル）の状態管理 |
| `src/states` | `src/states/windowState.svelte.ts` | 126 | ボーダーレスウィンドウ操作・カラーモード・テーマアクセントカラーの状態管理 |
| `src-tauri` | `src-tauri/build.rs` | 5 | Tauri v2 ビルドスクリプト |
| `src-tauri/src` | `src-tauri/src/commands/app.rs` | 29 | アプリ共通・グローバルキー監視の Tauri コマンド窓口 |
| `src-tauri/src` | `src-tauri/src/commands/file.rs` | 124 | .mchrn ファイル入出力および未保存確認の Tauri コマンド窓口 |
| `src-tauri/src` | `src-tauri/src/commands/lcd.rs` | 42 | LCD RGBA フレーム同期および放送音声供給の Tauri コマンド窓口 |
| `src-tauri/src` | `src-tauri/src/commands/mic_inject.rs` | 52 | マイク割り込み放送の Tauri コマンド窓口 |
| `src-tauri/src` | `src-tauri/src/commands/mod.rs` | 13 | フロントエンドから呼び出す Tauri コマンド（薄い窓口）。 |
| `src-tauri/src` | `src-tauri/src/commands/stream.rs` | 22 | 直接 RTMP 配信の Tauri コマンド窓口 |
| `src-tauri/src` | `src-tauri/src/commands/telemetry.rs` | 18 | オプトイン移動ログ収集向けループバック OSC 受信の Tauri コマンド窓口。 |
| `src-tauri/src` | `src-tauri/src/commands/updater.rs` | 23 | 自動アップデート確認・適用の Tauri コマンド窓口 |
| `src-tauri/src` | `src-tauri/src/commands/vr_overlay.rs` | 55 | VR オーバーレイ制御・プレビュー描画の Tauri コマンド窓口 |
| `src-tauri/src` | `src-tauri/src/error.rs` | 64 | アプリ共通のエラー型。 |
| `src-tauri/src` | `src-tauri/src/lib.rs` | 100 | Machirun Driver のネイティブ処理。 |
| `src-tauri/src` | `src-tauri/src/main.rs` | 8 | デスクトップアプリ実行バイナリのエントリポイント |
| `src-tauri/src` | `src-tauri/src/models/file.rs` | 20 | .mchrn ファイル入出力用 DTO モデル |
| `src-tauri/src` | `src-tauri/src/models/lcd.rs` | 15 | LCD 同期・放送音声トリガー用 DTO モデル |
| `src-tauri/src` | `src-tauri/src/models/mod.rs` | 5 | フロントエンドとやり取りするデータ構造。 |
| `src-tauri/src` | `src-tauri/src/services/global_keys.rs` | 171 | 矢印キーおよび割り込みショートカットキーのグローバル入力監視。 |
| `src-tauri/src` | `src-tauri/src/services/lcd_sync.rs` | 254 | フロントエンドから届く 1280×720 RGBA フレームおよび放送音声の保持・供給。 |
| `src-tauri/src` | `src-tauri/src/services/mchrn_file.rs` | 232 | .mchrn 路線プリセットファイルの保存・読み込み。 |
| `src-tauri/src` | `src-tauri/src/services/mic_inject/linux.rs` | 551 | Linux（PipeWire）向けマイク割り込み放送サービス |
| `src-tauri/src` | `src-tauri/src/services/mic_inject/mod.rs` | 360 | マイク割り込み放送（Windows / Linux）の共通エントリおよび状態型 |
| `src-tauri/src` | `src-tauri/src/services/mic_inject/pipewire_parse.rs` | 566 | PipeWire（pw-dump / pw-link）出力の純粋パーサー |
| `src-tauri/src` | `src-tauri/src/services/mic_inject/windows_audio.rs` | 528 | Windows 向け CPAL 入出力ストリーム構築・フォーマット候補収集・ミキシング補助 |
| `src-tauri/src` | `src-tauri/src/services/mic_inject/windows_tests.rs` | 182 | Windows マイク割り込み放送のユニットテスト |
| `src-tauri/src` | `src-tauri/src/services/mic_inject/windows.rs` | 774 | Windows（VB-Cable / CPAL）向けマイク割り込み放送サービス |
| `src-tauri/src` | `src-tauri/src/services/mod.rs` | 21 | 機能ごとの実処理。Tauri コマンド（commands/）からはここを呼び出す。 |
| `src-tauri/src` | `src-tauri/src/services/osc_pose.rs` | 263 | ループバック限定 OSC /usercamera/Pose 受信サービス（オプトイン時のみ起動）。 |
| `src-tauri/src` | `src-tauri/src/services/stream_tests.rs` | 65 | stream モジュールのユニットテスト |
| `src-tauri/src` | `src-tauri/src/services/stream.rs` | 749 | FFmpeg による直接 RTMP 配信および音声デコードキャッシュサービス |
| `src-tauri/src` | `src-tauri/src/services/unsaved.rs` | 55 | 未保存の変更の管理と、確認ダイアログの表示。 |
| `src-tauri/src` | `src-tauri/src/services/updater.rs` | 282 | ソフトウェア自動更新（tauri-plugin-updater）モジュール。 |
| `src-tauri/src` | `src-tauri/src/services/vr_overlay_panel.rs` | 311 | VR オーバーレイのパネルレイアウト・時刻差分バッジ・ボタン定義 |
| `src-tauri/src` | `src-tauri/src/services/vr_overlay_tests.rs` | 374 | vr_overlay モジュールのユニットテスト |
| `src-tauri/src` | `src-tauri/src/services/vr_overlay.rs` | 736 | Machirun Driver 向け SteamVR / OpenVR 腕時計型オーバーレイ統合モジュール。 |
| `root` | `vite.config.ts` | 86 | デスクトップアプリ本体向け Vite ビルド設定 |
| `root` | `vite.site.config.ts` | 81 | 公式ダウンロード＆使い方ページ向け Vite ビルド設定 |

## 2. モジュール依存関係図

モジュール数が 30 件を超えているため、レイヤー単位に集約して表示しています。

```mermaid
flowchart LR
  n_dist_site["dist-site (1)"]
  n_root["root (2)"]
  n_scripts["scripts (3)"]
  n_site["site (1)"]
  n_src["src (2)"]
  n_src_tauri["src-tauri (1)"]
  n_src_tauri_src["src-tauri/src (33)"]
  n_src_core["src/core (37)"]
  n_src_states["src/states (10)"]
  n_root --> n_scripts
  n_src --> n_src_core
  n_src_states --> n_src_core
```

## 3. 公開型・Discriminated Union・Rust 型カタログ

| 種別 | 型名 | ファイル | 説明 |
| :--- | :--- | :--- | :--- |
| `interface` | `FfmpegTargetInfo` | `scripts/fetchFfmpeg.ts` | ピン留めされた FFmpeg リリース情報 |
| `interface` | `ZipImportLimits` | `src/core/archiveValidation.ts` | ZIP展開時のセキュリティ上限制約オプション |
| `interface` | `CommitItem` | `src/core/changelog.ts` | 整形後のコミット表示アイテム |
| `interface` | `CategoryGroup` | `src/core/changelog.ts` | カテゴリごとに分類されたコミットグループ |
| `interface` | `ReleaseSection` | `src/core/changelog.ts` | リリースバージョン単位のセクション |
| `interface` | `CategoryRule` | `src/core/changelog.ts` | コミットプレフィックスと表示カテゴリの定義 |
| `interface` | `InterruptResolution` | `src/core/driverStepOps.ts` | 割り込みショートカット実行結果 |
| `interface` | `HeaderBadgeModel` | `src/core/driverViewModels.ts` | ヘッダーのステータスボタン表示情報 |
| `interface` | `SelectOption` | `src/core/editorAudioOps.ts` | エディタ共通のドロップダウン選択肢型 |
| `interface` | `MediaRegisterDeps` | `src/core/editorControllerOps.ts` | メディアファイル変換・登録時に必要な最小依存コールバック |
| `type` | `CommonAudioSlotKey` | `src/core/editorPresetOps.ts` | 方向別共通音声スロットキー |
| `type` | `CommonLcdSlotKey` | `src/core/editorPresetOps.ts` | 方向別共通 LCD スロットキー |
| `discriminated-union` | `TimetableImportOutcome` | `src/core/editorRouteOps.ts` | ダイヤ取込の解析結果（単一路線即時適用／複数路線選択待ち／失敗） |
| `type` | `LcdCanvas2DContext` | `src/core/lcdRenderer.ts` | Canvas 2D コンテキスト共通型（HTMLCanvasElement / OffscreenCanvas 両対応） |
| `type` | `LcdDrawableImage` | `src/core/lcdRenderer.ts` | 描画可能なキャッシュ済み画像ソース型 |
| `interface` | `LcdRenderContext` | `src/core/lcdRenderer.ts` | スライド描画に必要なコンテキスト入力 |
| `interface` | `MicInjectSelectOption` | `src/core/micInjectPresenter.ts` | ドロップダウン表示用の選択肢型 |
| `interface` | `OptDiaStopMeta` | `src/core/optdiaParser.ts` | 停留所 1 件分の付随メタ情報（読み仮名・駅番号・座標） |
| `interface` | `OptDiaRouteOption` | `src/core/optdiaParser.ts` | 1 路線分の OptDia パース済みデータ |
| `interface` | `ParsedOptDiaProject` | `src/core/optdiaParser.ts` | OptDia プロジェクト全体のパース結果 |
| `interface` | `OptDiaSchemaAdapter` | `src/core/optdiaParser.ts` | スキーマバージョン別パーサーアダプタの共通契約 |
| `interface` | `ParsedOuDiaResult` | `src/core/oudiaParser.ts` | OuDiaSecond パース結果 |
| `interface` | `LcdVariableContext` | `src/core/presetAudioAndVars.ts` | 動的変数解決の入力コンテキスト |
| `interface` | `OutOfRangeStopDataSummary` | `src/core/presetCleanup.ts` | 範囲外データ集計サマリー |
| `interface` | `RouteMapPreviewData` | `src/core/routeMapPreview.ts` | ルートマッププレビュー生成結果 |
| `type` | `InstallerPlatform` | `src/core/siteReleases.ts` | 配布インストーラのプラットフォーム種別 |
| `interface` | `SiteReleaseAsset` | `src/core/siteReleases.ts` | 検証済みの配布インストーラアセット情報 |
| `interface` | `SiteReleaseEntry` | `src/core/siteReleases.ts` | 検証・整形済みのリリース情報 |
| `interface` | `ParsedSiteReleases` | `src/core/siteReleases.ts` | GitHub Releases API 解析結果 |
| `interface` | `SiteReleaseFetchResult` | `src/core/siteReleases.ts` | リリース取得結果（例外を投げず UI で安全に扱える判別共用体） |
| `interface` | `ParsedSemver` | `src/core/siteReleases.ts` | SemVer 2.0 形式のタグ文字列（v1.4.0-pre.10 等）を構造化パースする |
| `interface` | `OscPosePayload` | `src/core/telemetry.ts` | Rust 側 osc_pose サービスから通知される座標ペイロード |
| `type` | `ScheduleDiffTone` | `src/core/timetable.ts` | 予定時刻との差（遅延・早着）の色調種別 |
| `interface` | `ScheduleDiffInfo` | `src/core/timetable.ts` | 予定時刻との差（遅延・早着）の表示情報 |
| `interface` | `ImportedTimetableData` | `src/core/timetable.ts` | ダイヤファイル取り込み結果（OuDiaSecond / OptDia プロジェクト共通） |
| `interface` | `AssetCredit` | `src/core/types.ts` | アーカイブ内アセットの生成元・著作権クレジット情報 |
| `interface` | `PresetCredit` | `src/core/types.ts` | プリセット全体のクレジット表記エントリ |
| `interface` | `StopLocation` | `src/core/types.ts` | 停留所の 3D ワールド座標および地理座標 |
| `interface` | `DirectionRouteMap` | `src/core/types.ts` | 方向別のルートマップ・経路座標定義 |
| `interface` | `StoredAsset` | `src/core/types.ts` | アーカイブ内アセット（画像・音声）の共通基底情報 |
| `interface` | `ImageAsset` | `src/core/types.ts` | 変換後のAVIF画像ファイルと元の表示名の紐づけ情報 |
| `interface` | `AudioAsset` | `src/core/types.ts` | 変換後のOpus音声ファイルと元の表示名の紐づけ情報 |
| `type` | `DirectionId` | `src/core/types.ts` | 運行方向識別子（下り/往路・上り/復路） |
| `type` | `AudioDirectionFilter` | `src/core/types.ts` | 音声再生の対象方向フィルタ（"both" = 上下両方, "outbound" = 下りのみ, "inbound" = 上りのみ） |
| `interface` | `AudioGroupItem` | `src/core/types.ts` | 連続再生グループ内の個別音声アイテム |
| `interface` | `AudioGroup` | `src/core/types.ts` | 複数の音声アセットを順番に連続再生する音声グループの定義 |
| `type` | `StandardPhaseId` | `src/core/types.ts` | 標準進行フェーズの識別子 |
| `interface` | `LayerSlot` | `src/core/types.ts` | ベース画像や要素の上に重ねる透過画像レイヤースロットの定義 |
| `interface` | `AudioSlot` | `src/core/types.ts` | 停留所進行やフェーズに応じて再生する音声レイヤースロットの定義（v1互換・補助） |
| `type` | `LayerOperationValue` | `src/core/types.ts` | レイヤー番号の操作指示値（番号指定、"+1" で進める、null で非表示） |
| `interface` | `LcdElementBase` | `src/core/types.ts` | 全 LCD 要素に共通する配置・可視プロパティ |
| `interface` | `LcdShapeElement` | `src/core/types.ts` | 図形要素（角丸長方形・楕円・線分） |
| `interface` | `LcdImageElement` | `src/core/types.ts` | 画像要素（固定画像またはレイヤースロット連動） |
| `interface` | `LcdTextElement` | `src/core/types.ts` | テキスト要素（動的変数展開・横縮小/省略/折り返し対応） |
| `type` | `LcdElement` | `src/core/types.ts` | 車内 LCD スライド上の描画要素ユニオン型 |
| `interface` | `LcdSlide` | `src/core/types.ts` | 車内LCDの1枚分のスライド定義 (v2) |
| `interface` | `LcdGroup` | `src/core/types.ts` | 車内LCDの表示グループ（ループ単位）の定義 |
| `interface` | `StopPhaseOverride` | `src/core/types.ts` | 停留所子階層における個別フェーズの上書き設定 |
| `interface` | `StopExceptionStep` | `src/core/types.ts` | 停留所直後または始発前に差し込む例外ステップ定義 |
| `interface` | `StopBehaviorOverride` | `src/core/types.ts` | 停留所ごとの子階層オーバーライド設定 |
| `interface` | `MasterStop` | `src/core/types.ts` | 方向別のマスター停留所定義 |
| `interface` | `DirectionConfig` | `src/core/types.ts` | 上下方向ごとの停留所構成と方向表示名 |
| `interface` | `ServicePattern` | `src/core/types.ts` | 運行パターン（平日・土休日・臨時等）の定義 |
| `interface` | `StopSchedule` | `src/core/types.ts` | 1つの停留所における到着・発車予定時刻 |
| `interface` | `BusTrip` | `src/core/types.ts` | 1便分の正規化運行ダイヤ情報 (v2) |
| `interface` | `DirectionalCommonAudioOverride` | `src/core/types.ts` | 方向別の共通音・既定LCD上書き設定（未指定項目は共通設定を継承） |
| `interface` | `CommonAudioConfig` | `src/core/types.ts` | 標準サイクル共通音声・既定LCDグループ設定 |
| `interface` | `ActionStep` | `src/core/types.ts` | 1回のメイン操作（右矢印キー等）で実行されるアクションステップ（自動合成後） |
| `interface` | `InterruptAction` | `src/core/types.ts` | 別ショートカットキーによる割り込みアクション定義（降車ボタン「次止まります」等） |
| `interface` | `RoutePreset` | `src/core/types.ts` | 路線プリセット全体構造 (preset.json v2) |
| `interface` | `LcdVariableMap` | `src/core/types.ts` | 動的変数の解決結果マップ |
| `type` | `LcdVariableKey` | `src/core/types.ts` | 動的変数キーのユニオン型 |
| `interface` | `ResolvedActionState` | `src/core/types.ts` | アクションステップ畳み込み計算後の解決済み状態 |
| `interface` | `LoadedArchive` | `src/core/types.ts` | メモリ上に保持する展開済みアーカイブデータ |
| `interface` | `RawFilePayload` | `src/core/types.ts` | Rust側またはブラウザ入力から返却される生ファイル読込結果 |
| `interface` | `StartupLoadPayload` | `src/core/types.ts` | 起動時のパス一括読み込み結果ペイロード |
| `interface` | `LoadedPresetItem` | `src/core/types.ts` | 車載器・エディタで管理する読み込み済みプリセット単位のアイテム |
| `interface` | `ConvertedAssetResult` | `src/core/types.ts` | アセット変換結果の共通構造 |
| `interface` | `AudioDispatchPayload` | `src/core/types.ts` | Rust側へ放送音声再生を指示する軽量トリガーペイロード |
| `interface` | `CommitEntry` | `src/core/types.ts` | Gitコミット履歴の1エントリ |
| `interface` | `AvailableUpdateInfo` | `src/core/types.ts` | 利用可能なアプリケーション更新情報 |
| `type` | `UpdateScope` | `src/core/types.ts` | 利用可能な更新の種別（same-major: 同一メジャー内のパッチ・マイナー更新 / major: メジャーバージョン引き上げ） |
| `interface` | `UpdateCheckSummary` | `src/core/types.ts` | 更新確認の総合結果（同一メジャー優先更新とメジャー引き上げ大型更新を分離保持） |
| `interface` | `UpdateProgressEvent` | `src/core/types.ts` | 自動更新ダウンロード進捗イベント（Rust 側と 1:1 対応） |
| `interface` | `LicenseAttribution` | `src/core/types.ts` | サードパーティ・OSS ライセンス帰属表示エントリ |
| `type` | `UpdateChannel` | `src/core/types.ts` | アプリケーションのアップデート・配布チャンネル |
| `interface` | `DriverVrPanelState` | `src/core/types.ts` | フロントエンドから Rust 側の VR パネル描画へ同期する車載器状態 |
| `interface` | `StreamSettings` | `src/core/typesRuntime.ts` | 直接RTMP配信の接続設定 |
| `interface` | `StreamStatus` | `src/core/typesRuntime.ts` | Rust側RTMP配信エンジンの稼働ステータス |
| `type` | `MicInjectPlatform` | `src/core/typesRuntime.ts` | マイク割り込み放送の実行OSプラットフォーム種別 |
| `interface` | `MicInjectDeviceOption` | `src/core/typesRuntime.ts` | マイク割り込み放送のターゲット選択肢（Windows: 物理マイク / Linux: PipeWire入力ノード） |
| `type` | `MicDuckingMode` | `src/core/typesRuntime.ts` | Windows マイク割り込み放送時の物理マイク自動ダッキングモード |
| `interface` | `MicInjectSettings` | `src/core/typesRuntime.ts` | マイク割り込み放送のユーザー設定 |
| `interface` | `MicInjectStatus` | `src/core/typesRuntime.ts` | Rust側マイク割り込みエンジンの稼働ステータス |
| `type` | `HandSide` | `src/core/typesRuntime.ts` | オーバーレイ装着対象の手 |
| `type` | `MountPreset` | `src/core/typesRuntime.ts` | 外部オーバーレイ（OVR Toolkit / XSOverlay / VRCX 等）との干渉回避用マウントプリセット |
| `type` | `CoexistenceMode` | `src/core/typesRuntime.ts` | 同一手に複数対応アプリが起動した際の競合調停モード |
| `type` | `PanelPlacement` | `src/core/typesRuntime.ts` | パネルを置く場所（手首 / 視界に固定） |
| `type` | `ScreenSide` | `src/core/typesRuntime.ts` | 視界固定時にボタン群を置く側 |
| `type` | `HudInfoPosition` | `src/core/typesRuntime.ts` | 視界固定時に情報欄を置く位置 |
| `type` | `PointerHand` | `src/core/typesRuntime.ts` | 視界固定時にボタンを指して押す手 |
| `interface` | `VrHeadLockedConfig` | `src/core/typesRuntime.ts` | 視界固定時の置き方と見た目の設定 |
| `interface` | `VrCustomOffset` | `src/core/typesRuntime.ts` | マウント位置・角度の微調整オフセット |
| `interface` | `VrWatchGestureConfig` | `src/core/typesRuntime.ts` | 腕時計チラ見ジェスチャー判定パラメータ |
| `interface` | `VrTouchConfig` | `src/core/typesRuntime.ts` | 反対側コントローラで指してトリガーで押す操作の判定パラメータ |
| `interface` | `VrOverlayConfig` | `src/core/typesRuntime.ts` | VR オーバーレイ動作設定 |
| `interface` | `VrOverlayPeerInfo` | `src/core/typesRuntime.ts` | 共有レジストリ上で検出された同一手の対応ピア情報 |
| `interface` | `VrOverlayStatus` | `src/core/typesRuntime.ts` | VR オーバーレイの現在ランタイム状態スナップショット |
| `interface` | `DriverControlState` | `src/core/typesRuntime.ts` | 車載器の操作ボタン状態（ドア開閉の排他制御および次停留所進行） |
| `type` | `VrOverlayActionId` | `src/core/typesRuntime.ts` | VR オーバーレイパネルから送出される操作アクション ID |
| `interface` | `SelectedUpdateEndpoints` | `src/core/updater.ts` | GitHub Releases 一覧から抽出した同一メジャー／メジャー引き上げ別エンドポイント |
| `interface` | `DriverBroadcastDeps` | `src/states/driverBroadcastState.svelte.ts` | DriverBroadcastState が親状態と連携するためのコールバック群 |
| `type` | `DriverViewMode` | `src/states/driverState.svelte.ts` | 車載器アプリの表示ビュー種別 |
| `interface` | `DriverUpdateDeps` | `src/states/driverUpdateState.svelte.ts` | DriverUpdateState が親状態と連携するためのコールバック群 |
| `type` | `LcdMobilePane` | `src/states/editorPreviewState.svelte.ts` | モバイル幅時の LCD Studio ペイン切替種別 |
| `type` | `EditorWorkspaceTab` | `src/states/editorState.svelte.ts` | エディタの 3 ワークスペース種別 |
| `type` | `EditorDeps` | `src/states/editorState.svelte.ts` | EditorState 初期化時に親コンポーネントから受け取るリアクティブ依存 |
| `type` | `SiteSection` | `src/states/siteReleaseState.svelte.ts` | 公式サイトのセクションタブ種別 |
| `interface` | `VrOverlayStateDeps` | `src/states/vrOverlayState.svelte.ts` | VrOverlayState が外部状態（DriverState 等）と連携するためのコールバック群 |
| `pub struct` | `MicInjectStatus` | `src-tauri/src/services/mic_inject/mod.rs` | フロントエンドへ返すマイク割り込み放送の稼働ステータス |
| `pub struct` | `MicInjectDeviceOption` | `src-tauri/src/services/mic_inject/mod.rs` | UI の選択肢として返すデバイス／PipeWire ノード情報 |
| `pub struct` | `MicInjectStartConfig` | `src-tauri/src/services/mic_inject/mod.rs` | マイク割り込み放送の開始リクエスト設定 |
| `pub struct` | `PwPortInfo` | `src-tauri/src/services/mic_inject/pipewire_parse.rs` | PipeWire ポートの解析結果 |
| `pub struct` | `PwInputNode` | `src-tauri/src/services/mic_inject/pipewire_parse.rs` | PipeWire の音声入力ストリームノード解析結果 |
| `pub struct` | `OscPosePayload` | `src-tauri/src/services/osc_pose.rs` | フロントエンドへ送出する座標ペイロード |
| `pub struct` | `StreamStatus` | `src-tauri/src/services/stream.rs` | フロントエンドへ返す配信ステータス情報 |
| `pub struct` | `UpdateCheckInfo` | `src-tauri/src/services/updater.rs` | 自動更新チェックの結果情報 |
| `pub struct` | `UpdateProgressEvent` | `src-tauri/src/services/updater.rs` | 自動更新ダウンロード進捗イベントのペイロード |
| `pub struct` | `UpdateInstallResult` | `src-tauri/src/services/updater.rs` | 自動更新インストール実行後のクライアント側制御情報 |
| `pub struct` | `VrTouchConfig` | `src-tauri/src/services/vr_overlay.rs` | 反対側コントローラで指してトリガーで押す操作の判定パラメータ（TS 側 VrTouchConfig と 1:1 対応） |
| `pub struct` | `VrOverlayConfigPayload` | `src-tauri/src/services/vr_overlay.rs` | フロントエンドから受け取る VR オーバーレイ動作設定ペイロード |
| `pub struct` | `DriverVrPanelState` | `src-tauri/src/services/vr_overlay.rs` | フロントエンドから同期される車載器パネル表示用の状態スナップショット |

## 4. 公開関数・Tauri コマンド仕様一覧

| 種別 | シグネチャ | ファイル | 説明 |
| :--- | :--- | :--- | :--- |
| `function` | `export function getTargetInfo( platform: NodeJS.Platform = process.platform, ): FfmpegTargetInfo` | `scripts/fetchFfmpeg.ts` | 指定プラットフォームに対応する固定タグ・SHA-256 付き FFmpeg ターゲット情報を返す |
| `function` | `export function verifySha256Hex( bytes: Uint8Array \| ArrayBuffer, expected: string, ): string` | `scripts/fetchFfmpeg.ts` | バイト列の SHA-256 ハッシュを算出し、期待値と一致することを検証する |
| `function` | `export async function main(): Promise<void>` | `scripts/fetchFfmpeg.ts` | FFmpeg の GPL 静的ビルドを固定タグから取得し、SHA-256 検証後に src-tauri/binaries/ へ配置する |
| `function` | `export function rewriteReadmeHtmlLinks( html: string, repositoryUrl: string, branch: string = "prime", ): string` | `scripts/viteReadmeAssets.ts` | README 変換済み HTML 内の相対ドキュメントリンク (./README/*.md, ./LICENSE 等) を |
| `function` | `export function readmeAssetsPlugin(projectRoot: string): Plugin` | `scripts/viteReadmeAssets.ts` | README/img/ 配下の画像ファイルを開発サーバー・プレビューサーバーで配信し、 |
| `function` | `export function isPlainObject( value: unknown, ): value is Record<string, unknown>` | `src/core/archiveValidation.ts` | 値がプレーンオブジェクト（非 null・非配列の object）かどうかを判定する |
| `function` | `export function sanitizeMchrnFileName(rawName: string): string` | `src/core/archiveValidation.ts` | OS 禁止文字・制御文字を除去して安全な .mchrn 保存用ファイル名を生成する |
| `function` | `export function validateZipEntryPath(entryPath: string): boolean` | `src/core/archiveValidation.ts` | ZIPエントリパスが Zip Slip / 不正パスを含まない安全な相対パスかを検証する |
| `function` | `export function validateSafeAssetFileName(fileName: string): boolean` | `src/core/archiveValidation.ts` | プリセット内アセットの単一ファイル名として安全かを検証する |
| `function` | `export function validateParsedPresetRoot(raw: unknown): Partial<RoutePreset>` | `src/core/archiveValidation.ts` | preset.json のパース結果が有効なオブジェクト構造であることを基本検証する |
| `function` | `export function streamUnzipWithLimits( buffer: Uint8Array, maxEntryBytes: number, maxTotalBytes: number, maxEntries: number,` | `src/core/archiveValidation.ts` | fflate のストリーミング展開 (Unzip + UnzipInflate / UnzipPassThrough) により、 |
| `function` | `export function isOggOpusBytes(bytes: Uint8Array): boolean` | `src/core/archiveValidation.ts` | バイト列が Ogg コンテナ内の Opus (OpusHead) ストリームかどうかをヘッダ検証する |
| `function` | `export function packFramedBinaryPayload( meta: Record<string, unknown>, binary: Uint8Array, ): Uint8Array` | `src/core/archiveValidation.ts` | JSON メタデータと生バイナリを Tauri Raw IPC 用フレーム [metaLen: u32 LE][metaJsonUtf8][binary] へパックする |
| `function` | `export function parseCommitSubject(subject: string):` | `src/core/changelog.ts` | コミット 1 行メッセージからカテゴリキーと本文を抽出する |
| `function` | `export function groupCommitsByCategory( commits: CommitEntry[], ): CategoryGroup[]` | `src/core/changelog.ts` | コミット配列をカテゴリルール順にグルーピングする |
| `function` | `export function buildReleaseSections( rawCommits: CommitEntry[], ): ReleaseSection[]` | `src/core/changelog.ts` | ビルド時注入のフラット変更履歴をバージョン・カテゴリ単位のセクション配列へ整形する |
| `function` | `export function isShortcutBlockedByUi(): boolean` | `src/core/driverFileOps.ts` | 入力欄・ドロップダウン・別ダイアログが開いているためショートカットをブロックすべきか判定する |
| `function` | `export function revokePresetObjectUrls( item: Pick<LoadedPresetItem, "imageUrls" \| "audioUrls">, ): void` | `src/core/driverFileOps.ts` | プリセットが保持する画像・音声 Object URL をすべて解放する |
| `function` | `export function createEmptyLoadedPresetItem(): LoadedPresetItem` | `src/core/driverFileOps.ts` | 空の新規プリセットアイテムを生成する |
| `function` | `export function mergeRawFilesIntoPresets(params:` | `src/core/driverFileOps.ts` | 生ファイル配列を解析してプリセット一覧へ反映する |
| `function` | `export function resolveInterruptExecution(params:` | `src/core/driverStepOps.ts` | ショートカットキーに対応する全割り込みアクションを評価して音声・LCD 切替指示を返す |
| `function` | `export function resolveDriverResetState( preset: RoutePreset, activePatternId: string, ):` | `src/core/driverStepOps.ts` | 初期リセット時の運行方向・LCD グループ・レイヤー初期値を算出する |
| `function` | `export function resolveNextCyclePreset( loadedPresets: LoadedPresetItem[], activePresetId: string, ): LoadedPresetItem \| null` | `src/core/driverStepOps.ts` | 次に循環切替すべきプリセットを返す |
| `function` | `export function resolveStepTransition(params:` | `src/core/driverStepOps.ts` | 運行ステップインデックス適用後の状態遷移を算出する |
| `function` | `export function computeBusinessDateKey(now: Date): string` | `src/core/driverViewModels.ts` | 営業日キー（午前4時未満は前日扱い）を YYYY-M-D 形式で返す |
| `function` | `export function formatClockHHMM(now: Date): string` | `src/core/driverViewModels.ts` | 時刻を HH:MM 形式へ整形する |
| `function` | `export function buildPatternOptions( patterns: ServicePattern[], autoPatternId: string, ):` | `src/core/driverViewModels.ts` | 運行パターンの選択肢配列を構築する |
| `function` | `export function buildDirectionOptions( preset: RoutePreset, activePatternId: string, ):` | `src/core/driverViewModels.ts` | 方向タブの選択肢配列を構築する |
| `function` | `export function buildTripOptions( activeTrips: BusTrip[], ):` | `src/core/driverViewModels.ts` | 運行便セレクトの選択肢配列を構築する |
| `function` | `export function buildPresetOptions( loadedPresets: LoadedPresetItem[], isDirtyFn: (item: LoadedPresetItem) => boolean, ):` | `src/core/driverViewModels.ts` | 読み込み済みプリセットの選択肢配列を構築する |
| `function` | `export function buildGlobalKeysHeaderBadge( globalKeysEnabled: boolean, ): HeaderBadgeModel` | `src/core/driverViewModels.ts` | グローバルキー監視ヘッダーボタン表示情報を構築する |
| `function` | `export function buildMicInjectHeaderBadge( status: MicInjectStatus, ): HeaderBadgeModel` | `src/core/driverViewModels.ts` | マイク割り込み放送ヘッダーボタン表示情報を構築する |
| `function` | `export function formatNextContinuousTripLabels( preset: RoutePreset, next: BusTrip \| null, ):` | `src/core/driverViewModels.ts` | 次便継続案内用の長短ラベルを生成する |
| `function` | `export function buildDriverVrPanelState(params:` | `src/core/driverViewModels.ts` | VR オーバーレイ描画へ渡す車載器パネル状態スナップショットを構築する |
| `function` | `export function buildImageOptions( sortedImageAssets: [string,` | `src/core/editorAudioOps.ts` | 登録済み画像アセットの選択肢配列を生成する |
| `function` | `export function buildLayerSlotOptions(preset: RoutePreset): SelectOption[]` | `src/core/editorAudioOps.ts` | レイヤースロットの選択肢配列を生成する |
| `function` | `export function buildSingleAudioOptions( sortedAudioAssets: [string,` | `src/core/editorAudioOps.ts` | 単体音声アセットの選択肢配列を生成する |
| `function` | `export function buildAudioTargetOptions( sortedAudioGroups: [string,` | `src/core/editorAudioOps.ts` | 音声・音声グループ・無音化の統合選択肢配列を生成する |
| `function` | `export function buildLcdGroupOptions( sortedLcdGroups: [string, LcdGroup][], ): SelectOption[]` | `src/core/editorAudioOps.ts` | LCD グループ選択用の選択肢配列を生成する |
| `function` | `export function applyImageHashToElement( preset: RoutePreset, el: LcdElement, hashId: string, previewDirection: DirectionId,` | `src/core/editorAudioOps.ts` | 選択中の画像要素（固定画像またはスロット連動画像）へ新しい画像ハッシュを割り当てる |
| `function` | `export function setAudioGroupItemDirection( preset: RoutePreset, groupNo: string, idx: number, direction: AudioDirectionFilter,` | `src/core/editorAudioOps.ts` | 音声グループ内の指定インデックスの方向フィルタを更新する |
| `function` | `export function removeAudioGroupItemAt( preset: RoutePreset, groupNo: string, idx: number, ): void` | `src/core/editorAudioOps.ts` | 音声グループ内の指定インデックスを削除する |
| `function` | `export function removeUnusedAudioAsset( preset: RoutePreset, hashId: string, audioBlobs: Record<string, Uint8Array>, audioUrls: Record<string, string>,` | `src/core/editorAudioOps.ts` | 音声アセットの削除可否を判定し、未使用なら辞書・バイナリ・URL から削除する |
| `function` | `export function addAudioGroupToPreset(preset: RoutePreset): void` | `src/core/editorAudioOps.ts` | 音声グループを新規追加する |
| `function` | `export function appendAudiosToGroupInPreset( preset: RoutePreset, groupNo: string, audioIds: string[], ): void` | `src/core/editorAudioOps.ts` | 音声グループへ指定音声 ID 配列（方向は both）を末尾追加する |
| `function` | `export function remapPendingGroupAudioMap( current: Record<string, string>, remap: Record<string, string>, ): Record<string, string>` | `src/core/editorAudioOps.ts` | 音声グループ番号リマップ結果に合わせて一時選択マップのキーを追従させる |
| `function` | `export async function convertAndRegisterMedia( deps: MediaRegisterDeps, file: File, kind: "image" \| "audio", ): Promise<string \| null>` | `src/core/editorControllerOps.ts` | 画像または音声ファイルを AVIF / Opus へ変換してプリセット・バイナリ・URL マップへ登録する |
| `function` | `export function addLayerSlotToPreset( preset: RoutePreset, rawName: string, ): void` | `src/core/editorControllerOps.ts` | 新規画像レイヤースロットをプリセットへ追加する |
| `function` | `export function updateElementBoundsInSlide( slide: LcdSlide \| undefined, elementId: string, rect:` | `src/core/editorControllerOps.ts` | スライド内要素の位置・サイズを更新する（ロック中は無視） |
| `function` | `export function addLcdGroupToPreset(preset: RoutePreset): string` | `src/core/editorLcdOps.ts` | 新規 LCD グループを追加し、割り当てた番号を返す |
| `function` | `export function duplicateSlideInGroup( group: LcdGroup, slideIndex: number, slideSnapshot: LcdSlide, ): number` | `src/core/editorLcdOps.ts` | スライドを複製して直後へ挿入し、新しいインデックスを返す |
| `function` | `export function duplicateElementInSlide( slide: LcdSlide, elementSnapshot: LcdElement, ): string` | `src/core/editorLcdOps.ts` | 要素を複製して同スライドの末尾へ追加し、新しい要素 ID を返す |
| `function` | `export function moveElementOrderInSlide( slide: LcdSlide, elementId: string, delta: -1 \| 1, ): void` | `src/core/editorLcdOps.ts` | スライド内の要素の重なり順を 1 段移動する |
| `function` | `export function updateSlideDurationValue( slide: LcdSlide, rawValue: string, commit: boolean, ): void` | `src/core/editorLcdOps.ts` | スライド表示秒数入力を正規化して反映する |
| `function` | `export function moveAudioGroupItem( preset: RoutePreset, groupNo: string, idx: number, delta: -1 \| 1,` | `src/core/editorLcdOps.ts` | 音声グループ内のアイテム並び順を 1 段移動する |
| `function` | `export function createNewLcdElement( kind: "shape" \| "text" \| "image", defaultImageId: string, ): LcdElement` | `src/core/editorPresetOps.ts` | 新規 LCD 要素の既定インスタンスを生成する |
| `function` | `export function applyStopPhaseOverride( stop: MasterStop, phaseId: StandardPhaseId, patch:` | `src/core/editorPresetOps.ts` | 停留所フェーズ別オーバーライドをマージ更新する（空になった場合はキーを削除） |
| `function` | `export function pruneUnusedAssets<T extends StoredAsset>( assets: Record<string, T>, usedIds: Set<string>, blobs: Record<string, Uint8Array>, urls: Record<string, string>,` | `src/core/editorPresetOps.ts` | 未使用アセット（画像または音声）を辞書・バイナリ・Object URL から一括削除する共通ヘルパー |
| `function` | `export async function importTimetableFileIntoPreset( preset: RoutePreset, file: File, ): Promise<TimetableImportOutcome>` | `src/core/editorRouteOps.ts` | ダイヤファイル（.optd / .oud2）を解析し、単一路線ならプリセットへ即時適用する |
| `function` | `export function applyOptDiaRouteIntoPreset( preset: RoutePreset, route: OptDiaRouteOption, fileName: string, ): TimetableImportOutcome` | `src/core/editorRouteOps.ts` | 複数路線 OptDia プロジェクトから選択された 1 路線をプリセットへ適用する |
| `function` | `export function togglePatternDayInPreset( preset: RoutePreset, patternId: string, dayOfWeek: number, ): void` | `src/core/editorRouteOps.ts` | 運行パターンの曜日自動マッチ設定を切り替える |
| `function` | `export function removeServicePatternFromPreset( preset: RoutePreset, patternId: string, ): void` | `src/core/editorRouteOps.ts` | 運行パターンを削除する（最低 1 件は保持） |
| `function` | `export function addServicePatternToPreset( preset: RoutePreset, rawName: string, ): void` | `src/core/editorRouteOps.ts` | 新規運行パターンを追加する |
| `function` | `export function addMasterStopToPreset( preset: RoutePreset, direction: DirectionId, rawName: string, ): void` | `src/core/editorRouteOps.ts` | 指定方向のマスター停留所を末尾に追加する |
| `function` | `export function addInterruptToPreset(preset: RoutePreset): void` | `src/core/editorRouteOps.ts` | 割り込みアクションを末尾に追加する |
| `function` | `export function createBlackLcdFrameBytes(): Uint8Array` | `src/core/lcdRenderer.ts` | 待機画面・未選択時用の不透明黒 RGBA フレーム（1280×720）を生成する |
| `function` | `export function createOffscreenLcdSurface():` | `src/core/lcdRenderer.ts` | ウィンドウ背面化・最小化時でも動作するオフスクリーン描画サーフェスを生成する |
| `function` | `export function resolveImageElementHash( element: LcdImageElement, layerSlots: Record<string, LayerSlot>, activeLayerIndices: Record<string, LayerOperationValue>, direction: DirectionId,` | `src/core/lcdRenderer.ts` | 画像要素が現在表示すべき画像ハッシュIDを解決する |
| `function` | `export function isLcdElementRenderable( element: LcdElement, variables: LcdVariableMap, ): boolean` | `src/core/lcdRenderer.ts` | 要素が現在描画対象かどうか（visible / opacity / hideWhenEmptyVar）を判定する |
| `function` | `export function collectSlideReferencedVariables( slide: LcdSlide \| undefined, ): Set<LcdVariableKey>` | `src/core/lcdRenderer.ts` | スライド内で参照されている動的変数キー集合を収集する |
| `function` | `export function computeLcdRenderStateKey(params:` | `src/core/lcdRenderer.ts` | イベント駆動フレーム同期用の決定論的「描画状態キー」を算出する |
| `function` | `export function renderLcdSlideToContext( ctx: LcdCanvas2DContext, slide: LcdSlide \| undefined, renderCtx: LcdRenderContext, ): void` | `src/core/lcdRenderer.ts` | 1280×720 の純粋 Canvas 2D コンテキストへ LCD スライドを 100% WYSIWYG 描画する |
| `function` | `export function packBlobSyncPayload( keepNames: string[], upserts: [string, Uint8Array][], ): Uint8Array` | `src/core/lcdSync.ts` | Blob 差分同期用の Raw IPC バイナリペイロードを構築する |
| `function` | `export function isGzipBytes(bytes: Uint8Array): boolean` | `src/core/optdiaParser.ts` | バイト列先頭が gzip マジックバイト（0x1f 0x8b）かどうかを判定する |
| `function` | `export function isOptDiaProjectBytes( bytes: Uint8Array, fileName: string = "", ): boolean` | `src/core/optdiaParser.ts` | バイト列およびファイル名から OptDia プロジェクト形式（.optd gzip または未圧縮 JSON）かどうかを判定する |
| `function` | `export function gunzipWithLimit( bytes: Uint8Array, maxBytes: number = MAX_OPTDIA_DECOMPRESSED_BYTES, ): Uint8Array` | `src/core/optdiaParser.ts` | gzip バイト列を上限バイト数チェック付きでストリーミング展開する（gzip bomb 対策） |
| `function` | `export function parseOptDiaProjectBytes( bytes: Uint8Array, maxDecompressedBytes: number = MAX_OPTDIA_DECOMPRESSED_BYTES, ): ParsedOptDiaProject` | `src/core/optdiaParser.ts` | OptDia プロジェクトのバイト列（.optd gzip または未圧縮 UTF-8 JSON）を検証・パースする |
| `function` | `export function decodeTimetableBytes(bytes: Uint8Array): string` | `src/core/oudiaParser.ts` | OuDiaSecond (.oud2) バイト列を UTF-8（BOM あり／なし）で厳密デコードする |
| `function` | `export function isLegacyOuDiaFormat( text: string, fileName: string = "", ): boolean` | `src/core/oudiaParser.ts` | テキストまたはファイル名が旧 OuDia（.oud）形式かどうかを判定する |
| `function` | `export function isOuDiaFormat(text: string, fileName: string = ""): boolean` | `src/core/oudiaParser.ts` | テキストまたはファイル名が OuDiaSecond（.oud2）形式かどうかを判定する |
| `function` | `export function convertWin32ColorToHex(raw: string): string \| undefined` | `src/core/oudiaParser.ts` | Win32 COLORREF 文字列（00BBGGRR または BBGGRR）を #rrggbb 形式へ変換する |
| `function` | `export function extractDestinationFromRemarks(remarks: string): string` | `src/core/oudiaParser.ts` | 備考（Bikou / note）文字列から 行先表記:<名称> の明示行き先を抽出する |
| `function` | `export function normalizeOuDiaClock(raw: string): string \| null` | `src/core/oudiaParser.ts` | OuDiaSecond の時刻表記（HMM / HHMM / HMMSS / HHMMSS / H:MM / HH:MM）を |
| `function` | `export function inferAutoMatchDays( patternName: string, totalPatternCount: number = 2, ): number[]` | `src/core/oudiaParser.ts` | 運行パターン名（DiaName / 運転日）から初期曜日自動選択ルールを推定する |
| `function` | `export function parseOuDiaText(text: string): ParsedOuDiaResult` | `src/core/oudiaParser.ts` | OuDiaSecond（.oud2）テキストを検証・解析し、v2 ダイヤ構造へ変換する |
| `function` | `export function parseOuDiaBytes(bytes: Uint8Array): ParsedOuDiaResult` | `src/core/oudiaParser.ts` | OuDiaSecond（.oud2）バイト列を UTF-8 検証付きで解析する |
| `function` | `export function readStorageString(key: string, fallback: string): string;` | `src/core/platform.ts` | localStorage から文字列値を安全に読み込む |
| `function` | `export function readStorageString(key: string): string \| null;` | `src/core/platform.ts` | — |
| `function` | `export function readStorageString( key: string, fallback: string \| null = null, ): string \| null` | `src/core/platform.ts` | — |
| `function` | `export function writeStorageString(key: string, value: string): void` | `src/core/platform.ts` | localStorage へ文字列値を安全に書き込む |
| `function` | `export function readStorageBoolean(key: string, fallback: boolean): boolean` | `src/core/platform.ts` | localStorage から真偽値を安全に読み込む |
| `function` | `export function writeStorageBoolean(key: string, value: boolean): void` | `src/core/platform.ts` | localStorage へ真偽値を安全に書き込む |
| `function` | `export function readStorageJson(key: string): unknown` | `src/core/platform.ts` | localStorage から JSON 値を安全に読み込む |
| `function` | `export function writeStorageJson(key: string, value: unknown): void` | `src/core/platform.ts` | localStorage へ JSON 値を安全に書き込む |
| `function` | `export function runInTauri<T>(fallback: T, fn: () => T): T` | `src/core/platform.ts` | Tauri 環境でない場合にフォールバック値を返し、Tauri 環境では処理を実行する |
| `function` | `export function requireTauri<T>( fn: () => T, errorMessage: string = TAURI_ONLY_ERROR_MESSAGE, ): T` | `src/core/platform.ts` | Tauri 環境でない場合に例外を投げ、Tauri 環境では処理を実行する |
| `function` | `export function createInitialLayerIndices( preset: RoutePreset, ): Record<string, number \| null>` | `src/core/presetActions.ts` | 全画像レイヤースロットを初期番号 0 で埋めたマップを生成する |
| `function` | `export function resolveLayerImageHash( slot: LayerSlot \| undefined, activeIdx: LayerOperationValue \| undefined, direction: DirectionId = "outbound", ): string` | `src/core/presetActions.ts` | 画像レイヤースロットと現在のインデックス（および方向）から、表示すべき画像ハッシュIDを解決する |
| `function` | `export function resolvePreStartSteps( preset: RoutePreset, direction: DirectionId, ): StopExceptionStep[]` | `src/core/presetActions.ts` | 指定方向で実行すべき始発前ステップ配列を解決する |
| `function` | `export function buildEffectiveActions( preset: RoutePreset, direction: DirectionId = "outbound", tripStops?: StopSchedule[], ): ActionStep[]` | `src/core/presetActions.ts` | 指定方向のマスター停留所配列・便別停車リスト・開閉サイクル設定・停留所子階層オーバーライドから、 |
| `function` | `export function resolveAudioSlotTargetId( slot: AudioSlot \| undefined, stopIndex: number, ): string` | `src/core/presetActions.ts` | 音声レイヤースロットと現在の停留所インデックスから、再生すべき音声ID（または "group:番号"）を解決する |
| `function` | `export function hasExplicitMuteTarget( preset: RoutePreset, stopIndex: number, playAudioSlots?: string[], directAudioId?: string,` | `src/core/presetActions.ts` | ステップまたは割り込みに明示的な無音化（"__NONE__"）指定が含まれるか判定する |
| `function` | `export function resolveStateUpTo( preset: RoutePreset, targetIdx: number, maxStopIdx: number = Infinity, effectiveActions: ActionStep[] = [],` | `src/core/presetActions.ts` | 先頭(0)から指定インデックスまでのアクションステップを順に畳み込み、 |
| `function` | `export function findFirstActionIndexForStop( preset: RoutePreset, effectiveActions: ActionStep[], targetStopIdx: number, maxStopIdx: number = Infinity,` | `src/core/presetActions.ts` | 指定された停留所インデックスへ到達する最初のアクションステップインデックスを算出する |
| `function` | `export function findNextStopIndex( preset: RoutePreset, effectiveActions: ActionStep[], currentActionIdx: number, currentStopIdx: number,` | `src/core/presetActions.ts` | 現在の停留所・ステップ位置から、次にスキップ可能な停留所インデックスを返す |
| `function` | `export function resolveDriverControlState(params:` | `src/core/presetActions.ts` | 車載器および VR オーバーレイ向けの操作ボタン状態（ドア開け・閉めの排他制御と次停留所進行先）を算出する |
| `function` | `export function resolveEffectiveCommonAudio( preset: RoutePreset, direction: DirectionId, ): DirectionalCommonAudioOverride` | `src/core/presetAudioAndVars.ts` | 指定方向に対する実効的な共通音声・既定 LCD 設定を解決する（未指定項目は共通設定を継承） |
| `function` | `export function resolveAudioSequence( preset: RoutePreset, audioUrls: Record<string, string>, targetId?: string, direction?: DirectionId,` | `src/core/presetAudioAndVars.ts` | 単体音声IDまたは音声グループID("group:番号")から再生対象のObject URL配列とファイル名配列を解決する |
| `function` | `export function resolveStepAudios( preset: RoutePreset, audioUrls: Record<string, string>, stopIndex: number, playAudioSlots?: string[],` | `src/core/presetAudioAndVars.ts` | ステップまたは割り込みで指定された音声スロット配列および直接指定IDから、 |
| `function` | `export function resolveLcdVariables(ctx: LcdVariableContext): LcdVariableMap` | `src/core/presetAudioAndVars.ts` | 現在の運行コンテキストから LCD キャンバス用の全動的変数を解決する |
| `function` | `export function expandLcdTemplate( template: string, vars: LcdVariableMap, ): string` | `src/core/presetAudioAndVars.ts` | テンプレート文字列内の {variable} を動的変数マップで一括展開する |
| `function` | `export function resolveColorVariable( rawColor: string, vars: LcdVariableMap, ): string` | `src/core/presetAudioAndVars.ts` | 色指定文字列内の {route_color} / {custom_color} を HEX 色へ解決する |
| `function` | `export function isLcdVariableEmpty( vars: LcdVariableMap, varExpr: string \| undefined, ): boolean` | `src/core/presetAudioAndVars.ts` | hideWhenEmptyVar で指定された動的変数が空文字かどうかを判定する |
| `function` | `export function collectUsedImageIds(preset: RoutePreset): Set<string>` | `src/core/presetCleanup.ts` | プリセット内で現在参照されている全画像ハッシュIDの集合を返す |
| `function` | `export function collectUsedAudioIds(preset: RoutePreset): Set<string>` | `src/core/presetCleanup.ts` | プリセット内で現在参照されている全音声ハッシュIDの集合を返す |
| `function` | `export function countAudioReferences( preset: RoutePreset, audioId: string, ): number` | `src/core/presetCleanup.ts` | 指定した音声ハッシュIDがプリセット内で何箇所から参照されているかを数える |
| `function` | `export function countOutOfRangeStopData( preset: RoutePreset, direction: DirectionId = "outbound", ): OutOfRangeStopDataSummary` | `src/core/presetCleanup.ts` | 現在のマスター停留所数に対して範囲外となったレイヤー連動データ件数を集計する |
| `function` | `export function cleanupOutOfRangeStopData( preset: RoutePreset, direction: DirectionId = "outbound", ): OutOfRangeStopDataSummary` | `src/core/presetCleanup.ts` | 現在のマスター停留所数に対して範囲外となったレイヤー連動データを一括削除する |
| `function` | `export function swapMasterStopOrder( preset: RoutePreset, direction: DirectionId, idxA: number, idxB: number,` | `src/core/presetCleanup.ts` | 指定方向のマスター停留所 2 件の順序を入れ替え、同一方向の運行便 masterIndex と |
| `function` | `export function removeMasterStopAt( preset: RoutePreset, direction: DirectionId, removedIdx: number, ): boolean` | `src/core/presetCleanup.ts` | 指定方向のマスター停留所を削除し、同一方向の運行便 masterIndex と |
| `function` | `export function createShortId(prefix: string): string` | `src/core/presetDefaults.ts` | 短い一意 ID を生成する |
| `function` | `export function clonePlainObject<T>(value: T): T` | `src/core/presetDefaults.ts` | Svelte 5 $state Proxy を含むオブジェクトでも DataCloneError を起こさず安全にディープコピーする |
| `function` | `export function normalizeSlideDurationSec( raw: unknown, fallback: number = DEFAULT_SLIDE_DURATION_SEC, ): number` | `src/core/presetDefaults.ts` | スライド表示秒数（durationSec）の入力値を 1〜300 の整数秒へ正規化する |
| `function` | `export function normalizeHexColor(raw: unknown, fallback: string): string` | `src/core/presetDefaults.ts` | HEX カラー文字列（#RRGGBB / #RGB）を小文字 6 桁 HEX へ正規化する |
| `function` | `export function clampNumber( raw: unknown, min: number, max: number, fallback: number,` | `src/core/presetDefaults.ts` | 数値を安全な範囲に丸める |
| `function` | `export function mapLegacyPhaseId(rawPhaseId: string): StandardPhaseId` | `src/core/presetDefaults.ts` | v1 の進行フェーズIDを v2 の標準フェーズIDへ変換する |
| `function` | `export function normalizeLcdElement( raw: unknown, fallbackIdx: number, ): LcdElement \| null` | `src/core/presetDefaults.ts` | LcdElement 1 件を安全に正規化する |
| `function` | `export function createDefaultLcdElements(): LcdElement[]` | `src/core/presetDefaults.ts` | 初期スライド用のバス標準 LCD 要素セットを生成する |
| `function` | `export function createDefaultPreset(): RoutePreset` | `src/core/presetDefaults.ts` | 初期状態の空 v2 プリセットを生成する |
| `function` | `export function getSortedGroupEntries<T>( record: Record<string, T> \| undefined, ): [string, T][]` | `src/core/presetGroups.ts` | 連番キーを持つレコードを数値昇順で整列したエントリ配列を返す |
| `function` | `export function sortAssetEntries<T extends` | `src/core/presetGroups.ts` | 画像・音声アセット辞書を originalName の自然順（例: 1, 2, 10）でソートした配列として返す |
| `function` | `export function getNextGroupNumber(record: Record<string, unknown>): string` | `src/core/presetGroups.ts` | 連番キーを持つレコードから次に割り当てる番号文字列を算出する |
| `function` | `export function remapAllAudioTargetRefs( preset: RoutePreset, transform: (oldVal: string \| undefined) => string \| undefined, options?:` | `src/core/presetGroups.ts` | プリセット内の全音声ターゲットID参照を一括変換する共通ヘルパー |
| `function` | `export function reorderLcdGroups( preset: RoutePreset, orderedGroupNos: string[], ): Record<string, string>` | `src/core/presetGroups.ts` | LCDグループの並び順を変更して 1 からの連番へ再採番し、全参照番号を自動リマップする |
| `function` | `export function moveLcdGroup( preset: RoutePreset, groupNo: string, direction: -1 \| 1, ): Record<string, string> \| null` | `src/core/presetGroups.ts` | 指定したLCDグループを1つ前または後ろへ移動し、参照番号を自動リマップする |
| `function` | `export function reorderAudioGroups( preset: RoutePreset, orderedGroupNos: string[], ): Record<string, string>` | `src/core/presetGroups.ts` | 音声グループの並び順を変更して 1 からの連番へ再採番し、全 "group:<番号>" 参照を自動リマップする |
| `function` | `export function moveAudioGroup( preset: RoutePreset, groupNo: string, direction: -1 \| 1, ): Record<string, string> \| null` | `src/core/presetGroups.ts` | 指定した音声グループを1つ前または後ろへ移動し、全 "group:<番号>" 参照を自動リマップする |
| `function` | `export function getAudioGroupItems( group: AudioGroup \| undefined, ): AudioGroupItem[]` | `src/core/presetGroups.ts` | 連続再生グループから方向フィルタ付きの正規化済みアイテム配列を取得する（旧 audioIds のみのデータにも後方互換） |
| `function` | `export function syncAudioGroupItems( group: AudioGroup, items: AudioGroupItem[], ): void` | `src/core/presetGroups.ts` | 連続再生グループの items と後方互換用 audioIds を同期更新する |
| `function` | `export function removeLayerSlot(preset: RoutePreset, slotKey: string): void` | `src/core/presetGroups.ts` | 画像レイヤースロットを削除し、全スライドの画像要素・例外ステップから孤立参照を解除する |
| `function` | `export function removeAudioGroup(preset: RoutePreset, groupNo: string): void` | `src/core/presetGroups.ts` | 音声グループを削除し、プリセット内の全 "group:<番号>" 参照を解除する |
| `function` | `export function removeLcdGroup(preset: RoutePreset, groupNo: string): void` | `src/core/presetGroups.ts` | LCDグループを削除し、共通設定・停留所上書き・例外ステップ・割り込みの参照を解除する |
| `function` | `export function toggleKeyInList( list: string[] \| undefined, key: string, checked: boolean, ): string[]` | `src/core/presetGroups.ts` | 文字列配列に対するチェックボックスON/OFFを切り替える共通ヘルパー |
| `function` | `export function ensureMigratedPreset( raw: unknown, legacyTimetableCsv: string = "", ): RoutePreset` | `src/core/presetMigration.ts` | 旧 v1 プリセットまたは部分的な v2 プリセットを、非破壊で完全な v2 メモリ構造へ自動マイグレーションする |
| `function` | `export function applyImportedTimetableToPreset( preset: RoutePreset, imported: ImportedTimetableData, ): void` | `src/core/presetMigration.ts` | ダイヤファイル取込結果（OptDia .optd / OuDiaSecond .oud2）をプリセットへ反映する |
| `function` | `export function convertLegacyV1TimetableCsv(csvText: string):` | `src/core/presetMigrationLegacyCsv.ts` | 旧 v1 .mchrn アーカイブ同梱の timetable.csv を移行専用に変換する内部関数 |
| `function` | `export function normalizePresetCredits(rawList: unknown[]): PresetCredit[]` | `src/core/presetMigrationV2Fields.ts` | プリセット全体のクレジット表記配列を検証・正規化する（http(s): 以外の URL を除外） |
| `function` | `export function normalizeStopLocation(raw: unknown): StopLocation \| undefined` | `src/core/presetMigrationV2Fields.ts` | 停留所座標オブジェクト（ワールド座標および任意で地理座標）を検証・正規化する |
| `function` | `export function normalizeRouteMap(raw: unknown): DirectionRouteMap \| undefined` | `src/core/presetMigrationV2Fields.ts` | 方向別ルートマップ定義（ポリライン・道路ノード参照・環状方向）を検証・正規化する |
| `function` | `export function buildRouteMapPreview( preset: RoutePreset, direction: DirectionId, ): RouteMapPreviewData` | `src/core/routeMapPreview.ts` | プリセットの指定方向データ（routeMap.polyline・stops[].location）から |
| `function` | `export function buildNextGuidanceText(params:` | `src/core/routeMapPreview.ts` | 現在の停車停留所・次停留所・距離から VR オーバーレイ表示用の短い 1 行案内文を生成する |
| `function` | `export function validateReleaseDownloadUrl(rawUrl: string): string \| null` | `src/core/siteReleases.ts` | ダウンロード URL が https: スキームかつ許可ホストのみを指すことを厳格検証する |
| `function` | `export function classifyInstallerAsset( fileName: string, ): InstallerPlatform \| null` | `src/core/siteReleases.ts` | アセットファイル名から配布インストーラ種別を判定する |
| `function` | `export function parseSemverTag(tag: string): ParsedSemver \| null` | `src/core/siteReleases.ts` | — |
| `function` | `export function compareReleaseSemver( tagA: string, tagB: string, publishedAtA?: string, publishedAtB?: string,` | `src/core/siteReleases.ts` | 2 つのリリースタグを SemVer 2.0 優先・公開日時フォールバックで比較する |
| `function` | `export function parseGitHubReleases(raw: unknown): ParsedSiteReleases` | `src/core/siteReleases.ts` | GitHub Releases API の JSON レスポンスを検証・正規化し、 |
| `function` | `export function formatAssetSize(bytes: number): string` | `src/core/siteReleases.ts` | バイトサイズを人間が読みやすい MB / KB 表記へ整形する |
| `function` | `export function formatReleaseDate(iso: string): string` | `src/core/siteReleases.ts` | ISO 8601 日時文字列を日本語の日付表記（YYYY-MM-DD）へ整形する |
| `function` | `export async function fetchGitHubReleases( fetchImpl: typeof fetch = fetch, ): Promise<SiteReleaseFetchResult>` | `src/core/siteReleases.ts` | GitHub Releases API から最新リリース情報を単発リクエスト（8秒タイムアウト・リトライなし）で取得する |
| `function` | `export function classifyVersionUpgrade( currentVersion: string, candidateVersion: string, ): UpdateScope \| null` | `src/core/updater.ts` | 現在バージョンと候補バージョンを比較し、同一メジャー更新・メジャー引き上げ・対象外を分類する |
| `function` | `export function selectUpdateEndpointsFromReleases( rawReleases: unknown, channel: UpdateChannel, currentVersion: string, ): SelectedUpdateEndpoints` | `src/core/updater.ts` | GitHub Releases 一覧 JSON から、現在バージョン基準で |
| `function` | `export function selectUpdateEndpointFromReleases( rawReleases: unknown, channel: UpdateChannel, currentVersion?: string, ): string \| null` | `src/core/updater.ts` | GitHub Releases 一覧 JSON から指定チャンネルに対応する latest.json URL を解決する |
| `function` | `export function clampVrOverlayNumber( value: unknown, min: number, max: number, fallback: number,` | `src/core/vrOverlay.ts` | 数値入力を安全範囲へ丸めるヘルパー（空欄・null・boolean 等は 0 に潰さず fallback を維持する） |
| `pub fn` | `pub fn run()` | `src-tauri/src/lib.rs` | Tauriアプリケーションを初期化して実行するエントリーポイント |
| `pub fn` | `pub fn is_active() -> bool` | `src-tauri/src/services/mic_inject/linux.rs` | 現在稼働中かどうかを返す |
| `pub fn` | `pub fn replace_pcm_queue(samples: &[i16])` | `src-tauri/src/services/mic_inject/linux.rs` | 48kHz ステレオ PCM (i16) を放送キューへ差し替え投入する |
| `pub fn` | `pub fn clear_pcm_queue()` | `src-tauri/src/services/mic_inject/linux.rs` | 放送 PCM キューを空にする |
| `pub fn` | `pub fn list_targets() -> Vec<MicInjectDeviceOption>` | `src-tauri/src/services/mic_inject/linux.rs` | PipeWire 上のマイク入力ストリームノード一覧を取得する |
| `pub fn` | `pub fn get_status() -> MicInjectStatus` | `src-tauri/src/services/mic_inject/linux.rs` | 現在のステータスを取得する |
| `pub fn` | `pub fn start(config: MicInjectStartConfig) -> Result<MicInjectStatus, String>` | `src-tauri/src/services/mic_inject/linux.rs` | PipeWire 直接リンクによるマイク割り込み放送を開始する |
| `pub fn` | `pub fn stop() -> MicInjectStatus` | `src-tauri/src/services/mic_inject/linux.rs` | PipeWire 直接リンクを確実に解除し、pw-cat 子プロセスを終了する |
| `pub fn` | `pub fn is_active() -> bool` | `src-tauri/src/services/mic_inject/mod.rs` | マイク割り込み放送が現在有効かどうかを返す |
| `pub fn` | `pub fn replace_pcm_queue(samples: &[i16])` | `src-tauri/src/services/mic_inject/mod.rs` | デコード済み 48kHz ステレオ PCM (i16) をマイク割り込みキューへ差し替え投入する |
| `pub fn` | `pub fn clear_pcm_queue()` | `src-tauri/src/services/mic_inject/mod.rs` | マイク割り込み放送の再生中キューをクリアする |
| `pub fn` | `pub fn stop_internal() -> MicInjectStatus` | `src-tauri/src/services/mic_inject/mod.rs` | マイク割り込み放送を内部停止する（アプリ終了時のクリーンアップ兼用） |
| `pub fn` | `pub fn get_mic_inject_status() -> MicInjectStatus` | `src-tauri/src/services/mic_inject/mod.rs` | 現在のマイク割り込みステータスを取得する |
| `pub fn` | `pub fn list_mic_inject_targets() -> Vec<MicInjectDeviceOption>` | `src-tauri/src/services/mic_inject/mod.rs` | OS に応じた選択肢（Windows: 物理マイク / Linux: PipeWire 入力ノード）一覧を取得する |
| `pub fn` | `pub fn start_mic_inject(config: MicInjectStartConfig) -> Result<MicInjectStatus, String>` | `src-tauri/src/services/mic_inject/mod.rs` | マイク割り込み放送を開始する |
| `pub fn` | `pub fn stop_mic_inject() -> MicInjectStatus` | `src-tauri/src/services/mic_inject/mod.rs` | マイク割り込み放送を停止する |
| `pub fn` | `pub fn set_mic_inject_volumes( broadcast_volume: f32, mic_volume: f32, ducking_mode: Option<String>, )` | `src-tauri/src/services/mic_inject/mod.rs` | 放送音量・マイク音量およびダッキング設定をリアルタイム更新する |
| `pub fn` | `pub fn play_mic_inject_test_tone() -> Result<(), String>` | `src-tauri/src/services/mic_inject/mod.rs` | 動作確認用のテストチャイム音をマイク割り込みへ流し込む |
| `pub fn` | `pub fn clear_mic_inject_audio()` | `src-tauri/src/services/mic_inject/mod.rs` | マイク割り込みで再生中の放送音声キューを停止・クリアする |
| `pub fn` | `pub fn is_recommended(&self) -> bool` | `src-tauri/src/services/mic_inject/pipewire_parse.rs` | VRChat または Wine / Proton 系の推奨ターゲットかどうかを返す |
| `pub fn` | `pub fn stable_target_id(&self) -> String` | `src-tauri/src/services/mic_inject/pipewire_parse.rs` | 永続化用の安定ターゲット ID を返す（node_name → display_name → 数値 ID の順でフォールバック） |
| `pub fn` | `pub fn classify_vrchat_priority( node_name: &str, app_name: &str, process_binary: &str, media_name: &str,` | `src-tauri/src/services/mic_inject/pipewire_parse.rs` | 文字列が VRChat / Proton / Wine 系マイク入力ノードかを判定し優先度を返す |
| `pub fn` | `pub fn parse_input_nodes(pw_dump_json: &str) -> Result<Vec<PwInputNode>, String>` | `src-tauri/src/services/mic_inject/pipewire_parse.rs` | pw-dump の JSON 出力から、マイク入力を受け取っている Stream/Input/Audio ノード一覧を抽出する |
| `pub fn` | `pub fn find_broadcast_output_ports( pw_dump_json: &str, target_node_name: &str, expected_pid: Option<u32>, ) -> Result<Vec<PwPortInfo>, String>` | `src-tauri/src/services/mic_inject/pipewire_parse.rs` | pw-dump の JSON 出力から、自アプリ放送出力ノードの out ポート一覧を取得する |
| `pub fn` | `pub fn compute_link_pairs( out_ports: &[PwPortInfo], in_ports: &[PwPortInfo], ) -> (Vec<(u64, u64)>, bool)` | `src-tauri/src/services/mic_inject/pipewire_parse.rs` | 出力ポート群と入力ポート群から pw-link で結線する (out_port_id, in_port_id) ペアと、 |
| `pub fn` | `pub fn is_active() -> bool` | `src-tauri/src/services/mic_inject/windows.rs` | 現在稼働中かどうかを返す |
| `pub fn` | `pub fn replace_pcm_queue(samples: &[i16])` | `src-tauri/src/services/mic_inject/windows.rs` | 48kHz ステレオ PCM (i16) を出力デバイス形式へ変換し放送キューへ差し替え投入する |
| `pub fn` | `pub fn clear_pcm_queue()` | `src-tauri/src/services/mic_inject/windows.rs` | 放送 PCM キューを空にする |
| `pub fn` | `pub fn list_targets() -> Vec<MicInjectDeviceOption>` | `src-tauri/src/services/mic_inject/windows.rs` | Windows の物理マイク入力デバイス一覧を取得する（CABLE Output 自身はハウリング防止のため除外） |
| `pub fn` | `pub fn get_status() -> MicInjectStatus` | `src-tauri/src/services/mic_inject/windows.rs` | 現在のステータスを取得する |
| `pub fn` | `pub fn start(config: MicInjectStartConfig) -> Result<MicInjectStatus, String>` | `src-tauri/src/services/mic_inject/windows.rs` | VB-Cable (CABLE Input) 向けリアルタイムミキサーを開始する |
| `pub fn` | `pub fn stop() -> MicInjectStatus` | `src-tauri/src/services/mic_inject/windows.rs` | 実行中の Windows ミキサーセッションを停止する |
| `pub fn` | `pub fn start_listener(app: AppHandle, port: Option<u16>) -> Result<(), String>` | `src-tauri/src/services/osc_pose.rs` | ループバック（127.0.0.1:<port>）限定の OSC 受信リスナーを開始する |
| `pub fn` | `pub fn stop_internal()` | `src-tauri/src/services/osc_pose.rs` | 稼働中の OSC 受信リスナーを安全に停止し、スレッドとソケットを解放する |
| `pub fn` | `pub fn resolve_ffmpeg_path() -> Option<PathBuf>` | `src-tauri/src/services/stream.rs` | 同梱バイナリ優先でFFmpeg実行パスを解決する（未同梱時はシステムPATHを参照） |
| `pub fn` | `pub fn start_stream_internal(rtmp_url: String) -> Result<StreamStatus, String>` | `src-tauri/src/services/stream.rs` | RTMP直接配信を開始する |
| `pub fn` | `pub fn stop_stream_internal() -> StreamStatus` | `src-tauri/src/services/stream.rs` | 実行中のRTMP配信を停止する |
| `pub fn` | `pub fn get_stream_status_internal() -> StreamStatus` | `src-tauri/src/services/stream.rs` | 現在のRTMP配信ステータスを取得する |
| `pub fn` | `pub fn parse_allowed_update_url(endpoint: &str) -> Result<Url, String>` | `src-tauri/src/services/updater.rs` | 指定エンドポイント URL をパースし、公式リポジトリの latest.json であることを厳格検証する |
| `pub fn` | `pub async fn check_update_with_endpoint( app: AppHandle, endpoint: String, ) -> Result<UpdateCheckInfo, String>` | `src-tauri/src/services/updater.rs` | 指定したエンドポイントで最新アップデートの有無を確認する |
| `pub fn` | `pub async fn install_update_with_endpoint( app: AppHandle, endpoint: String, ) -> Result<UpdateInstallResult, String>` | `src-tauri/src/services/updater.rs` | 指定したエンドポイントのアップデートをダウンロード・インストールし進捗イベントを送出する |
| `pub fn` | `pub fn driver_identity() -> AppIdentity` | `src-tauri/src/services/vr_overlay_panel.rs` | Machirun Driver 固有のアプリ識別情報（同一手の他アプリとの競合タブ表示にも使用） |
| `pub fn` | `pub fn build_driver_panel(panel: &DriverVrPanelState) -> PanelSpec` | `src-tauri/src/services/vr_overlay_panel.rs` | 車載器の同期状態から toolkit-vr 用の手首パネル定義を構築する |
| `pub fn` | `pub fn build_panel_for(panel: &DriverVrPanelState, placement: PanelPlacement) -> PanelSpec` | `src-tauri/src/services/vr_overlay_panel.rs` | 置き方に応じた VR パネル定義を構築する（視界固定時は情報欄向けの内容にする） |
| `pub fn` | `pub fn build_head_locked_panel(panel: &DriverVrPanelState) -> PanelSpec` | `src-tauri/src/services/vr_overlay_panel.rs` | 視界固定表示向けのパネル定義を構築する |
| `pub fn` | `pub fn parse_clock_minutes(raw: &str) -> Option<i32>` | `src-tauri/src/services/vr_overlay_panel.rs` | ダイヤの時刻文字列（H:MM / HH:MM / HH:MM:SS / HMM / HHMM / HHMMSS）を |
| `pub fn` | `pub fn format_clock_minutes(minutes: i32) -> String` | `src-tauri/src/services/vr_overlay_panel.rs` | 0 時からの分数を HH:MM 形式へ整形する |
| `pub fn` | `pub fn to_toolkit_config(&self) -> Result<OverlayConfig, String>` | `src-tauri/src/services/vr_overlay.rs` | toolkit-vr の OverlayConfig へ変換する |
| `pub fn` | `pub fn stop_internal()` | `src-tauri/src/services/vr_overlay.rs` | アプリ終了時・アップデート適用前に VR オーバーレイと SteamVR 監視スレッドを確実に停止する |
| `pub fn` | `pub fn start_vr_overlay( app: AppHandle, config: VrOverlayConfigPayload, ) -> Result<OverlayRuntimeStatus, String>` | `src-tauri/src/services/vr_overlay.rs` | SteamVR / OpenVR 腕時計型オーバーレイを開始する |
| `pub fn` | `pub fn stop_vr_overlay(app: AppHandle) -> Result<OverlayRuntimeStatus, String>` | `src-tauri/src/services/vr_overlay.rs` | 稼働中または待機中の VR オーバーレイを停止する |
| `pub fn` | `pub fn update_vr_overlay_config( config: VrOverlayConfigPayload, ) -> Result<OverlayRuntimeStatus, String>` | `src-tauri/src/services/vr_overlay.rs` | VR オーバーレイの動作設定を更新する（稼働中は即時反映） |
| `pub fn` | `pub fn sync_vr_overlay_panel(panel: DriverVrPanelState) -> Result<(), String>` | `src-tauri/src/services/vr_overlay.rs` | 車載器の最新状態を VR パネルへ同期する |
| `pub fn` | `pub fn get_vr_overlay_status() -> Result<OverlayRuntimeStatus, String>` | `src-tauri/src/services/vr_overlay.rs` | 現在の VR オーバーレイ稼働状態を取得する |
| `pub fn` | `pub fn render_vr_overlay_preview(config: Option<VrOverlayConfigPayload>) -> Result<String, String>` | `src-tauri/src/services/vr_overlay.rs` | 手首パネルの現在表示を PNG Data URL としてレンダリングして返す |
| `pub fn` | `pub fn switch_vr_overlay_peer(target_app_id: String) -> Result<(), String>` | `src-tauri/src/services/vr_overlay.rs` | 同一手に競合する他アプリとのアクティブタブを切り替える |

## 5. 品質メトリクス

### 800 行超ファイル警告

- `src/states/driverState.svelte.ts`: **1091** 行
- `src/states/editorState.svelte.ts`: **874** 行

### doc 未記載の公開要素

- `src/core/platform.ts` — `function readStorageString`
- `src/core/platform.ts` — `function readStorageString`
- `src/core/siteReleases.ts` — `function parseSemverTag`

<!-- manual:start -->

## 6. 戦区固有データフロー（`.mchrn` v2 → LCD → Raw IPC → RTMP / VR）

```mermaid
flowchart LR
  Mchrn[".mchrn v2 アーカイブ\n(preset.json + AVIF + Opus)"] --> Archive["src/core/archive.ts\n(+ archiveValidation.ts)"]
  Archive --> State["src/states/driverState.svelte.ts\n/ editorState.svelte.ts"]
  State --> Preset["src/core/preset.ts\n(actions / groups / migration / cleanup)"]
  Preset --> LcdRender["src/core/lcdRenderer.ts\n(1280×720 OffscreenCanvas)"]
  LcdRender -->|"3,686,400 bytes RGBA\nRaw IPC (push_lcd_frame)"| RustLcd["src-tauri/src/services/lcd_sync.rs"]
  Archive -->|"Opus 差分同期\nRaw IPC (register_audio_blobs)"| RustLcd
  State -->|"dispatch_broadcast_audio"| RustLcd
  RustLcd --> Stream["src-tauri/src/services/stream.rs\n(FFmpeg → RTMP)"]
  RustLcd --> Mic["src-tauri/src/services/mic_inject/\n(Windows VB-Cable / Linux PipeWire)"]
  State -->|"DriverVrPanelState"| Vr["src-tauri/src/services/vr_overlay.rs\n(toolkit-vr → OpenVR)"]
```

## 7. Tauri IPC コマンド一覧（`commands/` → `services/`）

| カテゴリ   | コマンド                                                                                                                                                                         | 委譲先                                           | 役割                                       |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------- | :----------------------------------------- |
| アプリ     | `set_global_keys_enabled`                                                                                                                                                        | `services/global_keys.rs`                        | グローバルキー監視の ON/OFF 切替           |
| ファイル   | `open_mchrn_files_dialog` / `read_mchrn_files_by_paths` / `save_mchrn_file` / `set_unsaved_changes` / `confirm_unsaved_dialog`                                                   | `services/mchrn_file.rs` / `services/unsaved.rs` | `.mchrn` 入出力・未保存確認                |
| LCD / 音声 | `push_lcd_frame` / `register_audio_blobs` / `dispatch_broadcast_audio` / `clear_broadcast_audio`                                                                                 | `services/lcd_sync.rs`                           | Raw IPC による RGBA フレームおよび音声供給 |
| 配信       | `start_stream` / `stop_stream` / `get_stream_status`                                                                                                                             | `services/stream.rs`                             | FFmpeg 直接 RTMP 配信制御                  |
| マイク放送 | `get_mic_inject_status` / `list_mic_inject_targets` / `start_mic_inject` / `stop_mic_inject` / `set_mic_inject_volumes` / `play_mic_inject_test_tone`                            | `services/mic_inject/`                           | 補助モードのマイク割り込み放送制御         |
| VR         | `start_vr_overlay` / `stop_vr_overlay` / `update_vr_overlay_config` / `sync_vr_overlay_panel` / `get_vr_overlay_status` / `render_vr_overlay_preview` / `switch_vr_overlay_peer` | `services/vr_overlay.rs`                         | SteamVR / OpenVR 手首・視界固定パネル制御  |
| 計測       | `start_osc_pose_listener` / `stop_osc_pose_listener`                                                                                                                             | `services/osc_pose.rs`                           | オプトイン時ループバック限定 OSC 座標受信  |
| 更新       | `check_update_with_endpoint` / `install_update_with_endpoint`                                                                                                                    | `services/updater.rs`                            | 署名付き自動更新の確認・適用               |

## 8. 環境判定・ライセンス境界不変条件

- **環境判定隔離**: `IS_TAURI` および安全な `localStorage` 永続化ヘルパーは `src/core/platform.ts` に集約し、機能モジュール間の逆流・越境インポートを防止する。
- **Proxy 境界防御**: Svelte 5 `$state` Proxy を `structuredClone()` や Tauri IPC 境界へ渡す前に必ず `$state.snapshot()` または `clonePlainObject()` でプレーン値へ変換する。
- **Public (`GPL-3.0-only`) 境界**: 本リポジトリは外部 Private リポジトリへ一切依存せず単体ビルド完結を維持する。

<!-- manual:end -->
