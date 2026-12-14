import { ArchiveService } from "../core/archive";
import { AudioPlayerService } from "../core/audioPlayer";
import { type OutOfRangeStopDataSummary, PresetService } from "../core/preset";
import { TimetableService } from "../core/timetable";
import type {
  ActionStep,
  LcdGroup,
  LcdSlide,
  ResolvedActionState,
  RoutePreset,
} from "../core/types";

/** EditorState 初期化時に親コンポーネントから受け取るリアクティブ依存 */
export interface EditorDeps {
  getPreset: () => RoutePreset;
  getTimetableCsv: () => string;
  setTimetableCsv: (val: string) => void;
  getImageBlobs: () => Record<string, Uint8Array>;
  setImageBlobs: (val: Record<string, Uint8Array>) => void;
  getImageUrls: () => Record<string, string>;
  setImageUrls: (val: Record<string, string>) => void;
  getAudioBlobs: () => Record<string, Uint8Array>;
  setAudioBlobs: (val: Record<string, Uint8Array>) => void;
  getAudioUrls: () => Record<string, string>;
  setAudioUrls: (val: Record<string, string>) => void;
  setLeftOpen: (val: boolean) => void;
  setRightOpen: (val: boolean) => void;
  onNotice?: (message: string) => void;
}

/**
 * 停留所エディタ画面の状態管理・アセット変換・イベントハンドラを担うクラス
 */
export class EditorState {
  /** エディタ試聴用の音声プレイヤー */
  private readonly previewAudio = new AudioPlayerService();

  private readonly deps: EditorDeps;

  /** 選択中のステップインデックス */
  selectedStepIndex = $state(0);

  /** プレビュー中のスライドインデックス */
  selectedSlideIndex = $state(0);

  /** 詳細設定モーダルの開閉状態 */
  settingsOpen = $state(false);

  /** 実行中のメディア変換件数 */
  convertingCount = $state(0);

  /** プレビュー確認用に一時非表示へしているレイヤーキー集合 */
  hiddenPreviewLayers = $state<Record<string, boolean>>({});

  /** メディア変換処理中フラグ */
  readonly isConverting: boolean;

  /** CSVから抽出したマスター停留所一覧 */
  readonly masterStops: string[];

  /** 進行パターンと例外ステップから構築した全ステップ配列 */
  readonly effectiveActions: ActionStep[];

  /** 現在選択中のステップ */
  readonly currentStep: ActionStep | null;

  /** 現在ステップ時点での停留所・LCDグループ・各レイヤー番号の解決結果 */
  readonly resolvedState: ResolvedActionState;

  /** 現在表示中のLCDグループ */
  readonly currentLcdGroup: LcdGroup | undefined;

  /** 現在表示中のLCDスライド */
  readonly currentSlide: LcdSlide | undefined;

  /** 一時非表示設定を反映したプレビュー用スライド */
  readonly previewSlide: LcdSlide | undefined;

  /** 登録済み画像のドロップダウン選択肢 */
  readonly imageOptions: { value: string; label: string }[];

  /** 登録済み音声・音声グループのドロップダウン選択肢 */
  readonly audioOptions: { value: string; label: string }[];

  /** 現在選択中ステップに対応する preset.actions 内の例外ステップ実体 */
  readonly currentExceptionAction: ActionStep | null;

  /** LCDグループ選択用のドロップダウン選択肢 */
  readonly lcdGroupOptions: { value: string; label: string }[];

  /** 現在ステップに対する明示的なLCDグループ指定値（未上書き時は空文字） */
  readonly currentStepLcdOverride: string;

  /** 現在のCSV停留所数に対して範囲外となっている孤立データの件数サマリー */
  readonly outOfRangeStopData: OutOfRangeStopDataSummary;

  constructor(deps: EditorDeps) {
    this.deps = deps;

    this.isConverting = $derived(this.convertingCount > 0);

    this.masterStops = $derived(
      TimetableService.extractMasterStops(this.deps.getTimetableCsv()),
    );

    this.effectiveActions = $derived(
      PresetService.buildEffectiveActions(
        this.deps.getPreset(),
        this.masterStops,
      ),
    );

    this.currentStep = $derived(
      this.effectiveActions[this.selectedStepIndex] ?? null,
    );

    this.resolvedState = $derived(
      PresetService.resolveStateUpTo(
        this.deps.getPreset(),
        this.selectedStepIndex,
        Infinity,
        this.effectiveActions,
      ),
    );

    this.currentLcdGroup = $derived(
      this.deps.getPreset().lcdGroups[this.resolvedState.lcdGroupNo],
    );

    this.currentSlide = $derived(
      this.currentLcdGroup?.slides[this.selectedSlideIndex] ??
        this.currentLcdGroup?.slides[0],
    );

    this.previewSlide = $derived(
      this.currentSlide
        ? {
            ...this.currentSlide,
            visibleLayers: this.currentSlide.visibleLayers.filter(
              (key) => !this.hiddenPreviewLayers[key],
            ),
          }
        : undefined,
    );

    this.imageOptions = $derived([
      { value: "", label: "（未設定 / 継承）" },
      ...PresetService.sortAssetEntries(this.deps.getPreset().images).map(
        ([id, asset]) => ({
          value: id,
          label: asset.originalName,
        }),
      ),
    ]);

    this.audioOptions = $derived([
      { value: "", label: "（未設定 / 継承）" },
      { value: "__NONE__", label: "（無音化）" },
      ...PresetService.getSortedGroupEntries(
        this.deps.getPreset().audioGroups,
      ).map(([no, grp]) => ({
        value: `group:${no}`,
        label: `[グループ #${no}] ${grp.name}`,
      })),
      ...PresetService.sortAssetEntries(this.deps.getPreset().audios).map(
        ([id, asset]) => ({
          value: id,
          label: asset.originalName,
        }),
      ),
    ]);

    this.currentExceptionAction = $derived.by(() => {
      if (!this.currentStep) return null;
      const preset = this.deps.getPreset();
      if (this.masterStops.length === 0) {
        return preset.actions[this.selectedStepIndex] ?? null;
      }
      if (this.currentStep.insertAfterStopIdx === undefined) return null;

      const targetPos = this.currentStep.insertAfterStopIdx;
      let occurrence = 0;
      for (let i = 0; i < this.selectedStepIndex; i++) {
        if (this.effectiveActions[i]?.insertAfterStopIdx === targetPos) {
          occurrence++;
        }
      }
      const candidates = preset.actions.filter(
        (a) => a.insertAfterStopIdx === targetPos,
      );
      return candidates[occurrence] ?? null;
    });

    this.lcdGroupOptions = $derived([
      { value: "", label: "（既定 / 変更なし）" },
      ...PresetService.getSortedGroupEntries(
        this.deps.getPreset().lcdGroups,
      ).map(([no, grp]) => ({
        value: no,
        label: `#${no} ${grp.name}`,
      })),
    ]);

    this.currentStepLcdOverride = $derived.by(() => {
      if (!this.currentStep) return "";
      if (this.currentExceptionAction) {
        return this.currentExceptionAction.setLcdGroupNo !== undefined
          ? String(this.currentExceptionAction.setLcdGroupNo)
          : "";
      }
      if (this.currentStep.phaseId) {
        const override =
          this.deps.getPreset().stopLcdOverrides?.[
            String(this.resolvedState.stopIndex)
          ]?.[this.currentStep.phaseId];
        return override !== undefined ? String(override) : "";
      }
      return "";
    });

    this.outOfRangeStopData = $derived(
      PresetService.countOutOfRangeStopData(
        this.deps.getPreset(),
        this.masterStops.length,
      ),
    );
  }

  // --- Lifecycle & Sync Helpers ---

  /**
   * ミュート状態をプレビュープレイヤーへ反映する
   */
  setMuted(muted: boolean): void {
    this.previewAudio.setMuted(muted);
  }

  /**
   * ステップ数やスライド数が減った場合にインデックスを安全範囲へ丸める
   */
  clampIndices(): void {
    if (this.effectiveActions.length === 0) {
      this.selectedStepIndex = 0;
    } else if (this.selectedStepIndex < 0) {
      this.selectedStepIndex = 0;
    } else if (this.selectedStepIndex >= this.effectiveActions.length) {
      this.selectedStepIndex = this.effectiveActions.length - 1;
    }
    const slideCount = this.currentLcdGroup?.slides.length ?? 0;
    if (slideCount === 0) {
      this.selectedSlideIndex = 0;
    } else if (this.selectedSlideIndex < 0) {
      this.selectedSlideIndex = 0;
    } else if (this.selectedSlideIndex >= slideCount) {
      this.selectedSlideIndex = slideCount - 1;
    }
  }

  /**
   * コンポーネント破棄時のクリーンアップ
   */
  destroy(): void {
    this.previewAudio.stop();
  }

  // --- Navigation & Preview Handlers ---

  /**
   * 選択ステップを切り替え、スライド位置を先頭へ戻す
   */
  selectStep(index: number): void {
    if (index < 0 || index >= this.effectiveActions.length) return;
    this.selectedStepIndex = index;
    this.selectedSlideIndex = 0;
    this.deps.setLeftOpen(false);
  }

  /**
   * 選択中ステップの音声を試聴再生する
   */
  playCurrentStepAudio(): void {
    if (!this.currentStep) return;
    this.previewAudio.playStepAudios(
      this.deps.getPreset(),
      this.deps.getAudioUrls(),
      this.resolvedState.stopIndex,
      this.currentStep.playAudioSlots,
      this.currentStep.playAudioId,
    );
  }

  /**
   * 試聴中の音声を停止する
   */
  stopPreviewAudio(): void {
    this.previewAudio.stop();
  }

  /**
   * プレビュー上の特定レイヤーの一時的な表示・非表示を切り替える
   */
  togglePreviewLayer(slotKey: string): void {
    this.hiddenPreviewLayers[slotKey] = !this.hiddenPreviewLayers[slotKey];
  }

  /**
   * キーボード矢印キーでステップを前後移動する
   * （モーダル・ドロップダウン・タイトルバーメニュー展開中の背後貫通を防ぐ）
   */
  handleKeydown(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    if (
      typeof document !== "undefined" &&
      document.querySelector(
        "[data-field-dropdown-panel], [data-titlebar-dropdown-open]",
      )
    ) {
      return;
    }

    const target = e.target as HTMLElement | null;
    const tag = target?.tagName;
    const isEditingInput =
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      Boolean(target?.isContentEditable);

    if (e.key === "Escape") {
      if (this.settingsOpen) {
        e.preventDefault();
        this.settingsOpen = false;
        return;
      }
      this.deps.setLeftOpen(false);
      this.deps.setRightOpen(false);
      return;
    }

    if (this.settingsOpen || isEditingInput) return;

    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      if (this.selectedStepIndex < this.effectiveActions.length - 1) {
        e.preventDefault();
        this.selectStep(this.selectedStepIndex + 1);
      }
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      if (this.selectedStepIndex > 0) {
        e.preventDefault();
        this.selectStep(this.selectedStepIndex - 1);
      }
    }
  }

  /**
   * 現在スライドの特定レイヤーに対してスライド固定番号 (`layerOverrides`) を設定または解除する
   */
  setCurrentSlideLayerOverride(slotKey: string, value: number | null): void {
    if (!this.currentSlide) return;
    if (value === null) {
      if (this.currentSlide.layerOverrides) {
        delete this.currentSlide.layerOverrides[slotKey];
        if (Object.keys(this.currentSlide.layerOverrides).length === 0) {
          this.currentSlide.layerOverrides = undefined;
        }
      }
      return;
    }
    const safeIdx = Math.max(0, Math.round(value));
    if (!this.currentSlide.layerOverrides) {
      this.currentSlide.layerOverrides = {};
    }
    this.currentSlide.layerOverrides[slotKey] = safeIdx;
  }

  /**
   * 現在のCSV停留所数に対して範囲外となった項目・幽霊例外ステップ・未使用アセットを一括整理する
   */
  cleanupOutOfRangeStopData(silentIfEmpty: boolean = false): void {
    const preset = this.deps.getPreset();
    const removed = PresetService.cleanupOutOfRangeStopData(
      preset,
      this.masterStops.length,
    );
    if (removed.totalCount === 0) {
      if (!silentIfEmpty) {
        this.deps.onNotice?.("範囲外の孤立データはありませんでした");
      }
      return;
    }
    this.pruneUnusedImages();
    this.pruneUnusedAudios();
    this.clampIndices();
    this.deps.onNotice?.(
      `停留所範囲外データを整理しました（計 ${removed.totalCount} 件: レイヤー ${removed.layerItemCount} / 音声 ${removed.audioItemCount} / LCD上書き ${removed.lcdOverrideCount} / 例外ステップ ${removed.ghostActionCount}）`,
    );
  }

  /**
   * 現在ステップのLCDグループ指定を更新する
   */
  updateStepLcdGroup(groupNoStr: string): void {
    if (!this.currentStep) return;
    const preset = this.deps.getPreset();
    const nextNo = groupNoStr ? Number(groupNoStr) : undefined;

    if (this.currentExceptionAction) {
      this.currentExceptionAction.setLcdGroupNo = nextNo;
    } else if (this.currentStep.phaseId) {
      const stopKey = String(this.resolvedState.stopIndex);
      if (!preset.stopLcdOverrides) preset.stopLcdOverrides = {};
      if (nextNo === undefined) {
        delete preset.stopLcdOverrides[stopKey]?.[this.currentStep.phaseId];
        if (
          preset.stopLcdOverrides[stopKey] &&
          Object.keys(preset.stopLcdOverrides[stopKey]).length === 0
        ) {
          delete preset.stopLcdOverrides[stopKey];
        }
      } else {
        if (!preset.stopLcdOverrides[stopKey]) {
          preset.stopLcdOverrides[stopKey] = {};
        }
        preset.stopLcdOverrides[stopKey][this.currentStep.phaseId] = nextNo;
      }
    }
    this.selectedSlideIndex = 0;
    this.clampIndices();
  }

  /**
   * 現在スライドの表示秒数（durationSec）を安全に正規化して反映する
   * （入力途中の空欄・NaN による破損を防ぎ、確定時は 1〜300 の整数へ丸める）
   */
  updateCurrentSlideDuration(rawValue: string, commit: boolean = false): void {
    if (!this.currentSlide) return;
    const trimmed = rawValue.trim();
    if (!trimmed) {
      if (commit) {
        this.currentSlide.durationSec = PresetService.normalizeSlideDurationSec(
          trimmed,
          this.currentSlide.durationSec || 8,
        );
      }
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      if (commit) {
        this.currentSlide.durationSec =
          PresetService.normalizeSlideDurationSec(parsed);
      }
      return;
    }
    this.currentSlide.durationSec =
      PresetService.normalizeSlideDurationSec(parsed);
  }

  /**
   * 現在のLCDグループに新規スライドを追加して選択する
   */
  addSlideToCurrentGroup(): void {
    if (!this.currentLcdGroup) return;
    this.currentLcdGroup.slides.push({
      baseImageId: this.currentSlide?.baseImageId ?? "",
      durationSec: 8,
      visibleLayers: [...(this.currentSlide?.visibleLayers ?? [])],
    });
    this.selectedSlideIndex = this.currentLcdGroup.slides.length - 1;
  }

  /**
   * 選択中のスライドを現在のLCDグループから削除する（最低1枚は残す）
   */
  removeCurrentSlide(): void {
    if (!this.currentLcdGroup || this.currentLcdGroup.slides.length <= 1) {
      return;
    }
    this.currentLcdGroup.slides.splice(this.selectedSlideIndex, 1);
    this.selectedSlideIndex = Math.max(0, this.selectedSlideIndex - 1);
    this.pruneUnusedImages();
  }

  /**
   * 任意の音声スロット配列または直接指定IDを試聴再生する（詳細設定モーダル用）
   */
  playPreviewAudio(playAudioSlots?: string[], directAudioId?: string): void {
    this.previewAudio.playStepAudios(
      this.deps.getPreset(),
      this.deps.getAudioUrls(),
      this.resolvedState.stopIndex,
      playAudioSlots,
      directAudioId,
    );
  }

  // --- Asset Management Handlers ---

  /**
   * プリセット内でどこからも参照されなくなった画像アセットを自動削除する
   */
  pruneUnusedImages(): void {
    const preset = this.deps.getPreset();
    const usedIds = PresetService.collectUsedImageIds(preset);
    let blobsChanged = false;
    let urlsChanged = false;
    const nextBlobs = { ...this.deps.getImageBlobs() };
    const nextUrls = { ...this.deps.getImageUrls() };

    for (const [hashId, asset] of Object.entries(preset.images)) {
      if (usedIds.has(hashId)) continue;
      delete preset.images[hashId];
      if (asset.fileName in nextBlobs) {
        delete nextBlobs[asset.fileName];
        blobsChanged = true;
      }
      if (hashId in nextUrls) {
        URL.revokeObjectURL(nextUrls[hashId]);
        delete nextUrls[hashId];
        urlsChanged = true;
      }
    }

    if (blobsChanged) this.deps.setImageBlobs(nextBlobs);
    if (urlsChanged) this.deps.setImageUrls(nextUrls);
  }

  /**
   * プリセット内でどこからも参照されなくなった音声アセットを自動削除する
   */
  pruneUnusedAudios(): void {
    const preset = this.deps.getPreset();
    const usedIds = PresetService.collectUsedAudioIds(preset);
    let blobsChanged = false;
    let urlsChanged = false;
    const nextBlobs = { ...this.deps.getAudioBlobs() };
    const nextUrls = { ...this.deps.getAudioUrls() };

    for (const [hashId, asset] of Object.entries(preset.audios)) {
      if (usedIds.has(hashId)) continue;
      delete preset.audios[hashId];
      if (asset.fileName in nextBlobs) {
        delete nextBlobs[asset.fileName];
        blobsChanged = true;
      }
      if (hashId in nextUrls) {
        URL.revokeObjectURL(nextUrls[hashId]);
        delete nextUrls[hashId];
        urlsChanged = true;
      }
    }

    if (blobsChanged) this.deps.setAudioBlobs(nextBlobs);
    if (urlsChanged) this.deps.setAudioUrls(nextUrls);
  }

  /**
   * 画像ファイルをAVIF変換してプリセットへ登録し、発行されたhashIdを返す
   */
  async registerImageFile(file: File): Promise<string | null> {
    this.convertingCount++;
    try {
      const res = await ArchiveService.convertImageToAvif(file);
      this.deps.getPreset().images[res.hashId] = res.asset;
      this.deps.setImageBlobs({
        ...this.deps.getImageBlobs(),
        [res.asset.fileName]: res.binary,
      });
      this.deps.setImageUrls({
        ...this.deps.getImageUrls(),
        [res.hashId]: res.objectUrl,
      });
      return res.hashId;
    } catch (err) {
      console.error("Image conversion failed:", err);
      this.deps.onNotice?.(
        `画像の変換に失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    } finally {
      this.convertingCount = Math.max(0, this.convertingCount - 1);
    }
  }

  /**
   * 音声ファイルをOpus変換してプリセットへ登録し、発行されたhashIdを返す
   */
  async registerAudioFile(file: File): Promise<string | null> {
    this.convertingCount++;
    try {
      const res = await ArchiveService.convertAudioToOpus(file);
      this.deps.getPreset().audios[res.hashId] = res.asset;
      this.deps.setAudioBlobs({
        ...this.deps.getAudioBlobs(),
        [res.asset.fileName]: res.binary,
      });
      this.deps.setAudioUrls({
        ...this.deps.getAudioUrls(),
        [res.hashId]: res.objectUrl,
      });
      return res.hashId;
    } catch (err) {
      console.error("Audio conversion failed:", err);
      this.deps.onNotice?.(
        `音声の変換に失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    } finally {
      this.convertingCount = Math.max(0, this.convertingCount - 1);
    }
  }

  /**
   * 現在のスライドのベース画像を差し替える
   */
  async replaceBaseImage(files: FileList | null): Promise<void> {
    const file = files?.[0];
    if (!file || !this.currentSlide) return;
    const hashId = await this.registerImageFile(file);
    if (!hashId) return;
    this.currentSlide.baseImageId = hashId;
    this.pruneUnusedImages();
  }

  /**
   * 指定レイヤースロットの現在インデックスの画像を差し替える
   */
  async replaceLayerImage(
    slotKey: string,
    files: FileList | null,
  ): Promise<void> {
    const file = files?.[0];
    const slot = this.deps.getPreset().layerSlots[slotKey];
    const itemIdx =
      this.currentSlide?.layerOverrides?.[slotKey] ??
      this.resolvedState.layerIndices[slotKey];
    if (!file || !slot || typeof itemIdx !== "number") return;
    const hashId = await this.registerImageFile(file);
    if (!hashId) return;
    slot.items[String(itemIdx)] = hashId;
    this.pruneUnusedImages();
  }

  /**
   * 指定音声スロットの現在停留所の音声を差し替える
   */
  async replaceSlotAudio(
    slotKey: string,
    files: FileList | null,
  ): Promise<void> {
    const file = files?.[0];
    const slot = this.deps.getPreset().audioSlots[slotKey];
    if (!file || !slot) return;
    const hashId = await this.registerAudioFile(file);
    if (!hashId) return;
    if (slot.linkedToCsvStop === false) {
      slot.defaultItemId = hashId;
    } else {
      slot.items[String(this.resolvedState.stopIndex)] = hashId;
    }
    this.pruneUnusedAudios();
  }

  /**
   * 例外ステップの直接指定音声（playAudioId）を差し替える
   */
  async replaceDirectAudio(files: FileList | null): Promise<void> {
    const file = files?.[0];
    if (!file || !this.currentExceptionAction) return;
    const hashId = await this.registerAudioFile(file);
    if (!hashId) return;
    this.currentExceptionAction.playAudioId = hashId;
    this.pruneUnusedAudios();
  }

  /**
   * 選択されたCSVファイルを時刻表データとして読み込み、範囲外となった停留所連動データも整理する
   */
  async loadTimetableCsvFile(files: FileList): Promise<void> {
    const file = files[0];
    if (!file) return;
    try {
      const csvText = await file.text();
      this.deps.setTimetableCsv(csvText);
      this.selectedStepIndex = 0;
      this.selectedSlideIndex = 0;

      const nextStops = TimetableService.extractMasterStops(csvText);
      if (nextStops.length > 0) {
        const removed = PresetService.cleanupOutOfRangeStopData(
          this.deps.getPreset(),
          nextStops.length,
        );
        if (removed.totalCount > 0) {
          this.pruneUnusedImages();
          this.pruneUnusedAudios();
          this.deps.onNotice?.(
            `CSV 読込に伴い停留所範囲外データ ${removed.totalCount} 件と未使用アセットを自動整理しました`,
          );
        }
      }
    } catch (err) {
      console.error("Timetable CSV load failed:", err);
      this.deps.onNotice?.(
        `時刻表 CSV の読み込みに失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * ドロップイベントからファイル一覧を取り出してコールバックへ渡す
   */
  handleFileDrop(
    e: DragEvent,
    handler: (files: FileList | null) => void,
  ): void {
    e.preventDefault();
    handler(e.dataTransfer?.files ?? null);
  }
}
