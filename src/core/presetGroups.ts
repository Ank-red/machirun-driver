/** プリセットの連番グループ・アセット並び替え・参照リマップ・削除ヘルパー */
import { NATURAL_NAME_COLLATOR } from "./presetDefaults.ts";
import type { AudioGroup, AudioGroupItem, RoutePreset } from "./types.ts";

/** 連番キーを持つレコードを数値昇順で整列したエントリ配列を返す */
export function getSortedGroupEntries<T>(
  record: Record<string, T> | undefined,
): [string, T][] {
  return Object.entries(record ?? {}).sort(([keyA], [keyB]) => {
    const numA = Number(keyA);
    const numB = Number(keyB);
    const aIsNum = Number.isFinite(numA);
    const bIsNum = Number.isFinite(numB);
    if (aIsNum && bIsNum && numA !== numB) {
      return numA - numB;
    }
    return NATURAL_NAME_COLLATOR.compare(keyA, keyB);
  });
}

/** 画像・音声アセット辞書を `originalName` の自然順（例: 1, 2, 10）でソートした配列として返す */
export function sortAssetEntries<T extends { originalName: string }>(
  assets: Record<string, T> | undefined,
): [string, T][] {
  return Object.entries(assets ?? {}).sort(([idA, a], [idB, b]) => {
    const cmp = NATURAL_NAME_COLLATOR.compare(a.originalName, b.originalName);
    return cmp !== 0 ? cmp : idA.localeCompare(idB);
  });
}

/** 連番キーを持つレコードから次に割り当てる番号文字列を算出する */
export function getNextGroupNumber(record: Record<string, unknown>): string {
  const nums = Object.keys(record)
    .map(Number)
    .filter((n) => !Number.isNaN(n));
  return String((nums.length > 0 ? Math.max(...nums) : 0) + 1);
}

/** 連番キーを持つ辞書を指定順で 1 から再採番する共通ヘルパー */
function reorderNumberedRecord<T>(
  record: Record<string, T> | undefined,
  orderedGroupNos: string[],
): { nextRecord: Record<string, T>; remap: Record<string, string> } {
  const entries = getSortedGroupEntries(record);
  const entryMap = new Map(entries);
  const orderedKeys: string[] = [];
  const seen = new Set<string>();

  for (const key of orderedGroupNos) {
    if (entryMap.has(key) && !seen.has(key)) {
      orderedKeys.push(key);
      seen.add(key);
    }
  }
  for (const [key] of entries) {
    if (!seen.has(key)) {
      orderedKeys.push(key);
      seen.add(key);
    }
  }

  const remap: Record<string, string> = {};
  const nextRecord: Record<string, T> = {};
  orderedKeys.forEach((oldKey, idx) => {
    const newKey = String(idx + 1);
    remap[oldKey] = newKey;
    const item = entryMap.get(oldKey);
    if (item !== undefined) {
      nextRecord[newKey] = item;
    }
  });
  return { nextRecord, remap };
}

function remapStopPhaseOverrides<
  T extends {
    override?: {
      phases?: Record<
        string,
        | { enabled?: boolean; lcdGroupNo?: number; audioTargetId?: string }
        | undefined
      >;
    };
  },
>(
  stop: T,
  updater: (phase: {
    enabled?: boolean;
    lcdGroupNo?: number;
    audioTargetId?: string;
  }) => void,
): void {
  const phases = stop.override?.phases;
  if (!phases) return;
  for (const [phaseKey, ph] of Object.entries(phases)) {
    if (!ph) continue;
    updater(ph);
    if (!ph.audioTargetId) delete ph.audioTargetId;
    if (ph.lcdGroupNo === undefined) delete ph.lcdGroupNo;
    if (ph.enabled === undefined) delete ph.enabled;
    if (Object.keys(ph).length === 0) {
      delete phases[phaseKey];
    }
  }
}

/** プリセット内の全 LCD グループ番号参照を一括変換する共通ヘルパー */
function remapAllLcdGroupNoRefs(
  preset: RoutePreset,
  transform: (oldVal: number | undefined) => number | undefined,
): void {
  preset.commonAudio.defaultAnnounceLcdGroupNo = transform(
    preset.commonAudio.defaultAnnounceLcdGroupNo,
  );
  preset.commonAudio.defaultArriveLcdGroupNo = transform(
    preset.commonAudio.defaultArriveLcdGroupNo,
  );
  preset.commonAudio.defaultDepartLcdGroupNo = transform(
    preset.commonAudio.defaultDepartLcdGroupNo,
  );
  for (const dirOv of Object.values(preset.commonAudio.byDirection ?? {})) {
    if (!dirOv) continue;
    const nextAnn = transform(dirOv.defaultAnnounceLcdGroupNo);
    const nextArr = transform(dirOv.defaultArriveLcdGroupNo);
    const nextDep = transform(dirOv.defaultDepartLcdGroupNo);
    if (nextAnn === undefined) delete dirOv.defaultAnnounceLcdGroupNo;
    else dirOv.defaultAnnounceLcdGroupNo = nextAnn;
    if (nextArr === undefined) delete dirOv.defaultArriveLcdGroupNo;
    else dirOv.defaultArriveLcdGroupNo = nextArr;
    if (nextDep === undefined) delete dirOv.defaultDepartLcdGroupNo;
    else dirOv.defaultDepartLcdGroupNo = nextDep;
  }

  for (const dir of Object.values(preset.directions)) {
    for (const step of dir.preStartSteps ?? []) {
      step.setLcdGroupNo = transform(step.setLcdGroupNo);
    }
    for (const stop of dir.stops) {
      remapStopPhaseOverrides(stop, (ph) => {
        ph.lcdGroupNo = transform(ph.lcdGroupNo);
      });
      for (const ex of stop.override?.afterSteps ?? []) {
        ex.setLcdGroupNo = transform(ex.setLcdGroupNo);
      }
    }
  }

  for (const intr of preset.interrupts ?? []) {
    intr.lcdGroupNo = transform(intr.lcdGroupNo);
  }
}

function remapDirectionalCommonAudioRefs(
  byDirection: RoutePreset["commonAudio"]["byDirection"],
  transform: (oldVal: string | undefined) => string | undefined,
): void {
  for (const dirOv of Object.values(byDirection ?? {})) {
    if (!dirOv) continue;
    const nextArr = transform(dirOv.arriveOpenAudioId);
    const nextDep = transform(dirOv.departCloseAudioId);
    const nextChi = transform(dirOv.chimeAudioId);
    if (nextArr === undefined) delete dirOv.arriveOpenAudioId;
    else dirOv.arriveOpenAudioId = nextArr;
    if (nextDep === undefined) delete dirOv.departCloseAudioId;
    else dirOv.departCloseAudioId = nextDep;
    if (nextChi === undefined) delete dirOv.chimeAudioId;
    else dirOv.chimeAudioId = nextChi;
  }
}

function remapAudioSlotsAndInterruptsRefs(
  preset: RoutePreset,
  transform: (oldVal: string | undefined) => string | undefined,
): void {
  for (const slot of Object.values(preset.audioSlots ?? {})) {
    if (slot.defaultItemId !== undefined) {
      slot.defaultItemId = transform(slot.defaultItemId) ?? "";
    }
    for (const [stopNo, val] of Object.entries(slot.items)) {
      slot.items[stopNo] = transform(val) ?? "";
    }
  }
  for (const intr of preset.interrupts ?? []) {
    intr.playAudioId = transform(intr.playAudioId);
  }
}

/** プリセット内の全音声ターゲットID参照を一括変換する共通ヘルパー */
function remapAllAudioTargetRefs(
  preset: RoutePreset,
  transform: (oldVal: string | undefined) => string | undefined,
  options?: { clearToEmptyString?: boolean },
): void {
  const clearEmpty = options?.clearToEmptyString === true;
  const applyStr = (val: string | undefined): string | undefined => {
    const next = transform(val);
    return next === undefined && clearEmpty ? "" : next;
  };

  preset.commonAudio.arriveOpenAudioId = applyStr(
    preset.commonAudio.arriveOpenAudioId,
  );
  preset.commonAudio.departCloseAudioId = applyStr(
    preset.commonAudio.departCloseAudioId,
  );
  preset.commonAudio.chimeAudioId = applyStr(preset.commonAudio.chimeAudioId);
  remapDirectionalCommonAudioRefs(preset.commonAudio.byDirection, transform);

  for (const dir of Object.values(preset.directions)) {
    for (const step of dir.preStartSteps ?? []) {
      step.playAudioId = transform(step.playAudioId);
    }
    for (const stop of dir.stops) {
      stop.announceAudioId = applyStr(stop.announceAudioId);
      remapStopPhaseOverrides(stop, (ph) => {
        ph.audioTargetId = applyStr(ph.audioTargetId);
      });
      for (const ex of stop.override?.afterSteps ?? []) {
        ex.playAudioId = transform(ex.playAudioId);
      }
    }
  }

  remapAudioSlotsAndInterruptsRefs(preset, transform);
}

/** LCDグループの並び順を変更して 1 からの連番へ再採番し、全参照番号を自動リマップする */
export function reorderLcdGroups(
  preset: RoutePreset,
  orderedGroupNos: string[],
): Record<string, string> {
  const { nextRecord, remap } = reorderNumberedRecord(
    preset.lcdGroups,
    orderedGroupNos,
  );
  preset.lcdGroups = nextRecord;
  remapAllLcdGroupNoRefs(preset, (oldVal) => {
    if (oldVal === undefined) return undefined;
    const mapped = remap[String(oldVal)];
    return mapped !== undefined ? Number(mapped) : oldVal;
  });
  return remap;
}

/** 指定したLCDグループを1つ前または後ろへ移動し、参照番号を自動リマップする */
export function moveLcdGroup(
  preset: RoutePreset,
  groupNo: string,
  direction: -1 | 1,
): Record<string, string> | null {
  const keys = getSortedGroupEntries(preset.lcdGroups).map(([key]) => key);
  const idx = keys.indexOf(groupNo);
  const targetIdx = idx + direction;
  if (idx < 0 || targetIdx < 0 || targetIdx >= keys.length) {
    return null;
  }
  const nextOrder = [...keys];
  [nextOrder[idx], nextOrder[targetIdx]] = [
    nextOrder[targetIdx]!,
    nextOrder[idx]!,
  ];
  return reorderLcdGroups(preset, nextOrder);
}

/** 音声グループの並び順を変更して 1 からの連番へ再採番し、全 `"group:<番号>"` 参照を自動リマップする */
export function reorderAudioGroups(
  preset: RoutePreset,
  orderedGroupNos: string[],
): Record<string, string> {
  if (!preset.audioGroups) {
    preset.audioGroups = {};
    return {};
  }
  const { nextRecord, remap } = reorderNumberedRecord(
    preset.audioGroups,
    orderedGroupNos,
  );
  preset.audioGroups = nextRecord;

  remapAllAudioTargetRefs(preset, (targetId) => {
    if (!targetId || !targetId.startsWith("group:")) return targetId;
    const oldNo = targetId.slice(6);
    const newNo = remap[oldNo];
    return newNo !== undefined ? `group:${newNo}` : targetId;
  });
  return remap;
}

/** 指定した音声グループを1つ前または後ろへ移動し、全 `"group:<番号>"` 参照を自動リマップする */
export function moveAudioGroup(
  preset: RoutePreset,
  groupNo: string,
  direction: -1 | 1,
): Record<string, string> | null {
  const keys = getSortedGroupEntries(preset.audioGroups).map(([key]) => key);
  const idx = keys.indexOf(groupNo);
  const targetIdx = idx + direction;
  if (idx < 0 || targetIdx < 0 || targetIdx >= keys.length) {
    return null;
  }
  const nextOrder = [...keys];
  [nextOrder[idx], nextOrder[targetIdx]] = [
    nextOrder[targetIdx]!,
    nextOrder[idx]!,
  ];
  return reorderAudioGroups(preset, nextOrder);
}

/** 連続再生グループから方向フィルタ付きの正規化済みアイテム配列を取得する（旧 audioIds のみのデータにも後方互換） */
export function getAudioGroupItems(
  group: AudioGroup | undefined,
): AudioGroupItem[] {
  if (!group) return [];
  if (Array.isArray(group.items) && group.items.length > 0) {
    return group.items
      .filter((it) => typeof it?.audioId === "string" && it.audioId.length > 0)
      .map((it) => ({
        audioId: it.audioId,
        direction:
          it.direction === "outbound" || it.direction === "inbound"
            ? it.direction
            : "both",
      }));
  }
  return (group.audioIds ?? [])
    .filter((id) => typeof id === "string" && id.length > 0)
    .map((audioId) => ({ audioId, direction: "both" as const }));
}

/** 連続再生グループの `items` と後方互換用 `audioIds` を同期更新する */
export function syncAudioGroupItems(
  group: AudioGroup,
  items: AudioGroupItem[],
): void {
  const normalized: AudioGroupItem[] = items
    .filter((it) => typeof it?.audioId === "string" && it.audioId.length > 0)
    .map((it) => ({
      audioId: it.audioId,
      direction:
        it.direction === "outbound" || it.direction === "inbound"
          ? it.direction
          : "both",
    }));
  group.items = normalized;
  group.audioIds = normalized.map((it) => it.audioId);
}

/** 画像レイヤースロットを削除し、全スライドの画像要素・例外ステップから孤立参照を解除する */
export function removeLayerSlot(preset: RoutePreset, slotKey: string): void {
  delete preset.layerSlots[slotKey];
  for (const group of Object.values(preset.lcdGroups)) {
    for (const slide of group.slides) {
      for (const el of slide.elements) {
        if (
          el.type === "image" &&
          el.sourceMode === "slot" &&
          el.layerSlotKey === slotKey
        ) {
          el.layerSlotKey = "";
        }
      }
    }
  }
  for (const dir of Object.values(preset.directions)) {
    for (const step of dir.preStartSteps ?? []) {
      if (step.setLayers && slotKey in step.setLayers) {
        delete step.setLayers[slotKey];
      }
    }
    for (const stop of dir.stops) {
      for (const ex of stop.override?.afterSteps ?? []) {
        if (ex.setLayers && slotKey in ex.setLayers) {
          delete ex.setLayers[slotKey];
        }
      }
    }
  }
}

/** 音声グループを削除し、プリセット内の全 `"group:<番号>"` 参照を解除する */
export function removeAudioGroup(preset: RoutePreset, groupNo: string): void {
  if (!preset.audioGroups) return;
  delete preset.audioGroups[groupNo];
  const targetRef = `group:${groupNo}`;
  remapAllAudioTargetRefs(
    preset,
    (val) => (val === targetRef ? undefined : val),
    { clearToEmptyString: true },
  );
}

/** LCDグループを削除し、共通設定・停留所上書き・例外ステップ・割り込みの参照を解除する */
export function removeLcdGroup(preset: RoutePreset, groupNo: string): void {
  delete preset.lcdGroups[groupNo];
  const targetNum = Number(groupNo);
  remapAllLcdGroupNoRefs(preset, (oldVal) =>
    oldVal === targetNum ? undefined : oldVal,
  );
}

/** 文字列配列に対するチェックボックスON/OFFを切り替える共通ヘルパー */
export function toggleKeyInList(
  list: string[] | undefined,
  key: string,
  checked: boolean,
): string[] {
  const current = list ?? [];
  if (checked) {
    return current.includes(key) ? current : [...current, key];
  }
  return current.filter((k) => k !== key);
}
