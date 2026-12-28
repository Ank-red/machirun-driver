/** エディタ Workspace 2（LCD Studio）の選択・プレビュー検証バー状態スライス */
import {
  loadLcdLayoutAssistPrefs,
  saveLcdLayoutAssistPrefs,
} from "../core/lcdLayoutAssist.ts";
import type { LcdLayoutAssistPrefs } from "../core/lcdLayoutAssist.ts";
import { PresetService } from "../core/preset.ts";
import type {
  ActionStep,
  BusTrip,
  DirectionId,
  LcdElement,
  LcdGroup,
  LcdSlide,
  LcdVariableMap,
  ResolvedActionState,
  RoutePreset,
  ServicePattern,
} from "../core/types.ts";

/** モバイル幅時の LCD Studio ペイン切替種別 */
export type LcdMobilePane = "layers" | "canvas" | "inspector";

/**
 * LCD Studio の選択状態・プレビュー運行状態と導出値を管理するスライス
 */
export class EditorPreviewState {
  private readonly getPreset: () => RoutePreset;

  /** モバイル表示時のアクティブペイン */
  lcdMobilePane = $state<LcdMobilePane>("canvas");

  /** 編集中の LCD グループ番号 */
  selectedLcdGroupNo = $state<string>("1");

  /** 編集中のスライドインデックス */
  selectedSlideIndex = $state<number>(0);

  /** キャンバス上で選択中の要素 ID */
  selectedElementId = $state<string>("");

  /** プレビュー検証バー：方向 */
  previewDirection = $state<DirectionId>("outbound");

  /** プレビュー検証バー：運行パターン ID */
  previewPatternId = $state<string>("");

  /** プレビュー検証バー：運行便 ID（空文字でマスター停留所全停車扱い） */
  previewTripId = $state<string>("");

  /** プレビュー検証バー：ステップインデックス */
  previewActionIdx = $state<number>(0);

  /** 新規画像レイヤースロット名入力欄 */
  newLayerSlotName = $state("");

  /** LCD 要素のスナップ・マージン整列補助設定 */
  layoutPrefs = $state<LcdLayoutAssistPrefs>(loadLcdLayoutAssistPrefs());

  /** マージン入力欄フォーカス中の一時ガイドハイライトフラグ */
  isMarginFieldFocused = $state(false);

  /** 数値昇順にソートされた LCD グループ一覧 */
  readonly sortedLcdGroups: [string, LcdGroup][];

  /** 選択中の LCD グループ */
  readonly currentLcdGroup: LcdGroup | undefined;

  /** 選択中の LCD スライド */
  readonly currentSlide: LcdSlide | undefined;

  /** 選択中の LCD キャンバス要素 */
  readonly selectedElement: LcdElement | null;

  /** プレビュー検証バー：有効な運行パターン */
  readonly previewPattern: ServicePattern | null;

  /** プレビュー検証バー：該当方向・パターンの便一覧 */
  readonly previewTrips: BusTrip[];

  /** プレビュー検証バー：選択中の便 */
  readonly previewTrip: BusTrip | null;

  /** プレビュー検証バー：構築済みアクションステップ配列 */
  readonly previewActions: ActionStep[];

  /** プレビュー検証バー：現在ステップの解決済み状態 */
  readonly previewResolvedState: ResolvedActionState;

  /** プレビュー検証バー：解決済みの動的変数マップ */
  readonly previewVariables: LcdVariableMap;

  constructor(getPreset: () => RoutePreset) {
    this.getPreset = getPreset;

    this.sortedLcdGroups = $derived(
      PresetService.getSortedGroupEntries(this.getPreset().lcdGroups),
    );

    this.currentLcdGroup = $derived(
      this.getPreset().lcdGroups[this.selectedLcdGroupNo] ??
        this.sortedLcdGroups[0]?.[1],
    );

    this.currentSlide = $derived(
      this.currentLcdGroup?.slides[this.selectedSlideIndex] ??
        this.currentLcdGroup?.slides[0],
    );

    this.selectedElement = $derived(
      this.currentSlide?.elements.find(
        (el) => el.id === this.selectedElementId,
      ) ?? null,
    );

    this.previewPattern = $derived.by(() => {
      const patterns = this.getPreset().servicePatterns;
      return (
        patterns.find((p) => p.id === this.previewPatternId) ??
        patterns[0] ??
        null
      );
    });

    this.previewTrips = $derived.by(() => {
      const patId = this.previewPattern?.id;
      return this.getPreset().trips.filter(
        (t) =>
          t.direction === this.previewDirection &&
          (!patId || t.patternId === patId),
      );
    });

    this.previewTrip = $derived(
      this.previewTrips.find((t) => t.id === this.previewTripId) ??
        this.previewTrips[0] ??
        null,
    );

    this.previewActions = $derived(
      PresetService.buildEffectiveActions(
        this.getPreset(),
        this.previewDirection,
        this.previewTrip?.stops,
      ),
    );

    this.previewResolvedState = $derived(
      PresetService.resolveStateUpTo(
        this.getPreset(),
        this.previewActionIdx,
        Infinity,
        this.previewActions,
      ),
    );

    this.previewVariables = $derived(
      PresetService.resolveLcdVariables({
        preset: this.getPreset(),
        direction: this.previewDirection,
        pattern: this.previewPattern,
        trip: this.previewTrip,
        stopIndex: this.previewResolvedState.stopIndex,
        masterStopIndex: this.previewResolvedState.masterStopIndex,
        now: new Date(),
        activeStep: this.previewActions[this.previewActionIdx] ?? null,
      }),
    );
  }

  /**
   * 削除・並び替え後に選択中グループ・スライド・要素・ステップ番号を安全な範囲へ補正する
   */
  clampIndices(): void {
    const preset = this.getPreset();
    const groupKeys = this.sortedLcdGroups.map(([no]) => no);
    if (
      groupKeys.length > 0 &&
      !(this.selectedLcdGroupNo in preset.lcdGroups)
    ) {
      this.selectedLcdGroupNo = groupKeys[0];
      this.selectedSlideIndex = 0;
    }

    const slideCount = this.currentLcdGroup?.slides.length ?? 0;
    if (slideCount === 0) {
      this.selectedSlideIndex = 0;
    } else if (this.selectedSlideIndex < 0) {
      this.selectedSlideIndex = 0;
    } else if (this.selectedSlideIndex >= slideCount) {
      this.selectedSlideIndex = slideCount - 1;
    }

    if (
      this.selectedElementId &&
      !this.currentSlide?.elements.some((e) => e.id === this.selectedElementId)
    ) {
      this.selectedElementId = "";
    }

    const actionCount = this.previewActions.length;
    if (actionCount === 0) {
      this.previewActionIdx = 0;
    } else if (this.previewActionIdx < 0) {
      this.previewActionIdx = 0;
    } else if (this.previewActionIdx >= actionCount) {
      this.previewActionIdx = actionCount - 1;
    }
  }

  /**
   * LCD 配置補助設定を永続化する
   */
  saveLayoutPrefs(): void {
    saveLcdLayoutAssistPrefs($state.snapshot(this.layoutPrefs));
  }

  /**
   * プレビュー検証ステップを前後へ進め、切り替わった LCD グループへ追従させる
   */
  stepPreviewAction(delta: -1 | 1): void {
    const next = this.previewActionIdx + delta;
    if (next < 0 || next >= this.previewActions.length) return;
    this.previewActionIdx = next;
    const resolved = PresetService.resolveStateUpTo(
      this.getPreset(),
      next,
      Infinity,
      this.previewActions,
    );
    if (resolved.lcdGroupNo in this.getPreset().lcdGroups) {
      this.selectedLcdGroupNo = resolved.lcdGroupNo;
      this.selectedSlideIndex = 0;
    }
  }
}
