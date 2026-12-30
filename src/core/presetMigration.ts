import { normalizeOuDiaClock } from "./oudiaParser.ts";
/** V1→v2 プリセット自動マイグレーションおよびダイヤ取込反映処理 */
import {
  clonePlainObject,
  createDefaultLcdElements,
  createDefaultPreset,
  createShortId,
  DEFAULT_CUSTOM_COLOR,
  DEFAULT_ROUTE_COLOR,
  DEFAULT_SLIDE_BACKGROUND_COLOR,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
  mapLegacyPhaseId,
  normalizeHexColor,
  normalizeLcdElement,
  normalizeSlideDurationSec,
} from "./presetDefaults.ts";
import { getAudioGroupItems, syncAudioGroupItems } from "./presetGroups.ts";
import { convertLegacyV1TimetableCsv } from "./presetMigrationLegacyCsv.ts";
import {
  normalizeAssetMap,
  normalizePresetCredits,
  normalizeRouteMap,
  normalizeStopLocation,
} from "./presetMigrationV2Fields.ts";
import type { ImportedTimetableData } from "./timetable.ts";
import type {
  ActionStep,
  AudioDirectionFilter,
  AudioGroup,
  BusTrip,
  CommonAudioConfig,
  DirectionalCommonAudioOverride,
  DirectionConfig,
  DirectionId,
  LayerSlot,
  LcdElement,
  LcdGroup,
  LcdSlide,
  MasterStop,
  RoutePreset,
  ServicePattern,
  StandardPhaseId,
  StopBehaviorOverride,
  StopExceptionStep,
  StopPhaseOverride,
  StopSchedule,
} from "./types.ts";

/** V1 レガシープリセット読込用の緩やかな入力型 */
interface LegacyV1Slide {
  baseImageId?: string;
  durationSec?: unknown;
  visibleLayers?: string[];
  layerOverrides?: Record<string, number>;
  backgroundColor?: string;
  elements?: unknown[];
}

interface LegacyV1Phase {
  id: string;
  label: string;
  lcdGroupNo?: number;
  playAudioSlots?: string[];
  applyAtFirstStop?: boolean;
  applyAtMiddleStops?: boolean;
  applyAtLastStop?: boolean;
}

interface LegacyRoutePresetLike {
  schemaVersion?: number;
  meta?: Partial<RoutePreset["meta"]>;
  doorOperationEnabled?: boolean;
  commonAudio?: Partial<CommonAudioConfig>;
  directions?: Partial<Record<DirectionId, Partial<DirectionConfig>>>;
  servicePatterns?: ServicePattern[];
  trips?: BusTrip[];
  images?: RoutePreset["images"];
  layerSlots?: RoutePreset["layerSlots"];
  audios?: RoutePreset["audios"];
  audioGroups?: RoutePreset["audioGroups"];
  audioSlots?: RoutePreset["audioSlots"];
  lcdGroups?: Record<
    string,
    { name?: string; loop?: boolean; slides?: LegacyV1Slide[] }
  >;
  stopLcdOverrides?: Record<string, Record<string, number>>;
  progressionPhases?: LegacyV1Phase[];
  actions?: ActionStep[];
  interrupts?: RoutePreset["interrupts"];
}

function migrateAudioGroupsMap(
  rawGroups: LegacyRoutePresetLike["audioGroups"],
): Record<string, AudioGroup> {
  const audioGroups: Record<string, AudioGroup> = {};
  for (const [groupNo, rawGrp] of Object.entries(rawGroups ?? {})) {
    if (!rawGrp) continue;
    const cloned = clonePlainObject(rawGrp);
    const grp: AudioGroup = {
      name:
        typeof cloned.name === "string" && cloned.name.length > 0
          ? cloned.name
          : `音声グループ ${groupNo}`,
      audioIds: Array.isArray(cloned.audioIds) ? cloned.audioIds : [],
      items: Array.isArray(cloned.items) ? cloned.items : undefined,
    };
    syncAudioGroupItems(grp, getAudioGroupItems(grp));
    audioGroups[groupNo] = grp;
  }
  return audioGroups;
}

function migrateLegacySlideElements(
  rawSlide: {
    baseImageId?: string;
    visibleLayers?: string[];
    layerOverrides?: Record<string, number>;
  },
  layerSlots: Record<string, LayerSlot>,
): LcdElement[] {
  const elements: LcdElement[] = [];
  if (
    typeof rawSlide.baseImageId === "string" &&
    rawSlide.baseImageId.length > 0
  ) {
    elements.push({
      id: createShortId("img_base"),
      name: "ベース画像",
      type: "image",
      sourceMode: "static",
      imageId: rawSlide.baseImageId,
      fit: "contain",
      x: 0,
      y: 0,
      width: LCD_VIRTUAL_WIDTH,
      height: LCD_VIRTUAL_HEIGHT,
      opacity: 1,
      visible: true,
      locked: false,
    });
  }
  const visibleLayers = Array.isArray(rawSlide.visibleLayers)
    ? rawSlide.visibleLayers
    : [];
  for (const slotKey of visibleLayers) {
    const slotName = layerSlots[slotKey]?.name ?? slotKey;
    const fixedIdx = rawSlide.layerOverrides?.[slotKey];
    elements.push({
      id: createShortId(`img_${slotKey}`),
      name: slotName,
      type: "image",
      sourceMode: "slot",
      layerSlotKey: slotKey,
      slotFixedIndex:
        typeof fixedIdx === "number" && Number.isFinite(fixedIdx)
          ? fixedIdx
          : null,
      fit: "contain",
      x: 0,
      y: 0,
      width: LCD_VIRTUAL_WIDTH,
      height: LCD_VIRTUAL_HEIGHT,
      opacity: 1,
      visible: true,
      locked: false,
    });
  }
  return elements;
}

function migrateSingleLcdSlide(
  rawSlide: LegacyV1Slide | undefined,
  layerSlots: Record<string, LayerSlot>,
): LcdSlide {
  const durationSec = normalizeSlideDurationSec(rawSlide?.durationSec);
  const backgroundColor =
    typeof rawSlide?.backgroundColor === "string" &&
    rawSlide.backgroundColor.trim().length > 0
      ? rawSlide.backgroundColor.trim()
      : "#000000";
  const elements = Array.isArray(rawSlide?.elements)
    ? rawSlide.elements
        .map((el, idx) => normalizeLcdElement(el, idx))
        .filter((el): el is LcdElement => el !== null)
    : migrateLegacySlideElements(rawSlide ?? {}, layerSlots);
  return { durationSec, backgroundColor, elements };
}

function migrateLcdGroupsMap(
  src: LegacyRoutePresetLike,
  layerSlots: Record<string, LayerSlot>,
  defaults: RoutePreset,
): Record<string, LcdGroup> {
  const lcdGroups: Record<string, LcdGroup> = {};
  const rawGroups = src.lcdGroups;
  if (!rawGroups || Object.keys(rawGroups).length === 0) {
    const defaultFirst = defaults.lcdGroups["1"];
    if (defaultFirst) {
      lcdGroups["1"] = clonePlainObject(defaultFirst);
    }
    return lcdGroups;
  }
  for (const [groupNo, rawGrp] of Object.entries(rawGroups)) {
    const rawSlides = Array.isArray(rawGrp?.slides) ? rawGrp.slides : [];
    const slides = rawSlides.map((s) => migrateSingleLcdSlide(s, layerSlots));
    if (slides.length === 0) {
      slides.push({
        durationSec: 8,
        backgroundColor: DEFAULT_SLIDE_BACKGROUND_COLOR,
        elements: createDefaultLcdElements(),
      });
    }
    lcdGroups[groupNo] = {
      name:
        typeof rawGrp?.name === "string" && rawGrp.name.length > 0
          ? rawGrp.name
          : `LCDグループ ${groupNo}`,
      loop: typeof rawGrp?.loop === "boolean" ? rawGrp.loop : true,
      slides,
    };
  }
  return lcdGroups;
}

function findLegacyPhaseLcdGroupNo(
  legacyPhases: { id: string; lcdGroupNo?: number }[],
  targetPhaseId: StandardPhaseId,
): number | undefined {
  return legacyPhases.find((p) => mapLegacyPhaseId(p.id) === targetPhaseId)
    ?.lcdGroupNo;
}

function normalizeDirectionalCommonAudioOverride(
  rawDirOv: DirectionalCommonAudioOverride | undefined,
): DirectionalCommonAudioOverride | null {
  if (!rawDirOv || typeof rawDirOv !== "object") return null;
  const ov: DirectionalCommonAudioOverride = {};
  if (
    typeof rawDirOv.arriveOpenAudioId === "string" &&
    rawDirOv.arriveOpenAudioId.length > 0
  ) {
    ov.arriveOpenAudioId = rawDirOv.arriveOpenAudioId;
  }
  if (
    typeof rawDirOv.departCloseAudioId === "string" &&
    rawDirOv.departCloseAudioId.length > 0
  ) {
    ov.departCloseAudioId = rawDirOv.departCloseAudioId;
  }
  if (
    typeof rawDirOv.chimeAudioId === "string" &&
    rawDirOv.chimeAudioId.length > 0
  ) {
    ov.chimeAudioId = rawDirOv.chimeAudioId;
  }
  if (typeof rawDirOv.defaultAnnounceLcdGroupNo === "number") {
    ov.defaultAnnounceLcdGroupNo = rawDirOv.defaultAnnounceLcdGroupNo;
  }
  if (typeof rawDirOv.defaultArriveLcdGroupNo === "number") {
    ov.defaultArriveLcdGroupNo = rawDirOv.defaultArriveLcdGroupNo;
  }
  if (typeof rawDirOv.defaultDepartLcdGroupNo === "number") {
    ov.defaultDepartLcdGroupNo = rawDirOv.defaultDepartLcdGroupNo;
  }
  return Object.keys(ov).length > 0 ? ov : null;
}

function normalizeDirectionalCommonAudioOverridesMap(
  byDirection:
    Partial<Record<DirectionId, DirectionalCommonAudioOverride>> | undefined,
): Partial<Record<DirectionId, DirectionalCommonAudioOverride>> | undefined {
  if (!byDirection) return undefined;
  const normalizedByDir: Partial<
    Record<DirectionId, DirectionalCommonAudioOverride>
  > = {};
  for (const dir of ["outbound", "inbound"] as const) {
    const ov = normalizeDirectionalCommonAudioOverride(byDirection[dir]);
    if (ov) normalizedByDir[dir] = ov;
  }
  return Object.keys(normalizedByDir).length > 0 ? normalizedByDir : undefined;
}

function resolveFallbackAudioId(
  primary: string | undefined,
  slotDefault: string | undefined,
): string {
  return primary ?? slotDefault ?? "";
}

function migrateCommonAudioConfig(params: {
  src: LegacyRoutePresetLike;
  audioSlots: Record<string, { defaultItemId?: string } | undefined>;
  lcdGroups: Record<string, LcdGroup>;
  legacyPhases: { id: string; lcdGroupNo?: number }[];
  doorOperationEnabled: boolean;
}): CommonAudioConfig {
  const { src, audioSlots, lcdGroups, legacyPhases, doorOperationEnabled } =
    params;
  const firstGroupNo = Number(Object.keys(lcdGroups)[0] ?? 1);
  const rawCommon: Partial<CommonAudioConfig> = src.commonAudio ?? {};
  const byDirection = normalizeDirectionalCommonAudioOverridesMap(
    rawCommon.byDirection,
  );
  const defaultDepartFallback = doorOperationEnabled ? firstGroupNo : undefined;

  return {
    arriveOpenAudioId: resolveFallbackAudioId(
      rawCommon.arriveOpenAudioId,
      audioSlots["arrive"]?.defaultItemId,
    ),
    departCloseAudioId: resolveFallbackAudioId(
      rawCommon.departCloseAudioId,
      audioSlots["depart"]?.defaultItemId,
    ),
    chimeAudioId: rawCommon.chimeAudioId ?? "",
    defaultAnnounceLcdGroupNo:
      rawCommon.defaultAnnounceLcdGroupNo ??
      findLegacyPhaseLcdGroupNo(legacyPhases, "announce") ??
      firstGroupNo,
    defaultArriveLcdGroupNo:
      rawCommon.defaultArriveLcdGroupNo ??
      findLegacyPhaseLcdGroupNo(legacyPhases, "arrive_open"),
    defaultDepartLcdGroupNo:
      rawCommon.defaultDepartLcdGroupNo ??
      findLegacyPhaseLcdGroupNo(legacyPhases, "depart_close") ??
      defaultDepartFallback,
    ...(byDirection ? { byDirection } : {}),
  };
}

function normalizeMasterStopEntry(
  s: Partial<MasterStop>,
  idx: number,
): MasterStop {
  const location = normalizeStopLocation(s.location);
  return {
    id:
      typeof s.id === "string" && s.id.trim().length > 0
        ? s.id
        : createShortId(`stop_${idx}`),
    name: typeof s.name === "string" ? s.name : `停留所 ${idx + 1}`,
    ...(typeof s.reading === "string" && s.reading.trim().length > 0
      ? { reading: s.reading.trim() }
      : {}),
    ...(location ? { location } : {}),
    ...(typeof s.stationNumber === "string" && s.stationNumber.trim().length > 0
      ? { stationNumber: s.stationNumber.trim() }
      : {}),
    announceAudioId:
      typeof s.announceAudioId === "string" ? s.announceAudioId : undefined,
    override: s.override ? clonePlainObject(s.override) : undefined,
  };
}

function normalizeDirectionEntry(
  id: DirectionId,
  fallbackLabel: string,
  rawDir?: Partial<DirectionConfig>,
): DirectionConfig {
  const routeMap = normalizeRouteMap(rawDir?.routeMap);
  return {
    id,
    label:
      typeof rawDir?.label === "string" && rawDir.label.trim().length > 0
        ? rawDir.label.trim()
        : fallbackLabel,
    stops: Array.isArray(rawDir?.stops)
      ? rawDir.stops.map((s, idx) => normalizeMasterStopEntry(s, idx))
      : [],
    preStartSteps: Array.isArray(rawDir?.preStartSteps)
      ? clonePlainObject(rawDir.preStartSteps)
      : [],
    ...(routeMap ? { routeMap } : {}),
  };
}

function migrateMetaConfig(
  rawMeta: LegacyRoutePresetLike["meta"],
  defaults: RoutePreset,
): RoutePreset["meta"] {
  return {
    name:
      typeof rawMeta?.name === "string" && rawMeta.name.length > 0
        ? rawMeta.name
        : defaults.meta.name,
    routeName: typeof rawMeta?.routeName === "string" ? rawMeta.routeName : "",
    routeColor: normalizeHexColor(rawMeta?.routeColor, DEFAULT_ROUTE_COLOR),
    customColor: normalizeHexColor(rawMeta?.customColor, DEFAULT_CUSTOM_COLOR),
    ...(Array.isArray(rawMeta?.credits)
      ? { credits: normalizePresetCredits(rawMeta.credits) }
      : {}),
    ...(typeof rawMeta?.agencyName === "string" &&
    rawMeta.agencyName.trim().length > 0
      ? { agencyName: rawMeta.agencyName.trim() }
      : {}),
    ...(typeof rawMeta?.agencyUrl === "string" &&
    rawMeta.agencyUrl.trim().length > 0
      ? { agencyUrl: rawMeta.agencyUrl.trim() }
      : {}),
  };
}

function migrateServicePatterns(rawPatterns: unknown): ServicePattern[] {
  if (!Array.isArray(rawPatterns)) return [];
  return rawPatterns
    .filter(
      (p): p is ServicePattern =>
        typeof p === "object" &&
        p !== null &&
        typeof (p as ServicePattern).id === "string" &&
        typeof (p as ServicePattern).name === "string",
    )
    .map((p) => ({
      id: p.id,
      name: p.name,
      autoMatchDays: Array.isArray(p.autoMatchDays)
        ? p.autoMatchDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : [],
    }));
}

function migrateTrips(
  rawTrips: unknown,
  servicePatterns: ServicePattern[],
): BusTrip[] {
  if (!Array.isArray(rawTrips)) return [];
  return clonePlainObject(rawTrips as BusTrip[]).map((t, idx) => {
    const legacyRec = t as BusTrip & { trainNumber?: string };
    const stops: StopSchedule[] = Array.isArray(t.stops)
      ? t.stops.map((st, sIdx) => ({
          name: st.name ?? "",
          arrival: st.arrival ?? null,
          departure: st.departure ?? null,
          masterIndex:
            typeof st.masterIndex === "number" && st.masterIndex >= 0
              ? st.masterIndex
              : sIdx,
        }))
      : [];
    return {
      id: t.id || createShortId(`trip_${idx}`),
      patternId: t.patternId || servicePatterns[0]?.id || "daily",
      direction: t.direction === "inbound" ? "inbound" : "outbound",
      tripNumber: t.tripNumber || legacyRec.trainNumber || String(idx + 1),
      operationNumber: t.operationNumber ?? "",
      destination: t.destination || stops[stops.length - 1]?.name || "",
      nextTripNumber: t.nextTripNumber || undefined,
      remarks: t.remarks || undefined,
      stops,
    };
  });
}

function applyLegacyV1Overrides(params: {
  src: LegacyRoutePresetLike;
  directions: Record<DirectionId, DirectionConfig>;
  audioSlots: RoutePreset["audioSlots"];
}): void {
  const { src, directions, audioSlots } = params;
  const announceSlot = audioSlots["announce"];
  const arriveSlot = audioSlots["arrive"];
  const departSlot = audioSlots["depart"];

  directions.outbound.stops.forEach((stop, idx) => {
    const key = String(idx);
    const announceVal = announceSlot?.items?.[key];
    if (announceVal && !stop.announceAudioId) {
      stop.announceAudioId = announceVal;
    }

    const override: StopBehaviorOverride = stop.override ?? {};
    const phases: Partial<Record<StandardPhaseId, StopPhaseOverride>> =
      override.phases ?? {};

    const arriveVal = arriveSlot?.items?.[key];
    if (arriveVal) {
      phases.arrive_open = {
        ...phases.arrive_open,
        audioTargetId: arriveVal,
      };
    }
    const departVal = departSlot?.items?.[key];
    if (departVal) {
      phases.depart_close = {
        ...phases.depart_close,
        audioTargetId: departVal,
      };
    }

    const legacyLcdMap = src.stopLcdOverrides?.[key];
    if (legacyLcdMap) {
      for (const [legacyPhaseId, groupNo] of Object.entries(legacyLcdMap)) {
        const stdId = mapLegacyPhaseId(legacyPhaseId);
        phases[stdId] = {
          ...phases[stdId],
          lcdGroupNo: groupNo,
        };
      }
    }

    if (Object.keys(phases).length > 0) {
      override.phases = phases;
      stop.override = override;
    }
  });

  if (!Array.isArray(src.actions) || src.actions.length === 0) return;

  for (const step of src.actions) {
    const exStep: StopExceptionStep = {
      id: createShortId("ex"),
      label: step.label || "特別案内",
      playAudioId: step.playAudioId,
      setLcdGroupNo: step.setLcdGroupNo,
      setLayers: step.setLayers ? clonePlainObject(step.setLayers) : undefined,
    };
    if (step.insertAfterStopIdx === -1) {
      directions.outbound.preStartSteps = [
        ...(directions.outbound.preStartSteps ?? []),
        exStep,
      ];
    } else if (
      typeof step.insertAfterStopIdx === "number" &&
      step.insertAfterStopIdx >= 0 &&
      step.insertAfterStopIdx < directions.outbound.stops.length
    ) {
      const targetStop = directions.outbound.stops[step.insertAfterStopIdx]!;
      const ov = targetStop.override ?? {};
      ov.afterSteps = [...(ov.afterSteps ?? []), exStep];
      targetStop.override = ov;
    }
  }
}

function resolveMigratedLayerSlots(
  src: LegacyRoutePresetLike,
  isV2: boolean,
  defaults: RoutePreset,
): Record<string, LayerSlot> {
  if (src.layerSlots) return clonePlainObject(src.layerSlots);
  if (isV2) return {};
  return clonePlainObject(defaults.layerSlots);
}

function normalizeMigratedInterrupts(
  rawInterrupts: LegacyRoutePresetLike["interrupts"],
): RoutePreset["interrupts"] {
  if (!Array.isArray(rawInterrupts)) return [];
  return clonePlainObject(rawInterrupts).map((intr) => {
    const direction: AudioDirectionFilter =
      intr.direction === "outbound" || intr.direction === "inbound"
        ? intr.direction
        : "both";
    return {
      ...intr,
      direction,
      playAudioSlots: Array.isArray(intr.playAudioSlots)
        ? intr.playAudioSlots
        : [],
    };
  });
}

function applyLegacyCsvFallback(params: {
  legacyTimetableCsv: string;
  directions: Record<DirectionId, DirectionConfig>;
  servicePatterns: ServicePattern[];
  trips: BusTrip[];
}): { servicePatterns: ServicePattern[]; trips: BusTrip[] } {
  const { legacyTimetableCsv, directions } = params;
  let { servicePatterns, trips } = params;
  if (legacyTimetableCsv.trim().length === 0) {
    return { servicePatterns, trips };
  }
  const importedCsv = convertLegacyV1TimetableCsv(legacyTimetableCsv);
  if (
    importedCsv.stopNames.length > 0 &&
    directions.outbound.stops.length === 0
  ) {
    directions.outbound.stops = importedCsv.stopNames.map((name, idx) => ({
      id: `outbound_stop_${idx}`,
      name,
    }));
  }
  if (importedCsv.servicePatterns.length > 0 && servicePatterns.length === 0) {
    servicePatterns = importedCsv.servicePatterns;
  }
  if (importedCsv.trips.length > 0 && trips.length === 0) {
    trips = importedCsv.trips;
  }
  return { servicePatterns, trips };
}

/**
 * 旧 v1 プリセットまたは部分的な v2 プリセットを、非破壊で完全な v2 メモリ構造へ自動マイグレーションする
 *
 * @param raw 読み込まれたプリセットオブジェクト
 * @param legacyTimetableCsv 旧 v1 アーカイブ同梱の `timetable.csv` テキスト（任意）
 * @returns V2 準拠の RoutePreset
 */
export function ensureMigratedPreset(
  raw: unknown,
  legacyTimetableCsv: string = "",
): RoutePreset {
  const defaults = createDefaultPreset();
  const src = (
    typeof raw === "object" && raw !== null ? raw : {}
  ) as LegacyRoutePresetLike;
  const isV2 = src.schemaVersion === 2;

  const meta = migrateMetaConfig(src.meta, defaults);
  const images = normalizeAssetMap(src.images);
  const layerSlots = resolveMigratedLayerSlots(src, isV2, defaults);
  const audios = normalizeAssetMap(src.audios);
  const audioGroups = migrateAudioGroupsMap(src.audioGroups);
  const audioSlots = src.audioSlots ? clonePlainObject(src.audioSlots) : {};
  const interrupts = normalizeMigratedInterrupts(src.interrupts);

  const lcdGroups = migrateLcdGroupsMap(src, layerSlots, defaults);
  const legacyPhases = Array.isArray(src.progressionPhases)
    ? src.progressionPhases
    : [];
  const doorOperationEnabled =
    typeof src.doorOperationEnabled === "boolean"
      ? src.doorOperationEnabled
      : legacyPhases.length !== 1;

  const commonAudio = migrateCommonAudioConfig({
    src,
    audioSlots,
    lcdGroups,
    legacyPhases,
    doorOperationEnabled,
  });

  const directions: Record<DirectionId, DirectionConfig> = {
    outbound: normalizeDirectionEntry(
      "outbound",
      "下り",
      src.directions?.outbound,
    ),
    inbound: normalizeDirectionEntry(
      "inbound",
      "上り",
      src.directions?.inbound,
    ),
  };

  let servicePatterns = migrateServicePatterns(src.servicePatterns);
  let trips = migrateTrips(src.trips, servicePatterns);

  if (!isV2) {
    const csvResolved = applyLegacyCsvFallback({
      legacyTimetableCsv,
      directions,
      servicePatterns,
      trips,
    });
    servicePatterns = csvResolved.servicePatterns;
    trips = csvResolved.trips;
    applyLegacyV1Overrides({ src, directions, audioSlots });
  }

  if (servicePatterns.length === 0) {
    servicePatterns = clonePlainObject(defaults.servicePatterns);
  }

  return {
    schemaVersion: 2,
    meta,
    doorOperationEnabled,
    commonAudio,
    directions,
    servicePatterns,
    trips,
    images,
    layerSlots,
    audios,
    audioGroups,
    audioSlots,
    lcdGroups,
    interrupts,
  };
}

function applyImportedRouteMetadata(
  preset: RoutePreset,
  imported: ImportedTimetableData,
): void {
  if (!preset.meta.routeName.trim() && imported.routeName.trim()) {
    preset.meta.routeName = imported.routeName.trim();
  }
  if (
    imported.routeColor &&
    (!preset.meta.routeColor.trim() ||
      preset.meta.routeColor.toLowerCase() === DEFAULT_ROUTE_COLOR)
  ) {
    preset.meta.routeColor = imported.routeColor;
  }
  if (imported.agencyName && !preset.meta.agencyName?.trim()) {
    preset.meta.agencyName = imported.agencyName;
  }
  if (imported.agencyUrl && !preset.meta.agencyUrl?.trim()) {
    preset.meta.agencyUrl = imported.agencyUrl;
  }
}

function remapStopLinkedLayerSlotMap(
  rawMap: Record<string, string> | undefined,
  oldToNew: ReadonlyMap<number, number>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, val] of Object.entries(rawMap ?? {})) {
    if (!val) continue;
    if (!/^\d+$/.test(key)) {
      next[key] = val;
      continue;
    }
    const mapped = oldToNew.get(Number(key));
    if (mapped !== undefined) {
      next[String(mapped)] = val;
    }
  }
  return next;
}

function mergeImportedStopLocation(
  existing: MasterStop["location"],
  incoming: NonNullable<MasterStop["location"]>,
): MasterStop["location"] {
  if (!existing) return { ...incoming };
  const existingHasWorld = Math.abs(existing.x) + Math.abs(existing.z) > 0.01;
  const incomingIsPlaceholder =
    Math.abs(incoming.x) + Math.abs(incoming.z) <= 0.01;
  if (existingHasWorld && incomingIsPlaceholder) {
    return {
      ...existing,
      ...(incoming.lat !== undefined ? { lat: incoming.lat } : {}),
      ...(incoming.lon !== undefined ? { lon: incoming.lon } : {}),
    };
  }
  return { ...existing, ...incoming };
}

function rebuildDirectionStopsOnTimetableImport(params: {
  preset: RoutePreset;
  imported: ImportedTimetableData;
  dir: DirectionId;
  nextNames: string[];
}): { stops: MasterStop[]; oldToNewIndex: Map<number, number> } {
  const { preset, imported, dir, nextNames } = params;
  const existingQueueByName = new Map<
    string,
    { stop: MasterStop; oldIndex: number }[]
  >();
  (preset.directions[dir]?.stops ?? []).forEach((st, oldIndex) => {
    const queue = existingQueueByName.get(st.name);
    if (queue) {
      queue.push({ stop: st, oldIndex });
    } else {
      existingQueueByName.set(st.name, [{ stop: st, oldIndex }]);
    }
  });

  const nextMeta = imported.stopMetaByDirection?.[dir] ?? [];
  const usedIds = new Set<string>();
  const oldToNewIndex = new Map<number, number>();

  const stops = nextNames.map((name, idx) => {
    const matched = existingQueueByName.get(name)?.shift();
    const prev = matched?.stop;
    if (matched !== undefined) {
      oldToNewIndex.set(matched.oldIndex, idx);
    }
    const meta = nextMeta[idx];

    let stop: MasterStop;
    if (prev) {
      stop = clonePlainObject(prev);
      if (!stop.id || usedIds.has(stop.id)) {
        stop.id = createShortId(`${dir}_stop_${idx}`);
      }
    } else {
      stop = {
        id: createShortId(`${dir}_stop_${idx}`),
        name,
      };
    }
    usedIds.add(stop.id);

    if (meta?.reading) stop.reading = meta.reading;
    if (meta?.stationNumber) stop.stationNumber = meta.stationNumber;
    if (meta?.location) {
      stop.location = mergeImportedStopLocation(stop.location, meta.location);
    }
    return stop;
  });

  return { stops, oldToNewIndex };
}

/**
 * ダイヤファイル取込結果（OptDia `.optd` / OuDiaSecond `.oud2`）をプリセットへ反映する 同名の既存停留所はキュー先頭から
 * 1 回ずつ消費して設定を引き継ぎ、2 件目以降は新規 ID を採番する
 */
export function applyImportedTimetableToPreset(
  preset: RoutePreset,
  imported: ImportedTimetableData,
): void {
  applyImportedRouteMetadata(preset, imported);

  const outNames = imported.stopNamesByDirection.outbound ?? [];
  const inNames = imported.stopNamesByDirection.inbound ?? [];
  const hadOutStops = (preset.directions.outbound?.stops.length ?? 0) > 0;
  const hadInStops = (preset.directions.inbound?.stops.length ?? 0) > 0;
  const rebuiltOut = rebuildDirectionStopsOnTimetableImport({
    preset,
    imported,
    dir: "outbound",
    nextNames: outNames,
  });
  const rebuiltIn = rebuildDirectionStopsOnTimetableImport({
    preset,
    imported,
    dir: "inbound",
    nextNames: inNames,
  });
  preset.directions.outbound.stops = rebuiltOut.stops;
  preset.directions.inbound.stops = rebuiltIn.stops;

  for (const slot of Object.values(preset.layerSlots ?? {})) {
    if (slot.linkedToCsvStop === false) continue;
    if (hadOutStops) {
      slot.items = remapStopLinkedLayerSlotMap(
        slot.items,
        rebuiltOut.oldToNewIndex,
      );
      if (slot.directionItems?.outbound) {
        slot.directionItems.outbound = remapStopLinkedLayerSlotMap(
          slot.directionItems.outbound,
          rebuiltOut.oldToNewIndex,
        );
      }
    }
    if (hadInStops && slot.directionItems?.inbound) {
      slot.directionItems.inbound = remapStopLinkedLayerSlotMap(
        slot.directionItems.inbound,
        rebuiltIn.oldToNewIndex,
      );
    }
  }

  if (imported.clockwise !== undefined) {
    preset.directions.outbound.routeMap = {
      ...preset.directions.outbound.routeMap,
      clockwise: !imported.clockwise,
    };
    preset.directions.inbound.routeMap = {
      ...preset.directions.inbound.routeMap,
      clockwise: imported.clockwise,
    };
  }

  if (imported.servicePatterns.length > 0) {
    preset.servicePatterns = clonePlainObject(imported.servicePatterns);
  }

  // 全パターン・全方向での便 ID 一意性と、時刻文字列の HH:MM | null 不変条件を保証する
  const usedTripIds = new Set<string>();
  preset.trips = imported.trips.map((trip, idx) => {
    const cloned = clonePlainObject(trip);
    if (!cloned.id || usedTripIds.has(cloned.id)) {
      cloned.id = createShortId(
        `${cloned.patternId}_${cloned.direction}_${idx}`,
      );
    }
    usedTripIds.add(cloned.id);

    const maxMasterIdx = Math.max(
      0,
      preset.directions[cloned.direction].stops.length - 1,
    );
    cloned.stops = cloned.stops.map((st) => {
      const arrival = st.arrival ? normalizeOuDiaClock(st.arrival) : null;
      const departure = st.departure ? normalizeOuDiaClock(st.departure) : null;
      const masterIndex = Math.max(
        0,
        Math.min(Math.trunc(st.masterIndex), maxMasterIdx),
      );
      return {
        name: st.name,
        arrival,
        departure,
        masterIndex,
      };
    });
    return cloned;
  });
}
