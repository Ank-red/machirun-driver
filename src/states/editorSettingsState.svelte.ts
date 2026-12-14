import { PresetService } from "../core/preset";
import type { ActionStep, LayerSlot, RoutePreset } from "../core/types";

/** 例外ステップにおける非連動レイヤー操作モード */
export type ExceptionLayerOpMode = "unchanged" | "number" | "+1" | "hide";

/** 設定モーダル内のタブ種別 */
export type SettingsTab =
  "general" | "lcd" | "slots" | "audioGroups" | "phases" | "actions";

/** EditorSettingsState 初期化時に親から受け取る依存コールバック */
export interface EditorSettingsDeps {
  getPreset: () => RoutePreset;
  getMasterStops: () => string[];
  onRegisterAudio: (file: File) => Promise<string | null>;
  onPruneImages: () => void;
  onPruneAudios: () => void;
}

/**
 * プリセット詳細設定モーダルの状態管理・編集ハンドラを担うクラス
 */
export class EditorSettingsState {
  /** 割り込みアクションで選択可能なショートカットキー一覧 */
  readonly shortcutKeyOptions = [
    { value: "Space", label: "Space" },
    { value: "Enter", label: "Enter" },
    { value: "Digit1", label: "1" },
    { value: "Digit2", label: "2" },
    { value: "Digit3", label: "3" },
    { value: "Digit4", label: "4" },
    { value: "Digit5", label: "5" },
    { value: "Digit6", label: "6" },
    { value: "Digit7", label: "7" },
    { value: "Digit8", label: "8" },
    { value: "Digit9", label: "9" },
  ];

  /** 現在開いている設定タブ */
  activeTab = $state<SettingsTab>("general");

  /** 新規画像レイヤースロット名入力値 */
  newLayerName = $state("");

  /** 新規音声スロット名入力値 */
  newAudioSlotName = $state("");

  /** 音声グループへの既存音声追加用一時選択マップ */
  pendingGroupAudioId = $state<Record<string, string>>({});

  private readonly deps: EditorSettingsDeps;

  /** LCDグループ選択用のドロップダウン選択肢 */
  readonly lcdGroupOptions: { value: string; label: string }[];

  /** 登録済み画像のドロップダウン選択肢 */
  readonly imageOptions: { value: string; label: string }[];

  /** 単体音声のみのドロップダウン選択肢（音声グループ構成用） */
  readonly singleAudioOptions: { value: string; label: string }[];

  /** 音声・音声グループのドロップダウン選択肢 */
  readonly audioTargetOptions: { value: string; label: string }[];

  /** 例外ステップ差し込み位置の選択肢 */
  readonly insertPositionOptions: { value: string; label: string }[];

  /** 停留所非連動（手動管理）のレイヤースロット一覧 */
  readonly manualLayerSlots: [string, LayerSlot][];

  /** 非連動レイヤー操作モードの選択肢 */
  readonly layerOpModeOptions: {
    value: ExceptionLayerOpMode;
    label: string;
  }[] = [
    { value: "unchanged", label: "変更なし" },
    { value: "number", label: "番号指定" },
    { value: "+1", label: "+1 進める" },
    { value: "hide", label: "非表示" },
  ];

  constructor(deps: EditorSettingsDeps) {
    this.deps = deps;

    this.lcdGroupOptions = $derived([
      { value: "", label: "（変更なし）" },
      ...PresetService.getSortedGroupEntries(
        this.deps.getPreset().lcdGroups,
      ).map(([no, grp]) => ({
        value: no,
        label: `#${no} ${grp.name}`,
      })),
    ]);

    this.imageOptions = $derived([
      { value: "", label: "（なし）" },
      ...PresetService.sortAssetEntries(this.deps.getPreset().images).map(
        ([id, asset]) => ({
          value: id,
          label: asset.originalName,
        }),
      ),
    ]);

    this.singleAudioOptions = $derived([
      { value: "", label: "（音声を選択）" },
      ...PresetService.sortAssetEntries(this.deps.getPreset().audios).map(
        ([id, asset]) => ({
          value: id,
          label: asset.originalName,
        }),
      ),
    ]);

    this.audioTargetOptions = $derived([
      { value: "", label: "（なし）" },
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

    this.insertPositionOptions = $derived([
      { value: "-1", label: "始発の前（運行開始直後）" },
      ...this.deps.getMasterStops().map((name, idx) => ({
        value: String(idx),
        label: `#${idx + 1} ${name} の直後`,
      })),
    ]);

    this.manualLayerSlots = $derived(
      Object.entries(this.deps.getPreset().layerSlots).filter(
        ([, slot]) => slot.linkedToCsvStop === false,
      ),
    );
  }

  /**
   * タブを切り替える
   */
  selectTab(e: MouseEvent, tab: SettingsTab): void {
    e.preventDefault();
    this.activeTab = tab;
  }

  // --- LCD Group Handlers ---

  /**
   * 新規LCDグループを追加する
   */
  addLcdGroup(): void {
    const preset = this.deps.getPreset();
    const nextNo = PresetService.getNextGroupNumber(preset.lcdGroups);
    preset.lcdGroups[nextNo] = {
      name: `LCDグループ ${nextNo}`,
      loop: true,
      slides: [
        {
          baseImageId: "",
          durationSec: 8,
          visibleLayers: Object.keys(preset.layerSlots),
        },
      ],
    };
  }

  /**
   * 指定したLCDグループを削除する（最低1グループは残す）
   */
  removeLcdGroup(groupNo: string): void {
    const preset = this.deps.getPreset();
    if (Object.keys(preset.lcdGroups).length <= 1) return;
    PresetService.removeLcdGroup(preset, groupNo);
    this.deps.onPruneImages();
  }

  /**
   * 指定したLCDグループの並び順を上下へ移動し、参照番号を自動リマップする
   */
  moveLcdGroup(groupNo: string, direction: -1 | 1): void {
    PresetService.moveLcdGroup(this.deps.getPreset(), groupNo, direction);
  }

  // --- Slot Handlers ---

  /**
   * 新規画像レイヤースロットを追加する
   */
  addLayerSlot(): void {
    const preset = this.deps.getPreset();
    const label =
      this.newLayerName.trim() ||
      `レイヤー ${Object.keys(preset.layerSlots).length + 1}`;
    const key = `layer_${crypto.randomUUID().slice(0, 6)}`;
    preset.layerSlots[key] = {
      name: label,
      linkedToCsvStop: true,
      defaultItemId: "",
      items: {},
    };
    this.newLayerName = "";
  }

  /**
   * 指定した画像レイヤースロットを削除する
   */
  removeLayerSlot(slotKey: string): void {
    PresetService.removeLayerSlot(this.deps.getPreset(), slotKey);
    this.deps.onPruneImages();
  }

  /**
   * 新規音声スロットを追加する
   */
  addAudioSlot(): void {
    const preset = this.deps.getPreset();
    const label =
      this.newAudioSlotName.trim() ||
      `音声枠 ${Object.keys(preset.audioSlots).length + 1}`;
    const key = `audio_${crypto.randomUUID().slice(0, 6)}`;
    preset.audioSlots[key] = {
      name: label,
      linkedToCsvStop: true,
      inheritPrevious: false,
      defaultItemId: "",
      items: {},
    };
    this.newAudioSlotName = "";
  }

  /**
   * 指定した音声スロットを削除する
   */
  removeAudioSlot(slotKey: string): void {
    PresetService.removeAudioSlot(this.deps.getPreset(), slotKey);
    this.deps.onPruneAudios();
  }

  // --- Audio Group Handlers ---

  /**
   * 新規音声グループを追加する
   */
  addAudioGroup(): void {
    const preset = this.deps.getPreset();
    if (!preset.audioGroups) preset.audioGroups = {};
    const nextNo = PresetService.getNextGroupNumber(preset.audioGroups);
    preset.audioGroups[nextNo] = {
      name: `音声グループ ${nextNo}`,
      audioIds: [],
    };
  }

  /**
   * 指定した音声グループを削除する
   */
  removeAudioGroup(groupNo: string): void {
    PresetService.removeAudioGroup(this.deps.getPreset(), groupNo);
    this.deps.onPruneAudios();
  }

  /**
   * 指定した音声グループの並び順を上下へ移動し、参照番号を自動リマップする
   */
  moveAudioGroup(groupNo: string, direction: -1 | 1): void {
    const remap = PresetService.moveAudioGroup(
      this.deps.getPreset(),
      groupNo,
      direction,
    );
    if (!remap) return;
    const nextPending: Record<string, string> = {};
    for (const [oldNo, selectedId] of Object.entries(
      this.pendingGroupAudioId,
    )) {
      const mappedNo = remap[oldNo] ?? oldNo;
      nextPending[mappedNo] = selectedId;
    }
    this.pendingGroupAudioId = nextPending;
  }

  /**
   * 音声グループに既存の音声IDを末尾追加する
   */
  appendExistingAudioToGroup(groupNo: string): void {
    const audioId = this.pendingGroupAudioId[groupNo];
    const grp = this.deps.getPreset().audioGroups?.[groupNo];
    if (!audioId || !grp) return;
    grp.audioIds = [...grp.audioIds, audioId];
    this.pendingGroupAudioId[groupNo] = "";
  }

  /**
   * ファイルから新規音声を登録して音声グループの末尾へ追加する
   */
  async appendFileAudioToGroup(
    groupNo: string,
    files: FileList,
  ): Promise<void> {
    const grp = this.deps.getPreset().audioGroups?.[groupNo];
    if (!grp) return;
    for (const file of Array.from(files)) {
      const hashId = await this.deps.onRegisterAudio(file);
      if (hashId) {
        grp.audioIds = [...grp.audioIds, hashId];
      }
    }
  }

  /**
   * 音声グループ内の音声順序を上下に移動する
   */
  moveGroupAudio(groupNo: string, idx: number, direction: -1 | 1): void {
    const grp = this.deps.getPreset().audioGroups?.[groupNo];
    if (!grp) return;
    const target = idx + direction;
    if (target < 0 || target >= grp.audioIds.length) return;
    const next = [...grp.audioIds];
    [next[idx], next[target]] = [next[target], next[idx]];
    grp.audioIds = next;
  }

  /**
   * 音声グループから指定位置の音声を除外する
   */
  removeGroupAudioAt(groupNo: string, idx: number): void {
    const grp = this.deps.getPreset().audioGroups?.[groupNo];
    if (!grp) return;
    grp.audioIds = grp.audioIds.filter((_, i) => i !== idx);
    this.deps.onPruneAudios();
  }

  // --- Progression Phase Handlers ---

  /**
   * 進行フェーズへ新規フェーズを追加する
   */
  addPhase(): void {
    this.deps.getPreset().progressionPhases.push({
      id: `phase_${crypto.randomUUID().slice(0, 6)}`,
      label: "新規フェーズ",
      lcdGroupNo: undefined,
      playAudioSlots: [],
      applyAtFirstStop: true,
      applyAtMiddleStops: true,
      applyAtLastStop: true,
    });
  }

  /**
   * 進行フェーズの並び順を上下に移動する
   */
  movePhase(idx: number, direction: -1 | 1): void {
    const phases = this.deps.getPreset().progressionPhases;
    const target = idx + direction;
    if (target < 0 || target >= phases.length) return;
    const temp = phases[idx];
    phases[idx] = phases[target];
    phases[target] = temp;
  }

  /**
   * 進行フェーズを削除する（最低1件は残す）
   */
  removePhase(idx: number): void {
    const preset = this.deps.getPreset();
    if (preset.progressionPhases.length <= 1) return;
    const targetId = preset.progressionPhases[idx]?.id;
    preset.progressionPhases.splice(idx, 1);
    if (targetId && preset.stopLcdOverrides) {
      for (const map of Object.values(preset.stopLcdOverrides)) {
        delete map[targetId];
      }
    }
  }

  // --- Exception & Interrupt Handlers ---

  /**
   * 指定インデックスの例外ステップを `$state.snapshot()` 経由で安全に複製する
   */
  duplicateActionStep(idx: number): void {
    const preset = this.deps.getPreset();
    const source = preset.actions[idx];
    if (!source) return;
    const plain = $state.snapshot(source);
    preset.actions.splice(idx + 1, 0, structuredClone(plain));
    PresetService.renumberSteps(preset.actions);
  }

  /**
   * 例外ステップの非連動レイヤー操作モードを返す
   */
  getExceptionLayerMode(
    step: ActionStep,
    slotKey: string,
  ): ExceptionLayerOpMode {
    const val = step.setLayers?.[slotKey];
    if (val === undefined) return "unchanged";
    if (val === "+1") return "+1";
    if (val === null) return "hide";
    return "number";
  }

  /**
   * 例外ステップの非連動レイヤー操作モードを更新する
   */
  setExceptionLayerMode(
    step: ActionStep,
    slotKey: string,
    mode: ExceptionLayerOpMode,
  ): void {
    if (mode === "unchanged") {
      if (step.setLayers) {
        delete step.setLayers[slotKey];
      }
      return;
    }
    if (!step.setLayers) step.setLayers = {};
    if (mode === "+1") {
      step.setLayers[slotKey] = "+1";
    } else if (mode === "hide") {
      step.setLayers[slotKey] = null;
    } else {
      const cur = step.setLayers[slotKey];
      step.setLayers[slotKey] = typeof cur === "number" ? cur : 0;
    }
  }

  /**
   * 例外ステップの非連動レイヤー番号を更新する
   */
  setExceptionLayerNumber(
    step: ActionStep,
    slotKey: string,
    rawValue: string,
  ): void {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return;
    if (!step.setLayers) step.setLayers = {};
    step.setLayers[slotKey] = Math.max(0, Math.round(parsed));
  }

  /**
   * 例外ステップの直接指定音声をファイルから登録して割り当てる
   */
  async replaceActionDirectAudio(idx: number, files: FileList): Promise<void> {
    const file = files[0];
    const step = this.deps.getPreset().actions[idx];
    if (!file || !step) return;
    const hashId = await this.deps.onRegisterAudio(file);
    if (!hashId) return;
    step.playAudioId = hashId;
    this.deps.onPruneAudios();
  }

  /**
   * 新規割り込みアクションを追加する
   */
  addInterrupt(): void {
    this.deps.getPreset().interrupts.push({
      id: `intr_${crypto.randomUUID().slice(0, 6)}`,
      label: "次止まります (降車ボタン)",
      shortcutKey: "Space",
      lcdGroupNo: undefined,
      playAudioSlots: [],
      playAudioId: undefined,
    });
  }

  /**
   * 割り込みアクションを削除する
   */
  removeInterrupt(idx: number): void {
    this.deps.getPreset().interrupts.splice(idx, 1);
    this.deps.onPruneAudios();
  }

  /**
   * 割り込みアクションの直接指定音声をファイルから登録して割り当てる
   */
  async replaceInterruptDirectAudio(
    idx: number,
    files: FileList,
  ): Promise<void> {
    const file = files[0];
    const intr = this.deps.getPreset().interrupts[idx];
    if (!file || !intr) return;
    const hashId = await this.deps.onRegisterAudio(file);
    if (!hashId) return;
    intr.playAudioId = hashId;
    this.deps.onPruneAudios();
  }
}
