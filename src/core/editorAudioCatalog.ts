/** エディタのドロップダウン選択肢ビルダーおよびアセット・音声グループ操作 */
import { PresetService } from "./preset.ts";
import type {
  AudioDirectionFilter,
  DirectionId,
  LcdElement,
  LcdGroup,
  RoutePreset,
} from "./types.ts";

/** エディタ共通のドロップダウン選択肢型 */
export interface SelectOption {
  value: string;
  label: string;
}

/**
 * 登録済み画像アセットの選択肢配列を生成する
 */
export function buildImageOptions(
  sortedImageAssets: [string, { fileName: string; originalName: string }][],
): SelectOption[] {
  return [
    { value: "", label: "未設定" },
    ...sortedImageAssets.map(([id, asset]) => ({
      value: id,
      label: asset.originalName,
    })),
  ];
}

/**
 * レイヤースロットの選択肢配列を生成する
 */
export function buildLayerSlotOptions(preset: RoutePreset): SelectOption[] {
  return [
    { value: "", label: "未選択" },
    ...Object.entries(preset.layerSlots).map(([key, slot]) => ({
      value: key,
      label: `${slot.name} (${key})`,
    })),
  ];
}

/**
 * 単体音声アセットの選択肢配列を生成する
 */
export function buildSingleAudioOptions(
  sortedAudioAssets: [string, { fileName: string; originalName: string }][],
): SelectOption[] {
  return [
    { value: "", label: "音声を選択" },
    ...sortedAudioAssets.map(([id, asset]) => ({
      value: id,
      label: asset.originalName,
    })),
  ];
}

/**
 * 音声・音声グループ・無音化の統合選択肢配列を生成する
 */
export function buildAudioTargetOptions(
  sortedAudioGroups: [string, { name: string; audioIds: string[] }][],
  sortedAudioAssets: [string, { fileName: string; originalName: string }][],
): SelectOption[] {
  return [
    { value: "", label: "標準（なし）" },
    { value: "__NONE__", label: "無音" },
    ...sortedAudioGroups.map(([no, grp]) => ({
      value: `group:${no}`,
      label: `[#${no}] ${grp.name}`,
    })),
    ...sortedAudioAssets.map(([id, asset]) => ({
      value: id,
      label: asset.originalName,
    })),
  ];
}

/**
 * LCD グループ選択用の選択肢配列を生成する
 */
export function buildLcdGroupOptions(
  sortedLcdGroups: [string, LcdGroup][],
): SelectOption[] {
  return [
    { value: "", label: "変更なし" },
    ...sortedLcdGroups.map(([no, grp]) => ({
      value: no,
      label: `#${no} ${grp.name}`,
    })),
  ];
}

/**
 * 選択中の画像要素（固定画像またはスロット連動画像）へ新しい画像ハッシュを割り当てる
 */
export function applyImageHashToElement(params: {
  preset: RoutePreset;
  el: LcdElement;
  hashId: string;
  previewDirection: DirectionId;
  previewMasterStopIndex: number;
}): void {
  const { preset, el, hashId, previewDirection, previewMasterStopIndex } =
    params;
  if (el.type !== "image") return;
  if (el.sourceMode === "static") {
    el.imageId = hashId;
    return;
  }
  if (!el.layerSlotKey) return;
  const slot = preset.layerSlots[el.layerSlotKey];
  if (!slot) return;
  const idx =
    typeof el.slotFixedIndex === "number"
      ? el.slotFixedIndex
      : previewMasterStopIndex;
  if (!slot.directionItems) slot.directionItems = {};
  let dirItems = slot.directionItems[previewDirection];
  if (!dirItems) {
    dirItems = { ...slot.items };
    slot.directionItems[previewDirection] = dirItems;
  }
  dirItems[String(idx)] = hashId;
  if (previewDirection === "outbound") {
    slot.items[String(idx)] = hashId;
  }
}

/**
 * 音声グループ内の指定インデックスの方向フィルタを更新する
 */
export function setAudioGroupItemDirection(
  preset: RoutePreset,
  groupNo: string,
  idx: number,
  direction: AudioDirectionFilter,
): void {
  const grp = preset.audioGroups[groupNo];
  if (!grp) return;
  const items = PresetService.getAudioGroupItems(grp);
  if (idx < 0 || idx >= items.length) return;
  items[idx] = { ...items[idx], direction };
  PresetService.syncAudioGroupItems(grp, items);
}

/**
 * 音声グループ内の指定インデックスを削除する
 */
export function removeAudioGroupItemAt(
  preset: RoutePreset,
  groupNo: string,
  idx: number,
): void {
  const grp = preset.audioGroups[groupNo];
  if (!grp) return;
  const items = PresetService.getAudioGroupItems(grp).filter(
    (_, i) => i !== idx,
  );
  PresetService.syncAudioGroupItems(grp, items);
}

/**
 * 音声アセットの削除可否を判定し、未使用なら辞書・バイナリ・URL から削除する
 */
export function removeUnusedAudioAsset(
  preset: RoutePreset,
  hashId: string,
  audioBlobs: Record<string, Uint8Array>,
  audioUrls: Record<string, string>,
): {
  deleted: boolean;
  notice?: string;
  nextBlobs?: Record<string, Uint8Array>;
  nextUrls?: Record<string, string>;
} {
  const asset = preset.audios[hashId];
  if (!asset) return { deleted: false };

  const refs = PresetService.countAudioReferences(preset, hashId);
  if (refs > 0) {
    return {
      deleted: false,
      notice: `「${asset.originalName}」は ${refs} 箇所で使用中のため削除できません`,
    };
  }

  delete preset.audios[hashId];
  const nextBlobs = { ...audioBlobs };
  const nextUrls = { ...audioUrls };
  if (asset.fileName in nextBlobs) {
    delete nextBlobs[asset.fileName];
  }
  if (hashId in nextUrls) {
    URL.revokeObjectURL(nextUrls[hashId]);
    delete nextUrls[hashId];
  }
  return { deleted: true, nextBlobs, nextUrls };
}

/**
 * 音声グループを新規追加する
 */
export function addAudioGroupToPreset(preset: RoutePreset): void {
  const nextNo = PresetService.getNextGroupNumber(preset.audioGroups);
  preset.audioGroups[nextNo] = {
    name: `音声グループ ${nextNo}`,
    audioIds: [],
    items: [],
  };
}

/**
 * 音声グループへ指定音声 ID 配列（方向は both）を末尾追加する
 */
export function appendAudiosToGroupInPreset(
  preset: RoutePreset,
  groupNo: string,
  audioIds: string[],
): void {
  const grp = preset.audioGroups[groupNo];
  if (!grp || audioIds.length === 0) return;
  const items = PresetService.getAudioGroupItems(grp);
  PresetService.syncAudioGroupItems(grp, [
    ...items,
    ...audioIds.map((audioId) => ({ audioId, direction: "both" as const })),
  ]);
}

/**
 * 音声グループ番号リマップ結果に合わせて一時選択マップのキーを追従させる
 */
export function remapPendingGroupAudioMap(
  current: Record<string, string>,
  remap: Record<string, string>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [oldNo, selectedId] of Object.entries(current)) {
    next[remap[oldNo] ?? oldNo] = selectedId;
  }
  return next;
}
