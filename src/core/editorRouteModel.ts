/** エディタ Workspace 1（運行・ダイヤ・停留所・割り込み）の純粋データ操作関数 */

// --- 外部・標準モジュール import ---

import type { OptDiaRouteOption } from "./optdiaParser.ts";
import { createShortId, PresetService } from "./preset.ts";
// --- 型インポート ---
import { TimetableService } from "./timetable.ts";
import type { BusTrip, DirectionId, RoutePreset } from "./types.ts";

// --- 型・インターフェース定義 ---

/** ダイヤ取込の解析結果（単一路線即時適用／複数路線選択待ち／失敗） */
export type TimetableImportOutcome =
  | { kind: "applied"; notice: string }
  | { kind: "pick-route"; fileName: string; routes: OptDiaRouteOption[] }
  | { kind: "error"; notice: string };

// --- 公開関数 ---

function formatTimetableSourceLabel(
  format: "oudia" | "optdia_project" | "xlsx" | "ods",
): string {
  if (format === "xlsx") return "Excel ダイヤ";
  if (format === "ods") return "ODS ダイヤ";
  if (format === "optdia_project") return "OptDia";
  return "OuDiaSecond";
}

/** ダイヤファイル（.optd / .oud2 / .xlsx / .ods）を解析し、単一路線ならプリセットへ即時適用する */
export async function importTimetableFileIntoPreset(
  preset: RoutePreset,
  file: File,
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
        optdiaProject.routes[0]!,
        file.name,
      );
    }

    const imported = TimetableService.importTimetableBytes(bytes, file.name);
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
    const sourceLabel = formatTimetableSourceLabel(imported.format);
    return {
      kind: "applied",
      notice: `${sourceLabel}を読み込みました（パターン ${preset.servicePatterns.length} 件 / 便 ${imported.trips.length} 本）`,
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
 * 指定方向に停留所・始発前放送・運行便のいずれかが登録されているか判定する
 *
 * @param preset 判定対象の路線プリセット
 * @param direction 判定する方向 ID
 * @returns 登録データが存在する場合は `true`
 */
export function hasRegisteredDirectionData(
  preset: RoutePreset,
  direction: DirectionId,
): boolean {
  const dirConfig = preset.directions[direction];
  if ((dirConfig?.stops.length ?? 0) > 0) return true;
  if ((dirConfig?.preStartSteps?.length ?? 0) > 0) return true;
  return preset.trips.some((t) => t.direction === direction);
}

/**
 * 路線プリセット内で実際にデータが登録されている方向 ID 一覧を返す
 *
 * @param preset 判定対象の路線プリセット
 * @returns 登録済みの方向 ID 配列（`0`〜`2` 件）
 */
export function resolveRegisteredDirections(
  preset: RoutePreset,
): DirectionId[] {
  return (["outbound", "inbound"] as const).filter((dir) =>
    hasRegisteredDirectionData(preset, dir),
  );
}

/**
 * 片方向（上りのみ／下りのみ）だけが登録されている路線の場合にその方向 ID を返す
 *
 * 上下両方とも登録されている往復路線、または両方とも未登録の空プリセットでは `null` を返す。
 *
 * @param preset 判定対象の路線プリセット
 * @returns 単独登録されている方向 ID、または `null`
 */
export function resolveSingleRegisteredDirection(
  preset: RoutePreset,
): DirectionId | null {
  const registered = resolveRegisteredDirections(preset);
  return registered.length === 1 ? (registered[0] ?? null) : null;
}

/**
 * 便分布に基づき、空方向の選択を避けるための推奨方向を返す 対象パターン（未指定時は全便）で `current` 方向の便数が 0 かつ逆方向の便数が 1
 * 件以上なら逆方向を返す
 *
 * @param trips 判定対象の運行便一覧
 * @param current 現在選択中の方向
 * @param patternId 絞り込む運行パターン ID（任意）
 * @returns 推奨される方向 ID
 */
export function resolvePreferredDirectionForTrips(
  trips: readonly BusTrip[],
  current: DirectionId,
  patternId?: string,
): DirectionId {
  const scopedTrips = patternId
    ? trips.filter((t) => t.patternId === patternId)
    : trips;
  const targetTrips = scopedTrips.length > 0 ? scopedTrips : trips;
  const opposite: DirectionId = current === "outbound" ? "inbound" : "outbound";
  const currentCount = targetTrips.filter(
    (t) => t.direction === current,
  ).length;
  const oppositeCount = targetTrips.filter(
    (t) => t.direction === opposite,
  ).length;
  return currentCount === 0 && oppositeCount > 0 ? opposite : current;
}

/** 複数路線 OptDia プロジェクトから選択された 1 路線をプリセットへ適用する */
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
  const droppedSuffix =
    route.droppedTrainCount && route.droppedTrainCount > 0
      ? `（時刻未入力等の ${route.droppedTrainCount} 便を除外）`
      : "";
  return {
    kind: "applied",
    notice: `OptDia「${route.routeName}」を読み込みました（パターン ${preset.servicePatterns.length} 件 / 便 ${imported.trips.length} 本）${droppedSuffix}`,
  };
}

/** 運行パターンの曜日自動マッチ設定を切り替える */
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

/** 運行パターンを削除する（最低 1 件は保持） */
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

/** 新規運行パターンを追加する */
export function addServicePatternToPreset(
  preset: RoutePreset,
  rawName: string,
): void {
  const name =
    rawName.trim() || `パターン ${preset.servicePatterns.length + 1}`;
  preset.servicePatterns.push({
    id: createShortId("pat"),
    name,
    autoMatchDays: [],
  });
}

/** 指定方向のマスター停留所を末尾に追加する */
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

/** 割り込みアクションを末尾に追加する */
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
