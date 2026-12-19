/** v1→v2 プリセット自動マイグレーションおよびダイヤ取込反映処理 */
import {
  clonePlainObject,
  createDefaultPreset,
  createShortId,
  DEFAULT_CUSTOM_COLOR,
  DEFAULT_ROUTE_COLOR,
  LCD_VIRTUAL_HEIGHT,
  LCD_VIRTUAL_WIDTH,
  mapLegacyPhaseId,
  normalizeHexColor,
  normalizeLcdElement,
  normalizeSlideDurationSec,
} from "./presetDefaults.ts";
import { getAudioGroupItems, syncAudioGroupItems } from "./presetGroups.ts";
import { TimetableService } from "./timetable.ts";
import type { ImportedTimetableData } from "./timetable.ts";
import type {
  ActionStep,
  AudioDirectionFilter,
  AudioGroup,
  BusTrip,
  CommonAudioConfig,
  DirectionConfig,
  DirectionalCommonAudioOverride,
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

/** v1 レガシープリセット読込用の緩やかな入力型 */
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

/**
 * 旧 v1 プリセットまたは部分的な v2 プリセットを、非破壊で完全な v2 メモリ構造へ自動マイグレーションする
 * @param raw 読み込まれたプリセットオブジェクト
 * @param legacyTimetableCsv 旧 v1 アーカイブ同梱の `timetable.csv` テキスト（任意）
 * @returns v2 準拠の RoutePreset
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

  const rawMeta = src.meta;
  const meta: RoutePreset["meta"] = {
    name:
      typeof rawMeta?.name === "string" && rawMeta.name.length > 0
        ? rawMeta.name
        : defaults.meta.name,
    routeName: typeof rawMeta?.routeName === "string" ? rawMeta.routeName : "",
    routeColor: normalizeHexColor(rawMeta?.routeColor, DEFAULT_ROUTE_COLOR),
    customColor: normalizeHexColor(rawMeta?.customColor, DEFAULT_CUSTOM_COLOR),
  };

  const images = src.images ? clonePlainObject(src.images) : {};
  const layerSlots: Record<string, LayerSlot> = src.layerSlots
    ? clonePlainObject(src.layerSlots)
    : isV2
      ? {}
      : clonePlainObject(defaults.layerSlots);
  const audios = src.audios ? clonePlainObject(src.audios) : {};
  const audioGroups: Record<string, AudioGroup> = {};
  for (const [groupNo, rawGrp] of Object.entries(src.audioGroups ?? {})) {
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
  const audioSlots = src.audioSlots ? clonePlainObject(src.audioSlots) : {};
  const interrupts = Array.isArray(src.interrupts)
    ? clonePlainObject(src.interrupts).map((intr) => ({
        ...intr,
        direction:
          intr.direction === "outbound" || intr.direction === "inbound"
            ? intr.direction
            : ("both" as AudioDirectionFilter),
        playAudioSlots: Array.isArray(intr.playAudioSlots)
          ? intr.playAudioSlots
          : [],
      }))
    : [];

  const lcdGroups: Record<string, LcdGroup> = {};
  const rawGroups = src.lcdGroups;
  if (rawGroups && Object.keys(rawGroups).length > 0) {
    for (const [groupNo, rawGrp] of Object.entries(rawGroups)) {
      const slides: LcdSlide[] = [];
      const rawSlides = Array.isArray(rawGrp?.slides) ? rawGrp.slides : [];
      for (const rawSlide of rawSlides) {
        const durationSec = normalizeSlideDurationSec(rawSlide?.durationSec);
        const backgroundColor =
          typeof rawSlide?.backgroundColor === "string" &&
          rawSlide.backgroundColor.trim().length > 0
            ? rawSlide.backgroundColor.trim()
            : "#000000";

        if (Array.isArray(rawSlide?.elements)) {
          const elements = rawSlide.elements
            .map((el, idx) => normalizeLcdElement(el, idx))
            .filter((el): el is LcdElement => el !== null);
          slides.push({ durationSec, backgroundColor, elements });
        } else {
          const elements: LcdElement[] = [];
          if (
            typeof rawSlide?.baseImageId === "string" &&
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
          const visibleLayers = Array.isArray(rawSlide?.visibleLayers)
            ? rawSlide.visibleLayers
            : [];
          for (const slotKey of visibleLayers) {
            const slotName = layerSlots[slotKey]?.name ?? slotKey;
            const fixedIdx = rawSlide?.layerOverrides?.[slotKey];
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
          slides.push({ durationSec, backgroundColor, elements });
        }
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
  } else {
    lcdGroups["1"] = clonePlainObject(defaults.lcdGroups["1"]);
  }

  const legacyPhases = Array.isArray(src.progressionPhases)
    ? src.progressionPhases
    : [];
  const doorOperationEnabled =
    typeof src.doorOperationEnabled === "boolean"
      ? src.doorOperationEnabled
      : legacyPhases.length === 1
        ? false
        : true;

  const commonAudio: CommonAudioConfig = {
    arriveOpenAudioId:
      src.commonAudio?.arriveOpenAudioId ??
      audioSlots.arrive?.defaultItemId ??
      "",
    departCloseAudioId:
      src.commonAudio?.departCloseAudioId ??
      audioSlots.depart?.defaultItemId ??
      "",
    chimeAudioId: src.commonAudio?.chimeAudioId ?? "",
    defaultAnnounceLcdGroupNo:
      src.commonAudio?.defaultAnnounceLcdGroupNo ??
      legacyPhases.find((p) => mapLegacyPhaseId(p.id) === "announce")
        ?.lcdGroupNo ??
      Number(Object.keys(lcdGroups)[0] ?? 1),
    defaultArriveLcdGroupNo:
      src.commonAudio?.defaultArriveLcdGroupNo ??
      legacyPhases.find((p) => mapLegacyPhaseId(p.id) === "arrive_open")
        ?.lcdGroupNo,
    defaultDepartLcdGroupNo:
      src.commonAudio?.defaultDepartLcdGroupNo ??
      legacyPhases.find((p) => mapLegacyPhaseId(p.id) === "depart_close")
        ?.lcdGroupNo ??
      (doorOperationEnabled
        ? Number(Object.keys(lcdGroups)[0] ?? 1)
        : undefined),
  };

  if (src.commonAudio?.byDirection) {
    const normalizedByDir: Partial<
      Record<DirectionId, DirectionalCommonAudioOverride>
    > = {};
    for (const dir of ["outbound", "inbound"] as const) {
      const rawDirOv = src.commonAudio.byDirection[dir];
      if (!rawDirOv || typeof rawDirOv !== "object") continue;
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
      if (Object.keys(ov).length > 0) {
        normalizedByDir[dir] = ov;
      }
    }
    if (Object.keys(normalizedByDir).length > 0) {
      commonAudio.byDirection = normalizedByDir;
    }
  }

  const normalizeStop = (s: Partial<MasterStop>, idx: number): MasterStop => ({
    id:
      typeof s.id === "string" && s.id.trim().length > 0
        ? s.id
        : createShortId(`stop_${idx}`),
    name: typeof s.name === "string" ? s.name : `停留所 ${idx + 1}`,
    announceAudioId:
      typeof s.announceAudioId === "string" ? s.announceAudioId : undefined,
    override: s.override ? clonePlainObject(s.override) : undefined,
  });

  const normalizeDir = (
    id: DirectionId,
    fallbackLabel: string,
    rawDir?: Partial<DirectionConfig>,
  ): DirectionConfig => ({
    id,
    label:
      typeof rawDir?.label === "string" && rawDir.label.trim().length > 0
        ? rawDir.label.trim()
        : fallbackLabel,
    stops: Array.isArray(rawDir?.stops)
      ? rawDir.stops.map((s, idx) => normalizeStop(s, idx))
      : [],
    preStartSteps: Array.isArray(rawDir?.preStartSteps)
      ? clonePlainObject(rawDir.preStartSteps)
      : [],
  });

  const directions: Record<DirectionId, DirectionConfig> = {
    outbound: normalizeDir("outbound", "下り", src.directions?.outbound),
    inbound: normalizeDir("inbound", "上り", src.directions?.inbound),
  };

  let servicePatterns: ServicePattern[] = Array.isArray(src.servicePatterns)
    ? src.servicePatterns
        .filter(
          (p): p is ServicePattern =>
            typeof p === "object" &&
            p !== null &&
            typeof p.id === "string" &&
            typeof p.name === "string",
        )
        .map((p) => ({
          id: p.id,
          name: p.name,
          autoMatchDays: Array.isArray(p.autoMatchDays)
            ? p.autoMatchDays.filter(
                (d) => Number.isInteger(d) && d >= 0 && d <= 6,
              )
            : [],
        }))
    : [];

  let trips: BusTrip[] = Array.isArray(src.trips)
    ? clonePlainObject(src.trips).map((t, idx) => {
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
      })
    : [];

  if (!isV2 && legacyTimetableCsv.trim().length > 0) {
    const importedCsv = TimetableService.importOptDiaCsv(
      legacyTimetableCsv,
      "outbound",
      [],
    );
    if (
      importedCsv.stopNames.length > 0 &&
      directions.outbound.stops.length === 0
    ) {
      directions.outbound.stops = importedCsv.stopNames.map((name, idx) => ({
        id: `outbound_stop_${idx}`,
        name,
      }));
    }
    if (
      importedCsv.servicePatterns.length > 0 &&
      servicePatterns.length === 0
    ) {
      servicePatterns = importedCsv.servicePatterns;
    }
    if (importedCsv.trips.length > 0 && trips.length === 0) {
      trips = importedCsv.trips;
    }
  }

  if (!isV2) {
    const announceSlot = audioSlots.announce;
    const arriveSlot = audioSlots.arrive;
    const departSlot = audioSlots.depart;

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
          ...(phases.arrive_open ?? {}),
          audioTargetId: arriveVal,
        };
      }
      const departVal = departSlot?.items?.[key];
      if (departVal) {
        phases.depart_close = {
          ...(phases.depart_close ?? {}),
          audioTargetId: departVal,
        };
      }

      const legacyLcdMap = src.stopLcdOverrides?.[key];
      if (legacyLcdMap) {
        for (const [legacyPhaseId, groupNo] of Object.entries(legacyLcdMap)) {
          const stdId = mapLegacyPhaseId(legacyPhaseId);
          phases[stdId] = {
            ...(phases[stdId] ?? {}),
            lcdGroupNo: groupNo,
          };
        }
      }

      if (Object.keys(phases).length > 0) {
        override.phases = phases;
        stop.override = override;
      }
    });

    if (Array.isArray(src.actions) && src.actions.length > 0) {
      for (const step of src.actions) {
        const exStep: StopExceptionStep = {
          id: createShortId("ex"),
          label: step.label || "特別案内",
          playAudioId: step.playAudioId,
          setLcdGroupNo: step.setLcdGroupNo,
          setLayers: step.setLayers
            ? clonePlainObject(step.setLayers)
            : undefined,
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
          const targetStop = directions.outbound.stops[step.insertAfterStopIdx];
          const ov = targetStop.override ?? {};
          ov.afterSteps = [...(ov.afterSteps ?? []), exStep];
          targetStop.override = ov;
        }
      }
    }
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

/**
 * ダイヤファイル取込結果（OuDia / OuDiaSecond / OptDia CSV）をプリセットへ反映する
 * 同名の既存停留所がある場合は案内音声・子階層オーバーライド設定を極力引き継ぐ
 */
export function applyImportedTimetableToPreset(
  preset: RoutePreset,
  imported: ImportedTimetableData,
): void {
  if (!preset.meta.routeName.trim() && imported.routeName.trim()) {
    preset.meta.routeName = imported.routeName.trim();
  }

  const rebuildStops = (
    dir: DirectionId,
    nextNames: string[],
  ): MasterStop[] => {
    const existingByName = new Map<string, MasterStop>();
    for (const st of preset.directions[dir]?.stops ?? []) {
      if (!existingByName.has(st.name)) {
        existingByName.set(st.name, st);
      }
    }
    return nextNames.map((name, idx) => {
      const prev = existingByName.get(name);
      if (prev) {
        return clonePlainObject(prev);
      }
      return {
        id: createShortId(`${dir}_stop_${idx}`),
        name,
      };
    });
  };

  if (imported.format === "oudia" || imported.format === "optdia_project") {
    if (
      imported.routeColor &&
      (!preset.meta.routeColor.trim() ||
        preset.meta.routeColor.toLowerCase() === DEFAULT_ROUTE_COLOR)
    ) {
      preset.meta.routeColor = imported.routeColor;
    }
    const outNames = imported.stopNamesByDirection.outbound ?? [];
    const inNames = imported.stopNamesByDirection.inbound ?? [];
    preset.directions.outbound.stops = rebuildStops("outbound", outNames);
    preset.directions.inbound.stops = rebuildStops("inbound", inNames);
    if (imported.servicePatterns.length > 0) {
      preset.servicePatterns = clonePlainObject(imported.servicePatterns);
    }
    preset.trips = clonePlainObject(imported.trips);
    return;
  }

  const targetDir = imported.directions[0] ?? "outbound";
  const nextNames = imported.stopNamesByDirection[targetDir] ?? [];
  preset.directions[targetDir].stops = rebuildStops(targetDir, nextNames);

  const mergedPatterns = clonePlainObject(preset.servicePatterns);
  const idByName = new Map(mergedPatterns.map((p) => [p.name, p.id]));
  const patternRemap = new Map<string, string>();
  for (const impPat of imported.servicePatterns) {
    const existingId = idByName.get(impPat.name);
    if (existingId) {
      patternRemap.set(impPat.id, existingId);
    } else {
      const freshId = mergedPatterns.some((p) => p.id === impPat.id)
        ? createShortId("pat")
        : impPat.id;
      mergedPatterns.push({
        id: freshId,
        name: impPat.name,
        autoMatchDays: [...impPat.autoMatchDays],
      });
      idByName.set(impPat.name, freshId);
      patternRemap.set(impPat.id, freshId);
    }
  }
  preset.servicePatterns = mergedPatterns;

  const preservedOtherDirTrips = preset.trips.filter(
    (t) => t.direction !== targetDir,
  );
  const remappedTrips = imported.trips.map((t) => ({
    ...clonePlainObject(t),
    patternId: patternRemap.get(t.patternId) ?? t.patternId,
  }));
  preset.trips = [...preservedOtherDirTrips, ...remappedTrips];
}
