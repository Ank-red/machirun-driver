# `.mchrn` v2.0 アーカイブ形式仕様書

本仕様書は、Machirun Driver で使用する路線プリセットパッケージ `.mchrn` の v2.0 正式仕様を定義します。  
旧 v1 形式の `.mchrn` ファイルは、読み込み時にメモリ上で非破壊かつ自動的に v2.0 構造へマイグレーションされます。

---

## 1. コンテナ形式・セキュリティ制約

`.mchrn` は標準 ZIP（Deflate / Store）アーカイブです。展開時の安全性を確保するため、以下の制約を適用します。

| 項目                         | 上限・規約                                                              |
| :--------------------------- | :---------------------------------------------------------------------- |
| 単一エントリの展開後サイズ   | 最大 64 MiB                                                             |
| アーカイブ全体の展開後サイズ | 最大 512 MiB                                                            |
| エントリ総数                 | 最大 2,000 件                                                           |
| パス検証                     | 相対パスのみ許可（先頭 `/`・`\`・ドライブ文字・`..`・制御文字を拒否）   |
| アセットファイル名           | 単一ファイル名のみ許可（ディレクトリ区切り・`:`・`..`・制御文字を拒否） |

### 1.1 ディレクトリ構成

| アーカイブ内パス | 圧縮推奨レベル | 形式               | 内容                                                     |
| :--------------- | :------------- | :----------------- | :------------------------------------------------------- |
| `preset.json`    | 9 (Deflate)    | UTF-8 JSON         | 路線定義本体（`schemaVersion: 2`）                       |
| `timetable.csv`  | 9 (Deflate)    | UTF-8 CSV (任意)   | 旧 v1 アーカイブ互換用（v2.0 新規保存時は出力しない）    |
| `image/*.avif`   | 0 (Store)      | AVIF（透過対応）   | LCD 要素の固定画像および停留所連動レイヤースロット用画像 |
| `audio/*.opus`   | 0 (Store)      | Ogg Opus（48 kHz） | 車内案内・開扉／閉扉音・チャイム・割り込み放送音声       |

---

## 2. `preset.json` トップレベル構造（`schemaVersion: 2`）

| フィールド             | 型                                                 | 必須 | 説明                                                                 |
| :--------------------- | :------------------------------------------------- | :--- | :------------------------------------------------------------------- |
| `schemaVersion`        | `2`                                                | 必須 | 固定値 `2`（v2.0 系）                                                |
| `meta`                 | `PresetMeta`                                       | 必須 | プリセット名・路線名・色・事業者・全体クレジット                     |
| `doorOperationEnabled` | `boolean`                                          | 必須 | 開閉サイクル（案内→開扉→閉扉）の有効化フラグ                         |
| `commonAudio`          | `CommonAudioConfig`                                | 必須 | 標準音声（開扉・閉扉・チャイム）と既定 LCD グループ、方向別上書き    |
| `directions`           | `Record<"outbound" \| "inbound", DirectionConfig>` | 必須 | 上下方向別のマスター停留所・始発前ステップ・ルートマップ座標         |
| `servicePatterns`      | `ServicePattern[]`                                 | 必須 | 運行パターン（平日・土休日・臨時等）と自動選択曜日配列（0=日〜6=土） |
| `trips`                | `BusTrip[]`                                        | 必須 | 全方向・全パターンの正規化済み運行便一覧                             |
| `images`               | `Record<string, ImageAsset>`                       | 必須 | ハッシュ ID → AVIF 画像アセット定義                                  |
| `layerSlots`           | `Record<string, LayerSlot>`                        | 必須 | 停留所連動または固定の透過画像レイヤースロット定義                   |
| `audios`               | `Record<string, AudioAsset>`                       | 必須 | ハッシュ ID → Ogg Opus 音声アセット定義                              |
| `audioGroups`          | `Record<string, AudioGroup>`                       | 必須 | 連続再生シーケンス（方向別出し分け対応）                             |
| `audioSlots`           | `Record<string, AudioSlot>`                        | 必須 | 旧互換・補助用音声スロット定義                                       |
| `lcdGroups`            | `Record<string, LcdGroup>`                         | 必須 | 1280×720 仮想キャンバス基準の LCD 表示グループ・スライド定義         |
| `interrupts`           | `InterruptAction[]`                                | 必須 | 降車ボタン等のショートカット割り込みアクション定義                   |

---

## 3. v2.0 拡張フィールド（後方互換オプショナル）

v2.0 で追加された以下フィールドはすべてオプショナルです。未指定の既存 v2 プリセットも完全に互換読み込みでき、不明フィールドを持たない最小構成のまま利用できます。

### 3.1 `PresetMeta`（`preset.meta`）

| フィールド    | 型                                                        | 説明                                                    |
| :------------ | :-------------------------------------------------------- | :------------------------------------------------------ |
| `name`        | `string`                                                  | プリセット名（ファイル名の既定値にも使用）              |
| `routeName`   | `string`                                                  | 表示用路線名（未設定時は空文字）                        |
| `routeColor`  | `string`                                                  | 路線カラー（小文字 `#rrggbb`、既定 `#40804b`）          |
| `customColor` | `string`                                                  | アプリテーマ／アクセントカラー（小文字 `#rrggbb`）      |
| `credits`     | `{ label: string; role?: string; url?: string }[]` (任意) | プリセット全体のクレジット表記一覧（URL は `http(s):`） |
| `agencyName`  | `string` (任意)                                           | 運行事業者名（OptDia `agencies[0].agency_name` 等）     |
| `agencyUrl`   | `string` (任意)                                           | 運行事業者公式サイト URL                                |

### 3.2 `MasterStop`（`directions[dir].stops[]`）

| フィールド        | 型                                                                        | 説明                                                                        |
| :---------------- | :------------------------------------------------------------------------ | :-------------------------------------------------------------------------- |
| `id`              | `string`                                                                  | 停留所一意 ID（**同一方向内で重複禁止**）                                   |
| `name`            | `string`                                                                  | 停留所表示名                                                                |
| `reading`         | `string` (任意)                                                           | ひらがな読み仮名（OptDia `station_name_kana` から自動取込・エディタ編集可） |
| `location`        | `{ x: number; y?: number; z: number; lon?: number; lat?: number }` (任意) | 3D ワールド座標（m）および任意で地理座標（度、CRS84）                       |
| `stationNumber`   | `string` (任意)                                                           | 停留所ナンバリング・駅番号（OptDia `station_number` 等）                    |
| `announceAudioId` | `string` (任意)                                                           | 基本の次停留所案内音声 ID / `"group:<番号>"` / `"__NONE__"`                 |
| `override`        | `StopBehaviorOverride` (任意)                                             | フェーズ別上書きおよび直後追加ステップ定義                                  |

### 3.3 `DirectionRouteMap`（`directions[dir].routeMap`）

| フィールド     | 型                                                                   | 説明                                                   |
| :------------- | :------------------------------------------------------------------- | :----------------------------------------------------- |
| `polyline`     | `(readonly [number, number] \| readonly [number, number, number])[]` | ルート中心線のワールド座標列（`[x, z]` / `[x, y, z]`） |
| `roadNodeRefs` | `string[]` (任意)                                                    | 道路ネットワーク上の参照ノード ID 列                   |
| `clockwise`    | `boolean` (任意)                                                     | 環状路線における時計回りフラグ（非環状時は省略）       |

### 3.4 `AssetCredit`（`images[id].credit` / `audios[id].credit`）

| フィールド    | 型                       | 説明                                                        |
| :------------ | :----------------------- | :---------------------------------------------------------- |
| `engine`      | `"voicevox" \| "custom"` | 生成エンジン種別                                            |
| `speakerName` | `string` (任意)          | 話者・キャラクター名（例: `"ずんだもん"`）                  |
| `label`       | `string`                 | 表示すべき帰属クレジット文言（例: `"VOICEVOX:ずんだもん"`） |

---

## 4. ダイヤ取り込みとデータ不変条件

新規ダイヤ取り込みは **OptDia（`.optd`、スキーマ `2026.11.001`）** と **OuDiaSecond（`.oud2`、UTF-8 BOM あり／なし）** の 2 形式に統一されています。旧 OuDia（`.oud`）および `.csv` の新規取り込みは非対応です（旧 v1 `.mchrn` 移行時の内部変換のみ維持）。

プリセット反映後のダイヤデータは、以下の不変条件を満たします。

1. `directions.inbound.stops` は上り進行順（路線定義の逆順）で格納される。
2. `StopSchedule.masterIndex` は必ず当該便の `direction` に属する `directions[direction].stops` 配列内の 0 始まりインデックスである。
3. `StopSchedule.arrival` および `StopSchedule.departure` は厳格に `"HH:MM"` 形式または `null`（空文字・生文字列・不正値は禁止）。
4. `BusTrip.id` は全運行パターン・全方向を通じて一意である。
5. `MasterStop.id` は各方向配列内で一意である（循環・ラケット路線で同名停留所が複数出現する場合も、既存設定をキュー先頭から 1 回ずつ消費し、2 件目以降には新規 ID を採番する）。

---

## 5. VOICEVOX 音声合成連携および LCD クレジット変数仕様

ローカル環境（`127.0.0.1`、既定ポート `50021`）で起動中の VOICEVOX Engine を利用し、各停留所の `reading`（ひらがな読み仮名）および `name`、あるいは自由入力テキストから放送音声（48 kHz Ogg Opus）を生成・差し替えできます。

### 5.1 運用規約

1. **クレジット自動付与と手動編集**: VOICEVOX で生成された各 `AudioAsset` には、`credit: { engine: "voicevox", speakerName: "<話者名>", label: "VOICEVOX:<話者名>" }`（キャラクター名単位）を自動記録し、`meta.credits` の自動同期枠（`role: "voice-auto"`）へ重複なく集約します。手動登録した音声アセットおよび `meta.credits` にも任意のクレジット表記を設定・編集できます。
2. **読み仮名優先**: 停留所アナウンス生成時は `MasterStop.reading` が設定されていればそれを優先使用し、未設定時のみ `MasterStop.name` へフォールバックします。
3. **非破壊上書き保護**: 手動録音・カスタム音声や手動音声を含む連続再生グループは既定で保護され、上書きモードは「手動ファイルを保護（未設定・VOICEVOX のみ更新）」「未設定のみ」「すべて上書き」から選択できます。
4. **広告放送としてのクレジット音声連結**: クレジット広告放送音声（`広告放送_クレジット_VOICEVOX_<話者名>.opus`）を自動生成・再利用し、指定停留所（終点／最初の案内／両端／全停留所／生成のみ）で連続再生グループ `案内＋広告_<停留所名>` として連結できます。また各連続再生グループへ手動で追加することも可能です。
5. **オフライン完結性**: 生成済み Opus バイナリは通常アセットと同様に `.mchrn` 内 `audio/*.opus` へ格納されるため、再生・配信時に VOICEVOX Engine の稼働は不要です。

### 5.2 LCD クレジット専用動的変数

- `{credit}`: 使用中（未参照時は登録済み）アセットの `credit.label` および `preset.meta.credits` の `label` を重複排除して `" / "` で連結した文字列（0 件時は空文字）。初期 LCD 要素に `hideWhenEmptyVar: "{credit}"` 付きで標準配置されています。
- `{audio_credit}`: 現在再生中（またはプレビュー選択中ステップ）の音声ファイル群に紐づく `AudioAsset.credit.label` を重複排除して `" / "` で連結した文字列（該当なし時は空文字）。
