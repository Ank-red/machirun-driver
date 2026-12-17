// --- Asset & Preset Types (v2 Schema) ---

/** 変換後のAVIF画像ファイルと元の表示名の紐づけ情報 */
export interface ImageAsset {
  /** アーカイブ内の実ファイル名 (例: "a1b2c3d4e5f6.avif") */
  fileName: string;
  /** エディタ表示用の元ファイル名 (例: "運賃_240円.png") */
  originalName: string;
}

/** 変換後のOpus音声ファイルと元の表示名の紐づけ情報 */
export interface AudioAsset {
  /** アーカイブ内の実ファイル名 (例: "a1b2c3d4e5f6.opus") */
  fileName: string;
  /** エディタ表示用の元ファイル名 (例: "到着案内.wav") */
  originalName: string;
}

/** 運行方向識別子（下り/往路・上り/復路） */
export type DirectionId = "outbound" | "inbound";

/** 音声再生の対象方向フィルタ（"both" = 上下両方, "outbound" = 下りのみ, "inbound" = 上りのみ） */
export type AudioDirectionFilter = "both" | DirectionId;

/** 連続再生グループ内の個別音声アイテム */
export interface AudioGroupItem {
  /** 再生する AudioAsset のハッシュID */
  audioId: string;
  /** 再生対象方向（省略時および "both" は上下両方） */
  direction?: AudioDirectionFilter;
}

/** 複数の音声アセットを順番に連続再生する音声グループの定義 */
export interface AudioGroup {
  /** グループ名 (例: "次停留所案内_瀬河原") */
  name: string;
  /** 順番に連続再生する AudioAsset のハッシュID配列（items と常時同期・後方互換） */
  audioIds: string[];
  /** 個別音声ごとの方向出し分け対応アイテム配列 */
  items?: AudioGroupItem[];
}

/** 標準進行フェーズの識別子 */
export type StandardPhaseId = "announce" | "arrive_open" | "depart_close";

/** ベース画像や要素の上に重ねる透過画像レイヤースロットの定義 */
export interface LayerSlot {
  /** エディタ上の表示名 (例: "停留所名レイヤー") */
  name: string;
  /** 停留所データ表と連動させるかどうかのフラグ */
  linkedToCsvStop?: boolean;
  /** 全停留所共通のデフォルト画像ID（未指定停留所の初期値） */
  defaultItemId?: string;
  /** 停留所番号（またはレイヤー番号）から ImageAsset のハッシュIDへのマップ（下り／共通） */
  items: Record<string, string>;
  /** 方向別の停留所連動画像マップ（未設定方向は `items` にフォールバック） */
  directionItems?: Partial<Record<DirectionId, Record<string, string>>>;
}

/** 停留所進行やフェーズに応じて再生する音声レイヤースロットの定義（v1互換・補助） */
export interface AudioSlot {
  /** エディタ上の表示名 (例: "次停留所案内", "到着・開扉放送") */
  name: string;
  /** 停留所データ表の各行で個別に指定するかどうかのフラグ */
  linkedToCsvStop?: boolean;
  /** 空欄（未指定）の停留所で、直前の停留所の音声を引き継ぐかどうか */
  inheritPrevious?: boolean;
  /** 全停留所共通または初期値となる AudioAsset ID または "group:<番号>" */
  defaultItemId?: string;
  /** 停留所番号から AudioAsset ID または "group:<番号>" へのマップ（"__NONE__" で明示的に無音化） */
  items: Record<string, string>;
}

/** レイヤー番号の操作指示値（番号指定、"+1" で進める、null で非表示） */
export type LayerOperationValue = number | "+1" | null;

// --- LCD Canvas Element Types (1280x720 仮想解像度) ---

/** 全 LCD 要素に共通する配置・可視プロパティ */
export interface LcdElementBase {
  /** 要素の一意ID */
  id: string;
  /** レイヤースタック上の表示名 */
  name: string;
  /** 表示/非表示フラグ */
  visible: boolean;
  /** エディタ上の移動・リサイズロックフラグ */
  locked: boolean;
  /** 仮想キャンバス上の X 座標 (0〜1280) */
  x: number;
  /** 仮想キャンバス上の Y 座標 (0〜720) */
  y: number;
  /** 仮想キャンバス上の幅 */
  width: number;
  /** 仮想キャンバス上の高さ */
  height: number;
  /** 不透明度 (0〜1) */
  opacity: number;
  /** 指定した動的変数が空文字のとき要素自体を非表示にする（例: "{prev_stop}"） */
  hideWhenEmptyVar?: string;
}

/** 図形要素（角丸長方形・楕円・線分） */
export interface LcdShapeElement extends LcdElementBase {
  type: "shape";
  shapeKind: "rect" | "ellipse" | "line";
  /** 角丸半径（rect 時のみ） */
  borderRadius?: number;
  /** 塗りつぶし色（HEX または "{route_color}" / "{custom_color}" / "transparent"） */
  fillColor: string;
  /** 枠線色（HEX またはカラー変数 / "transparent"） */
  strokeColor: string;
  /** 枠線・線分の太さ (px) */
  strokeWidth: number;
}

/** 画像要素（固定画像またはレイヤースロット連動） */
export interface LcdImageElement extends LcdElementBase {
  type: "image";
  sourceMode: "static" | "slot";
  /** sourceMode === "static" 時の画像ハッシュID */
  imageId?: string;
  /** sourceMode === "slot" 時の LayerSlot キー */
  layerSlotKey?: string;
  /** スライド固定のレイヤー番号（未指定・null の場合は運行状態に連動） */
  slotFixedIndex?: number | null;
  /** 枠内への画像フィット方式 */
  fit: "contain" | "cover" | "fill";
}

/** テキスト要素（動的変数展開・横縮小/省略/折り返し対応） */
export interface LcdTextElement extends LcdElementBase {
  type: "text";
  /** 動的変数を含むテンプレート文字列（例: "次は {stop_name}"） */
  template: string;
  /** フォントサイズ (px, 1280×720基準) */
  fontSize: number;
  /** フォントウェイト */
  fontWeight: 400 | 700 | 900;
  /** 文字色（HEX またはカラー変数） */
  color: string;
  /** 文字縁取り色（HEX またはカラー変数 / "transparent"） */
  strokeColor: string;
  /** 文字縁取り太さ (px, 0 で無効) */
  strokeWidth: number;
  /** 水平揃え */
  align: "left" | "center" | "right";
  /** 垂直揃え */
  verticalAlign: "top" | "middle" | "bottom";
  /** 枠幅超過時の処理（shrink: 横倍率縮小 / truncate: 三点リーダー / wrap: 折り返し） */
  overflow: "shrink" | "truncate" | "wrap";
}

/** 車内 LCD スライド上の描画要素ユニオン型 */
export type LcdElement = LcdShapeElement | LcdImageElement | LcdTextElement;

/** 車内LCDの1枚分のスライド定義 (v2) */
export interface LcdSlide {
  /** ループ再生時の表示秒数 (1〜300) */
  durationSec: number;
  /** スライド背景色（HEX またはカラー変数、既定 "#000000"） */
  backgroundColor: string;
  /** 下から順に描画するキャンバス要素配列 */
  elements: LcdElement[];
}

/** 車内LCDの表示グループ（ループ単位）の定義 */
export interface LcdGroup {
  /** グループ名 (例: "通常走行ループ") */
  name: string;
  /** スライドをループ再生するかどうか */
  loop: boolean;
  /** 順番に表示するスライドの配列 */
  slides: LcdSlide[];
}

// --- Direction, Service Pattern, Timetable & Stop Override Types ---

/** 停留所子階層における個別フェーズの上書き設定 */
export interface StopPhaseOverride {
  /** この停留所で当該フェーズを実行するか（undefined = 標準サイクル継承） */
  enabled?: boolean;
  /** 再生音声上書き（"" / undefined = 継承, "__NONE__" = 無音化, audioId または "group:<番号>"） */
  audioTargetId?: string;
  /** 切替先 LCD グループ番号の上書き（undefined = 既定継承） */
  lcdGroupNo?: number;
}

/** 停留所直後または始発前に差し込む例外ステップ定義 */
export interface StopExceptionStep {
  /** ステップ一意ID */
  id: string;
  /** 車載器上に表示するステップラベル */
  label: string;
  /** 再生する音声IDまたは "group:<番号>" / "__NONE__" */
  playAudioId?: string;
  /** 切り替える LCD グループ番号 */
  setLcdGroupNo?: number;
  /** 非連動レイヤー等の更新指示 */
  setLayers?: Record<string, LayerOperationValue>;
}

/** 停留所ごとの子階層オーバーライド設定 */
export interface StopBehaviorOverride {
  /** フェーズごとの上書き設定（announce / arrive_open / depart_close） */
  phases?: Partial<Record<StandardPhaseId, StopPhaseOverride>>;
  /** この停留所の直後に差し込む例外ステップ一覧 */
  afterSteps?: StopExceptionStep[];
}

/** 方向別のマスター停留所定義 */
export interface MasterStop {
  /** 停留所一意ID */
  id: string;
  /** 停留所名 */
  name: string;
  /** 停留所行から直接割り当てる基本の「次停留所案内音声」（"" / "__NONE__" / audioId / "group:<番号>"） */
  announceAudioId?: string;
  /** 必要時のみ設定するフェーズ別上書き・例外差し込みステップ */
  override?: StopBehaviorOverride;
}

/** 上下方向ごとの停留所構成と方向表示名 */
export interface DirectionConfig {
  /** 方向ID ("outbound" | "inbound") */
  id: DirectionId;
  /** 車載器・エディタ・{direction_name} で用いる表示名（例: "下り", "上り", "内回り"） */
  label: string;
  /** 進行順に並んだマスター停留所配列 */
  stops: MasterStop[];
  /** 始発停留所の前に差し込む例外ステップ配列 */
  preStartSteps?: StopExceptionStep[];
}

/** 運行パターン（平日・土休日・臨時等）の定義 */
export interface ServicePattern {
  /** パターン一意ID */
  id: string;
  /** パターン表示名（例: "平日", "土休日", "臨時"） */
  name: string;
  /** 営業日自動選択でマッチする曜日配列（0=日, 1=月, ..., 6=土。空配列は手動選択専用） */
  autoMatchDays: number[];
}

/** 1つの停留所における到着・発車予定時刻 */
export interface StopSchedule {
  /** 停留所名 */
  name: string;
  /** 到着予定時刻 (HH:MM 形式、無しは null) */
  arrival: string | null;
  /** 発車予定時刻 (HH:MM 形式、無しは null) */
  departure: string | null;
  /** 当該方向のマスター停留所配列におけるインデックス */
  masterIndex: number;
}

/** 1便分の正規化運行ダイヤ情報 (v2) */
export interface BusTrip {
  /** 便の一意ID */
  id: string;
  /** 所属する運行パターンID */
  patternId: string;
  /** 運行方向 ("outbound" | "inbound") */
  direction: DirectionId;
  /** 便番号・列車番号 */
  tripNumber: string;
  /** 運用番号（折り返し次便の自動検索に使用） */
  operationNumber: string;
  /** 行き先（未指定時は当該便の終着停留所名へフォールバック） */
  destination: string;
  /** 連続する次の便番号（明示指定時、次便継続検索で最優先） */
  nextTripNumber?: string;
  /** 備考 */
  remarks?: string;
  /** 停車する停留所のスケジュール配列（通過・非経由は除外済み） */
  stops: StopSchedule[];
}

/** 方向別の共通音・既定LCD上書き設定（未指定項目は共通設定を継承） */
export interface DirectionalCommonAudioOverride {
  /** 標準の到着・開扉音（audioId または "group:<番号>" / "__NONE__"） */
  arriveOpenAudioId?: string;
  /** 標準の発車・閉扉音（audioId または "group:<番号>" / "__NONE__"） */
  departCloseAudioId?: string;
  /** 停留所案内の前に自動挿入する共通チャイム音（audioId または "group:<番号>" / "__NONE__"） */
  chimeAudioId?: string;
  /** 案内フェーズの既定 LCD グループ番号 */
  defaultAnnounceLcdGroupNo?: number;
  /** 到着・開扉フェーズの既定 LCD グループ番号 */
  defaultArriveLcdGroupNo?: number;
  /** 発車・閉扉フェーズの既定 LCD グループ番号 */
  defaultDepartLcdGroupNo?: number;
}

/** 標準サイクル共通音声・既定LCDグループ設定 */
export interface CommonAudioConfig extends DirectionalCommonAudioOverride {
  /** 方向別の個別上書き設定（未指定項目は共通設定を継承） */
  byDirection?: Partial<Record<DirectionId, DirectionalCommonAudioOverride>>;
}

/** 1回のメイン操作（右矢印キー等）で実行されるアクションステップ（自動合成後） */
export interface ActionStep {
  /** ステップ番号（1始まりの連番） */
  stepNo: number;
  /** 車載器上に表示するステップラベル */
  label: string;
  /** 自動生成元の進行フェーズID */
  phaseId?: StandardPhaseId | string;
  /** 対象マスター停留所のID */
  stopId?: string;
  /** 例外アクションの差し込み位置（-1: 始発の前, 0〜N: 指定停留所インデックスの直後） */
  insertAfterStopIdx?: number;
  /** ダイヤ表示の停留所インデックス指定、または "+1" で1つ進める */
  setStopIndex?: number | "+1";
  /** マスター停留所配列におけるインデックス（区間便・通過便での音声・レイヤー解決用） */
  masterStopIndex?: number;
  /** 各画像レイヤースロットの番号更新指示 */
  setLayers?: Record<string, LayerOperationValue>;
  /** このステップで鳴らす音声スロットキー配列（旧互換） */
  playAudioSlots?: string[];
  /** このステップの先頭で前置再生する音声ID / "group:<番号>"（共通チャイム用） */
  prependAudioId?: string;
  /** 単体音声ID / "group:<番号>" / "__NONE__" */
  playAudioId?: string;
  /** 切り替える LcdGroup の番号 */
  setLcdGroupNo?: number;
}

/** 別ショートカットキーによる割り込みアクション定義（降車ボタン「次止まります」等） */
export interface InterruptAction {
  /** 割り込み定義の一意ID */
  id: string;
  /** 表示ラベル（例: "降車ボタン (次止まります)"） */
  label: string;
  /** トリガーとなるキーコード（例: "Space", "Enter", "Digit1"） */
  shortcutKey: string;
  /** 割り込み時に切り替えるLCDグループ番号（undefinedで維持） */
  lcdGroupNo?: number;
  /** 割り込み時に再生する音声スロットキー配列（旧互換） */
  playAudioSlots: string[];
  /** 直接指定の音声IDまたは "group:<番号>" / "__NONE__" */
  playAudioId?: string;
  /** 発動対象方向（省略時および "both" は上下両方） */
  direction?: AudioDirectionFilter;
}

/** 路線プリセット全体構造 (preset.json v2) */
export interface RoutePreset {
  /** スキーマバージョン（v2 固定） */
  schemaVersion: 2;
  meta: {
    /** プリセット名（路線名・パッケージ名） */
    name: string;
    /** 路線名（表示用、未設定時は空文字） */
    routeName: string;
    /** 路線カラー（#RRGGBB形式、未設定時は既定グリーン） */
    routeColor: string;
    /** カスタムテーマ／アクセントカラー（#RRGGBB形式、未設定時は既定グリーン） */
    customColor: string;
  };
  /** 開閉サイクル（案内→到着・開扉→発車・閉扉）を有効にするか（false は案内のみ） */
  doorOperationEnabled: boolean;
  /** 標準サイクルの共通音声・既定LCDグループ設定 */
  commonAudio: CommonAudioConfig;
  /** 上下方向ごとのマスター停留所・例外設定 */
  directions: Record<DirectionId, DirectionConfig>;
  /** 運行パターン一覧（平日・土休日等） */
  servicePatterns: ServicePattern[];
  /** 全方向・全パターンの正規化運行便配列 */
  trips: BusTrip[];
  images: Record<string, ImageAsset>;
  layerSlots: Record<string, LayerSlot>;
  audios: Record<string, AudioAsset>;
  audioGroups: Record<string, AudioGroup>;
  audioSlots: Record<string, AudioSlot>;
  lcdGroups: Record<string, LcdGroup>;
  /** ショートカット割り込みアクション配列 */
  interrupts: InterruptAction[];
}

/** 動的変数の解決結果マップ */
export interface LcdVariableMap {
  route_name: string;
  route_color: string;
  custom_color: string;
  direction_name: string;
  pattern_name: string;
  trip_number: string;
  operation_number: string;
  destination: string;
  stop_name: string;
  prev_stop: string;
  next_stop: string;
  after_next_stop: string;
  prev_master_stop: string;
  next_master_stop: string;
  stop_number: string;
  total_stops: string;
  arrival_time: string;
  departure_time: string;
  current_time: string;
}

/** 動的変数キーのユニオン型 */
export type LcdVariableKey = keyof LcdVariableMap;

/** アクションステップ畳み込み計算後の解決済み状態 */
export interface ResolvedActionState {
  stopIndex: number;
  /** マスター停留所配列におけるインデックス */
  masterStopIndex: number;
  lcdGroupNo: string;
  layerIndices: Record<string, number | null>;
}

// --- Archive & App State Types ---

/** メモリ上に保持する展開済みアーカイブデータ */
export interface LoadedArchive {
  preset: RoutePreset;
  /** v1 互換用に保持する生 CSV 文字列（v2 では原則空文字） */
  timetableCsv: string;
  /** fileName ("xxx.avif") から画像バイナリへのマップ */
  imageBlobs: Record<string, Uint8Array>;
  /** hashId からプレビュー・描画用 Object URL へのマップ */
  imageUrls: Record<string, string>;
  /** fileName ("xxx.opus") から音声バイナリへのマップ */
  audioBlobs: Record<string, Uint8Array>;
  /** hashId から再生用 Object URL へのマップ */
  audioUrls: Record<string, string>;
}

/** Rust側またはブラウザ入力から返却される生ファイル読込結果 */
export interface RawFilePayload {
  path: string;
  fileName: string;
  data: Uint8Array | number[];
}

/** 起動時のパス一括読み込み結果ペイロード */
export interface StartupLoadPayload {
  loaded: RawFilePayload[];
  missing: string[];
}

/** 車載器・エディタで管理する読み込み済みプリセット単位のアイテム */
export interface LoadedPresetItem extends LoadedArchive {
  id: string;
  fileName: string;
  /** ローカルディスク上のフルパス（Web環境や新規未保存時はundefined） */
  filePath?: string;
  /** 最終保存・読込時点の変更検知用スナップショット文字列 */
  savedSnapshot: string;
}

/** アセット変換結果の共通構造 */
export interface ConvertedAssetResult<T> {
  hashId: string;
  asset: T;
  binary: Uint8Array;
  objectUrl: string;
}

/** Rust側へ放送音声再生を指示する軽量トリガーペイロード */
export interface AudioDispatchPayload {
  playingAudioFiles: string[];
  audioNonce: number;
}

// --- Changelog & Release Types ---

/** Gitコミット履歴の1エントリ */
export interface CommitEntry {
  hash: string;
  date: string;
  subject: string;
  versionTag?: string;
}

/** 利用可能なアプリケーション更新情報 */
export interface AvailableUpdateInfo {
  /** 新しいバージョン番号 */
  version: string;
  /** リリースノート（本文） */
  body: string;
  /** 公開日時文字列（未設定時は null） */
  date?: string | null;
}

/** 利用可能な更新の種別（same-major: 同一メジャー内のパッチ・マイナー更新 / major: メジャーバージョン引き上げ） */
export type UpdateScope = "same-major" | "major";

/** 更新確認の総合結果（同一メジャー優先更新とメジャー引き上げ大型更新を分離保持） */
export interface UpdateCheckSummary {
  /** 同一メジャーバージョン内の最新パッチ・マイナー更新（優先適用対象） */
  sameMajor: AvailableUpdateInfo | null;
  /** メジャーバージョンを引き上げる大型アップデート（ソフトウェア情報ページからのみ明示適用可能） */
  majorUpgrade: AvailableUpdateInfo | null;
}

/** 自動更新ダウンロード進捗イベント（Rust 側と 1:1 対応） */
export interface UpdateProgressEvent {
  /** これまでに受信したバイト数 */
  downloadedBytes: number;
  /** 合計バイト数（不明時は null） */
  totalBytes: number | null;
  /** 進捗率（0〜100） */
  percent: number;
}

/** サードパーティ・OSS ライセンス帰属表示エントリ */
export interface LicenseAttribution {
  /** ソフトウェア・ライブラリ名 */
  name: string;
  /** ライセンス種別 */
  license: string;
  /** 用途・補足説明 */
  description: string;
  /** 参照先 URL */
  url: string;
}

/** アプリケーションのアップデートチャンネル */
export type UpdateChannel = "stable" | "pre-release";

// --- Direct RTMP Streaming Types ---

/** 直接RTMP配信の接続設定 */
export interface StreamSettings {
  /** 配信先RTMPベースURL (例: "rtmp://topaz.chat/live") */
  rtmpBaseUrl: string;
  /** VRChat動画プレイヤー用の視聴ベースURL (例: "rtspt://topaz.chat/live") */
  watchBaseUrl: string;
  /** ストリームキー */
  streamKey: string;
}

/** Rust側RTMP配信エンジンの稼働ステータス */
export interface StreamStatus {
  isStreaming: boolean;
  rtmpUrl: string;
  lastError: string;
  ffmpegAvailable: boolean;
}

// --- Mic Broadcast (Auxiliary Mode) Types ---

/** マイク割り込み放送の実行OSプラットフォーム種別 */
export type MicInjectPlatform = "windows" | "linux" | "unsupported";

/** マイク割り込み放送のターゲット選択肢（Windows: 物理マイク / Linux: PipeWire入力ノード） */
export interface MicInjectDeviceOption {
  id: string;
  name: string;
  isDefault: boolean;
  isRecommended: boolean;
  detail: string;
}

/** Windows マイク割り込み放送時の物理マイク自動ダッキングモード */
export type MicDuckingMode = "off" | "attenuate" | "mute";

/** マイク割り込み放送のユーザー設定 */
export interface MicInjectSettings {
  /** Windows: 物理マイクID（"" = 既定マイク, "__NONE__" = 放送音声のみ） / Linux: 接続先ノードID（"" = VRChat自動検出） */
  targetId: string;
  /** 放送音声の音量倍率 (0.0〜2.0) */
  broadcastVolume: number;
  /** Windows時の物理マイク音量倍率 (0.0〜2.0) */
  micVolume: number;
  /** Windows時の放送中物理マイク自動ダッキングモード */
  duckingMode: MicDuckingMode;
}

/** Rust側マイク割り込みエンジンの稼働ステータス */
export interface MicInjectStatus {
  platform: MicInjectPlatform;
  isActive: boolean;
  isConnected: boolean;
  connectedTargetName: string;
  vbCableDetected: boolean;
  vbCableDeviceName: string;
  pipewireAvailable: boolean;
  ffmpegAvailable: boolean;
  lastError: string;
}

// --- VR Overlay Types (toolkit-vr クレートおよび Rust vr_overlay.rs と 1:1 対応) ---

/** オーバーレイ装着対象の手 */
export type HandSide = "left" | "right";

/** 外部オーバーレイ（OVR Toolkit / XSOverlay / VRCX 等）との干渉回避用マウントプリセット */
export type MountPreset =
  "leftInnerWrist" | "leftForearm" | "leftBackHand" | "rightInnerWrist";

/** 同一手に複数対応アプリが起動した際の競合調停モード */
export type CoexistenceMode = "exclusiveTab" | "stackedOffset";

/** パネルを置く場所（手首 / 視界に固定） */
export type PanelPlacement = "wrist" | "headLocked";

/** 視界固定時にボタン群を置く側 */
export type ScreenSide = "left" | "right";

/** 視界固定時に情報欄を置く位置 */
export type HudInfoPosition = "above" | "below" | "oppositeSide" | "hidden";

/** 視界固定時にボタンを指して押す手 */
export type PointerHand = "either" | "left" | "right";

/** 視界固定時の置き方と見た目の設定 */
export interface VrHeadLockedConfig {
  /** ボタン群を置く側 */
  side: ScreenSide;
  /** 情報欄を置く位置 */
  infoPosition: HudInfoPosition;
  /** 正面からボタン群側へ振る角度 [deg]（0〜60） */
  horizontalAngleDeg: number;
  /** 正面からの上下角度 [deg]（上が正、-45〜45） */
  verticalAngleDeg: number;
  /** 目からパネルまでの距離 [m]（0.3〜3.0） */
  distanceM: number;
  /** ボタン群の横幅 [m] */
  buttonsWidthM: number;
  /** 情報欄の横幅 [m] */
  infoWidthM: number;
  /** カーソルが合っていないボタンの不透明度（0.1〜1.0） */
  idleAlpha: number;
  /** 情報欄の不透明度（0.1〜1.0） */
  infoAlpha: number;
  /** ボタンを押せる手 */
  pointerHand: PointerHand;
  /** 光線がボタン群へ届く最大距離 [m]（0.3〜3.0） */
  rayMaxDistanceM: number;
}

/** マウント位置・角度の微調整オフセット */
export interface VrCustomOffset {
  /** パネルローカル X オフセット [m] */
  xM: number;
  /** パネルローカル Y オフセット [m] */
  yM: number;
  /** パネルローカル Z オフセット [m] */
  zM: number;
  /** X 軸回転オフセット [deg] */
  pitchDeg: number;
  /** Y 軸回転オフセット [deg] */
  yawDeg: number;
  /** Z 軸回転オフセット [deg] */
  rollDeg: number;
}

/** 腕時計チラ見ジェスチャー判定パラメータ */
export interface VrWatchGestureConfig {
  /** ジェスチャー連動表示を有効にする（false の場合は常時表示） */
  enabled: boolean;
  /** 表示を開始するパネル法線〜HMD 間角度の上限 [deg] */
  showNormalAngleDeg: number;
  /** 非表示に戻すパネル法線〜HMD 間角度のしきい値 [deg] */
  hideNormalAngleDeg: number;
  /** 表示を開始する HMD 視線〜パネル間角度の上限 [deg] */
  showGazeAngleDeg: number;
  /** 非表示に戻す HMD 視線〜パネル間角度のしきい値 [deg] */
  hideGazeAngleDeg: number;
  /** 有効な最小距離 [m] */
  minDistanceM: number;
  /** 有効な最大距離 [m] */
  maxDistanceM: number;
}

/** 反対側コントローラで指してトリガーで押す操作の判定パラメータ */
export interface VrTouchConfig {
  /** コントローラ先端からパネルまでの光線が届く最大距離 [m]（既定 0.6） */
  rayMaxDistanceM: number;
  /** 連続押下を防ぐデバウンス時間 [ms] */
  debounceMs: number;
  /** 押下時のコントローラ振動パルス時間 [us] */
  hapticPulseUs: number;
  /** 反対側コントローラ基準の光線起点オフセット [m] (X, Y, Z) */
  pointerOffsetM: [number, number, number];
}

/** VR オーバーレイ動作設定 */
export interface VrOverlayConfig {
  /** パネル横幅 [m] */
  widthM: number;
  /** パネル不透明度 (0.1..=1.0) */
  alpha: number;
  /** OpenVR 描画優先度 */
  sortOrder: number;
  /** 装着プリセット */
  mountPreset: MountPreset;
  /** 複数対応アプリ共存モード */
  coexistenceMode: CoexistenceMode;
  /** 装着位置・角度の微調整 */
  customOffset: VrCustomOffset;
  /** 腕時計チラ見ジェスチャー設定 */
  watchGesture: VrWatchGestureConfig;
  /** 指してトリガーで押す操作の判定設定 */
  touch: VrTouchConfig;
  /** 任意のカスタムフォントファイルパス（未指定時は同梱フォント） */
  fontPath: string | null;
  /** 任意の openvr_api.dll 明示パス（未指定時は自動検出） */
  openvrDllPath: string | null;
  /** ピア調停ファイルの保存先オーバーライド */
  peerDir: string | null;
  /** 追加で干渉検知したい外部 OpenVR オーバーレイキー一覧 */
  extraExternalKeys: string[];
  /** 外部オーバーレイ競合検知時に `leftInnerWrist` から `leftForearm` へ自動退避するか（既定 `true`） */
  autoEvadeExternal: boolean;
  /** 外部競合・自動退避時に `sortOrder` へ加算する描画優先度ブースト値（既定 `200`） */
  evadeSortOrderBoost: number;
  /** 実機デバッグ診断モードを有効化するか（既定 `false`） */
  diagnosticsEnabled: boolean;
  /** 実機デバッグ診断ログの出力先ファイルパス（未指定時は null） */
  diagnosticsLogPath: string | null;
  /** パネルを置く場所（既定は手首） */
  placement: PanelPlacement;
  /** 視界固定時の置き方と見た目の設定 */
  headLocked: VrHeadLockedConfig;
}

/** 共有レジストリ上で検出された同一手の対応ピア情報 */
export interface VrOverlayPeerInfo {
  /** アプリ ID */
  appId: string;
  /** 正式表示名 */
  displayName: string;
  /** タブ用短縮ラベル */
  shortLabel: string;
  /** アクセント色 (#RRGGBB) */
  accentHex: string;
  /** 装着中の手 */
  hand: HandSide;
  /** 現在のマウントプリセット */
  mountPreset: MountPreset;
  /** プロセス ID */
  pid: number;
  /** 最終ハートビート UNIX 時刻 [ms] */
  updatedAtMs: number;
}

/** VR オーバーレイの現在ランタイム状態スナップショット */
export interface VrOverlayStatus {
  /** マネージャ稼働中かどうか */
  running: boolean;
  /** SteamVR / OpenVR に接続中かどうか */
  steamvrConnected: boolean;
  /** 使用中バックエンド名 */
  backendName: string;
  /** 現在 VR 空間上で可視状態かどうか */
  visible: boolean;
  /** 同一手ピア群の中でアクティブかどうか */
  isActivePeer: boolean;
  /** 現在のアクティブピア ID */
  activePeerId: string | null;
  /** 同一手上で検出されている対応ピア一覧 */
  peers: VrOverlayPeerInfo[];
  /** FindOverlay で検出された外部オーバーレイ名一覧 */
  externalConflicts: string[];
  /** 現在ホバー中のボタン ID */
  hoveredButtonId: string | null;
  /** 現在の装着プリセット */
  mountPreset: MountPreset;
  /** 外部オーバーレイ自動退避を含めた実効装着プリセット */
  effectiveMountPreset?: MountPreset;
  /** 外部オーバーレイとの干渉を検出して自動退避中かどうか */
  autoEvaded?: boolean;
  /** 現在の共存モード */
  coexistenceMode: CoexistenceMode;
  /** 診断サマリー文字列（未生成時は null） */
  diagnosticsSummary?: string | null;
  /** 直近のエラー・接続待ち理由 */
  lastError: string | null;
}

/** 車載器の操作ボタン状態（ドア開閉の排他制御および次停留所進行） */
export interface DriverControlState {
  doorOperationEnabled: boolean;
  isDoorOpen: boolean;
  openActionIdx: number;
  closeActionIdx: number;
  canDoorOpen: boolean;
  canDoorClose: boolean;
  nextActionKind: "step" | "next_trip" | "none";
  nextTargetIdx: number;
  nextButtonLabel: string;
  canPrimaryNext: boolean;
  statusBadgeLabel: string;
}

/** VR オーバーレイパネルから送出される操作アクション ID */
export type VrOverlayActionId =
  | "door_open"
  | "door_close"
  | "step_next"
  | "step_prev"
  | "skip_stop"
  | "cycle_preset";

/** フロントエンドから Rust 側の VR パネル描画へ同期する車載器状態 */
export interface DriverVrPanelState {
  presetName: string;
  stopName: string;
  stopIndex: number;
  totalStops: number;
  actionIndex: number;
  totalActions: number;
  currentStepLabel: string;
  nextStepLabel: string;
  nextSkipStopName: string;
  canAdvance: boolean;
  canRetreat: boolean;
  canSkipStop: boolean;
  canCyclePreset: boolean;
  doorOperationEnabled: boolean;
  canDoorOpen: boolean;
  canDoorClose: boolean;
  isDoorOpen: boolean;
  primaryNextLabel: string;
  canPrimaryNext: boolean;
  isDirty: boolean;
  isStreaming: boolean;
  isMicActive: boolean;
  isMicConnected: boolean;
  loadedPresetCount: number;
  inDriverView: boolean;
  /** 現在の停留所の到着予定時刻（ダイヤ記載どおり、無い場合は空文字） */
  scheduledArrival: string;
  /** 現在の停留所の発車予定時刻（ダイヤ記載どおり、無い場合は空文字） */
  scheduledDeparture: string;
  /** 現在時刻（HH:MM） */
  currentTime: string;
}
