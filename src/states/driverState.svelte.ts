import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArchiveService } from "../core/archive";
import { AudioPlayerService } from "../core/audioPlayer";
import {
  computeLcdRenderStateKey,
  LcdImageCache,
  OffscreenLcdRasterizer,
} from "../core/lcdRenderer";
import { IS_TAURI, LcdSyncService } from "../core/lcdSync";
import { MIC_INJECT_NO_MIC_ID, MicInjectService } from "../core/micInject";
import { PresetService } from "../core/preset";
import { StreamService } from "../core/stream";
import { TimetableService } from "../core/timetable";
import type {
  ActionStep,
  AvailableUpdateInfo,
  BusTrip,
  DirectionId,
  DriverControlState,
  DriverVrPanelState,
  LayerOperationValue,
  LcdVariableMap,
  LoadedPresetItem,
  MasterStop,
  MicInjectDeviceOption,
  MicInjectSettings,
  MicInjectStatus,
  RoutePreset,
  ServicePattern,
  StopSchedule,
  StreamSettings,
  StreamStatus,
  UpdateProgressEvent,
} from "../core/types";
import { UpdaterService } from "../core/updater";

/** 車載器アプリの表示ビュー種別 */
export type DriverViewMode = "driver" | "editor" | "settings" | "info";

/** グローバルキー監視の ON/OFF を保存する localStorage キー */
const GLOBAL_KEYS_STORAGE_KEY = "machirun_driver_global_keys_enabled";

/** localStorage からグローバルキー監視の初期設定を読み込む（未設定時は ON） */
function loadGlobalKeysEnabled(): boolean {
  try {
    return localStorage.getItem(GLOBAL_KEYS_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

/** 指定プリセットに未保存の変更があるか判定する */
function isPresetItemDirty(item: LoadedPresetItem): boolean {
  return (
    ArchiveService.createSnapshot(item.preset, item.timetableCsv) !==
    item.savedSnapshot
  );
}

/**
 * 車載器アプリケーション全体の状態管理・運行ロジック・Canvas LCD フレーム同期・Tauri連携を担うクラス
 */
export class DriverState {
  /** 車載器運行用の音声プレイヤーインスタンス */
  private readonly driverAudioPlayer = new AudioPlayerService();

  /** 配信フレーム用の画像デコードキャッシュ */
  private readonly lcdImageCache: LcdImageCache;

  /** バックグラウンド動作保証のオフスクリーン Canvas ラスタライザ */
  private readonly offscreenRasterizer = new OffscreenLcdRasterizer();

  /** 画面リロード進行中フラグ（ブラウザ版 beforeunload 二重確認防止） */
  private isReloading = false;

  // --- View & Preset Collection State ---

  /** 現在選択されている画面ビュー */
  currentView = $state<DriverViewMode>("driver");

  /** 読み込み済みの `.mchrn` プリセット一覧 */
  loadedPresets = $state<LoadedPresetItem[]>([]);

  /** 現在アクティブなプリセットのID */
  activePresetId = $state<string>("");

  /** プリセットファイルの読み込み中フラグ */
  isLoadingPresets = $state<boolean>(false);

  /** 移動・削除により読み込めなかったファイル等の通知メッセージ */
  missingFilesNotice = $state<string>("");

  /** 利用可能なアップデート情報（同一メジャー内の通常更新） */
  availableUpdate = $state<AvailableUpdateInfo | null>(null);

  /** 利用可能な大型アップデート情報（メジャーバージョン引き上げ） */
  availableMajorUpdate = $state<AvailableUpdateInfo | null>(null);

  /** アップデートのダウンロード・インストール進行中フラグ */
  isUpdating = $state<boolean>(false);

  /** アップデートのダウンロード進捗率 (0〜100) */
  updateProgress = $state<number>(0);

  /** アップデートのダウンロード進捗詳細 */
  updateProgressEvent = $state<UpdateProgressEvent | null>(null);

  // --- Driver Operation State (v2: Pattern / Direction / Trip) ---

  /** 運行パターンの選択モード（auto: 営業日自動選択 / manual: 手動選択） */
  patternSelectionMode = $state<"auto" | "manual">("auto");

  /** 手動選択時の運行パターンID */
  manualPatternId = $state<string>("");

  /** 選択中の運行方向（下り/上り） */
  selectedDirection = $state<DirectionId>("outbound");

  /** 選択中の運行便インデックス（パターン＆方向フィルタ後配列内） */
  selectedTripIdx = $state<number>(0);

  /** 現在の停留所インデックス（選択中便の停車リスト基準） */
  currentStopIdx = $state<number>(0);

  /** 現在のマスター停留所インデックス（当該方向のマスター停留所配列基準） */
  currentMasterStopIdx = $state<number>(0);

  /** 現在のアクションステップインデックス（-1は運行準備中） */
  currentActionIdx = $state<number>(-1);

  /** 配信・マイク割り込み側で再生トリガーをかける音声ファイル名配列 */
  currentPlayingAudioFiles = $state<string[]>([]);

  /** 放送音声再生トリガー用単調増加カウンタ */
  audioNonce = $state<number>(0);

  /** 現在表示中のLCDグループ番号 */
  activeLcdGroupNo = $state<string>("1");

  /** 現在表示中のLCDスライドインデックス */
  activeLcdSlideIdx = $state<number>(0);

  /** 現在の各レイヤースロット番号マップ */
  activeLayerIndices = $state<Record<string, LayerOperationValue>>({
    stop: 0,
    fare: 0,
  });

  /** 画像デコード完了検知用のリアクティブリビジョン */
  lcdImageCacheRev = $state<number>(1);

  /** 現在時刻 */
  now = $state<Date>(new Date());

  /** アプリ全体のミュート状態 */
  isMuted = $state<boolean>(false);

  /** バックグラウンドでのグローバルキー監視（device_query）の有効／無効 */
  globalKeysEnabled = $state<boolean>(loadGlobalKeysEnabled());

  /** 直接RTMP配信の設定 */
  streamSettings = $state<StreamSettings>(StreamService.loadSettings());

  /** 直接RTMP配信の稼働ステータス */
  streamStatus = $state<StreamStatus>({
    isStreaming: false,
    rtmpUrl: "",
    lastError: "",
    ffmpegAvailable: false,
  });

  /** 配信開始・停止の切り替え中フラグ */
  isTogglingStream = $state(false);

  /** マイク割り込み放送（補助モード）の設定 */
  micInjectSettings = $state<MicInjectSettings>(
    MicInjectService.loadSettings(),
  );

  /** マイク割り込み放送の稼働ステータス */
  micInjectStatus = $state<MicInjectStatus>(
    MicInjectService.createInitialStatus(),
  );

  /** マイク割り込み放送の選択候補（Windows: 物理マイク / Linux: PipeWireノード） */
  micInjectTargets = $state<MicInjectDeviceOption[]>([]);

  /** マイク割り込み放送の ON/OFF 切り替え中フラグ */
  isTogglingMicInject = $state(false);

  /** マイク割り込み放送のデバイス／ノード再検出中フラグ */
  isRefreshingMicInject = $state(false);

  // --- Derived ---

  /** 現在アクティブなプリセットアイテム */
  readonly activeItem: LoadedPresetItem | null;

  /** アクティブなプリセット構造 */
  readonly preset: RoutePreset;

  /** アクティブな画像 Object URL マップ */
  readonly imageUrls: Record<string, string>;

  /** アクティブな音声バイナリマップ */
  readonly audioBlobs: Record<string, Uint8Array>;

  /** アクティブな音声Object URLマップ */
  readonly audioUrls: Record<string, string>;

  /** 営業日ルールに基づき自動判定された運行パターンID */
  readonly autoPatternId: string;

  /** 現在有効な運行パターンID */
  readonly activePatternId: string;

  /** 現在有効な運行パターン定義 */
  readonly activePattern: ServicePattern | null;

  /** 運行パターン切替ドロップダウン用選択肢 */
  readonly patternOptions: { value: string; label: string }[];

  /** 運行パターン切替ドロップダウンの現在選択値（"__AUTO__" またはパターンID） */
  readonly patternSelectValue: string;

  /** 方向切替用の情報一覧 */
  readonly directionOptions: {
    id: DirectionId;
    label: string;
    tripCount: number;
  }[];

  /** 現在選択中方向のマスター停留所配列 */
  readonly masterStops: MasterStop[];

  /** 現在の運行パターン・方向で運行する便リスト */
  readonly activeTrips: BusTrip[];

  /** 現在選択されている便データ */
  readonly currentTrip: BusTrip | null;

  /** 現在表示中の停留所スケジュール */
  readonly currentStop: StopSchedule | null;

  /** 停留所データと開閉サイクル・子階層上書きから自動構築された実行用アクションステップ配列 */
  readonly effectiveActions: ActionStep[];

  /** 実行可能なアクションステップが存在するかどうか */
  readonly hasPresetActions: boolean;

  /** 終点（最終アクションステップ完了状態）に到達しているか */
  readonly isAtTerminalComplete: boolean;

  /** 終点到達時に提案する連続する次便（逆方向折り返し含む） */
  readonly nextContinuousTrip: BusTrip | null;

  /** 次便継続ボタンに表示する整形済みラベル */
  readonly nextContinuousTripLabel: string;

  /** ボタン・VR 表示向けの短い次便ラベル */
  readonly nextContinuousTripShortLabel: string;

  /** 車載器・VR オーバーレイ共通の進行ボタン状態 */
  readonly controlState: DriverControlState;

  /** 現在の運行状態から解決された LCD 動的変数マップ */
  readonly lcdVariables: LcdVariableMap;

  /** 現在アクティブなプリセットに未保存の変更があるかどうか */
  readonly isDirty: boolean;

  /** 読み込み済みのいずれかのプリセットに未保存の変更があるかどうか */
  readonly hasAnyDirtyPreset: boolean;

  /** ヘッダーに表示するグローバルキー監視トグルの表示情報 */
  readonly globalKeysHeaderBadge: {
    buttonClass: string;
    icon: string;
    tooltip: string;
  };

  /** ヘッダーに表示するマイク割り込み放送ステータスアイコンの表示情報 */
  readonly micInjectHeaderBadge: {
    buttonClass: string;
    icon: string;
    tooltip: string;
  };

  /** 運行便選択ドロップダウン用の選択肢一覧 */
  readonly tripOptions: { value: number; label: string }[];

  /** 読み込み済みプリセット選択ドロップダウン用の選択肢一覧 */
  readonly presetOptions: { value: string; label: string }[];

  /** 次の停留所スキップ先の停留所インデックス（スキップ不可時は null） */
  readonly nextSkipStopIdx: number | null;

  /** 次の停留所へスキップ可能かどうか */
  readonly canSkipNextStop: boolean;

  /** 次の停留所スキップ先の停留所名（スキップ不可時は空文字） */
  readonly nextSkipStopName: string;

  /** VR オーバーレイ等から安全にプリセット循環切替を実行できるかどうか */
  readonly canCyclePreset: boolean;

  /** Rust 側 VR 手首パネル描画へ同期するための状態スナップショット */
  readonly vrPanelState: DriverVrPanelState;

  /** VR パネルへ渡す現在時刻（HH:MM、分が変わったときだけ更新される） */
  readonly currentClockLabel: string;

  constructor() {
    this.lcdImageCache = new LcdImageCache(() => {
      this.lcdImageCacheRev = this.lcdImageCache.getRevision();
    });

    this.activeItem = $derived(
      this.loadedPresets.find((p) => p.id === this.activePresetId) ??
        this.loadedPresets[0] ??
        null,
    );

    this.preset = $derived(
      this.activeItem?.preset ?? PresetService.createDefault(),
    );

    this.imageUrls = $derived(this.activeItem?.imageUrls ?? {});
    this.audioBlobs = $derived(this.activeItem?.audioBlobs ?? {});
    this.audioUrls = $derived(this.activeItem?.audioUrls ?? {});

    // 午前4時未満を前日扱いする営業日キー（1日1回のみ変化し、毎秒のパターン再計算を回避）
    const businessDateKey = $derived.by(() => {
      const d = new Date(this.now.getTime());
      if (d.getHours() < 4) {
        d.setDate(d.getDate() - 1);
      }
      return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    });

    this.autoPatternId = $derived.by(() => {
      const [year, month, day] = businessDateKey.split("-").map(Number);
      // 営業日確定済みの正午 Date を渡すことで午前4時境界の二重補正を防ぐ
      return TimetableService.resolveAutoServicePatternId(
        this.preset.servicePatterns,
        new Date(year, month, day, 12, 0, 0),
      );
    });

    this.activePatternId = $derived.by(() => {
      if (this.patternSelectionMode === "manual") {
        const exists = this.preset.servicePatterns.some(
          (p) => p.id === this.manualPatternId,
        );
        if (exists) return this.manualPatternId;
      }
      return this.autoPatternId;
    });

    this.activePattern = $derived(
      this.preset.servicePatterns.find((p) => p.id === this.activePatternId) ??
        this.preset.servicePatterns[0] ??
        null,
    );

    this.patternSelectValue = $derived(
      this.patternSelectionMode === "auto" ? "__AUTO__" : this.activePatternId,
    );

    this.patternOptions = $derived.by(() => {
      const autoPat = this.preset.servicePatterns.find(
        (p) => p.id === this.autoPatternId,
      );
      const autoLabel = autoPat ? `自動 (${autoPat.name})` : "自動";
      return [
        { value: "__AUTO__", label: autoLabel },
        ...this.preset.servicePatterns.map((p) => ({
          value: p.id,
          label: p.name,
        })),
      ];
    });

    this.directionOptions = $derived(
      (["outbound", "inbound"] as const).map((dir) => ({
        id: dir,
        label:
          this.preset.directions[dir]?.label ||
          (dir === "inbound" ? "上り" : "下り"),
        tripCount: this.preset.trips.filter(
          (t) => t.patternId === this.activePatternId && t.direction === dir,
        ).length,
      })),
    );

    this.masterStops = $derived(
      this.preset.directions[this.selectedDirection]?.stops ?? [],
    );

    this.activeTrips = $derived(
      this.preset.trips.filter(
        (t) =>
          t.patternId === this.activePatternId &&
          t.direction === this.selectedDirection,
      ),
    );

    this.currentTrip = $derived(this.activeTrips[this.selectedTripIdx] ?? null);

    this.currentStop = $derived(
      this.currentTrip?.stops[this.currentStopIdx] ?? null,
    );

    this.effectiveActions = $derived(
      PresetService.buildEffectiveActions(
        this.preset,
        this.selectedDirection,
        this.currentTrip?.stops,
      ),
    );

    this.hasPresetActions = $derived(this.effectiveActions.length > 0);

    this.isAtTerminalComplete = $derived(
      this.currentTrip !== null &&
        this.hasPresetActions &&
        this.currentActionIdx >= this.effectiveActions.length - 1,
    );

    this.nextContinuousTrip = $derived(
      this.isAtTerminalComplete && this.currentTrip
        ? TimetableService.findNextContinuousTrip(
            this.preset.trips,
            this.currentTrip,
          )
        : null,
    );

    this.nextContinuousTripLabel = $derived.by(() => {
      const next = this.nextContinuousTrip;
      if (!next) return "";
      const dirLabel =
        this.preset.directions[next.direction]?.label ||
        (next.direction === "inbound" ? "上り" : "下り");
      const firstDep = next.stops[0]?.departure ?? next.stops[0]?.arrival ?? "";
      const timeSuffix = firstDep ? ` ${firstDep}` : "";
      const destLabel = next.destination ? ` ${next.destination}` : "";
      return `[${dirLabel}] ${next.tripNumber}便${destLabel}${timeSuffix}`;
    });

    this.nextContinuousTripShortLabel = $derived.by(() => {
      const next = this.nextContinuousTrip;
      if (!next) return "";
      const destLabel = next.destination ? ` ${next.destination}` : "";
      return `${next.tripNumber}便${destLabel}`.trim();
    });

    this.controlState = $derived(
      PresetService.resolveDriverControlState({
        preset: this.preset,
        effectiveActions: this.effectiveActions,
        tripStops: this.currentTrip?.stops ?? [],
        currentActionIdx: this.currentActionIdx,
        currentStopIdx: this.currentStopIdx,
        nextContinuousTripShortLabel: this.nextContinuousTripShortLabel,
      }),
    );

    this.currentClockLabel = $derived(
      `${String(this.now.getHours()).padStart(2, "0")}:${String(this.now.getMinutes()).padStart(2, "0")}`,
    );

    this.lcdVariables = $derived(
      PresetService.resolveLcdVariables({
        preset: this.preset,
        direction: this.selectedDirection,
        pattern: this.activePattern,
        trip: this.currentTrip,
        stopIndex: this.currentStopIdx,
        masterStopIndex: this.currentMasterStopIdx,
        currentTime: this.currentClockLabel,
      }),
    );

    this.isDirty = $derived(
      this.activeItem ? isPresetItemDirty(this.activeItem) : false,
    );

    // アクティブプリセットの dirty 結果を再利用し、編集中スナップショット生成の重複を避ける
    this.hasAnyDirtyPreset = $derived.by(() => {
      if (this.isDirty) return true;
      const activeId = this.activePresetId;
      return this.loadedPresets.some(
        (item) => item.id !== activeId && isPresetItemDirty(item),
      );
    });

    this.globalKeysHeaderBadge = $derived.by(() => {
      if (!IS_TAURI) {
        return {
          buttonClass: "border small",
          icon: "keyboard",
          tooltip: "画面フォーカス中のみキーボード操作が有効",
        };
      }
      if (this.globalKeysEnabled) {
        return {
          buttonClass: "primary small",
          icon: "keyboard",
          tooltip: "グローバルキー監視: ON",
        };
      }
      return {
        buttonClass: "border small",
        icon: "keyboard_off",
        tooltip: "グローバルキー監視: OFF",
      };
    });

    this.micInjectHeaderBadge = $derived.by(() => {
      const s = this.micInjectStatus;
      if (s.isActive && s.isConnected) {
        const detail = s.connectedTargetName
          ? ` / ${s.connectedTargetName}`
          : "";
        return {
          buttonClass: "primary small",
          icon: "mic",
          tooltip: `マイク割り込み放送: 稼働中${detail}`,
        };
      }
      if (s.isActive) {
        return {
          buttonClass: "secondary small",
          icon: "mic",
          tooltip: "マイク割り込み放送: VRChat 起動待ち",
        };
      }
      return {
        buttonClass: "border small",
        icon: "mic_off",
        tooltip: "マイク割り込み放送: OFF",
      };
    });

    this.tripOptions = $derived(
      this.activeTrips.map((trip, idx) => {
        const dep = trip.stops[0]?.departure ?? trip.stops[0]?.arrival ?? "";
        const opStr = trip.operationNumber ? ` (${trip.operationNumber})` : "";
        const depStr = dep ? ` ${dep}` : "";
        const destStr = trip.destination ? ` ${trip.destination}` : "";
        return {
          value: idx,
          label: `${trip.tripNumber}便${destStr}${depStr}${opStr}`,
        };
      }),
    );

    this.presetOptions = $derived(
      this.loadedPresets.map((p) => ({
        value: p.id,
        label: `${isPresetItemDirty(p) ? "● " : ""}${p.fileName}`,
      })),
    );

    this.nextSkipStopIdx = $derived(
      this.currentTrip && this.hasPresetActions
        ? PresetService.findNextStopIndex(
            this.preset,
            this.effectiveActions,
            this.currentActionIdx,
            this.currentStopIdx,
            this.currentTrip.stops.length,
          )
        : null,
    );

    this.canSkipNextStop = $derived(this.nextSkipStopIdx !== null);

    this.nextSkipStopName = $derived(
      this.nextSkipStopIdx !== null
        ? (this.currentTrip?.stops[this.nextSkipStopIdx]?.name ?? "")
        : "",
    );

    this.canCyclePreset = $derived(
      this.currentView === "driver" &&
        !this.isDirty &&
        this.loadedPresets.length > 1,
    );

    this.vrPanelState = $derived.by((): DriverVrPanelState => {
      const totalActions = this.effectiveActions.length;
      const totalStops = this.currentTrip?.stops.length ?? 0;
      const currentStep =
        this.currentActionIdx >= 0
          ? (this.effectiveActions[this.currentActionIdx] ?? null)
          : null;
      const nextStep = this.effectiveActions[this.currentActionIdx + 1] ?? null;
      const canContinueNext =
        this.isAtTerminalComplete && this.nextContinuousTrip !== null;

      const ctrl = this.controlState;
      const primaryNextLabel = ctrl.canPrimaryNext
        ? `${ctrl.nextButtonLabel} ▶`
        : ctrl.nextButtonLabel;

      return {
        presetName: this.activeItem
          ? this.preset.meta.name || this.activeItem.fileName
          : "",
        stopName: this.currentStop?.name ?? "",
        stopIndex: this.currentStopIdx,
        totalStops,
        actionIndex: this.currentActionIdx,
        totalActions,
        currentStepLabel: currentStep?.label ?? "",
        nextStepLabel: canContinueNext
          ? `次便 ${this.nextContinuousTripShortLabel}`
          : (nextStep?.label ?? ""),
        nextSkipStopName: this.nextSkipStopName,
        canAdvance:
          this.currentTrip !== null &&
          this.hasPresetActions &&
          (this.currentActionIdx < totalActions - 1 || canContinueNext),
        canRetreat: this.hasPresetActions && this.currentActionIdx > -1,
        canSkipStop: this.canSkipNextStop,
        canCyclePreset: this.canCyclePreset,
        doorOperationEnabled: ctrl.doorOperationEnabled,
        canDoorOpen: ctrl.canDoorOpen,
        canDoorClose: ctrl.canDoorClose,
        isDoorOpen: ctrl.isDoorOpen,
        primaryNextLabel,
        canPrimaryNext: ctrl.canPrimaryNext,
        isDirty: this.isDirty,
        isStreaming: this.streamStatus.isStreaming,
        isMicActive: this.micInjectStatus.isActive,
        isMicConnected: this.micInjectStatus.isConnected,
        loadedPresetCount: this.loadedPresets.length,
        inDriverView: this.currentView === "driver",
        scheduledArrival: this.currentStop?.arrival ?? "",
        scheduledDeparture: this.currentStop?.departure ?? "",
        currentTime: this.currentClockLabel,
      };
    });
  }

  // --- Lifecycle ---

  /**
   * 起動時のイベント監視・前回ファイル復元・タイマーを開始し、クリーンアップ関数を返す
   */
  mount(): () => void {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (this.activeItem) {
          this.handleSaveActivePreset(e.shiftKey);
        }
        return;
      }

      if (
        e.key === "F5" ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r")
      ) {
        e.preventDefault();
        if (!e.repeat) {
          void this.handleReloadApp();
        }
        return;
      }

      if (this.currentView !== "driver") return;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (this.isShortcutBlockedByUi()) return;

      const keyCode =
        e.shiftKey && e.code === "ArrowRight" ? "Shift+ArrowRight" : e.code;
      const isStepKey =
        keyCode === "ArrowRight" ||
        keyCode === "ArrowLeft" ||
        keyCode === "Shift+ArrowRight";
      const isInterruptKey =
        !e.shiftKey &&
        (this.preset.interrupts ?? []).some(
          (intr) => intr.shortcutKey === e.code,
        );
      if (!isStepKey && !isInterruptKey) return;

      e.preventDefault();

      if ((!IS_TAURI || !this.globalKeysEnabled) && !e.repeat) {
        this.dispatchDriverKey(keyCode);
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    const handleBeforeUnload = (e: BeforeUnloadEvent): void => {
      if (this.isReloading || !this.hasAnyDirtyPreset) return;
      e.preventDefault();
      e.returnValue = "";
    };
    if (!IS_TAURI) {
      window.addEventListener("beforeunload", handleBeforeUnload);
    }

    if (IS_TAURI) {
      void this.syncGlobalKeysToRust();
    }

    UpdaterService.checkAllUpdates().then((summary) => {
      this.availableUpdate = summary.sameMajor;
      this.availableMajorUpdate = summary.majorUpgrade;
    });

    const recentPaths = ArchiveService.loadRecentPaths();
    if (recentPaths.length > 0) {
      this.isLoadingPresets = true;
      ArchiveService.readFilesByPaths(recentPaths)
        .then(({ loaded, missing }) => {
          this.registerRawFiles(loaded, false);
          if (missing.length > 0) {
            const names = missing
              .map((p) => p.split(/[/\\]/).pop() ?? p)
              .join(", ");
            this.showNotice(
              `移動または削除されたファイルをスキップしました: ${names}`,
            );
            ArchiveService.saveRecentPaths(
              this.loadedPresets.map((p) => p.filePath),
            );
          }
        })
        .finally(() => {
          this.isLoadingPresets = false;
        });
    }

    const timer = setInterval(() => {
      this.now = new Date();
    }, 1000);

    let disposed = false;
    let unlistenKey: (() => void) | null = null;
    if (IS_TAURI) {
      listen<string>("global-key", (event) => {
        if (!this.globalKeysEnabled) return;
        this.dispatchDriverKey(event.payload);
      })
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlistenKey = fn;
          }
        })
        .catch(() => {});
    }

    StreamService.getStatus().then((s) => {
      this.streamStatus = s;
    });

    void this.refreshMicInjectInfo();

    const streamPoll = setInterval(() => {
      if (this.streamStatus.isStreaming) {
        StreamService.getStatus().then((s) => {
          if (!s.isStreaming && s.lastError) {
            this.showNotice(`配信が停止しました: ${s.lastError}`);
          }
          this.streamStatus = s;
        });
      }
      if (this.micInjectStatus.isActive) {
        const prev = this.micInjectStatus;
        MicInjectService.getStatus().then((s) => {
          if (!s.isActive && s.lastError) {
            this.showNotice(`マイク割り込み放送が停止しました: ${s.lastError}`);
          } else if (s.platform === "linux" && s.isActive) {
            if (!prev.isConnected && s.isConnected) {
              this.showNotice(
                `マイク割り込み放送が ${s.connectedTargetName || "ターゲット"} へ自動接続されました`,
              );
            } else if (prev.isConnected && !s.isConnected) {
              this.showNotice(
                "接続先が終了したため待機モードに戻りました（再起動すると自動再接続します）",
              );
            } else if (
              prev.isConnected &&
              s.isConnected &&
              prev.connectedTargetName &&
              s.connectedTargetName &&
              prev.connectedTargetName !== s.connectedTargetName
            ) {
              this.showNotice(
                `マイク割り込み放送の接続先を ${s.connectedTargetName} へ再接続しました`,
              );
            }
          }
          this.micInjectStatus = s;
        });
      }
    }, 3000);

    return () => {
      disposed = true;
      window.removeEventListener("keydown", handleKeyDown);
      if (!IS_TAURI) {
        window.removeEventListener("beforeunload", handleBeforeUnload);
      }
      clearInterval(timer);
      clearInterval(streamPoll);
      unlistenKey?.();
      this.lcdImageCache.dispose();
    };
  }

  /**
   * 現在のプリセットの画像キャッシュを同期する
   */
  syncImageCache(): void {
    this.lcdImageCache.syncUrls(this.imageUrls);
  }

  /**
   * RTMP 配信稼働中（または開始直前）かつ描画状態キーが変化した瞬間のみ、
   * 1280×720 RGBA 生フレームを OffscreenCanvas でラスタライズして Rust Raw IPC (`push_lcd_frame`) へ送信する
   */
  syncLcdFrame(force: boolean = false): Promise<void> {
    if (!force && !this.streamStatus.isStreaming) {
      return Promise.resolve();
    }

    const isStandby =
      !this.activeItem || (this.hasPresetActions && this.currentActionIdx < 0);
    const group = this.preset.lcdGroups[this.activeLcdGroupNo];
    const slide = isStandby
      ? undefined
      : (group?.slides[this.activeLcdSlideIdx] ?? group?.slides[0]);

    const layerSlots = $state.snapshot(this.preset.layerSlots);
    const activeLayerIndices = $state.snapshot(this.activeLayerIndices);
    const slideSnapshot = slide ? $state.snapshot(slide) : undefined;
    const variables = $state.snapshot(this.lcdVariables);
    const direction = this.selectedDirection;

    const renderKey = computeLcdRenderStateKey({
      isStandby,
      slide: slideSnapshot,
      variables,
      layerSlots,
      activeLayerIndices,
      direction,
      imageCacheRevision: this.lcdImageCacheRev,
    });

    return LcdSyncService.pushFrameIfChanged(
      renderKey,
      () =>
        this.offscreenRasterizer.rasterize(slideSnapshot, {
          variables,
          layerSlots,
          activeLayerIndices,
          direction,
          getImage: (hashId) => this.lcdImageCache.get(hashId),
        }),
      force,
    );
  }

  /**
   * 音声アセットキャッシュを登録したうえで、放送音声トリガーのみを Rust 側へ送信する
   */
  private dispatchAudioToRust(): void {
    const isStandby = this.hasPresetActions && this.currentActionIdx < 0;
    if (isStandby) return;
    void LcdSyncService.registerAudioBlobs(this.audioBlobs);
    void LcdSyncService.dispatchBroadcastAudio({
      playingAudioFiles: $state.snapshot(this.currentPlayingAudioFiles),
      audioNonce: this.audioNonce,
    });
  }

  // --- Pattern / Direction / Trip Selection ---

  /**
   * 運行パターン選択を切り替える（"__AUTO__" で自動選択へ戻す）
   */
  selectServicePattern(value: string): void {
    if (value === "__AUTO__") {
      this.patternSelectionMode = "auto";
    } else {
      this.patternSelectionMode = "manual";
      this.manualPatternId = value;
    }
    this.selectedTripIdx = 0;
    this.applyStepAt(-1, false);
  }

  /**
   * 運行方向（下り／上り）を切り替える
   */
  selectDirection(direction: DirectionId): void {
    if (this.selectedDirection === direction) return;
    this.selectedDirection = direction;
    this.selectedTripIdx = 0;
    this.applyStepAt(-1, false);
  }

  /**
   * 終点完了後に検出された連続する次便（折り返し運用含む）へワンタップで継続移行する
   */
  continueToNextTrip(): void {
    const next = this.nextContinuousTrip;
    if (!next) return;

    const nextLabel = this.nextContinuousTripLabel;
    this.selectedDirection = next.direction;

    const targetList = this.preset.trips.filter(
      (t) =>
        t.patternId === this.activePatternId && t.direction === next.direction,
    );
    const nextIdx = targetList.findIndex((t) => t.id === next.id);
    this.selectedTripIdx = nextIdx >= 0 ? nextIdx : 0;
    this.applyStepAt(-1, false);
    this.showNotice(`次便へ継続しました: ${nextLabel}`);
  }

  // --- Handlers & Methods ---

  /**
   * 通知スナックバーを一定時間表示する
   */
  showNotice(message: string): void {
    this.missingFilesNotice = message;
    setTimeout(() => {
      if (this.missingFilesNotice === message) {
        this.missingFilesNotice = "";
      }
    }, 5000);
  }

  /**
   * 検出された通常アップデート（同一メジャー内のパッチ・マイナー更新）をダウンロードして適用する
   */
  async handleApplyUpdate(): Promise<void> {
    if (!this.availableUpdate || this.isUpdating) return;
    if (this.hasAnyDirtyPreset) {
      const ok = await ArchiveService.confirmDiscardChanges(
        "未保存の変更があります。アップデートを実行して再起動しますか？",
      );
      if (!ok) return;
    }

    this.isUpdating = true;
    this.updateProgress = 0;
    this.updateProgressEvent = {
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0,
    };
    await ArchiveService.syncUnsavedState(false);
    try {
      await UpdaterService.downloadAndInstall((progress) => {
        this.updateProgress = progress.percent;
        this.updateProgressEvent = progress;
      }, "same-major");
    } catch (err) {
      console.error("Update install failed:", err);
      this.showNotice(
        `アップデートの適用に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
      this.isUpdating = false;
      void ArchiveService.syncUnsavedState(this.hasAnyDirtyPreset);
    }
  }

  /**
   * 検出された大型アップデート（メジャーバージョン引き上げ）を確認ダイアログ経由で適用する
   */
  async handleApplyMajorUpdate(): Promise<void> {
    if (!this.availableMajorUpdate || this.isUpdating) return;
    if (this.availableUpdate) {
      this.showNotice(
        `同じメジャーバージョンの更新 (v${this.availableUpdate.version}) が利用可能です。先にそちらを優先適用してください`,
      );
      return;
    }

    const targetVersion = this.availableMajorUpdate.version;
    const confirmMessage = this.hasAnyDirtyPreset
      ? `未保存の変更があります。また v${targetVersion} はメジャーバージョンを引き上げる大型アップデートであり、データ形式や操作方法に大きな変更が含まれる場合があります。変更を破棄して大型アップデートを適用・再起動しますか？`
      : `大型アップデート (v${__APP_VERSION__} → v${targetVersion}) を適用します。メジャーバージョンの引き上げにはデータ形式や操作方法の大きな変更が含まれる場合があります。内容をご確認のうえ、適用して再起動しますか？`;

    const ok = await ArchiveService.confirmDiscardChanges(confirmMessage);
    if (!ok) return;

    this.isUpdating = true;
    this.updateProgress = 0;
    this.updateProgressEvent = {
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0,
    };
    await ArchiveService.syncUnsavedState(false);
    try {
      await UpdaterService.downloadAndInstall((progress) => {
        this.updateProgress = progress.percent;
        this.updateProgressEvent = progress;
      }, "major");
    } catch (err) {
      console.error("Major update install failed:", err);
      this.showNotice(
        `大型アップデートの適用に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
      this.isUpdating = false;
      void ArchiveService.syncUnsavedState(this.hasAnyDirtyPreset);
    }
  }

  /**
   * 画面を再読み込みする（未保存確認を 1 回のみ行い、Rust 側のバックグラウンド出力を停止してからリロードする）
   */
  async handleReloadApp(): Promise<void> {
    if (this.hasAnyDirtyPreset) {
      const ok = await ArchiveService.confirmDiscardChanges(
        "保存されていない変更があります。破棄して画面を再読み込みしますか？",
      );
      if (!ok) return;
    }

    this.isReloading = true;
    this.stopBroadcastAudio();
    if (IS_TAURI) {
      await ArchiveService.syncUnsavedState(false);
      await invoke("stop_all_background_outputs").catch(() => {});
    }
    window.location.reload();
  }

  /**
   * グローバルキー監視（device_query）の有効／無効を切り替える
   */
  setGlobalKeysEnabled(enabled: boolean): void {
    this.globalKeysEnabled = enabled;
    try {
      localStorage.setItem(GLOBAL_KEYS_STORAGE_KEY, String(enabled));
    } catch {
      // 無視
    }
    void this.syncGlobalKeysToRust();
  }

  /**
   * グローバルキー監視の ON/OFF をトグルして通知する
   */
  toggleGlobalKeys(): void {
    if (!IS_TAURI) {
      this.showNotice(
        "ブラウザ版ではウィンドウにフォーカスがある間のみキーボード操作が有効です",
      );
      return;
    }
    const next = !this.globalKeysEnabled;
    this.setGlobalKeysEnabled(next);
    this.showNotice(
      next
        ? "グローバルキー監視を再開しました（他アプリ操作中も矢印・割り込みキーが反応します）"
        : "グローバルキー監視を一時停止しました（車載器ウィンドウが前面のときのみ反応します）",
    );
  }

  private async syncGlobalKeysToRust(): Promise<void> {
    if (!IS_TAURI) return;
    try {
      await invoke("set_global_keys_enabled", {
        enabled: this.globalKeysEnabled,
      });
    } catch (err) {
      console.error("Failed to sync global keys state:", err);
    }
  }

  private isShortcutBlockedByUi(): boolean {
    if (typeof document === "undefined") return false;
    if (
      document.querySelector(
        "[data-field-dropdown-panel], [data-titlebar-dropdown-open], dialog.active:not(.driver-console-dialog)",
      )
    ) {
      return true;
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      const tag = active.tagName.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        active.isContentEditable
      ) {
        return true;
      }
    }
    return false;
  }

  private dispatchDriverKey(code: string): void {
    if (this.currentView !== "driver") return;
    if (this.isShortcutBlockedByUi()) return;
    if (code === "Shift+ArrowRight") this.triggerPrimaryNext();
    else if (code === "ArrowRight") {
      if (this.preset.doorOperationEnabled) {
        this.advanceStep();
      } else {
        this.triggerPrimaryNext();
      }
    } else if (code === "ArrowLeft") this.retreatStep();
    else this.triggerInterruptByKey(code);
  }

  /**
   * 新規の空プリセットを作成してアクティブにする
   */
  async handleCreateNewPreset(): Promise<void> {
    if (this.isDirty) {
      const ok = await ArchiveService.confirmDiscardChanges(
        "現在のプリセットに未保存の変更があります。新規プリセットを作成しますか？",
      );
      if (!ok) return;
    }

    const presetData = PresetService.createDefault();
    const id = crypto.randomUUID().slice(0, 8);
    const savedSnapshot = ArchiveService.createSnapshot(presetData, "");

    const newItem: LoadedPresetItem = {
      id,
      fileName: "新規プリセット.mchrn",
      filePath: undefined,
      savedSnapshot,
      preset: presetData,
      timetableCsv: "",
      imageBlobs: {},
      imageUrls: {},
      audioBlobs: {},
      audioUrls: {},
    };

    this.loadedPresets = [...this.loadedPresets, newItem];
    this.activePresetId = id;
    this.currentView = "editor";
    this.resetOperationState();
  }

  private revokePresetUrls(
    item: Pick<LoadedPresetItem, "imageUrls" | "audioUrls">,
  ): void {
    for (const url of Object.values(item.imageUrls)) {
      URL.revokeObjectURL(url);
    }
    for (const url of Object.values(item.audioUrls)) {
      URL.revokeObjectURL(url);
    }
  }

  private stopBroadcastAudio(): void {
    this.driverAudioPlayer.stop();
    this.currentPlayingAudioFiles = [];
    if (this.streamStatus.isStreaming || this.micInjectStatus.isActive) {
      void StreamService.clearAudio().catch(() => {});
    }
  }

  /**
   * 車載器の運行状態を初期（運行準備中）へリセットする
   */
  resetOperationState(): void {
    this.stopBroadcastAudio();
    this.patternSelectionMode = "auto";
    // 下りに便がなく上りのみ便がある場合は自動で上りを初期選択
    const outTrips = this.preset.trips.filter(
      (t) => t.patternId === this.activePatternId && t.direction === "outbound",
    );
    const inTrips = this.preset.trips.filter(
      (t) => t.patternId === this.activePatternId && t.direction === "inbound",
    );
    this.selectedDirection =
      outTrips.length === 0 && inTrips.length > 0 ? "inbound" : "outbound";
    this.selectedTripIdx = 0;
    this.currentActionIdx = -1;
    this.currentStopIdx = 0;
    this.currentMasterStopIdx = this.activeTrips[0]?.stops[0]?.masterIndex ?? 0;
    this.activeLcdGroupNo =
      PresetService.getSortedGroupEntries(this.preset.lcdGroups)[0]?.[0] ?? "1";
    this.activeLcdSlideIdx = 0;
    this.activeLayerIndices = PresetService.createInitialLayerIndices(
      this.preset,
    );
  }

  /**
   * 現在の LCD グループに合わせてスライドインデックスを安全な範囲内へクランプする
   */
  clampLcdSlideIndex(): void {
    const group = this.preset.lcdGroups[this.activeLcdGroupNo];
    const slideCount = group?.slides.length ?? 0;
    if (slideCount === 0) {
      if (this.activeLcdSlideIdx !== 0) {
        this.activeLcdSlideIdx = 0;
      }
      return;
    }
    if (this.activeLcdSlideIdx < 0) {
      this.activeLcdSlideIdx = 0;
    } else if (this.activeLcdSlideIdx >= slideCount) {
      this.activeLcdSlideIdx = slideCount - 1;
    }
  }

  /**
   * 運行パターン切替やエディタ編集後に運行状態インデックスを安全な範囲へクランプする
   */
  clampOperationState(): void {
    const tripCount = this.activeTrips.length;
    if (tripCount === 0) {
      if (this.selectedTripIdx !== 0) this.selectedTripIdx = 0;
    } else if (this.selectedTripIdx < 0) {
      this.selectedTripIdx = 0;
    } else if (this.selectedTripIdx >= tripCount) {
      this.selectedTripIdx = tripCount - 1;
    }

    const actionCount = this.effectiveActions.length;
    if (actionCount === 0) {
      if (this.currentActionIdx !== -1) this.currentActionIdx = -1;
      if (this.currentStopIdx !== 0) this.currentStopIdx = 0;
      if (this.currentMasterStopIdx !== 0) this.currentMasterStopIdx = 0;
    } else if (this.currentActionIdx >= actionCount) {
      this.applyStepAt(actionCount - 1, false);
    } else if (this.currentActionIdx < -1) {
      this.applyStepAt(-1, false);
    }

    const tripStops = this.currentTrip?.stops ?? [];
    if (tripStops.length === 0) {
      if (this.currentStopIdx !== 0) this.currentStopIdx = 0;
      if (this.currentMasterStopIdx !== 0) this.currentMasterStopIdx = 0;
    } else {
      const clampedStopIdx = Math.max(
        0,
        Math.min(this.currentStopIdx, tripStops.length - 1),
      );
      if (this.currentStopIdx !== clampedStopIdx) {
        this.currentStopIdx = clampedStopIdx;
      }
      const expectedMaster =
        tripStops[clampedStopIdx]?.masterIndex ?? clampedStopIdx;
      if (
        this.currentActionIdx < 0 &&
        this.currentMasterStopIdx !== expectedMaster
      ) {
        this.currentMasterStopIdx = expectedMaster;
      }
    }

    const groupKeys = Object.keys(this.preset.lcdGroups);
    if (
      groupKeys.length > 0 &&
      !(this.activeLcdGroupNo in this.preset.lcdGroups)
    ) {
      this.activeLcdGroupNo = groupKeys[0];
      this.activeLcdSlideIdx = 0;
    }
    this.clampLcdSlideIndex();

    const slotKeys = Object.keys(this.preset.layerSlots);
    const currentKeys = Object.keys(this.activeLayerIndices);
    const needsSync =
      slotKeys.length !== currentKeys.length ||
      slotKeys.some((k) => !(k in this.activeLayerIndices));
    if (needsSync) {
      const nextLayers: Record<string, LayerOperationValue> = {};
      for (const key of slotKeys) {
        const existing = this.activeLayerIndices[key];
        nextLayers[key] = existing !== undefined ? existing : 0;
      }
      this.activeLayerIndices = nextLayers;
    }
  }

  /**
   * Rustまたはブラウザ入力から受け取った生ファイル配列をプリセット一覧へ追加し、パス履歴を更新する
   */
  registerRawFiles(
    rawFiles: { path: string; fileName: string; data: Uint8Array | number[] }[],
    replaceActive: boolean = false,
  ): void {
    if (rawFiles.length === 0) return;

    let loadedCount = 0;
    const failedDetails: string[] = [];

    for (const raw of rawFiles) {
      try {
        const bytes =
          raw.data instanceof Uint8Array ? raw.data : new Uint8Array(raw.data);
        const loaded = ArchiveService.importFromBytes(bytes);
        const savedSnapshot = ArchiveService.createSnapshot(
          loaded.preset,
          loaded.timetableCsv,
        );

        if (replaceActive && this.activeItem) {
          this.revokePresetUrls(this.activeItem);
          this.activeItem.fileName = raw.fileName;
          this.activeItem.filePath = raw.path || undefined;
          this.activeItem.preset = loaded.preset;
          this.activeItem.timetableCsv = loaded.timetableCsv;
          this.activeItem.imageBlobs = loaded.imageBlobs;
          this.activeItem.imageUrls = loaded.imageUrls;
          this.activeItem.audioBlobs = loaded.audioBlobs;
          this.activeItem.audioUrls = loaded.audioUrls;
          this.activeItem.savedSnapshot = savedSnapshot;
        } else {
          const existingIdx = this.loadedPresets.findIndex(
            (p) => p.filePath && p.filePath === raw.path,
          );
          const id =
            existingIdx >= 0
              ? this.loadedPresets[existingIdx].id
              : crypto.randomUUID().slice(0, 8);
          const newItem: LoadedPresetItem = {
            id,
            fileName: raw.fileName,
            filePath: raw.path || undefined,
            savedSnapshot,
            ...loaded,
          };

          if (existingIdx >= 0) {
            this.revokePresetUrls(this.loadedPresets[existingIdx]);
            this.loadedPresets[existingIdx] = newItem;
          } else {
            this.loadedPresets = [...this.loadedPresets, newItem];
          }
          if (!this.activePresetId) this.activePresetId = id;
        }
        loadedCount += 1;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        console.error(`プリセット読込失敗 (${raw.fileName}):`, err);
        failedDetails.push(`${raw.fileName}: ${reason}`);
      }
    }

    if (loadedCount > 0) {
      ArchiveService.saveRecentPaths(this.loadedPresets.map((p) => p.filePath));
      this.resetOperationState();
    }

    if (failedDetails.length > 0) {
      this.showNotice(
        `プリセットの読み込みに失敗しました (${failedDetails.join(" / ")})`,
      );
    }
  }

  /**
   * ネイティブダイアログを開いて `.mchrn` ファイルを読み込む
   */
  async handleOpenNativeFiles(replaceActive: boolean = false): Promise<void> {
    if (replaceActive && this.isDirty) {
      const ok = await ArchiveService.confirmDiscardChanges();
      if (!ok) return;
    }
    this.isLoadingPresets = true;
    try {
      const rawFiles = await ArchiveService.openFilesNative();
      this.registerRawFiles(rawFiles, replaceActive);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.showNotice(`ファイルの読み込みに失敗しました: ${reason}`);
    } finally {
      this.isLoadingPresets = false;
    }
  }

  /**
   * ブラウザ入力（FileList）から `.mchrn` ファイルを読み込む
   */
  async handleOpenBrowserFiles(
    files: FileList,
    replaceActive: boolean = false,
  ): Promise<void> {
    if (files.length === 0) return;
    if (replaceActive && this.isDirty) {
      const ok = await ArchiveService.confirmDiscardChanges();
      if (!ok) return;
    }
    this.isLoadingPresets = true;
    try {
      const rawFiles = await Promise.all(
        Array.from(files).map(async (file) => ({
          path: "",
          fileName: file.name,
          data: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      this.registerRawFiles(rawFiles, replaceActive);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.showNotice(`ファイルの読み込みに失敗しました: ${reason}`);
    } finally {
      this.isLoadingPresets = false;
    }
  }

  /**
   * 現在アクティブなプリセットを保存する
   */
  async handleSaveActivePreset(forceSaveAs: boolean = false): Promise<void> {
    if (!this.activeItem) return;

    const targetPath = forceSaveAs ? undefined : this.activeItem.filePath;
    const savedPath = await ArchiveService.saveMchrn(
      {
        preset: $state.snapshot(this.activeItem.preset),
        timetableCsv: "",
        imageBlobs: this.activeItem.imageBlobs,
        audioBlobs: this.activeItem.audioBlobs,
      },
      targetPath,
    );

    if (savedPath) {
      if (IS_TAURI) {
        this.activeItem.filePath = savedPath;
      }
      this.activeItem.timetableCsv = "";
      this.activeItem.fileName =
        savedPath.split(/[/\\]/).pop() ?? this.activeItem.fileName;
      this.activeItem.savedSnapshot = ArchiveService.createSnapshot(
        this.activeItem.preset,
        this.activeItem.timetableCsv,
      );
      ArchiveService.saveRecentPaths(this.loadedPresets.map((p) => p.filePath));
    }
  }

  /**
   * 画面ビュー切り替え時に未保存の変更があれば確認を行う
   */
  async handleViewChange(nextView: DriverViewMode): Promise<void> {
    if (
      this.currentView === "editor" &&
      nextView !== "editor" &&
      this.isDirty
    ) {
      const ok = await ArchiveService.confirmDiscardChanges(
        "編集中のプリセットに保存されていない変更があります。このまま別画面へ切り替えますか？",
      );
      if (!ok) {
        this.currentView = "editor";
        return;
      }
    }
    this.currentView = nextView;
  }

  /**
   * アクティブプリセット切り替え時に未保存の変更があれば確認を行う
   */
  async handlePresetChange(nextId: string): Promise<void> {
    if (this.isDirty && this.activeItem && nextId !== this.activeItem.id) {
      const ok = await ArchiveService.confirmDiscardChanges(
        "現在のプリセットに保存されていない変更があります。別のプリセットへ切り替えますか？",
      );
      if (!ok) {
        this.activePresetId = this.activeItem.id;
        return;
      }
    }
    this.activePresetId = nextId;
    this.resetOperationState();
  }

  /**
   * ミュート状態を切り替える
   */
  toggleMute(): void {
    this.isMuted = !this.isMuted;
    this.driverAudioPlayer.setMuted(this.isMuted);
  }

  /**
   * ステップや割り込みの音声を解決してモニター再生および Rust 放送出力へ同期する
   */
  playStepAudio(
    playAudioSlots?: string[],
    directAudioId?: string,
    prependAudioId?: string,
  ): void {
    const { urls, fileNames } = PresetService.resolveStepAudios(
      this.preset,
      this.audioUrls,
      this.currentMasterStopIdx,
      playAudioSlots,
      directAudioId,
      this.selectedDirection,
      prependAudioId,
    );

    if (fileNames.length > 0 || urls.length > 0) {
      this.driverAudioPlayer.playUrls(urls);
      this.currentPlayingAudioFiles = fileNames;
      if (fileNames.length > 0) {
        this.audioNonce++;
        this.dispatchAudioToRust();
      } else if (
        this.streamStatus.isStreaming ||
        this.micInjectStatus.isActive
      ) {
        void StreamService.clearAudio().catch(() => {});
      }
    } else {
      this.stopBroadcastAudio();
    }
  }

  /**
   * 指定インデックスのアクションステップ状態を適用する
   */
  applyStepAt(targetIdx: number, shouldPlayAudio: boolean): void {
    if (this.effectiveActions.length === 0) {
      this.currentActionIdx = -1;
      this.currentStopIdx = 0;
      this.currentMasterStopIdx = 0;
      this.stopBroadcastAudio();
      return;
    }

    if (targetIdx < 0) {
      this.currentActionIdx = -1;
      const initial = PresetService.resolveStateUpTo(
        this.preset,
        -1,
        Infinity,
        this.effectiveActions,
      );
      this.currentStopIdx = initial.stopIndex;
      this.currentMasterStopIdx = initial.masterStopIndex;
      this.activeLcdGroupNo = initial.lcdGroupNo;
      this.activeLcdSlideIdx = 0;
      this.activeLayerIndices = initial.layerIndices;
      this.stopBroadcastAudio();
      return;
    }

    const wasStandby = this.currentActionIdx < 0;
    const clampedIdx = Math.max(
      0,
      Math.min(targetIdx, this.effectiveActions.length - 1),
    );
    this.currentActionIdx = clampedIdx;

    const maxStopIdx = Math.max(0, (this.currentTrip?.stops.length ?? 1) - 1);
    const resolved = PresetService.resolveStateUpTo(
      this.preset,
      clampedIdx,
      maxStopIdx,
      this.effectiveActions,
    );
    const step = this.effectiveActions[clampedIdx];

    this.currentStopIdx = resolved.stopIndex;
    this.currentMasterStopIdx = resolved.masterStopIndex;
    const groupChanged = this.activeLcdGroupNo !== resolved.lcdGroupNo;
    if (groupChanged) {
      this.activeLcdGroupNo = resolved.lcdGroupNo;
    }
    if (wasStandby || groupChanged || step?.setLcdGroupNo !== undefined) {
      this.activeLcdSlideIdx = 0;
    }
    this.clampLcdSlideIndex();
    this.activeLayerIndices = resolved.layerIndices;

    if (shouldPlayAudio) {
      this.playStepAudio(
        step?.playAudioSlots,
        step?.playAudioId,
        step?.prependAudioId,
      );
    } else {
      this.stopBroadcastAudio();
    }
  }

  /**
   * 現在停留所のドア開け（arrive_open）ステップを実行する（閉扉後からの再実行可）
   */
  triggerDoorOpen(): void {
    if (!this.controlState.canDoorOpen || this.controlState.openActionIdx < 0) {
      return;
    }
    this.applyStepAt(this.controlState.openActionIdx, true);
  }

  /**
   * 現在停留所のドア閉め（depart_close）ステップを実行する（開扉中のみ実行可）
   */
  triggerDoorClose(): void {
    if (
      !this.controlState.canDoorClose ||
      this.controlState.closeActionIdx < 0
    ) {
      return;
    }
    this.applyStepAt(this.controlState.closeActionIdx, true);
  }

  /**
   * メインの「次（次停留所名）」ボタンを実行する
   */
  triggerPrimaryNext(): void {
    const ctrl = this.controlState;
    if (ctrl.nextActionKind === "step" && ctrl.nextTargetIdx >= 0) {
      this.applyStepAt(ctrl.nextTargetIdx, true);
    } else if (ctrl.nextActionKind === "next_trip") {
      this.continueToNextTrip();
    }
  }

  /**
   * アクションステップを1つ進める
   * 終点完了状態で連続する次便が存在する場合はシームレスに次便へ継続する
   */
  advanceStep(): void {
    if (!this.currentTrip || !this.hasPresetActions) return;
    if (this.currentActionIdx < this.effectiveActions.length - 1) {
      this.applyStepAt(this.currentActionIdx + 1, true);
    } else if (this.nextContinuousTrip) {
      this.continueToNextTrip();
    }
  }

  /**
   * アクションステップを1つ戻す（音声は鳴らさない）
   */
  retreatStep(): void {
    if (!this.hasPresetActions) return;
    if (this.currentActionIdx > -1) {
      this.applyStepAt(this.currentActionIdx - 1, false);
    }
  }

  /**
   * 次の停留所の先頭アクションステップへジャンプする
   */
  skipToNextStop(): void {
    if (!this.currentTrip || !this.hasPresetActions) return;
    const nextStopIdx = this.nextSkipStopIdx;
    if (nextStopIdx === null) return;

    const maxStopIdx = Math.max(0, this.currentTrip.stops.length - 1);
    const targetIdx = PresetService.findFirstActionIndexForStop(
      this.preset,
      this.effectiveActions,
      nextStopIdx,
      maxStopIdx,
    );
    if (targetIdx < 0) return;

    this.applyStepAt(targetIdx, true);
  }

  /**
   * 読み込み済みプリセットを次の項目へ循環切替する
   */
  cyclePreset(): void {
    if (this.currentView !== "driver") {
      this.showNotice("車載器画面以外ではプリセット切替を実行できません");
      return;
    }
    if (this.isDirty) {
      this.showNotice("未保存の変更があるためプリセットを切り替えられません");
      return;
    }
    if (this.loadedPresets.length <= 1) {
      this.showNotice("切り替え可能な他のプリセットがありません");
      return;
    }

    const currentIdx = this.loadedPresets.findIndex(
      (p) => p.id === this.activePresetId,
    );
    const nextIdx =
      currentIdx >= 0 ? (currentIdx + 1) % this.loadedPresets.length : 0;
    const nextPreset = this.loadedPresets[nextIdx];
    if (!nextPreset) return;

    this.activePresetId = nextPreset.id;
    this.resetOperationState();
    this.showNotice(
      `プリセットを「${nextPreset.preset.meta.name || nextPreset.fileName}」へ切り替えました`,
    );
  }

  /**
   * ショートカットキーに対応する割り込みアクションを実行する
   */
  triggerInterruptByKey(keyCode: string): void {
    if (!this.currentTrip || this.currentActionIdx < 0) return;
    const matched = (this.preset.interrupts ?? []).filter(
      (intr) =>
        intr.shortcutKey === keyCode &&
        (!intr.direction ||
          intr.direction === "both" ||
          intr.direction === this.selectedDirection),
    );
    if (matched.length === 0) return;

    const combinedUrls: string[] = [];
    const combinedFileNames: string[] = [];
    let anyExplicitMute = false;

    for (const intr of matched) {
      if (intr.lcdGroupNo !== undefined) {
        const nextGroupNo = String(intr.lcdGroupNo);
        if (this.activeLcdGroupNo !== nextGroupNo) {
          this.activeLcdGroupNo = nextGroupNo;
          this.activeLcdSlideIdx = 0;
        }
        this.clampLcdSlideIndex();
      }

      const resolved = PresetService.resolveStepAudios(
        this.preset,
        this.audioUrls,
        this.currentMasterStopIdx,
        intr.playAudioSlots,
        intr.playAudioId,
        this.selectedDirection,
      );
      combinedUrls.push(...resolved.urls);
      combinedFileNames.push(...resolved.fileNames);

      if (
        PresetService.hasExplicitMuteTarget(
          this.preset,
          this.currentMasterStopIdx,
          intr.playAudioSlots,
          intr.playAudioId,
        )
      ) {
        anyExplicitMute = true;
      }
    }

    if (combinedUrls.length > 0 || combinedFileNames.length > 0) {
      this.driverAudioPlayer.playUrls(combinedUrls);
      this.currentPlayingAudioFiles = combinedFileNames;
      if (combinedFileNames.length > 0) {
        this.audioNonce++;
        this.dispatchAudioToRust();
      } else if (
        this.streamStatus.isStreaming ||
        this.micInjectStatus.isActive
      ) {
        void StreamService.clearAudio().catch(() => {});
      }
    } else if (anyExplicitMute) {
      this.stopBroadcastAudio();
    }
  }

  /**
   * 配信設定を保存する
   */
  handleSaveStreamSettings(): void {
    StreamService.saveSettings(this.streamSettings);
  }

  /**
   * 直接RTMP配信を開始または停止する
   * 配信開始直前に必ず最新の 1280×720 RGBA フレームを Rust 側へ強制同期する
   */
  async handleToggleStream(): Promise<void> {
    if (this.isTogglingStream) return;
    this.isTogglingStream = true;
    try {
      if (this.streamStatus.isStreaming) {
        this.streamStatus = await StreamService.stop();
      } else {
        StreamService.saveSettings(this.streamSettings);
        await LcdSyncService.registerAudioBlobs(this.audioBlobs);
        await this.syncLcdFrame(true);
        this.streamStatus = await StreamService.start(this.streamSettings);
        this.showNotice(
          "配信を開始しました。視聴URLをVRChatの動画プレイヤーに貼り付けてください。",
        );
      }
    } catch (err) {
      this.showNotice(`配信エラー: ${String(err)}`);
      this.streamStatus = await StreamService.getStatus();
    } finally {
      this.isTogglingStream = false;
    }
  }

  /**
   * VRChat動画プレイヤー用の視聴URLをクリップボードへコピーする
   */
  async handleCopyWatchUrl(): Promise<void> {
    const url = StreamService.buildWatchUrl(this.streamSettings);
    try {
      await navigator.clipboard.writeText(url);
      this.showNotice("VRChat視聴用URLをコピーしました");
    } catch {
      this.showNotice(`クリップボードへのコピーに失敗しました (URL: ${url})`);
    }
  }

  /**
   * マイク割り込み放送のステータスおよび接続候補を再取得する
   */
  async refreshMicInjectInfo(): Promise<void> {
    if (this.isRefreshingMicInject) return;
    this.isRefreshingMicInject = true;
    try {
      const [status, targets] = await Promise.all([
        MicInjectService.getStatus(),
        MicInjectService.listTargets(),
      ]);
      this.micInjectStatus = status;
      this.micInjectTargets = targets;
      // Windows で保存済みターゲット ID が現在の物理マイク一覧に存在しない場合、自動選択へ正規化する
      // （Linux は VRChat 起動前のノード名保持を許容するため変更しない）
      const savedTargetId = this.micInjectSettings.targetId;
      if (
        status.platform === "windows" &&
        savedTargetId !== "" &&
        savedTargetId !== MIC_INJECT_NO_MIC_ID &&
        !targets.some((t) => t.id === savedTargetId)
      ) {
        this.micInjectSettings = {
          ...this.micInjectSettings,
          targetId: "",
        };
        MicInjectService.saveSettings(this.micInjectSettings);
      }
    } catch (err) {
      console.error("Failed to refresh mic inject info:", err);
    } finally {
      this.isRefreshingMicInject = false;
    }
  }

  /**
   * マイク割り込み設定を保存する
   */
  async handleSaveMicInjectSettings(reconnectIfActive = false): Promise<void> {
    MicInjectService.saveSettings(this.micInjectSettings);
    if (reconnectIfActive && this.micInjectStatus.isActive) {
      try {
        this.micInjectStatus = await MicInjectService.start(
          this.micInjectSettings,
        );
      } catch (err) {
        this.showNotice(`マイク放送の再接続エラー: ${String(err)}`);
        this.micInjectStatus = await MicInjectService.getStatus();
      }
    }
  }

  /**
   * マイク割り込み放送の音量・ダッキング設定を保存し、Rust側へ即座に反映する
   */
  handleUpdateMicInjectVolumes(): void {
    MicInjectService.saveSettings(this.micInjectSettings);
    void MicInjectService.setVolumes(
      this.micInjectSettings.broadcastVolume,
      this.micInjectSettings.micVolume,
      this.micInjectSettings.duckingMode,
    );
  }

  /**
   * マイク割り込み放送を開始または停止する
   */
  async handleToggleMicInject(): Promise<void> {
    if (this.isTogglingMicInject) return;
    this.isTogglingMicInject = true;
    try {
      if (this.micInjectStatus.isActive) {
        this.micInjectStatus = await MicInjectService.stop();
        this.showNotice("マイク割り込み放送を停止しました");
      } else {
        MicInjectService.saveSettings(this.micInjectSettings);
        await LcdSyncService.registerAudioBlobs(this.audioBlobs);
        this.micInjectStatus = await MicInjectService.start(
          this.micInjectSettings,
        );
        if (this.micInjectStatus.platform === "linux") {
          this.showNotice(
            this.micInjectStatus.isConnected
              ? `マイク割り込み放送を開始しました（接続先: ${this.micInjectStatus.connectedTargetName}）`
              : "マイク割り込み放送を開始しました（VRChat の起動を待機中）",
          );
        } else {
          this.showNotice(
            "マイク割り込み放送を開始しました。VRChat 側のマイク入力に CABLE Output を選択してください。",
          );
        }
      }
    } catch (err) {
      this.showNotice(`マイク放送エラー: ${String(err)}`);
      this.micInjectStatus = await MicInjectService.getStatus();
    } finally {
      this.isTogglingMicInject = false;
    }
  }

  /**
   * マイク割り込み放送へ動作確認用のテストチャイム音を送出する
   */
  async handlePlayMicInjectTestTone(): Promise<void> {
    try {
      await MicInjectService.playTestTone();
    } catch (err) {
      this.showNotice(`テスト音再生エラー: ${String(err)}`);
    }
  }
}
