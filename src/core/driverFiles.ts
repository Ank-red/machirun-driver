/** 車載器のファイル読込・URL 解放・新規プリセット生成・UI ショートカット判定ヘルパー */
import { ArchiveService } from "./archive.ts";
import { PresetService } from "./preset.ts";
import type { LoadedPresetItem } from "./types.ts";

/** グローバル UI ショートカットの実行種別 */
export type UiShortcutAction = "toggle-settings" | "close-overlay" | null;

/**
 * 対象要素または現在フォーカス中の要素がテキスト入力・選択欄か判定する
 *
 * @param target キーイベントの発生元要素（省略時は `document.activeElement` のみ参照）
 */
function isEditableElementFocused(target?: EventTarget | null): boolean {
  const candidates: Element[] = [];
  if (typeof Element !== "undefined" && target instanceof Element) {
    candidates.push(target);
  }
  if (typeof document !== "undefined" && document.activeElement) {
    candidates.push(document.activeElement);
  }
  for (const el of candidates) {
    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") {
      return true;
    }
    if (
      (typeof HTMLElement !== "undefined" &&
        el instanceof HTMLElement &&
        el.isContentEditable) ||
      el.getAttribute("contenteditable") === "true" ||
      el.getAttribute("contenteditable") === ""
    ) {
      return true;
    }
  }
  return false;
}

/** カスタムドロップダウンまたはタイトルバーメニューが展開中か判定する */
function isUiDropdownOpen(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector(
      "[data-field-dropdown-panel], [data-titlebar-dropdown-open]",
    ),
  );
}

/** 入力欄・ドロップダウン・別ダイアログが開いているためショートカットをブロックすべきか判定する */
export function isShortcutBlockedByUi(): boolean {
  if (typeof document === "undefined") return false;
  if (
    isUiDropdownOpen() ||
    document.querySelector(
      "dialog.active:not(.driver-console-dialog), dialog[open]:not(.driver-console-dialog)",
    )
  ) {
    return true;
  }
  return isEditableElementFocused();
}

/**
 * グローバル UI ショートカット（`Ctrl+,` / `Meta+,`・`Escape`）の実行アクションを判定する
 *
 * @param event キーボードイベント相当の入力情報
 * @param context ドロップダウン展開中かなどのUI状態（省略時は DOM から自動判定）
 * @returns 実行すべきアクション種別。入力欄フォーカス中・誤爆防止条件該当時は `null`
 */
export function resolveGlobalUiShortcutAction(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat"
  > & { target?: EventTarget | null },
  context?: { editableFocused?: boolean; dropdownOpen?: boolean },
): UiShortcutAction {
  if (event.repeat) return null;
  const editableFocused =
    context?.editableFocused ?? isEditableElementFocused(event.target);
  if (editableFocused) return null;

  const isCommaKey = event.key === "," || event.code === "Comma";
  if (
    isCommaKey &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey
  ) {
    return "toggle-settings";
  }

  if (
    event.key === "Escape" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  ) {
    const dropdownOpen = context?.dropdownOpen ?? isUiDropdownOpen();
    if (dropdownOpen) return null;
    return "close-overlay";
  }

  return null;
}

/**
 * 開いているルートマッププレビュー等のサブパネルを安全に 1 件閉じる
 *
 * @param root 探索対象のルートノード（省略時は `document`）
 * @returns サブパネルを閉じた場合は `true`
 */
export function closeTopmostSubPanel(
  root: ParentNode | null = typeof document !== "undefined" ? document : null,
): boolean {
  if (!root) return false;
  const openPanel = root.querySelector(
    "details.driver-route-map-details[open]",
  );
  if (openPanel && "open" in openPanel) {
    (openPanel as HTMLDetailsElement).open = false;
    return true;
  }
  return false;
}

/** プリセットが保持する画像・音声 Object URL をすべて解放する */
function revokePresetObjectUrls(
  item: Pick<LoadedPresetItem, "imageUrls" | "audioUrls">,
): void {
  for (const url of Object.values(item.imageUrls)) {
    URL.revokeObjectURL(url);
  }
  for (const url of Object.values(item.audioUrls)) {
    URL.revokeObjectURL(url);
  }
}

/** 空の新規プリセットアイテムを生成する */
export function createEmptyLoadedPresetItem(): LoadedPresetItem {
  const presetData = PresetService.createDefault();
  return {
    id: crypto.randomUUID().slice(0, 8),
    fileName: "新規プリセット.mchrn",
    filePath: undefined,
    savedSnapshot: ArchiveService.createSnapshot(presetData, ""),
    preset: presetData,
    timetableCsv: "",
    imageBlobs: {},
    imageUrls: {},
    audioBlobs: {},
    audioUrls: {},
  };
}

/** 生ファイル配列を解析してプリセット一覧へ反映する */
export function mergeRawFilesIntoPresets(params: {
  rawFiles: { path: string; fileName: string; data: Uint8Array | number[] }[];
  loadedPresets: LoadedPresetItem[];
  activePresetId: string;
  activeItem: LoadedPresetItem | null;
  replaceActive: boolean;
}): {
  nextPresets: LoadedPresetItem[];
  nextActivePresetId: string;
  loadedCount: number;
  failedDetails: string[];
} {
  const nextPresets = [...params.loadedPresets];
  let nextActivePresetId = params.activePresetId;
  let loadedCount = 0;
  const failedDetails: string[] = [];

  for (const raw of params.rawFiles) {
    try {
      const bytes =
        raw.data instanceof Uint8Array ? raw.data : new Uint8Array(raw.data);
      const loaded = ArchiveService.importFromBytes(bytes);
      const savedSnapshot = ArchiveService.createSnapshot(
        loaded.preset,
        loaded.timetableCsv,
      );

      if (params.replaceActive && params.activeItem) {
        revokePresetObjectUrls(params.activeItem);
        params.activeItem.fileName = raw.fileName;
        params.activeItem.filePath = raw.path || undefined;
        params.activeItem.preset = loaded.preset;
        params.activeItem.timetableCsv = loaded.timetableCsv;
        params.activeItem.imageBlobs = loaded.imageBlobs;
        params.activeItem.imageUrls = loaded.imageUrls;
        params.activeItem.audioBlobs = loaded.audioBlobs;
        params.activeItem.audioUrls = loaded.audioUrls;
        params.activeItem.savedSnapshot = savedSnapshot;
      } else {
        const existingIdx = nextPresets.findIndex(
          (p) => p.filePath && p.filePath === raw.path,
        );
        const existingItem =
          existingIdx >= 0 ? nextPresets[existingIdx] : undefined;
        const id = existingItem
          ? existingItem.id
          : crypto.randomUUID().slice(0, 8);
        const newItem: LoadedPresetItem = {
          id,
          fileName: raw.fileName,
          filePath: raw.path || undefined,
          savedSnapshot,
          ...loaded,
        };
        if (existingIdx >= 0 && existingItem) {
          revokePresetObjectUrls(existingItem);
          nextPresets[existingIdx] = newItem;
        } else {
          nextPresets.push(newItem);
        }
        if (!nextActivePresetId) nextActivePresetId = id;
      }
      loadedCount += 1;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.error(`プリセット読込失敗 (${raw.fileName}):`, err);
      failedDetails.push(`${raw.fileName}: ${reason}`);
    }
  }

  return { nextPresets, nextActivePresetId, loadedCount, failedDetails };
}
