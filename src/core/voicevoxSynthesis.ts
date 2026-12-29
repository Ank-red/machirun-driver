/** VOICEVOX 一括生成・上書き保護・クレジット広告放送連結の純粋ドメインロジック */
import { countAudioReferences } from "./presetCleanup.ts";
import {
  createDefaultCreditLcdElement,
  createShortId,
} from "./presetDefaults.ts";
import {
  getAudioGroupItems,
  getNextGroupNumber,
  removeAudioGroup,
  syncAudioGroupItems,
} from "./presetGroups.ts";
import type {
  DirectionId,
  LcdSlide,
  MasterStop,
  RoutePreset,
} from "./types.ts";
import type {
  VoicevoxCreditAdPlacement,
  VoicevoxOverwritePolicy,
} from "./voicevox.ts";

/** クレジット広告放送アセットの共通接頭辞 */
const CREDIT_AD_NAME_PREFIX = "広告放送_クレジット_VOICEVOX_";

/** 話者名からクレジット広告放送アセットの表示名を生成する */
export function buildCreditAdOriginalName(speakerName: string): string {
  const safeName = speakerName.trim().replace(/[/\\:*?"<>|]/g, "_");
  return `${CREDIT_AD_NAME_PREFIX}${safeName}.opus`;
}

/** 停留所の読み上げ用名称を取得する（読み仮名優先、未設定時は表示名） */
export function resolveStopSpokenText(stop: MasterStop): string {
  return stop.reading?.trim() || stop.name.trim();
}

/** 停留所案内テンプレートを展開する（`{stop}` は読み仮名優先） */
export function expandStopAnnouncementTemplate(
  template: string,
  params: { stop: MasterStop; destinationName: string; routeName: string },
): string {
  const spokenStop = resolveStopSpokenText(params.stop);
  return template
    .replaceAll("{stop}", spokenStop)
    .replaceAll("{name}", params.stop.name.trim())
    .replaceAll("{dest}", params.destinationName.trim())
    .replaceAll("{route}", params.routeName.trim())
    .trim();
}

/** クレジット広告放送テンプレートを展開する */
export function expandCreditAdTemplate(
  template: string,
  params: { speakerName: string; routeName: string },
): string {
  const speaker = params.speakerName.trim();
  return template
    .replaceAll("{speaker}", speaker)
    .replaceAll("{credit}", `VOICEVOX:${speaker}`)
    .replaceAll("{route}", params.routeName.trim())
    .trim();
}

/** 指定音声ターゲットが VOICEVOX 生成音声のみで構成されているかを判定する */
function isVoicevoxOnlyAudioTarget(
  preset: RoutePreset,
  targetId: string | undefined,
): boolean {
  if (!targetId || targetId === "__NONE__") return false;
  if (targetId.startsWith("group:")) {
    const grp = preset.audioGroups?.[targetId.slice(6)];
    const items = getAudioGroupItems(grp);
    if (items.length === 0) return false;
    return items.every(
      (item) => preset.audios?.[item.audioId]?.credit?.engine === "voicevox",
    );
  }
  return preset.audios?.[targetId]?.credit?.engine === "voicevox";
}

function isAssignedAudioTargetAlive(
  preset: RoutePreset,
  targetId: string | undefined,
): boolean {
  if (!targetId) return false;
  if (targetId === "__NONE__") return true;
  if (targetId.startsWith("group:")) {
    const grp = preset.audioGroups?.[targetId.slice(6)];
    return getAudioGroupItems(grp).some((item) =>
      Boolean(preset.audios?.[item.audioId]),
    );
  }
  return Boolean(preset.audios?.[targetId]);
}

/** 上書き保護ポリシーに従い、指定停留所を VOICEVOX で合成・更新すべきか判定する */
export function shouldSynthesizeStopByPolicy(
  preset: RoutePreset,
  stop: MasterStop,
  policy: VoicevoxOverwritePolicy,
): boolean {
  if (policy === "overwrite_all") return true;
  const targetId = stop.announceAudioId;
  if (!targetId || !isAssignedAudioTargetAlive(preset, targetId)) {
    return true;
  }
  if (targetId === "__NONE__") return false;
  if (policy === "unassigned_only") return false;
  return isVoicevoxOnlyAudioTarget(preset, targetId);
}

/** クレジット広告放送を連結する対象停留所インデックス集合を返す */
export function resolveCreditAdStopIndices(
  preset: RoutePreset,
  direction: DirectionId,
  placement: VoicevoxCreditAdPlacement,
): Set<number> {
  const stops = preset.directions[direction]?.stops ?? [];
  const indices = new Set<number>();
  if (stops.length === 0 || placement === "asset_only") {
    return indices;
  }
  const firstAnnounceIdx =
    preset.doorOperationEnabled && stops.length > 1 ? 1 : 0;
  const terminalIdx = stops.length - 1;
  switch (placement) {
    case "terminal":
      indices.add(terminalIdx);
      break;
    case "first_announce":
      indices.add(firstAnnounceIdx);
      break;
    case "both_ends":
      indices.add(firstAnnounceIdx);
      indices.add(terminalIdx);
      break;
    case "all":
      for (let i = 0; i < stops.length; i += 1) {
        indices.add(i);
      }
      break;
  }
  return indices;
}

/** 指定話者の既存 VOICEVOX クレジット広告放送アセット ID を検索する */
export function findExistingCreditAdHashId(
  preset: RoutePreset,
  speakerName: string,
): string | undefined {
  const targetName = buildCreditAdOriginalName(speakerName);
  for (const [hashId, asset] of Object.entries(preset.audios ?? {})) {
    if (
      asset?.credit?.engine === "voicevox" &&
      asset.originalName === targetName
    ) {
      return hashId;
    }
  }
  return undefined;
}

/** プリセット内に存在する任意のクレジット広告放送アセット ID を 1 件検索する */
export function findAnyCreditAdHashId(preset: RoutePreset): string | undefined {
  for (const [hashId, asset] of Object.entries(preset.audios ?? {})) {
    if (
      asset?.credit?.engine === "voicevox" &&
      asset.originalName.startsWith(CREDIT_AD_NAME_PREFIX)
    ) {
      return hashId;
    }
  }
  return undefined;
}

function countGroupTargetReferences(
  preset: RoutePreset,
  groupTargetId: string,
): number {
  let count = 0;
  const check = (val: string | undefined): void => {
    if (val === groupTargetId) count += 1;
  };
  check(preset.commonAudio.arriveOpenAudioId);
  check(preset.commonAudio.departCloseAudioId);
  check(preset.commonAudio.chimeAudioId);
  for (const dirOv of Object.values(preset.commonAudio.byDirection ?? {})) {
    if (!dirOv) continue;
    check(dirOv.arriveOpenAudioId);
    check(dirOv.departCloseAudioId);
    check(dirOv.chimeAudioId);
  }
  for (const dir of Object.values(preset.directions)) {
    for (const step of dir.preStartSteps ?? []) check(step.playAudioId);
    for (const stop of dir.stops) {
      check(stop.announceAudioId);
      for (const ph of Object.values(stop.override?.phases ?? {})) {
        check(ph?.audioTargetId);
      }
      for (const ex of stop.override?.afterSteps ?? []) check(ex.playAudioId);
    }
  }
  for (const slot of Object.values(preset.audioSlots ?? {})) {
    check(slot.defaultItemId);
    for (const val of Object.values(slot.items)) check(val);
  }
  for (const intr of preset.interrupts ?? []) check(intr.playAudioId);
  return count;
}

function collectReplacedVoicevoxIds(
  preset: RoutePreset,
  targetId: string | undefined,
): string[] {
  if (!targetId || targetId === "__NONE__") return [];
  const ids: string[] = [];
  if (targetId.startsWith("group:")) {
    const grp = preset.audioGroups?.[targetId.slice(6)];
    for (const item of getAudioGroupItems(grp)) {
      if (preset.audios?.[item.audioId]?.credit?.engine === "voicevox") {
        ids.push(item.audioId);
      }
    }
    return ids;
  }
  if (preset.audios?.[targetId]?.credit?.engine === "voicevox") {
    ids.push(targetId);
  }
  return ids;
}

/**
 * 合成済み停留所音声（および任意のクレジット広告放送連結グループ）を停留所へ反映し、 差し替え前に参照されていた旧 VOICEVOX 音声アセット ID
 * 候補を返す
 */
export function applySynthesizedStopAnnouncement(params: {
  preset: RoutePreset;
  stop: MasterStop;
  announceHashId: string;
  creditAdHashId?: string;
  linkCreditAd: boolean;
}): string[] {
  const { preset, stop, announceHashId, creditAdHashId, linkCreditAd } = params;
  const prevTargetId = stop.announceAudioId;
  const candidateIds = collectReplacedVoicevoxIds(preset, prevTargetId);
  const canReuseExclusiveVoicevoxGroup =
    Boolean(prevTargetId?.startsWith("group:")) &&
    isVoicevoxOnlyAudioTarget(preset, prevTargetId) &&
    countGroupTargetReferences(preset, prevTargetId as string) === 1;

  if (linkCreditAd && creditAdHashId) {
    if (!preset.audioGroups) preset.audioGroups = {};
    const groupNo = canReuseExclusiveVoicevoxGroup
      ? (prevTargetId as string).slice(6)
      : getNextGroupNumber(preset.audioGroups);
    const group = preset.audioGroups[groupNo] ?? {
      name: `案内＋広告_${stop.name}`,
      audioIds: [],
      items: [],
    };
    group.name = `案内＋広告_${stop.name}`;
    syncAudioGroupItems(group, [
      { audioId: announceHashId, direction: "both" },
      { audioId: creditAdHashId, direction: "both" },
    ]);
    preset.audioGroups[groupNo] = group;
    stop.announceAudioId = `group:${groupNo}`;
    return candidateIds;
  }

  stop.announceAudioId = announceHashId;
  if (canReuseExclusiveVoicevoxGroup && prevTargetId) {
    removeAudioGroup(preset, prevTargetId.slice(6));
  }
  return candidateIds;
}

/** 差し替え対象となった候補 ID のうち、未参照となった VOICEVOX 生成音声のみを安全に削除する */
export function removeOrphanedReplacedVoicevoxAssets(params: {
  preset: RoutePreset;
  candidateHashIds: Iterable<string>;
  audioBlobs: Record<string, Uint8Array>;
  audioUrls: Record<string, string>;
}): {
  removed: number;
  nextBlobs: Record<string, Uint8Array>;
  nextUrls: Record<string, string>;
} {
  const { preset, candidateHashIds } = params;
  const nextBlobs = { ...params.audioBlobs };
  const nextUrls = { ...params.audioUrls };
  let removed = 0;

  for (const hashId of new Set(candidateHashIds)) {
    const asset = preset.audios[hashId];
    if (!asset || asset.credit?.engine !== "voicevox") continue;
    if (countAudioReferences(preset, hashId) > 0) continue;
    delete preset.audios[hashId];
    if (asset.fileName in nextBlobs) {
      delete nextBlobs[asset.fileName];
    }
    const existingUrl = nextUrls[hashId];
    if (existingUrl !== undefined) {
      URL.revokeObjectURL(existingUrl);
      delete nextUrls[hashId];
    }
    removed += 1;
  }
  return { removed, nextBlobs, nextUrls };
}

/** スライドに `{credit}` または `{audio_credit}` 表示要素がなければ標準配置し、対象要素 ID を返す */
export function ensureCreditTextElementOnSlide(slide: LcdSlide): string {
  const existing = slide.elements.find(
    (el) =>
      el.type === "text" &&
      (el.template.includes("{credit}") ||
        el.template.includes("{audio_credit}")),
  );
  if (existing) {
    return existing.id;
  }
  const created = createDefaultCreditLcdElement(createShortId("el_credit"));
  slide.elements.push(created);
  return created.id;
}
