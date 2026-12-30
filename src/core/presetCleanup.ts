/** プリセット内のアセット参照集計・範囲外データ整理・停留所並び替え追従ヘルパー */
import { getAudioGroupItems } from "./presetGroups.ts";
import type { DirectionId, RoutePreset } from "./types.ts";

/** 範囲外データ集計サマリー */
export interface OutOfRangeStopDataSummary {
  layerItemCount: number;
  audioItemCount: number;
  lcdOverrideCount: number;
  ghostActionCount: number;
  totalCount: number;
}

function visitDirectionAudioRefs(
  directions: RoutePreset["directions"],
  visitTarget: (targetId: string | undefined) => void,
): void {
  for (const dir of Object.values(directions)) {
    for (const step of dir.preStartSteps ?? []) visitTarget(step.playAudioId);
    for (const stop of dir.stops) {
      visitTarget(stop.announceAudioId);
      for (const ph of Object.values(stop.override?.phases ?? {})) {
        visitTarget(ph?.audioTargetId);
      }
      for (const ex of stop.override?.afterSteps ?? []) {
        visitTarget(ex.playAudioId);
      }
    }
  }
}

/** プリセット内のすべての音声ターゲット参照（group 定義内アイテムは別扱い）を走査する */
function visitAudioRefs(
  preset: RoutePreset,
  visitTarget: (targetId: string | undefined) => void,
  visitGroupAudioId: (audioId: string) => void,
): void {
  visitTarget(preset.commonAudio.arriveOpenAudioId);
  visitTarget(preset.commonAudio.departCloseAudioId);
  visitTarget(preset.commonAudio.chimeAudioId);
  for (const dirOv of Object.values(preset.commonAudio.byDirection ?? {})) {
    if (!dirOv) continue;
    visitTarget(dirOv.arriveOpenAudioId);
    visitTarget(dirOv.departCloseAudioId);
    visitTarget(dirOv.chimeAudioId);
  }

  for (const grp of Object.values(preset.audioGroups ?? {})) {
    for (const item of getAudioGroupItems(grp)) {
      if (item.audioId) visitGroupAudioId(item.audioId);
    }
  }

  visitDirectionAudioRefs(preset.directions, visitTarget);

  for (const slot of Object.values(preset.audioSlots ?? {})) {
    visitTarget(slot.defaultItemId);
    for (const val of Object.values(slot.items)) {
      visitTarget(val);
    }
  }

  for (const intr of preset.interrupts ?? []) {
    visitTarget(intr.playAudioId);
  }
}

/** プリセット内で現在参照されている全画像ハッシュIDの集合を返す */
export function collectUsedImageIds(preset: RoutePreset): Set<string> {
  const used = new Set<string>();

  for (const grp of Object.values(preset.lcdGroups)) {
    for (const slide of grp.slides) {
      for (const el of slide.elements) {
        if (el.type === "image" && el.sourceMode === "static" && el.imageId) {
          used.add(el.imageId);
        }
      }
    }
  }

  for (const slot of Object.values(preset.layerSlots)) {
    if (slot.defaultItemId) used.add(slot.defaultItemId);
    for (const imgId of Object.values(slot.items)) {
      if (imgId) used.add(imgId);
    }
    for (const dirItems of Object.values(slot.directionItems ?? {})) {
      for (const imgId of Object.values(dirItems ?? {})) {
        if (imgId) used.add(imgId);
      }
    }
  }

  return used;
}

/** プリセット内で現在参照されている全音声ハッシュIDの集合を返す */
export function collectUsedAudioIds(preset: RoutePreset): Set<string> {
  const used = new Set<string>();
  const addTarget = (targetId?: string): void => {
    if (!targetId || targetId === "__NONE__") return;
    if (targetId.startsWith("group:")) {
      const grp = preset.audioGroups?.[targetId.slice(6)];
      for (const item of getAudioGroupItems(grp)) {
        if (item.audioId) used.add(item.audioId);
      }
    } else {
      used.add(targetId);
    }
  };

  visitAudioRefs(preset, addTarget, (id) => used.add(id));
  return used;
}

/** 指定した音声ハッシュIDがプリセット内で何箇所から参照されているかを数える */
export function countAudioReferences(
  preset: RoutePreset,
  audioId: string,
): number {
  let count = 0;
  const check = (val?: string): void => {
    if (val === audioId) count += 1;
  };
  visitAudioRefs(preset, check, check);
  return count;
}

/** 現在のマスター停留所数に対して範囲外となったレイヤー連動データ件数を集計する */
export function countOutOfRangeStopData(
  preset: RoutePreset,
  direction: DirectionId = "outbound",
): OutOfRangeStopDataSummary {
  const masterStopCount = preset.directions[direction]?.stops.length ?? 0;
  if (masterStopCount <= 0) {
    return {
      layerItemCount: 0,
      audioItemCount: 0,
      lcdOverrideCount: 0,
      ghostActionCount: 0,
      totalCount: 0,
    };
  }

  let layerItemCount = 0;
  for (const slot of Object.values(preset.layerSlots ?? {})) {
    if (slot.linkedToCsvStop === false) continue;
    const itemsMap =
      slot.directionItems?.[direction] ??
      (direction === "outbound" ? slot.items : {});
    for (const key of Object.keys(itemsMap)) {
      if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
        layerItemCount += 1;
      }
    }
  }

  return {
    layerItemCount,
    audioItemCount: 0,
    lcdOverrideCount: 0,
    ghostActionCount: 0,
    totalCount: layerItemCount,
  };
}

/** 現在のマスター停留所数に対して範囲外となったレイヤー連動データを一括削除する */
export function cleanupOutOfRangeStopData(
  preset: RoutePreset,
  direction: DirectionId = "outbound",
): OutOfRangeStopDataSummary {
  const summary = countOutOfRangeStopData(preset, direction);
  const masterStopCount = preset.directions[direction]?.stops.length ?? 0;
  if (summary.totalCount === 0 || masterStopCount <= 0) return summary;

  for (const slot of Object.values(preset.layerSlots ?? {})) {
    if (slot.linkedToCsvStop === false) continue;
    const itemsMap =
      slot.directionItems?.[direction] ??
      (direction === "outbound" ? slot.items : undefined);
    if (!itemsMap) continue;
    for (const key of Object.keys(itemsMap)) {
      if (/^\d+$/.test(key) && Number(key) >= masterStopCount) {
        delete itemsMap[key];
      }
    }
  }

  return summary;
}

/** 停留所連動マップ（数値文字列キー）の 2 つのインデックスを入れ替える */
function swapIndexKeysInRecord(
  map: Record<string, string>,
  idxA: number,
  idxB: number,
): void {
  const keyA = String(idxA);
  const keyB = String(idxB);
  const hasA = Object.hasOwn(map, keyA);
  const hasB = Object.hasOwn(map, keyB);
  const valA = map[keyA];
  const valB = map[keyB];

  if (hasB && valB !== undefined) map[keyA] = valB;
  else delete map[keyA];
  if (hasA && valA !== undefined) map[keyB] = valA;
  else delete map[keyB];
}

/** 停留所連動マップ（数値文字列キー）から指定インデックスを削除し、後続キーを 1 つ詰める */
function removeIndexKeyInRecord(
  map: Record<string, string>,
  removedIdx: number,
): void {
  const rebuilt: Record<string, string> = {};
  for (const [key, val] of Object.entries(map)) {
    if (!/^\d+$/.test(key)) {
      rebuilt[key] = val;
      continue;
    }
    const num = Number(key);
    if (num < removedIdx) rebuilt[key] = val;
    else if (num > removedIdx) rebuilt[String(num - 1)] = val;
  }
  for (const key of Object.keys(map)) {
    delete map[key];
  }
  Object.assign(map, rebuilt);
}

/**
 * 指定方向のマスター停留所 2 件の順序を入れ替え、同一方向の運行便 `masterIndex` と
 * 停留所連動レイヤースロットのインデックス参照を同時に追従更新する
 */
export function swapMasterStopOrder(
  preset: RoutePreset,
  direction: DirectionId,
  idxA: number,
  idxB: number,
): boolean {
  const stops = preset.directions[direction]?.stops;
  if (
    !stops ||
    idxA === idxB ||
    idxA < 0 ||
    idxB < 0 ||
    idxA >= stops.length ||
    idxB >= stops.length
  ) {
    return false;
  }

  const temp = stops[idxA]!;
  stops[idxA] = stops[idxB]!;
  stops[idxB] = temp;

  for (const trip of preset.trips) {
    if (trip.direction !== direction) continue;
    for (const stop of trip.stops) {
      if (stop.masterIndex === idxA) stop.masterIndex = idxB;
      else if (stop.masterIndex === idxB) stop.masterIndex = idxA;
    }
  }

  for (const slot of Object.values(preset.layerSlots ?? {})) {
    if (slot.linkedToCsvStop === false) continue;
    const dirMap = slot.directionItems?.[direction];
    if (dirMap) swapIndexKeysInRecord(dirMap, idxA, idxB);
    if (direction === "outbound" && slot.items) {
      swapIndexKeysInRecord(slot.items, idxA, idxB);
    }
  }

  return true;
}

/** 指定方向のマスター停留所を削除し、同一方向の運行便 `masterIndex` と 停留所連動レイヤースロットのインデックス参照を同時に追従更新する */
export function removeMasterStopAt(
  preset: RoutePreset,
  direction: DirectionId,
  removedIdx: number,
): boolean {
  const stops = preset.directions[direction]?.stops;
  if (!stops || removedIdx < 0 || removedIdx >= stops.length) {
    return false;
  }

  stops.splice(removedIdx, 1);

  for (const trip of preset.trips) {
    if (trip.direction !== direction) continue;
    trip.stops = trip.stops
      .filter((stop) => stop.masterIndex !== removedIdx)
      .map((stop) =>
        typeof stop.masterIndex === "number" && stop.masterIndex > removedIdx
          ? { ...stop, masterIndex: stop.masterIndex - 1 }
          : stop,
      );
  }
  preset.trips = preset.trips.filter(
    (trip) => trip.direction !== direction || trip.stops.length > 0,
  );

  for (const slot of Object.values(preset.layerSlots ?? {})) {
    if (slot.linkedToCsvStop === false) continue;
    const dirMap = slot.directionItems?.[direction];
    if (dirMap) removeIndexKeyInRecord(dirMap, removedIdx);
    if (direction === "outbound" && slot.items) {
      removeIndexKeyInRecord(slot.items, removedIdx);
    }
  }

  return true;
}
