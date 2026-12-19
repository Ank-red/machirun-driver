/** 路線プリセット操作ファサード（PresetService および共通定数・型の公開入口） */
import {
  buildEffectiveActions,
  createInitialLayerIndices,
  findFirstActionIndexForStop,
  findNextStopIndex,
  hasExplicitMuteTarget,
  resolveAudioSlotTargetId,
  resolveDriverControlState,
  resolveLayerImageHash,
  resolvePreStartSteps,
  resolveStateUpTo,
} from "./presetActions.ts";
import {
  expandLcdTemplate,
  isLcdVariableEmpty,
  resolveAudioSequence,
  resolveColorVariable,
  resolveEffectiveCommonAudio,
  resolveLcdVariables,
  resolveStepAudios,
} from "./presetAudioAndVars.ts";
import type { LcdVariableContext } from "./presetAudioAndVars.ts";
import {
  cleanupOutOfRangeStopData,
  collectUsedAudioIds,
  collectUsedImageIds,
  countAudioReferences,
  countOutOfRangeStopData,
  removeMasterStopAt,
  swapMasterStopOrder,
} from "./presetCleanup.ts";
import type { OutOfRangeStopDataSummary } from "./presetCleanup.ts";
import {
  clonePlainObject,
  createDefaultLcdElements,
  createDefaultPreset,
  createShortId,
  DEFAULT_CUSTOM_COLOR,
  DEFAULT_ROUTE_COLOR,
  DEFAULT_SLIDE_DURATION_SEC,
  LCD_VARIABLE_DEFINITIONS,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
  normalizeHexColor,
  normalizeSlideDurationSec,
} from "./presetDefaults.ts";
import {
  getAudioGroupItems,
  getNextGroupNumber,
  getSortedGroupEntries,
  moveAudioGroup,
  moveLcdGroup,
  removeAudioGroup,
  removeLcdGroup,
  removeLayerSlot,
  reorderAudioGroups,
  reorderLcdGroups,
  sortAssetEntries,
  syncAudioGroupItems,
  toggleKeyInList,
} from "./presetGroups.ts";
import {
  applyImportedTimetableToPreset,
  ensureMigratedPreset,
} from "./presetMigration.ts";

export {
  clonePlainObject,
  createDefaultLcdElements,
  createShortId,
  DEFAULT_CUSTOM_COLOR,
  DEFAULT_ROUTE_COLOR,
  DEFAULT_SLIDE_DURATION_SEC,
  LCD_VARIABLE_DEFINITIONS,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
};
export type { LcdVariableContext, OutOfRangeStopDataSummary };

/**
 * プリセットの生成・v1→v2 非破壊マイグレーション・動的変数解決・ステップ構築・編集操作を一元管理するファサードクラス
 */
export class PresetService {
  static normalizeSlideDurationSec = normalizeSlideDurationSec;
  static normalizeHexColor = normalizeHexColor;
  static createDefault = createDefaultPreset;
  static ensureMigrated = ensureMigratedPreset;
  static applyImportedTimetable = applyImportedTimetableToPreset;
  static getSortedGroupEntries = getSortedGroupEntries;
  static sortAssetEntries = sortAssetEntries;
  static getNextGroupNumber = getNextGroupNumber;
  static reorderLcdGroups = reorderLcdGroups;
  static moveLcdGroup = moveLcdGroup;
  static reorderAudioGroups = reorderAudioGroups;
  static moveAudioGroup = moveAudioGroup;
  static createInitialLayerIndices = createInitialLayerIndices;
  static resolveLayerImageHash = resolveLayerImageHash;
  static resolvePreStartSteps = resolvePreStartSteps;
  static buildEffectiveActions = buildEffectiveActions;
  static resolveAudioSlotTargetId = resolveAudioSlotTargetId;
  static hasExplicitMuteTarget = hasExplicitMuteTarget;
  static resolveStateUpTo = resolveStateUpTo;
  static findFirstActionIndexForStop = findFirstActionIndexForStop;
  static findNextStopIndex = findNextStopIndex;
  static resolveDriverControlState = resolveDriverControlState;
  static getAudioGroupItems = getAudioGroupItems;
  static syncAudioGroupItems = syncAudioGroupItems;
  static resolveEffectiveCommonAudio = resolveEffectiveCommonAudio;
  static resolveAudioSequence = resolveAudioSequence;
  static resolveStepAudios = resolveStepAudios;
  static resolveLcdVariables = resolveLcdVariables;
  static expandLcdTemplate = expandLcdTemplate;
  static resolveColorVariable = resolveColorVariable;
  static isLcdVariableEmpty = isLcdVariableEmpty;
  static removeLayerSlot = removeLayerSlot;
  static removeAudioGroup = removeAudioGroup;
  static removeLcdGroup = removeLcdGroup;
  static toggleKeyInList = toggleKeyInList;
  static collectUsedImageIds = collectUsedImageIds;
  static collectUsedAudioIds = collectUsedAudioIds;
  static countAudioReferences = countAudioReferences;
  static countOutOfRangeStopData = countOutOfRangeStopData;
  static cleanupOutOfRangeStopData = cleanupOutOfRangeStopData;
  static swapMasterStopOrder = swapMasterStopOrder;
  static removeMasterStopAt = removeMasterStopAt;
}
