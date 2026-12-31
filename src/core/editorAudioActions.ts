/** EditorState の音声ライブラリ・共通音・音声グループ・未使用アセット整理アクション群 */
import {
  addAudioGroupToPreset,
  appendAudiosToGroupInPreset,
  remapPendingGroupAudioMap,
  removeAudioGroupItemAt,
  removeUnusedAudioAsset,
  setAudioGroupItemDirection,
} from "./editorAudioCatalog.ts";
import { moveAudioGroupItem } from "./editorLcdStudio.ts";
import {
  pruneUnusedAssets,
  readScopedCommonField,
  writeScopedCommonField,
} from "./editorPresetModel.ts";
import type {
  CommonAudioSlotKey,
  CommonLcdSlotKey,
} from "./editorPresetModel.ts";
import type { MediaRegisterDeps } from "./editorSlideBounds.ts";
import { PresetService } from "./preset.ts";
import type { AudioDirectionFilter, DirectionId } from "./types.ts";
import { syncPresetVoiceCredits } from "./voicevox.ts";

/** 音声・アセット整理アクションが参照・更新する EditorState ホスト境界 */
export interface EditorAudioActionsHost {
  readonly deps: MediaRegisterDeps;
  commonAudioScope: "common" | DirectionId;
  pendingGroupAudioId: Record<string, string>;
  readonly voicevox?: { manualAssignTarget: string };
  registerAudioFile(file: File): Promise<string | null>;
}

/** 複数音声ファイルを順次 48kHz Opus 変換して登録する */
export async function importEditorAudioFilesBatch(
  host: EditorAudioActionsHost,
  files: ArrayLike<File> | null,
): Promise<void> {
  if (!files || files.length === 0) return;
  let success = 0;
  for (const file of Array.from(files)) {
    if (await host.registerAudioFile(file)) success += 1;
  }
  if (success > 0) {
    host.deps.onNotice?.(`${success} 件の音声を 48kHz Opus へ変換登録しました`);
  }
}

/** 編集スコープに応じた共通音声 ID を取得する */
export function getEditorScopedCommonAudio(
  host: EditorAudioActionsHost,
  slot: CommonAudioSlotKey,
): string {
  return (
    readScopedCommonField(host.deps.getPreset(), host.commonAudioScope, slot) ??
    ""
  );
}

/** 編集スコープに応じた共通音声 ID を設定する */
export function setEditorScopedCommonAudio(
  host: EditorAudioActionsHost,
  slot: CommonAudioSlotKey,
  value: string,
): void {
  writeScopedCommonField(
    host.deps.getPreset(),
    host.commonAudioScope,
    slot,
    value,
  );
}

/** 編集スコープに応じた共通 LCD グループ番号文字列を取得する */
export function getEditorScopedCommonLcd(
  host: EditorAudioActionsHost,
  slot: CommonLcdSlotKey,
): string {
  const num = readScopedCommonField(
    host.deps.getPreset(),
    host.commonAudioScope,
    slot,
  );
  return num !== undefined ? String(num) : "";
}

/** 編集スコープに応じた共通 LCD グループ番号を設定する */
export function setEditorScopedCommonLcd(
  host: EditorAudioActionsHost,
  slot: CommonLcdSlotKey,
  rawValue: string,
): void {
  const parsed = rawValue ? Number(rawValue) : undefined;
  writeScopedCommonField(
    host.deps.getPreset(),
    host.commonAudioScope,
    slot,
    parsed,
  );
}

/** 方向別の共通設定上書きが存在するか判定する */
export function hasEditorDirectionalCommonOverride(
  host: EditorAudioActionsHost,
  dir: DirectionId,
): boolean {
  const ov = host.deps.getPreset().commonAudio.byDirection?.[dir];
  return Boolean(ov && Object.keys(ov).length > 0);
}

/** 音声ファイルを登録して現在の共通音声スロットへ割り当てる */
export async function assignEditorCommonAudioFile(
  host: EditorAudioActionsHost,
  slot: CommonAudioSlotKey,
  files: ArrayLike<File> | null,
): Promise<void> {
  const file = files?.[0];
  if (!file) return;
  const id = await host.registerAudioFile(file);
  if (id) setEditorScopedCommonAudio(host, slot, id);
}

/** 未使用の音声アセットを削除する */
export function removeEditorAudioAsset(
  host: EditorAudioActionsHost,
  hashId: string,
): void {
  const res = removeUnusedAudioAsset(
    host.deps.getPreset(),
    hashId,
    host.deps.getAudioBlobs(),
    host.deps.getAudioUrls(),
  );
  if (res.notice) host.deps.onNotice?.(res.notice);
  if (res.deleted && res.nextBlobs && res.nextUrls) {
    host.deps.setAudioBlobs(res.nextBlobs);
    host.deps.setAudioUrls(res.nextUrls);
    syncPresetVoiceCredits(host.deps.getPreset());
  }
}

/** 音声グループを新規追加する */
export function addEditorAudioGroup(host: EditorAudioActionsHost): void {
  addAudioGroupToPreset(host.deps.getPreset());
}

/** 音声グループの並び順を移動する */
export function moveEditorAudioGroup(
  host: EditorAudioActionsHost,
  groupNo: string,
  delta: -1 | 1,
): void {
  const remap = PresetService.moveAudioGroup(
    host.deps.getPreset(),
    groupNo,
    delta,
  );
  if (remap) {
    host.pendingGroupAudioId = remapPendingGroupAudioMap(
      host.pendingGroupAudioId,
      remap,
    );
    const prevTarget = host.voicevox?.manualAssignTarget ?? "";
    if (host.voicevox && prevTarget.startsWith("group:")) {
      const mapped = remap[prevTarget.slice(6)];
      if (mapped !== undefined) {
        host.voicevox.manualAssignTarget = `group:${mapped}`;
      }
    }
  }
}

/** 音声グループを削除する */
export function removeEditorAudioGroup(
  host: EditorAudioActionsHost,
  groupNo: string,
): void {
  PresetService.removeAudioGroup(host.deps.getPreset(), groupNo);
  if (groupNo in host.pendingGroupAudioId) {
    delete host.pendingGroupAudioId[groupNo];
  }
  if (
    host.voicevox &&
    host.voicevox.manualAssignTarget === `group:${groupNo}`
  ) {
    host.voicevox.manualAssignTarget = "library";
  }
}

/** 既存の音声アセットを選択中の音声グループ末尾へ追加する */
export function appendExistingEditorAudioToGroup(
  host: EditorAudioActionsHost,
  groupNo: string,
): void {
  const audioId = host.pendingGroupAudioId[groupNo];
  if (!audioId) return;
  appendAudiosToGroupInPreset(host.deps.getPreset(), groupNo, [audioId]);
  host.pendingGroupAudioId[groupNo] = "";
}

/** ファイルを変換登録して指定音声グループ末尾へ追加する */
export async function appendFileEditorAudioToGroup(
  host: EditorAudioActionsHost,
  groupNo: string,
  files: ArrayLike<File> | null,
): Promise<void> {
  if (!files) return;
  const addedIds: string[] = [];
  for (const file of Array.from(files)) {
    const hashId = await host.registerAudioFile(file);
    if (hashId) addedIds.push(hashId);
  }
  appendAudiosToGroupInPreset(host.deps.getPreset(), groupNo, addedIds);
}

/** 音声グループ内アイテムの方向フィルタを更新する */
export function setEditorGroupAudioDirection(
  host: EditorAudioActionsHost,
  groupNo: string,
  idx: number,
  direction: AudioDirectionFilter,
): void {
  setAudioGroupItemDirection(host.deps.getPreset(), groupNo, idx, direction);
}

/** 音声グループ内アイテムの順序を入れ替える */
export function moveEditorGroupAudio(
  host: EditorAudioActionsHost,
  groupNo: string,
  idx: number,
  delta: -1 | 1,
): void {
  moveAudioGroupItem(host.deps.getPreset(), groupNo, idx, delta);
}

/** 音声グループ内アイテムを削除する */
export function removeEditorGroupAudioAt(
  host: EditorAudioActionsHost,
  groupNo: string,
  idx: number,
): void {
  removeAudioGroupItemAt(host.deps.getPreset(), groupNo, idx);
}

/** 未使用画像を整理する */
export function pruneEditorUnusedImages(host: EditorAudioActionsHost): number {
  const preset = host.deps.getPreset();
  const res = pruneUnusedAssets(
    preset.images,
    PresetService.collectUsedImageIds(preset),
    host.deps.getImageBlobs(),
    host.deps.getImageUrls(),
  );
  if (res.removed > 0) {
    host.deps.setImageBlobs(res.nextBlobs);
    host.deps.setImageUrls(res.nextUrls);
  }
  return res.removed;
}

/** 未使用音声を整理する */
export function pruneEditorUnusedAudios(
  host: EditorAudioActionsHost,
  notify: boolean = false,
): number {
  const preset = host.deps.getPreset();
  const res = pruneUnusedAssets(
    preset.audios,
    PresetService.collectUsedAudioIds(preset),
    host.deps.getAudioBlobs(),
    host.deps.getAudioUrls(),
  );
  if (res.removed > 0) {
    host.deps.setAudioBlobs(res.nextBlobs);
    host.deps.setAudioUrls(res.nextUrls);
    syncPresetVoiceCredits(preset);
  }
  if (notify) {
    host.deps.onNotice?.(
      res.removed > 0
        ? `未使用の音声 ${res.removed} 件を整理しました`
        : "未使用の音声はありませんでした",
    );
  }
  return res.removed;
}
