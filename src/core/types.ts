// --- Asset & Preset Types ---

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

/** 複数の音声アセットを順番に連続再生する音声グループの定義 */
export interface AudioGroup {
  /** グループ名 (例: "次停留所案内_瀬河原") */
  name: string;
  /** 順番に連続再生する AudioAsset のハッシュID配列 */
  audioIds: string[];
}

/** ベース画像の上に重ねる透過画像レイヤースロットの定義 */
export interface LayerSlot {
  /** エディタ上の表示名 (例: "停留所名レイヤー") */
  name: string;
  /** 停留所データ表と連動させるかどうかのフラグ */
  linkedToCsvStop?: boolean;
  /** 全停留所共通のデフォルト画像ID（未指定停留所の初期値） */
  defaultItemId?: string;
  /** 停留所番号（またはレイヤー番号）から ImageAsset のハッシュIDへのマップ（空文字は「前を維持」） */
  items: Record<string, string>;
}

/** 停留所進行やフェーズに応じて再生する音声レイヤースロットの定義 */
export interface AudioSlot {
  /** エディタ上の表示名 (例: "次停留所案内", "到着・開扉放送") */
  name: string;
  /** 停留所データ表の各行で個別に指定するかどうかのフラグ */
  linkedToCsvStop?: boolean;
  /** 空欄（未指定）の停留所で、直前の停留所の音声を引き継ぐかどうか（運賃表・行先案内型） */
  inheritPrevious?: boolean;
  /** 全停留所共通または初期値となる AudioAsset ID または "group:<番号>" */
  defaultItemId?: string;
  /** 停留所番号から AudioAsset ID または "group:<番号>" へのマップ（"__NONE__" で明示的に無音化） */
  items: Record<string, string>;
}

/** 車内LCDの1枚分のスライド定義 */
export interface LcdSlide {
  /** ベース画像の ImageAsset ハッシュID */
  baseImageId: string;
  /** ループ再生時の表示秒数 */
  durationSec: number;
  /** 重ねて表示する LayerSlot のキー配列（配列順＝下から重ねる順） */
  visibleLayers: string[];
  /** スライド個別に特定のレイヤー番号を固定表示する場合の上書きマップ */
  layerOverrides?: Record<string, number>;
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

/** レイヤー番号の操作指示値（番号指定、"+1" で進める、null で非表示） */
export type LayerOperationValue = number | "+1" | null;

/** 1停留所あたりの共通進行パターンの1フェーズ定義 */
export interface ProgressionPhase {
  /** フェーズID */
  id: string;
  /** 車載器上に表示するフェーズ名（例: "案内", "到着 (ドア開)", "発車 (ドア閉)"） */
  label: string;
  /** このフェーズで切り替えるLCDグループ番号（undefinedで変更なし） */
  lcdGroupNo?: number;
  /** このフェーズで再生する AudioSlot キーの配列（チェックボックスONの項目） */
  playAudioSlots: string[];
  /** 始発停留所（#0）でこのフェーズを実行するかどうか */
  applyAtFirstStop: boolean;
  /** 途中停留所（#1〜#N-1）でこのフェーズを実行するかどうか */
  applyAtMiddleStops: boolean;
  /** 終点停留所（#N）でこのフェーズを実行するかどうか */
  applyAtLastStop: boolean;
}

/** 1回のメイン操作（右矢印キー等）で実行されるアクションステップ（自動合成後または例外差し込み用） */
export interface ActionStep {
  /** ステップ番号（1始まりの連番） */
  stepNo: number;
  /** 車載器上に表示するステップラベル */
  label: string;
  /** 自動生成元の進行フェーズID（ランタイム参照用） */
  phaseId?: string;
  /** 例外アクションの差し込み位置（-1: 始発の前, 0〜N: 指定停留所インデックスの直後） */
  insertAfterStopIdx?: number;
  /** ダイヤ表示の停留所インデックス指定、または "+1" で1つ進める */
  setStopIndex?: number | "+1";
  /** マスター停留所配列におけるインデックス（区間便・通過便での音声・レイヤー解決用） */
  masterStopIndex?: number;
  /** 各画像レイヤースロットの番号更新指示 */
  setLayers?: Record<string, LayerOperationValue>;
  /** このステップで鳴らす音声スロットキー配列（チェックボックス方式） */
  playAudioSlots?: string[];
  /** 旧仕様互換または例外ステップ直接指定用の単体音声ID / "group:<番号>" */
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
  /** 割り込み時に再生する音声スロットキー配列（チェックボックス方式） */
  playAudioSlots: string[];
  /** 直接指定の音声IDまたは "group:<番号>" */
  playAudioId?: string;
}

/** 路線・方向ごとのプリセット全体構造 (preset.json) */
export interface RoutePreset {
  meta: {
    /** プリセット名（路線・方向名） */
    name: string;
    /** 路線名（表示用、未設定時は空文字） */
    routeName?: string;
    /** 路線カラー（#RRGGBB形式、未設定時は既定グリーン） */
    routeColor?: string;
    /** カスタムテーマ／アクセントカラー（#RRGGBB形式、未設定時は既定グリーン） */
    customColor?: string;
  };
  images: Record<string, ImageAsset>;
  layerSlots: Record<string, LayerSlot>;
  audios: Record<string, AudioAsset>;
  audioGroups?: Record<string, AudioGroup>;
  audioSlots: Record<string, AudioSlot>;
  lcdGroups: Record<string, LcdGroup>;
  /** 停留所インデックス -> (フェーズID -> 上書きするLCDグループ番号) のマップ */
  stopLcdOverrides?: Record<string, Record<string, number>>;
  /** 共通の進行フェーズ定義配列 */
  progressionPhases: ProgressionPhase[];
  /** 例外差し込みアクションステップ配列（旧プリセット読込時はレガシーステップを保持） */
  actions: ActionStep[];
  /** ショートカット割り込みアクション配列 */
  interrupts: InterruptAction[];
}

/** アクションステップ畳み込み計算後の解決済み状態 */
export interface ResolvedActionState {
  stopIndex: number;
  /** マスター停留所配列におけるインデックス */
  masterStopIndex: number;
  lcdGroupNo: string;
  layerIndices: Record<string, number | null>;
}

// --- Timetable Types ---

/** 1つの停留所における到着・発車予定時刻 */
export interface StopSchedule {
  name: string;
  arrival: string | null;
  departure: string | null;
  /** CSV全体のマスター停留所リストにおけるインデックス */
  masterIndex?: number;
}

/** 1便分の運行ダイヤ情報 */
export interface BusTrip {
  trainNumber: string;
  operationDay: string;
  operationNumber: string;
  destination: string;
  stops: StopSchedule[];
}

// --- Archive & App State Types ---

/** メモリ上に保持する展開済みアーカイブデータ */
export interface LoadedArchive {
  preset: RoutePreset;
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

/** Rust側ローカルHTTPサーバーへ同期するLCD・音声状態のペイロード */
export interface LcdSyncPayload {
  preset: RoutePreset | null;
  groupNo: string;
  slideIdx: number;
  layerIndices: Record<string, LayerOperationValue>;
  playingAudioFiles?: string[];
  audioNonce?: number;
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

/** VR オーバーレイパネルから送出される操作アクション ID */
export type VrOverlayActionId =
  "step_next" | "step_prev" | "skip_stop" | "cycle_preset";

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
