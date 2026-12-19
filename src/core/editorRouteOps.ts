/** エディタ Workspace 1（運行・ダイヤ・停留所・割り込み）の純粋データ操作関数 */
import type { OptDiaRouteOption } from "./optdiaParser.ts";
import { createShortId, PresetService } from "./preset.ts";
import { TimetableService } from "./timetable.ts";
import type {
  DirectionId,
  RoutePreset,
  ServicePattern,
} from "./types.ts";

/** ダイヤ取込の解析結果（単一路線即時適用／複数路線選択待ち／失敗） */
export type TimetableImportOutcome =
  | { kind: "applied"; notice: string }
  | { kind: "pick-route"; fileName: string; routes: OptDiaRouteOption[] }
  | { kind: "error"; notice: string };

/**
 * ダイヤファイル（.optd / .oud / .oud2 / OptDia .csv）を解析し、単一路線ならプリセットへ即時適用する
 */
export async function importTimetableFileIntoPreset(
  preset: RoutePreset,
  file: File,
  targetDirection: DirectionId,
  existingPatternsSnapshot: ServicePattern[],
): Promise<TimetableImportOutcome> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const optdiaProject = TimetableService.inspectOptDiaProject(
      bytes,
      file.name,
    );
    if (optdiaProject) {
      if (optdiaProject.routes.length === 0) {
        return {
          kind: "error",
          notice: `ダイヤデータを検出できませんでした (${file.name})`,
        };
      }
      if (optdiaProject.routes.length > 1) {
        return {
          kind: "pick-route",
          fileName: file.name,
          routes: optdiaProject.routes,
        };
      }
      return applyOptDiaRouteIntoPreset(
        preset,
        optdiaProject.routes[0],
        file.name,
      );
    }

    const imported = TimetableService.importTimetableBytes(bytes, file.name, {
      targetDirection,
      existingPatterns: existingPatternsSnapshot,
    });

    const stopTotal =
      (imported.stopNamesByDirection.outbound?.length ?? 0) +
      (imported.stopNamesByDirection.inbound?.length ?? 0);
    if (stopTotal === 0 && imported.trips.length === 0) {
      return {
        kind: "error",
        notice: `ダイヤデータを検出できませんでした (${file.name})`,
      };
    }

    PresetService.applyImportedTimetable(preset, imported);
    const formatLabel =
      imported.format === "oudia" ? "OuDia / OuDiaSecond" : "OptDia CSV";
    return {
      kind: "applied",
      notice: `${formatLabel} を読み込みました（パターン ${preset.servicePatterns.length} 件 / 便 ${imported.trips.length} 本）`,
    };
  } catch (err) {
    console.error("Timetable import failed:", err);
    return {
      kind: "error",
      notice: `ダイヤの読み込みに失敗しました (${file.name}): ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * 複数路線 OptDia プロジェクトから選択された 1 路線をプリセットへ適用する
 */
export function applyOptDiaRouteIntoPreset(
  preset: RoutePreset,
  route: OptDiaRouteOption,
  fileName: string,
): TimetableImportOutcome {
  const imported = TimetableService.toImportedTimetableFromOptDiaRoute(route);
  const stopTotal =
    (imported.stopNamesByDirection.outbound?.length ?? 0) +
    (imported.stopNamesByDirection.inbound?.length ?? 0);
  if (stopTotal === 0 && imported.trips.length === 0) {
    return {
      kind: "error",
      notice: `選択した路線にダイヤデータがありませんでした (${fileName})`,
    };
  }
  PresetService.applyImportedTimetable(preset, imported);
  return {
    kind: "applied",
    notice: `OptDia「${route.routeName}」を読み込みました（パターン ${preset.servicePatterns.length} 件 / 便 ${imported.trips.length} 本）`,
  };
}

/**
 * 運行パターンの曜日自動マッチ設定を切り替える
 */
export function togglePatternDayInPreset(
  preset: RoutePreset,
  patternId: string,
  dayOfWeek: number,
): void {
  const pattern = preset.servicePatterns.find((p) => p.id === patternId);
  if (!pattern) return;
  if (pattern.autoMatchDays.includes(dayOfWeek)) {
    pattern.autoMatchDays = pattern.autoMatchDays.filter(
      (d) => d !== dayOfWeek,
    );
  } else {
    pattern.autoMatchDays = [...pattern.autoMatchDays, dayOfWeek].sort(
      (a, b) => a - b,
    );
  }
}

/**
 * 運行パターンを削除する（最低 1 件は保持）
 */
export function removeServicePatternFromPreset(
  preset: RoutePreset,
  patternId: string,
): void {
  if (preset.servicePatterns.length <= 1) return;
  preset.servicePatterns = preset.servicePatterns.filter(
    (p) => p.id !== patternId,
  );
  preset.trips = preset.trips.filter((t) => t.patternId !== patternId);
}

/**
 * 新規運行パターンを追加する
 */
export function addServicePatternToPreset(
  preset: RoutePreset,
  rawName: string,
): void {
  const name = rawName.trim() || `パターン ${preset.servicePatterns.length + 1}`;
  preset.servicePatterns.push({
    id: createShortId("pat"),
    name,
    autoMatchDays: [],
  });
}

/**
 * 指定方向のマスター停留所を末尾に追加する
 */
export function addMasterStopToPreset(
  preset: RoutePreset,
  direction: DirectionId,
  rawName: string,
): void {
  const dir = preset.directions[direction];
  const name = rawName.trim() || `新規停留所 ${dir.stops.length + 1}`;
  dir.stops.push({
    id: createShortId(`${direction}_stop`),
    name,
  });
}

/**
 * 割り込みアクションを末尾に追加する
 */
export function addInterruptToPreset(preset: RoutePreset): void {
  preset.interrupts.push({
    id: createShortId("intr"),
    label: "次止まります (降車ボタン)",
    shortcutKey: "Space",
    lcdGroupNo: undefined,
    playAudioSlots: [],
    playAudioId: undefined,
  });
}
