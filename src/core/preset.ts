/** 路線プリセット操作ファサード（PresetService および共通定数・型の公開入口） */
import {
  buildEffectiveActions,
  createInitialLayerIndices,
  findFirstActionIndexForStop,
  findNextStopIndex,
  hasExplicitMuteTarget,
  resolveAudioSlotTargetId,
  resolveDriverControlState,
  resolveEffectiveCommonAudio,
  resolveLayerImageHash,
  resolvePreStartSteps,
  resolveStateUpTo,
} from "./presetActions.ts";
import {
  expandLcdTemplate,
  isLcdVariableEmpty,
  resolveAudioSequence,
  resolveColorVariable,
  resolveLcdVariables,
  resolveStepAudios,
} from "./presetAudioAndVars.ts";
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
  LCD_VARIABLE_DEFINITIONS,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
};
export type { OutOfRangeStopDataSummary };

/**
 * プリセットの生成・v1→v2 非破壊マイグレーション・動的変数解決・ステップ構築・編集操作を一元管理するファサード
 */
export const PresetService = {
  normalizeSlideDurationSec,
  normalizeHexColor,
  createDefault: createDefaultPreset,
  ensureMigrated: ensureMigratedPreset,
  applyImportedTimetable: applyImportedTimetableToPreset,
  getSortedGroupEntries,
  sortAssetEntries,
  getNextGroupNumber,
  reorderLcdGroups,
  moveLcdGroup,
  reorderAudioGroups,
  moveAudioGroup,
  createInitialLayerIndices,
  resolveLayerImageHash,
  resolvePreStartSteps,
  buildEffectiveActions,
  resolveAudioSlotTargetId,
  hasExplicitMuteTarget,
  resolveStateUpTo,
  findFirstActionIndexForStop,
  findNextStopIndex,
  resolveDriverControlState,
  getAudioGroupItems,
  syncAudioGroupItems,
  resolveEffectiveCommonAudio,
  resolveAudioSequence,
  resolveStepAudios,
  resolveLcdVariables,
  expandLcdTemplate,
  resolveColorVariable,
  isLcdVariableEmpty,
  removeLayerSlot,
  removeAudioGroup,
  removeLcdGroup,
  toggleKeyInList,
  collectUsedImageIds,
  collectUsedAudioIds,
  countAudioReferences,
  countOutOfRangeStopData,
  cleanupOutOfRangeStopData,
  swapMasterStopOrder,
  removeMasterStopAt,
} as const;
