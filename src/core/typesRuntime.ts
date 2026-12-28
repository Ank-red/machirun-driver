/** 配信・マイク割り込み・VR オーバーレイ・車載器操作状態の型定義 */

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
  /**
   * Windows: 物理マイクID（"" = 既定マイク, "**NONE**" = 放送音声のみ） / Linux: 接続先ノードID（"" =
   * VRChat自動検出）
   */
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
  /** パネル内に自動ズームミニマップを表示するか（既定 `true`、既存保存データ互換） */
  showMap?: boolean;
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
