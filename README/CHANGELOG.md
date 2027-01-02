# 更新履歴

## [2.5.0-pre.3] - 2027-01-02

### ✨ 追加

- 読み込んだプリセットをゴミ箱へ移動して削除する機能を追加 ([`939f2c6`](https://github.com/Ank-red/machirun-driver/commit/939f2c6))

### 🛠️ 変更・改善

- 画面切替と設定の導線をナビゲーションバーへ集約しタイトルバーを整理 ([`6acc54a`](https://github.com/Ank-red/machirun-driver/commit/6acc54a))
- プリセット切替メニューに路線色とファイル名を表示しタイトルバーの状態表示を改善 ([`0d939e2`](https://github.com/Ank-red/machirun-driver/commit/0d939e2))
- タイトルバーを整理して車載器とエディタ右上に路線切替メニューと開閉ナビを配置 ([`5eb32fb`](https://github.com/Ank-red/machirun-driver/commit/5eb32fb))
- チャイムと放送音声を連続再生するときの間隔を短縮 ([`dbea6ae`](https://github.com/Ank-red/machirun-driver/commit/dbea6ae))

### 🐛 修正

- 道路網から離れた場所で次停留所の案内距離が先の区間へずれる不具合を修正 ([`84ba8ee`](https://github.com/Ank-red/machirun-driver/commit/84ba8ee))
- 現在地追従時にミニマップと車載器ナビの案内ルートが表示されない不具合を修正 ([`7a3cf1e`](https://github.com/Ank-red/machirun-driver/commit/7a3cf1e))

## [2.4.1] - 2027-01-02

### 🛠️ 変更・改善

- 移動ログの保持上限を6万件へ拡大し送信間隔を5分ごとに最適化 ([`d5ddf0a`](https://github.com/Ank-red/machirun-driver/commit/d5ddf0a))

### 🐛 修正

- エディタの放送ステップ操作と線分の整列変形および個別表示の残存を修正 ([`c46f7b7`](https://github.com/Ank-red/machirun-driver/commit/c46f7b7))
- ライトテーマの確認画面の白飛びと別画面表示中のキー操作競合を修正 ([`4d6f24f`](https://github.com/Ank-red/machirun-driver/commit/4d6f24f))

## [2.4.0] - 2027-01-01

### ✨ 追加

- 移動ログ送信に車両らしさ指標とカメラの向きを追加し地図の道路推論精度を向上 ([`5bb19cb`](https://github.com/Ank-red/machirun-driver/commit/5bb19cb))

## [2.3.0] - 2026-12-31

### 🛠️ 変更・改善

- 匿名移動ログの記録をカーブや段差・移動手段の切替に合わせて高密度化し、記録精度と自動分割送信を強化 ([`9a5d104`](https://github.com/Ank-red/machirun-driver/commit/9a5d104))

## [2.2.1] - 2026-12-31

### ✨ 追加

- 配信モードの放送音声音量を配信中でもリアルタイムに調整できる機能を追加 ([`6eea391`](https://github.com/Ank-red/machirun-driver/commit/6eea391))

## [2.2.0] - 2026-12-31

### 🐛 修正

- 車載器画面が上方向に潰れず画面全体の高さを活用して表示されるよう修正 ([`fa0eef4`](https://github.com/Ank-red/machirun-driver/commit/fa0eef4))

## [2.2.0-pre.1] - 2026-12-31

### 🛠️ 変更・改善

- アプリ全体の画面デザインを刷新し狭い画面でもドロワー切替で編集しやすく改善 ([`b35393f`](https://github.com/Ank-red/machirun-driver/commit/b35393f))

### 🐛 修正

- 空きポート自動割当モードでVRChatから現在位置を受信できない不具合を修正し依存パッケージを更新 ([`64a908d`](https://github.com/Ank-red/machirun-driver/commit/64a908d))
- 不正ファイル読込や数値空欄化・運行中の設定変更・片方向ダイヤ取込時の動作安定性を強化 ([`001e84c`](https://github.com/Ank-red/machirun-driver/commit/001e84c))
- ファイル保存の破損防止とダイアログ表示中のキー誤反応および配信・マイク・VR操作時の画面フリーズを修正 ([`a2ca066`](https://github.com/Ank-red/machirun-driver/commit/a2ca066))

## [2.1.1] - 2026-12-30

### ✨ 追加

- 他のプリセットファイルから車内画面のデザインのみを取り込む機能を追加 ([`987003c`](https://github.com/Ank-red/machirun-driver/commit/987003c))
- 車内画面の新標準レイアウトと運賃表の自動生成・停留所別ステージ移行設定を追加 ([`6d74ef8`](https://github.com/Ank-red/machirun-driver/commit/6d74ef8))

### 🛠️ 変更・改善

- 上りまたは下りのみ登録された路線では反対方向の操作欄を非表示にするよう改善 ([`77c841d`](https://github.com/Ank-red/machirun-driver/commit/77c841d))

## [2.1.0] - 2026-12-30

### 🐛 修正

- 保存のショートカットキーが文字入力中を含めどの画面でも動作するよう修正 ([`0bb18e6`](https://github.com/Ank-red/machirun-driver/commit/0bb18e6))
- 画面表示設定の安全性を強化しミニマップ寸法と上部バーの重複操作を統合 ([`0cefd36`](https://github.com/Ank-red/machirun-driver/commit/0cefd36))

## [2.1.0-pre.3] - 2026-12-28

### 🛠️ 変更・改善

- 座標受信の空きポート自動割当と複数アプリ同時起動時の走行データ重複送信防止に対応 ([`684f79f`](https://github.com/Ank-red/machirun-driver/commit/684f79f))

## [2.1.0-pre.2] - 2026-12-28

### ✨ 追加

- 公開アクセント辞書と放送語彙規則を用いたVOICEVOX音声の自然な抑揚補正を追加 ([`85cc441`](https://github.com/Ank-red/machirun-driver/commit/85cc441))
- 車内画面エディタに端マージン基準の整列・要素スナップ・計算式での位置指定を追加 ([`4bea8b2`](https://github.com/Ank-red/machirun-driver/commit/4bea8b2))
- 表計算ファイル（Excel・ODS形式）からのダイヤ読み込みに対応 ([`ff41a57`](https://github.com/Ank-red/machirun-driver/commit/ff41a57))

### 🛠️ 変更・改善

- 配信中の放送音声出力限定と視聴URL自動コピーに対応しキー設定を設定画面へ移動 ([`41b17ba`](https://github.com/Ank-red/machirun-driver/commit/41b17ba))

## [2.1.0-pre.1] - 2026-12-28

### ✨ 追加

- VOICEVOXによる車内放送の自動生成と手動セリフ合成およびクレジット広告連結・LCDクレジット表示を追加 ([`6df4eb1`](https://github.com/Ank-red/machirun-driver/commit/6df4eb1))

## [2.0.7-pre.1] - 2026-12-26

### 🐛 修正

- CI で ank-check 実行前に FFmpeg サイドカーを取得するよう順序修正 ([`8177783`](https://github.com/Ank-red/machirun-driver/commit/8177783))
- 自動更新時のバージョン照合と適用失敗時の再開案内を追加 ([`ad4d631`](https://github.com/Ank-red/machirun-driver/commit/ad4d631))

## [2.0.6] - 2026-12-24

### 🐛 修正

- 徒歩走行時の車両誤判定やテレポート後の方位乱れを解消 ([`8b92b96`](https://github.com/Ank-red/machirun-driver/commit/8b92b96))

## [2.0.6-pre.5] - 2026-12-24

### 🐛 修正

- 高頻度の位置入力時の速度更新と混在バンドル中継時の不要データ除去を修正 ([`250ad08`](https://github.com/Ank-red/machirun-driver/commit/250ad08))

## [2.0.6-pre.4] - 2026-12-24

### 🐛 修正

- 通信共有の認証強化と暗号送信の保護および画面・状態の分割整理 ([`8414337`](https://github.com/Ank-red/machirun-driver/commit/8414337))

## [2.0.6-pre.3] - 2026-12-24

### ✨ 追加

- OSC 6DoF 姿勢（pitch/roll）中継と移動モード推定（vehicle/foot）を統合 ([`f7b32e4`](https://github.com/Ank-red/machirun-driver/commit/f7b32e4))

### 🐛 修正

- ドロップダウン選択項目の背景色を現行テーマ色に統一 ([`6cdd1c0`](https://github.com/Ank-red/machirun-driver/commit/6cdd1c0))
- パネルの既定色と仕様書の色例を新しいブランド色へ統一 ([`d083822`](https://github.com/Ank-red/machirun-driver/commit/d083822))
- ルートプレビュー地図の回転と反転の反映漏れを修正 ([`48a7eaa`](https://github.com/Ank-red/machirun-driver/commit/48a7eaa))

## [2.0.6-pre.2] - 2026-12-23

### 🛠️ 変更・改善

- ロゴとアプリの既定テーマカラーを新しい配色に刷新 ([`f0b2f4e`](https://github.com/Ank-red/machirun-driver/commit/f0b2f4e))
- 表示メニュー内の重複していたソフトウェア情報項目を整理 ([`5e67fa8`](https://github.com/Ank-red/machirun-driver/commit/5e67fa8))

### 🐛 修正

- 画面の縦スクロールが効かなくなる不具合を修正 ([`0510dd2`](https://github.com/Ank-red/machirun-driver/commit/0510dd2))

## [2.0.6-pre.1] - 2026-12-23

### 🛠️ 変更・改善

- キーボードで設定画面の開閉やパネル閉じを行えるようにし、操作時の枠表示や数値の揃え方を統一 ([`e12a4ee`](https://github.com/Ank-red/machirun-driver/commit/e12a4ee))

### 🐛 修正

- 長すぎる音声データの読み込みでメモリを使い切らないよう上限を設定 ([`3783ec7`](https://github.com/Ank-red/machirun-driver/commit/3783ec7))

## [2.0.5] - 2026-12-23

### 🐛 修正

- 音声データの変換時の一時ファイル作成を廃止し、他の処理からの干渉や置き残しを防止 ([`ab23209`](https://github.com/Ank-red/machirun-driver/commit/ab23209))

## [2.0.4] - 2026-12-23

### 🛠️ 変更・改善

- 設定とソフトウェア情報を共通画面に統合し、タイトルバー外スクロール・扉単一ボタン・前停留所復帰・路線案内に対応 ([`8582ce9`](https://github.com/Ank-red/machirun-driver/commit/8582ce9))

## [2.0.3] - 2026-12-23

### 🐛 修正

- プリセットファイルの読み書き時の形式・容量・リンク確認を厳格化し、未許可先への上書きを防止 ([`97747de`](https://github.com/Ank-red/machirun-driver/commit/97747de))
- 外部ツールの起動先確認を厳格化し、意図しない実行ファイルの起動を防止 ([`469cb27`](https://github.com/Ank-red/machirun-driver/commit/469cb27))

## [2.0.2] - 2026-12-23

### ✨ 追加

- 連携ポートの設定保存とアプリ間共有受信・競合通知に対応 ([`ceaabbe`](https://github.com/Ank-red/machirun-driver/commit/ceaabbe))
- ヘッダーと情報画面のロゴを公式画像に差し替え ([`408440b`](https://github.com/Ank-red/machirun-driver/commit/408440b))

### 🗑️ 削除

- 旧ダウンロードサイトと不要な起動時の整理処理を削除 ([`c6624a0`](https://github.com/Ank-red/machirun-driver/commit/c6624a0))

## [2.0.1] - 2026-12-23

### 🐛 修正

- VRオーバーレイが数分で描画停止する問題と複数アプリ併用時のミニマップ更新停止を修正 ([`769e2ad`](https://github.com/Ank-red/machirun-driver/commit/769e2ad))

## [2.0.0] - 2026-12-22

### 🛠️ 変更・改善

- 情報画面の著作権表示に使用フォントと共通基盤を追加 ([`a4bf080`](https://github.com/Ank-red/machirun-driver/commit/a4bf080))

### 🐛 修正

- 設定画面を閉じている間のプレビュー更新と、静止中・非表示中のミニマップ再描画を停止して動作負荷を軽減 ([`8f7302a`](https://github.com/Ank-red/machirun-driver/commit/8f7302a))
- 画面幅が狭い環境での文字や選択欄のはみ出しを解消し、表示表記を更新 ([`afca62d`](https://github.com/Ank-red/machirun-driver/commit/afca62d))
- ダイヤ再取込時の座標保護や音声解放・案内の不具合を修正 ([`c6cabb6`](https://github.com/Ank-red/machirun-driver/commit/c6cabb6))

## [2.0.0-pre.9] - 2026-12-22

### ✨ 追加

- 設定画面から未送信の走行データを手動送信でき、終了時の送信試行と受信失敗の案内を追加 ([`3cb8e97`](https://github.com/Ank-red/machirun-driver/commit/3cb8e97))

### 🐛 修正

- 複数の位置情報が同時に届いたときに最新の値を使い、形式の揺れにも対応 ([`33b636e`](https://github.com/Ank-red/machirun-driver/commit/33b636e))

## [2.0.0-pre.8] - 2026-12-22

### ✨ 追加

- 手首および視界固定パネルへ自動ズーム地図と表示切替を追加 ([`5b9ff21`](https://github.com/Ank-red/machirun-driver/commit/5b9ff21))
- 停留所を順に巡回して次の右左折と残距離を案内する機能を追加 ([`5635193`](https://github.com/Ank-red/machirun-driver/commit/5635193))

### 🛠️ 変更・改善

- 走行ログの外部送信を止めても現在地追跡を続けられるように分離 ([`f45e59b`](https://github.com/Ank-red/machirun-driver/commit/f45e59b))

## [2.0.0-pre.7] - 2026-12-21

### ✨ 追加

- 走行座標の匿名クラウド送信連携を追加 ([`c2799e5`](https://github.com/Ank-red/machirun-driver/commit/c2799e5))

### 🛠️ 変更・改善

- 文字やアイコンを外部から読み込まずアプリ本体と配布ページに同梱して表示するよう変更 ([`186380d`](https://github.com/Ank-red/machirun-driver/commit/186380d))

### 🐛 修正

- 環状線や分割区間を含むOptDiaダイヤの読込精度と方向自動選択を改善 ([`7e42113`](https://github.com/Ank-red/machirun-driver/commit/7e42113))

## [2.0.0-pre.5] - 2026-12-21

### ✨ 追加

- 停留所の読み仮名編集、ルートマップ確認、次案内連携、任意の匿名走行記録機能を追加 ([`0f0b3ed`](https://github.com/Ank-red/machirun-driver/commit/0f0b3ed))
- 路線データに読み仮名や座標・クレジット用の枠を追加し、形式仕様書を整備 ([`942b55c`](https://github.com/Ank-red/machirun-driver/commit/942b55c))

### 🛠️ 変更・改善

- 自動更新で新共通署名鍵と旧署名鍵の双方を検証できるよう対応 ([`0c19ee2`](https://github.com/Ank-red/machirun-driver/commit/0c19ee2))
- ブラウザ版ではソフトウェア更新の案内欄を表示しないよう整理 ([`a7c8c85`](https://github.com/Ank-red/machirun-driver/commit/a7c8c85))
- ダイヤ読み込みを2形式へ整理し、停留所の時刻・行き先・読み仮名の取り込みを改善 ([`41899bf`](https://github.com/Ank-red/machirun-driver/commit/41899bf))

### 🐛 修正

- 配信用エンコーダを定期安定版から自動取得するよう修正 ([`95df9f0`](https://github.com/Ank-red/machirun-driver/commit/95df9f0))
- 情報画面の変更履歴表示で重複コミットにより描画エラーが起きる不具合を修正 ([`d8fbac7`](https://github.com/Ank-red/machirun-driver/commit/d8fbac7))

## [2.0.0-pre.4] - 2026-12-17

### ✨ 追加

- OptDia形式のダイヤファイル読み込みと複数路線の選択取込に対応 ([`0f7367a`](https://github.com/Ank-red/machirun-driver/commit/0f7367a))

### 🛠️ 変更・改善

- CI/リリース/公式サイト配備を単一 ci.yml へ統合し release スクリプトを 1 行化 ([`c71b91c`](https://github.com/Ank-red/machirun-driver/commit/c71b91c))

## [2.0.0-pre.2] - 2026-12-17

### 🐛 修正

- 始発前の放送が上り便で認識されない問題を修正 ([`c09b01d`](https://github.com/Ank-red/machirun-driver/commit/c09b01d))

## [2.0.0-pre.1] - 2026-12-16

### ✨ 追加

- 連続再生グループ内の個別音声や共通音・割り込みを上下方向ごとに出し分けられる機能を追加 ([`c396f54`](https://github.com/Ank-red/machirun-driver/commit/c396f54))
- 車載器での上下方向・運行パターン切り替えと終点到着時の次便への継続操作に対応 ([`5c2bef9`](https://github.com/Ank-red/machirun-driver/commit/5c2bef9))
- 上下方向や運行パターンに対応した新しい路線データ形式と複数形式のダイヤ読み込みに対応 ([`eff6c19`](https://github.com/Ank-red/machirun-driver/commit/eff6c19))

### 🛠️ 変更・改善

- 複数の放送音声を連続再生する際に0.5秒の間隔を空けるよう変更 ([`96ea7e7`](https://github.com/Ank-red/machirun-driver/commit/96ea7e7))
- 車載器とVR表示の進行ボタンを開け・閉め・次の構成に刷新し画面全体の表記を簡潔化 ([`273c622`](https://github.com/Ank-red/machirun-driver/commit/273c622))
- 車載器とエディタをウィンドウ幅いっぱいに広げレイヤー一覧の文字と操作を見やすく改善 ([`a43674e`](https://github.com/Ank-red/machirun-driver/commit/a43674e))
- エディタを運行・画面デザイン・音声の3画面構成に刷新し案内ページを更新 ([`db443c9`](https://github.com/Ank-red/machirun-driver/commit/db443c9))
- 車内案内画面に図形や文字を自由に配置できるようにしプレビューと配信映像の表示を統一 ([`36218df`](https://github.com/Ank-red/machirun-driver/commit/36218df))

### 🐛 修正

- マイク割り込み放送が一時的なバッファ通知で停止してしまう問題を修正 ([`a0a93f9`](https://github.com/Ank-red/machirun-driver/commit/a0a93f9))
- 停留所の並び替えや削除を行うと運行便の停車位置や音声参照がずれる問題を修正 ([`57edbea`](https://github.com/Ank-red/machirun-driver/commit/57edbea))
- マイク割り込み放送を開始するとエラーになる問題を修正 ([`85f2fec`](https://github.com/Ank-red/machirun-driver/commit/85f2fec))

## [1.5.0-pre.2] - 2026-12-16

### 🐛 修正

- ファイル読込時の前回フォルダ記憶と設定画面のテーマカラー入力表示を修正 ([`9176c00`](https://github.com/Ank-red/machirun-driver/commit/9176c00))
- メニューからのアップデート確認で未保存キャンセル時やエラー時の案内が正しく表示されない問題を修正 ([`3187c7e`](https://github.com/Ank-red/machirun-driver/commit/3187c7e))
- 再読み込み直後の初回放送音声が鳴らない問題とショートカット再読み込み時の確認漏れを修正 ([`fc3db17`](https://github.com/Ank-red/machirun-driver/commit/fc3db17))
- 修飾キーを併用した他アプリの操作で車載器ショートカットが誤反応する問題を修正 ([`212e143`](https://github.com/Ank-red/machirun-driver/commit/212e143))

## [1.5.0-pre.1] - 2026-12-16

### 🛠️ 変更・改善

- 同じメジャーバージョンの更新を優先し大型アップデートは情報画面から確認して適用する方式に変更 ([`83bca8a`](https://github.com/Ank-red/machirun-driver/commit/83bca8a))
- ウィンドウ上部のタイトルバーを共通デザインへ統一 ([`434e183`](https://github.com/Ank-red/machirun-driver/commit/434e183))

## [1.4.2-pre.1] - 2026-12-14

### 🛠️ 変更・改善

- 上部バーの折り返し右揃えとアイコンボタン化およびモニター音の点灯色を修正 ([`c9aac4f`](https://github.com/Ank-red/machirun-driver/commit/c9aac4f))

## [1.4.1] - 2026-12-14

### 🛠️ 変更・改善

- 設定や情報画面の冗長な説明文と括弧書きを簡潔化 ([`eedbb36`](https://github.com/Ank-red/machirun-driver/commit/eedbb36))
- 車載器を中央前面ダイアログ化し遅延時間表示とShift+→スキップを追加 ([`c2bc499`](https://github.com/Ank-red/machirun-driver/commit/c2bc499))

## [1.4.1-pre.1] - 2026-12-14

### 🛠️ 変更・改善

- 車載器画面の最大化表示と上部ボタンや編集画面の操作性を改善 ([`76255b6`](https://github.com/Ank-red/machirun-driver/commit/76255b6))
- VR表示を初回オフにしSteamVRが強制起動しないよう改善 ([`f3385e5`](https://github.com/Ank-red/machirun-driver/commit/f3385e5))

### 🐛 修正

- 更新確認の判定順とガイド内の画像・リンク表示を修正 ([`770675e`](https://github.com/Ank-red/machirun-driver/commit/770675e))
- マイク割り込み放送の左右反転とマイク切断時の停止検知を修正 ([`12b1a07`](https://github.com/Ank-red/machirun-driver/commit/12b1a07))
- 音声変換の取りこぼしと路線切替直後の放送再生漏れを修正 ([`35ff335`](https://github.com/Ank-red/machirun-driver/commit/35ff335))
- 区間便や通過便で停留所表示と放送がずれる問題を修正 ([`eab2a12`](https://github.com/Ank-red/machirun-driver/commit/eab2a12))

## [1.4.0] - 2026-12-14

### 🐛 修正

- 正式版のリリース時にアプリが配布されない不具合を修正 ([`8f040cc`](https://github.com/Ank-red/machirun-driver/commit/8f040cc))

## [1.4.0-pre.5] - 2026-12-13

### ✨ 追加

- VR の車載器パネルを視界の端に固定して表示できるようにする ([`dfd16dd`](https://github.com/Ank-red/machirun-driver/commit/dfd16dd))

## [1.4.0-pre.4] - 2026-12-13

### 🛠️ 変更・改善

- インストーラーの「デスクトップにショートカットを作成」を最初はオフにする ([`ac72195`](https://github.com/Ank-red/machirun-driver/commit/ac72195))
- 画面上部のマイクボタンでマイク割り込み放送をその場でオン／オフできるようにする ([`ac0411b`](https://github.com/Ank-red/machirun-driver/commit/ac0411b))
- VR オーバーレイを最初からオンにし、オン／オフの選択を次回の起動時にも引き継ぐ ([`8427378`](https://github.com/Ank-red/machirun-driver/commit/8427378))

### 🐛 修正

- プレリリース版へ自動アップデートできない問題を修正 ([`b698f64`](https://github.com/Ank-red/machirun-driver/commit/b698f64))
- VR の手首パネルのちらつき・更新停止と、カーソルの位置が指先からずれる問題を修正 ([`fd6b706`](https://github.com/Ank-red/machirun-driver/commit/fd6b706))

## [1.4.0-pre.3] - 2026-12-13

### 🐛 修正

- VR の手首パネルがちらつく・止まる問題と、カーソルを重ねただけでボタンが押される問題を修正 ([`6cc8908`](https://github.com/Ank-red/machirun-driver/commit/6cc8908))
- 車載器画面の現在時刻が枠の左にはみ出す問題を修正 ([`b268c62`](https://github.com/Ank-red/machirun-driver/commit/b268c62))
- 停留所スキップ時にスキップ先の停留所の音声が流れない問題を修正 ([`83f3d58`](https://github.com/Ank-red/machirun-driver/commit/83f3d58))

## [1.4.0-pre.2] - 2026-12-12

### 🐛 修正

- VR の手首や手の甲に付けたパネルの文字が横倒しになる・手の甲からずれる問題を修正 ([`1c30efd`](https://github.com/Ank-red/machirun-driver/commit/1c30efd))

## [1.4.0-pre.1] - 2026-12-12

### 🛠️ 変更・改善

- Linux のアプリ一覧での表示名を日本語にし、配布ファイル名を英字に統一 ([`b8c80fe`](https://github.com/Ank-red/machirun-driver/commit/b8c80fe))

### 🐛 修正

- 更新後も以前の画面が表示され続けることがある問題を修正 ([`4e22af3`](https://github.com/Ank-red/machirun-driver/commit/4e22af3))

### 🗑️ 削除

- OBS 向けのブラウザソース連携をなくし、配信を直接配信とマイク割り込み放送に一本化 ([`b7d98e0`](https://github.com/Ank-red/machirun-driver/commit/b7d98e0))

## [1.3.2-pre.5] - 2026-12-08

### ✨ 追加

- 独立公式ダウンロードおよび運転手向け使い方ガイド静的サイトを構築 ([`081c32e`](https://github.com/Ank-red/machirun-driver/commit/081c32e))

### 🛠️ 変更・改善

- toolkit-vr v1.0.0-pre.5へ追従し自動退避・診断・タッチ設定をUIへ露出 ([`aecb793`](https://github.com/Ank-red/machirun-driver/commit/aecb793))
- FFmpeg取得を固定タグとSHA-256検証必須へ移行しビルドスクリプトと設定を整理 ([`36f56e9`](https://github.com/Ank-red/machirun-driver/commit/36f56e9))

### 🐛 修正

- A11y警告ゼロ化・Dropdownキー競合防止・狭幅表示改善・内蔵使い方ガイドを追加 ([`bce93c5`](https://github.com/Ank-red/machirun-driver/commit/bce93c5))
- ローカルHTTP保護・RTMP秘匿・ブロッキングI/O回避・巨大activeIdx対策を実装 ([`cc9edd3`](https://github.com/Ank-red/machirun-driver/commit/cc9edd3))
- mchrn展開のストリーミングZip Bomb遮断・読込堅牢化・Proxy安全複製・整合性修正を実施 ([`a15e06e`](https://github.com/Ank-red/machirun-driver/commit/a15e06e))

## [1.3.2-pre.4] - 2026-12-08

### ✨ 追加

- 未保存サイン・設定画面分離・路線/カスタムカラー・自然順ソート・グループ並び替えを実装 ([`2c4da10`](https://github.com/Ank-red/machirun-driver/commit/2c4da10))
- GNU GPL v3.0 LICENSEファイルとREADMEのライセンス表記を追加 ([`692cb83`](https://github.com/Ank-red/machirun-driver/commit/692cb83))
- toolkit-vr を用いたVR手首オーバーレイ操作を追加 ([`ed51498`](https://github.com/Ank-red/machirun-driver/commit/ed51498))
- 停留所スキップ機能と安全ガード付きプリセット切替を追加 ([`0648bb7`](https://github.com/Ank-red/machirun-driver/commit/0648bb7))

### 🛠️ 変更・改善

- toolkit-dev#v1.0.0-pre.6およびtoolkit-vr v1.0.0-pre.4へ追従 ([`f77f5d3`](https://github.com/Ank-red/machirun-driver/commit/f77f5d3))
- VrTouchConfig の pressMinDepthM 型定義を Rust/TS 間で同期 ([`75a183b`](https://github.com/Ank-red/machirun-driver/commit/75a183b))
- CODING_STANDARDSの共通規約参照パスをankred-handler-oneへ統一 ([`56f1685`](https://github.com/Ank-red/machirun-driver/commit/56f1685))

### 🐛 修正

- release.yml の Draft Release 二重作成レースを単一 ID 共有方式へ修正 ([`c7ffceb`](https://github.com/Ank-red/machirun-driver/commit/c7ffceb))
- ローカルHTTPサーバー検証・Zip Bomb対策・最小権限CSPでセキュリティを強化 ([`f7804aa`](https://github.com/Ank-red/machirun-driver/commit/f7804aa))
- エディタ切替リセット・非Tauriフォールバック・配信フレーム合成世代番号を導入 ([`585df7a`](https://github.com/Ank-red/machirun-driver/commit/585df7a))
- 車載器・ヘッダー・エディタ・モーダルのUI不具合および非Tauri動作を修正 ([`62f891f`](https://github.com/Ank-red/machirun-driver/commit/62f891f))

### 🗑️ 削除

- 旧版移行用 NSIS フック hooks.nsh と installerHooks 設定を削除 ([`b560926`](https://github.com/Ank-red/machirun-driver/commit/b560926))

## [1.3.2-pre.3] - 2026-12-06

### ✨ 追加

- buildMigrationManifest に自己ホスト移行リリース出力オプションを追加 ([`9d25802`](https://github.com/Ank-red/machirun-driver/commit/9d25802))

### 🛠️ 変更・改善

- アプリアイコンを最新SVGへ更新 ([`34455c8`](https://github.com/Ank-red/machirun-driver/commit/34455c8))

### 🐛 修正

- 正式リリース時の自動リリースノート生成で直前安定版タグからの差分を合算するよう修正 ([`33e9ba1`](https://github.com/Ank-red/machirun-driver/commit/33e9ba1))
- Windows 自動アップデート時の終了ブロック・旧プロセスロック競合・再起動漏れを修正 ([`7a7ec0b`](https://github.com/Ank-red/machirun-driver/commit/7a7ec0b))

## [1.3.2-pre.2] - 2026-12-06

### ✨ 追加

- RTMP FFmpeg stderr 保護・PCM キャッシュ・Windows 自動ダッキングおよび Linux 再リンク通知を追加 ([`7bca198`](https://github.com/Ank-red/machirun-driver/commit/7bca198))

## [1.3.2-pre.1] - 2026-12-06

### 🐛 修正

- マイク割り込み放送の安定化・音声停止競合解消・Opus 変換正規化および URL リークを修正 ([`3ce7110`](https://github.com/Ank-red/machirun-driver/commit/3ce7110))
- 自動アップデート時のアプリ消滅リスクと Windows 再起動競合を解消 ([`2d83d11`](https://github.com/Ank-red/machirun-driver/commit/2d83d11))

## [1.3.1-pre.4] - 2026-12-06

### ✨ 追加

- VRChat向けマイク割り込み放送機能（補助モード）を追加 ([`1106e95`](https://github.com/Ank-red/machirun-driver/commit/1106e95))

## [1.3.1-pre.3] - 2026-12-05

### ✨ 追加

- v1.3.0以前からの自動アンインストールおよび設定移行NSISフックを実装 ([`bee090d`](https://github.com/Ank-red/machirun-driver/commit/bee090d))

## [1.3.1-pre.1] - 2026-12-05

### 🛠️ 変更・改善

- 自動アップデータのエンドポイント検証と進捗通知を堅牢化 ([`d1d82c4`](https://github.com/Ank-red/machirun-driver/commit/d1d82c4))
- 情報ページ・ドロップダウンの余白と表示品質および変更履歴フィルタを改善 ([`b0caf7c`](https://github.com/Ank-red/machirun-driver/commit/b0caf7c))
- Machirun Driver をデスクトップ専用リポジトリとして独立分離し識別子・署名鍵を更新 ([`1c86b64`](https://github.com/Ank-red/machirun-driver/commit/1c86b64))

### 🐛 修正

- HTTPサーバー・グローバルキー監視のパニック保護とFFmpeg探索キャッシュを追加 ([`8557671`](https://github.com/Ank-red/machirun-driver/commit/8557671))
- タイトルバーを独立配置しホバーはみ出しおよび3カラム時の幅縮小を解消 ([`bfa7ac8`](https://github.com/Ank-red/machirun-driver/commit/bfa7ac8))

## [1.3.0-pre.11] - 2026-12-02

### 🛠️ 変更・改善

- コードの大規模整理 ([`c81dd90`](https://github.com/Ank-red/machirun-driver/commit/c81dd90))

## [1.3.0-pre.10] - 2026-12-01

### ✨ 追加

- カスタムタイトルバーに独自メニューの実装 ([`2d04844`](https://github.com/Ank-red/machirun-driver/commit/2d04844))

## [1.3.0-pre.6] - 2026-11-30

### ✨ 追加

- ウィンドウレス（カスタムタイトルバー）化およびスクロールバーのスリム化 ([`f7e659a`](https://github.com/Ank-red/machirun-driver/commit/f7e659a))

### 🐛 修正

- 末尾にスラッシュがあるか無いかでページが表示できなかった不具合を修正 ([`2420815`](https://github.com/Ank-red/machirun-driver/commit/2420815))

## [1.3.0-pre.2] - 2026-11-29

### ✨ 追加

- TopazChatへの直接配信モードを実装 ([`e6ffc10`](https://github.com/Ank-red/machirun-driver/commit/e6ffc10))
- ビジュアルエディタを実装。エディタ画面をより見やすく操作しやすく ([`25a2e54`](https://github.com/Ank-red/machirun-driver/commit/25a2e54))

### 🛠️ 変更・改善

- インサイダーをプレリリース表記に変更 ([`4efe382`](https://github.com/Ank-red/machirun-driver/commit/4efe382))

### 🐛 修正

- バージョン履歴にプレリリースコミットが不自然な形で含まれてしまう不具合の修正 ([`0d52f11`](https://github.com/Ank-red/machirun-driver/commit/0d52f11))

## [1.2.0-pre.1] - 2026-11-20

### 🐛 修正

- 自動リリース処理において、正しくないアプリ名が登録されていた不具合を修正 ([`928a0a9`](https://github.com/Ank-red/machirun-driver/commit/928a0a9))

## [1.1.0] - 2026-11-20

### ✨ 追加

- アップデートのリリースチャンネルを選択できる機能の追加 ([`ba75c9c`](https://github.com/Ank-red/machirun-driver/commit/ba75c9c))

## [1.0.2] - 2026-11-18

### 🐛 修正

- 割り込みアクション（preset.interrupts）のショートカット実行処理を接続していなかった不具合の修正 ([`15cfbe5`](https://github.com/Ank-red/machirun-driver/commit/15cfbe5))
- アセット差し替え時にOBSブラウザソース側の画像・音声キャッシュが更新されるよう修正 ([`e64a37f`](https://github.com/Ank-red/machirun-driver/commit/e64a37f))

## [1.0.1] - 2026-11-18

### 🛠️ 変更・改善

- Web版のdriverページを削除。代わりにdownloadページを設置し、mchrnファイルの仕様書を公開 ([`c7a162f`](https://github.com/Ank-red/machirun-driver/commit/c7a162f))

### 🐛 修正

- DriverApp.svelteにWeb版の名残として残っていたコードがあったのを修正 ([`3cf8e0d`](https://github.com/Ank-red/machirun-driver/commit/3cf8e0d))
- LCDグループおよび音声グループ削除時に残存する参照をクリーンアップするよう修正 ([`69135c4`](https://github.com/Ank-red/machirun-driver/commit/69135c4))
- 起動時にアップデートを確認するよう修正 ([`bd71ed3`](https://github.com/Ank-red/machirun-driver/commit/bd71ed3))

## [1.0.0] - 2026-11-17

### ✨ 追加

- 自動アップデート機能の追加 ([`8bba7f6`](https://github.com/Ank-red/machirun-driver/commit/8bba7f6))
- プリセットの新規作成ボタンを追加 ([`09c000b`](https://github.com/Ank-red/machirun-driver/commit/09c000b))

### 🛠️ 変更・改善

- 停留所エディタを全面的に刷新し、大幅に利便性を向上（※従来のmchrnファイルと互換性なし） ([`1d089dc`](https://github.com/Ank-red/machirun-driver/commit/1d089dc))

### 🐛 修正

- サービスワーカーが登録されている場合は解除する処理を追加 ([`714f8d1`](https://github.com/Ank-red/machirun-driver/commit/714f8d1))
- LCDへの表示が正常に動作していない不具合の修正 ([`b385a8e`](https://github.com/Ank-red/machirun-driver/commit/b385a8e))
- ソフトウェア情報ページが正常に表示されない不具合の修正 ([`e3c4ab2`](https://github.com/Ank-red/machirun-driver/commit/e3c4ab2))
- 車載器が正常に動作しない不具合の修正 ([`32def74`](https://github.com/Ank-red/machirun-driver/commit/32def74))
- 音声追加周りの不具合を修正 ([`d188019`](https://github.com/Ank-red/machirun-driver/commit/d188019))
- 停留所タブのテーブル幅が狭すぎた問題を修正。横スクロール可能な仕様へ ([`874ad14`](https://github.com/Ank-red/machirun-driver/commit/874ad14))

## [0.3.0] - 2026-11-14

### ✨ 追加

- Ctrl + Sで上書き保存、Ctrl + Shift + Sで名前をつけて保存、未保存時の警告表示、前回読み込んだmchrnファイルの保持などの機能を追加 ([`e8e080c`](https://github.com/Ank-red/machirun-driver/commit/e8e080c))

### 🛠️ 変更・改善

- 大規模なコード整理を実施し、動作の安定化と不具合の抑制をしやすい開発環境を整備 ([`60f8195`](https://github.com/Ank-red/machirun-driver/commit/60f8195))

## [0.2.3] - 2026-11-13

### 🐛 修正

- バージョン履歴をOS非依存の処理方法で取得するよう変更 ([`dc41f2d`](https://github.com/Ank-red/machirun-driver/commit/dc41f2d))

## [0.2.1] - 2026-11-13

### 🐛 修正

- リリース版でバージョン履歴が一切表示されない不具合の修正 ([`786b64f`](https://github.com/Ank-red/machirun-driver/commit/786b64f))
- バージョン履歴に余分なコミットが反映されていたのを修正 ([`b092ce9`](https://github.com/Ank-red/machirun-driver/commit/b092ce9))

## [0.2.0] - 2026-11-12

### ✨ 追加

- ソフトウェアページと変更履歴の自動表示を追加 ([`4189c76`](https://github.com/Ank-red/machirun-driver/commit/4189c76))

### 🛠️ 変更・改善

- 音声をミュートしていてもLCD側には常に音声出力されるよう変更。その他、音声ミュート機能を改善 ([`f82fed9`](https://github.com/Ank-red/machirun-driver/commit/f82fed9))

### 🐛 修正

- ドロップダウンの幅が選択肢によって変わる挙動と、画面最下部のドロップダウンも下向きに展開されることで選択肢が選べない不具合の修正 ([`3a27c73`](https://github.com/Ank-red/machirun-driver/commit/3a27c73))

## [0.1.9] - 2026-11-11

### 📝 その他

- サウンドミュート機能を追加 ([`6f1683f`](https://github.com/Ank-red/machirun-driver/commit/6f1683f))
- 不要なenvを削除 ([`9deabe6`](https://github.com/Ank-red/machirun-driver/commit/9deabe6))
- コードの大規模なリファクタリングを実施 ([`42360c8`](https://github.com/Ank-red/machirun-driver/commit/42360c8))
- 生成AIにコンテキストとして渡す用のMarkdown出力スクリプトを追加 ([`d73317b`](https://github.com/Ank-red/machirun-driver/commit/d73317b))
- gitignore更新 ([`b57c6b3`](https://github.com/Ank-red/machirun-driver/commit/b57c6b3))
- 旧方式のダイヤCSVを削除 ([`a51568f`](https://github.com/Ank-red/machirun-driver/commit/a51568f))

## [0.1.8] - 2026-11-09

### 📝 その他

- 一部の表記、アクションステップ自動生成内容の変更 ([`166e58c`](https://github.com/Ank-red/machirun-driver/commit/166e58c))

## [0.1.7] - 2026-11-09

### 📝 その他

- OBSへの出力機能の追加など ([`a6e637a`](https://github.com/Ank-red/machirun-driver/commit/a6e637a))

## [0.1.6] - 2026-11-09

### 📝 その他

- デスクトップ版のUIのキャッシュ強制削除 ([`c0eb0d3`](https://github.com/Ank-red/machirun-driver/commit/c0eb0d3))
- プリセットエディタ更新、アクションステップの登録を停留所一覧に沿って自動化 ([`78d255d`](https://github.com/Ank-red/machirun-driver/commit/78d255d))

## [0.1.5] - 2026-11-08

### 📝 その他

- アクションステップタブの実装、その他UIの調整 ([`408caff`](https://github.com/Ank-red/machirun-driver/commit/408caff))
- gitignore修正 ([`648937c`](https://github.com/Ank-red/machirun-driver/commit/648937c))

## [0.1.4] - 2026-11-07

### 📝 その他

- プリセットエディタのレイヤースロット機能強化とLCDグループ機能の実装 ([`dce7db6`](https://github.com/Ank-red/machirun-driver/commit/dce7db6))
- エディタで時刻表を読み込んだときに、2回停車する停留所の2回目が読み込まれない不具合の修正 ([`3751d1c`](https://github.com/Ank-red/machirun-driver/commit/3751d1c))
- gitignore更新 ([`24f2536`](https://github.com/Ank-red/machirun-driver/commit/24f2536))
- コードの整理 ([`f0cb561`](https://github.com/Ank-red/machirun-driver/commit/f0cb561))

## [0.1.3] - 2026-11-06

### 📝 その他

- コード整理 ([`12cdc7e`](https://github.com/Ank-red/machirun-driver/commit/12cdc7e))
- ViteのTypeエラーを修正 ([`6253f9f`](https://github.com/Ank-red/machirun-driver/commit/6253f9f))
- HTML重複タグの削除 ([`91d72b6`](https://github.com/Ank-red/machirun-driver/commit/91d72b6))
- 登録済み画像の一覧表示が消滅していた不具合の修正 ([`299b5bb`](https://github.com/Ank-red/machirun-driver/commit/299b5bb))
- Blob処理の重複を修正 ([`1a5d9d0`](https://github.com/Ank-red/machirun-driver/commit/1a5d9d0))
- 音声登録先がimagesになっていたのを修正 ([`ecef9b1`](https://github.com/Ank-red/machirun-driver/commit/ecef9b1))

## [0.1.2] - 2026-11-06

### 📝 その他

- リリースファイル作成用のymlを修正 ([`27aa174`](https://github.com/Ank-red/machirun-driver/commit/27aa174))
- 音声アセット登録が正常に行えるよう修正 ([`bb87227`](https://github.com/Ank-red/machirun-driver/commit/bb87227))
- アプリ名やバージョンなどをenvやpackageから取得するよう変更 ([`4221752`](https://github.com/Ank-red/machirun-driver/commit/4221752))
- ハッシュ値の計算方法を変更し、重複したときの不具合を回避 ([`3715318`](https://github.com/Ank-red/machirun-driver/commit/3715318))
- キャッシュの上限を引き上げ ([`f00c5b8`](https://github.com/Ank-red/machirun-driver/commit/f00c5b8))
- パッケージ更新 ([`05873b3`](https://github.com/Ank-red/machirun-driver/commit/05873b3))
- プリセットエディタの試験実装 ([`49d85aa`](https://github.com/Ank-red/machirun-driver/commit/49d85aa))

## [0.1.0] - 2026-11-06

### 📝 その他

- Revert "0.0.9_1" ([`3e3ccf0`](https://github.com/Ank-red/machirun-driver/commit/3e3ccf0))
- 0.0.9_1 ([`5c1dbaf`](https://github.com/Ank-red/machirun-driver/commit/5c1dbaf))
- Revert "0.0.9-1" ([`0565fce`](https://github.com/Ank-red/machirun-driver/commit/0565fce))
- indexとなるページには準備中と表示するよう変更 ([`4c48cac`](https://github.com/Ank-red/machirun-driver/commit/4c48cac))
- フォントとしてNoto Sans JPを導入 ([`8ed2fed`](https://github.com/Ank-red/machirun-driver/commit/8ed2fed))
- icon.pngの差し替え ([`21cce95`](https://github.com/Ank-red/machirun-driver/commit/21cce95))
- テーマカラーが緑系統になるよう変更 ([`783dd4f`](https://github.com/Ank-red/machirun-driver/commit/783dd4f))
- CSS等のキャッシュが残ってしまう不具合を修正 ([`148af1c`](https://github.com/Ank-red/machirun-driver/commit/148af1c))

## [0.0.9] - 2026-11-05

### 📝 その他

- Windows版のビルドがエラーになる不具合の修正 ([`3e1a68f`](https://github.com/Ank-red/machirun-driver/commit/3e1a68f))
- 旧インストールファイルを削除するよう変更 ([`cacdd69`](https://github.com/Ank-red/machirun-driver/commit/cacdd69))

## [0.0.8] - 2026-11-05

### 📝 その他

- 三段階式のときのステータス位置を調整 ([`194959d`](https://github.com/Ank-red/machirun-driver/commit/194959d))
- ドロップダウンメニューをモダンなデザインに変更 ([`741eede`](https://github.com/Ank-red/machirun-driver/commit/741eede))
- ウィンドウタイトルもMachirun Driverに統一 ([`ae1dbc9`](https://github.com/Ank-red/machirun-driver/commit/ae1dbc9))

## [0.0.7] - 2026-11-05

### 📝 その他

- 車載器のデザインをより見やすく調整 ([`e55d5c0`](https://github.com/Ank-red/machirun-driver/commit/e55d5c0))

## [0.0.6] - 2026-11-05

### 📝 その他

- デフォルトのウィンドウサイズを変更 ([`f2d26ca`](https://github.com/Ank-red/machirun-driver/commit/f2d26ca))
- AppImageのURLが間違っていたのを修正 ([`2095465`](https://github.com/Ank-red/machirun-driver/commit/2095465))
- BeerCSS導入 ([`c3a5fa2`](https://github.com/Ank-red/machirun-driver/commit/c3a5fa2))
- アプリ名をMachirun Driverに変更。メインのバイナリ名をアプリ名とは別指定化。また、Linuxでのアプリ名指定のためのdesktopファイルを設置 ([`3d393d6`](https://github.com/Ank-red/machirun-driver/commit/3d393d6))
- アイコン更新 ([`af2d5ab`](https://github.com/Ank-red/machirun-driver/commit/af2d5ab))

## [0.0.5] - 2026-11-05

### 📝 その他

- Linux版がビルドエラーしないよう修正 ([`da4abf7`](https://github.com/Ank-red/machirun-driver/commit/da4abf7))
- Debian向けのパッケージも生成するよう変更 AppImageのリンクも表示するよう変更 ([`8adbc2c`](https://github.com/Ank-red/machirun-driver/commit/8adbc2c))
- Windows版のインストーラーで「実行」と「ショートカットの作成」をデフォルトでオフにするよう変更 ([`cd3bead`](https://github.com/Ank-red/machirun-driver/commit/cd3bead))

## [0.0.4] - 2026-11-04

### 📝 その他

- app-v0.0.4 ([`93f62d3`](https://github.com/Ank-red/machirun-driver/commit/93f62d3))
- 細かいタイトル部の文言の変更 ([`23b0de1`](https://github.com/Ank-red/machirun-driver/commit/23b0de1))

## [0.0.3] - 2026-11-04

### 📝 その他

- app-v0.0.3 ([`5001f29`](https://github.com/Ank-red/machirun-driver/commit/5001f29))
- 生成された実行ファイルを起動してもなにも表示されない不具合の修正 ([`30b7ca1`](https://github.com/Ank-red/machirun-driver/commit/30b7ca1))

## [0.0.2] - 2026-11-04

### 📝 その他

- アイコンが生成されていない等のビルドエラーの原因を修正 ([`5649236`](https://github.com/Ank-red/machirun-driver/commit/5649236))
- README更新 ([`48422df`](https://github.com/Ank-red/machirun-driver/commit/48422df))

## [0.0.1] - 2026-11-04

### 📝 その他

- Tauriを導入しデスクトップアプリ化 ([`77a2940`](https://github.com/Ank-red/machirun-driver/commit/77a2940))
- 余分なアセットの削除 ([`7389474`](https://github.com/Ank-red/machirun-driver/commit/7389474))
- 鋸倉経由を実装 ([`123ab11`](https://github.com/Ank-red/machirun-driver/commit/123ab11))
- 三段階式のバス停送りの実装とショートカットキー機能の実装 ([`ae55e6e`](https://github.com/Ank-red/machirun-driver/commit/ae55e6e))
- PWA対応化 ([`0fe08fb`](https://github.com/Ank-red/machirun-driver/commit/0fe08fb))
- 自動デプロイを修正 ([`30e29ea`](https://github.com/Ank-red/machirun-driver/commit/30e29ea))
