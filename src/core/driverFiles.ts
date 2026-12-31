/** 車載器のファイル読込・URL 解放・新規プリセット生成・UI ショートカット判定ヘルパー */
import { ArchiveService } from "./archive.ts";
import { PresetService } from "./preset.ts";
import type { LoadedPresetItem } from "./types.ts";

/** グローバル UI ショートカットの実行種別 */
export type UiShortcutAction =
  "save" | "save-as" | "toggle-settings" | "close-overlay" | null;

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

/** Top Layer ポップオーバーメニュー・セレクト・ドロワーが展開中か判定する（トースト・ツールチップは除外） */
function isUiDropdownOpen(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector(
      ".aq-popover-panel:popover-open, .aq-tect-pane:popover-open, [data-aq-menu-dropdown]:popover-open",
    ),
  );
}

/** 入力欄・ドロップダウン・モーダルダイアログが開いているためショートカットをブロックすべきか判定する */
export function isShortcutBlockedByUi(): boolean {
  if (typeof document === "undefined") return false;
  if (
    isUiDropdownOpen() ||
    document.querySelector("dialog[open]:not(.driver-console-dialog)")
  ) {
    return true;
  }
  return isEditableElementFocused();
}

/**
 * 保存系ショートカットキー（`Ctrl+S` / `Meta+S`・`Ctrl+Shift+S` / `Meta+Shift+S`）の押下か判定する
 *
 * テキスト入力欄フォーカス中・ダイアログ表示中・キーリピート中でもブラウザ既定のページ保存を抑止できるよう、 IME
 * 変換中（`isComposing`）を除き修飾キーと S キーの組み合わせのみを判定する。
 *
 * @param event キーボードイベント相当の入力情報
 * @returns `"save"` または `"save-as"`。非該当・IME 変換中は `null`
 */
export function resolveSaveShortcutAction(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
  > & { isComposing?: boolean },
): "save" | "save-as" | null {
  if (event.isComposing) return null;
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const isSaveKey = event.key.toLowerCase() === "s" || event.code === "KeyS";
  if (!isSaveKey) return null;
  return event.shiftKey ? "save-as" : "save";
}

/**
 * グローバル UI ショートカット（`Ctrl+S` / `Ctrl+Shift+S`・`Ctrl+,`・`Escape`）の実行アクションを判定する
 *
 * 保存系ショートカット（`Ctrl+S` / `Meta+S`・`Ctrl+Shift+S` / `Meta+Shift+S`）は、
 * テキスト入力欄フォーカス中やダイアログ・ドロップダウン表示中であっても（IME 変換中・キーリピート時を除き）無条件に有効とする。
 * 一方、設定以外の別モーダル `<dialog>`（`blockingDialogOpen`）が最前面で開いている間は、 二重モーダル起動やネイティブ
 * `cancel` 阻害を防ぐため `Ctrl+,` と `Escape` を遮断する。
 *
 * @param event キーボードイベント相当の入力情報
 * @param context ドロップダウン・モーダル展開中かなどのUI状態（省略時は DOM から自動判定）
 * @returns 実行すべきアクション種別。誤爆防止条件該当時は `null`
 */
export function resolveGlobalUiShortcutAction(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat"
  > & { isComposing?: boolean; target?: EventTarget | null },
  context: {
    editableFocused?: boolean;
    dropdownOpen?: boolean;
    blockingDialogOpen?: boolean;
  } = {},
): UiShortcutAction {
  if (event.repeat || event.isComposing) return null;

  const saveAction = resolveSaveShortcutAction(event);
  if (saveAction !== null) return saveAction;

  if (context.blockingDialogOpen || event.altKey || event.shiftKey) {
    return null;
  }
  if (context.editableFocused ?? isEditableElementFocused(event.target)) {
    return null;
  }

  if (event.ctrlKey || event.metaKey) {
    return event.key === "," || event.code === "Comma"
      ? "toggle-settings"
      : null;
  }

  if (event.key === "Escape" && !(context.dropdownOpen ?? isUiDropdownOpen())) {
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

function integrateLoadedPresetItem(params: {
  nextPresets: LoadedPresetItem[];
  nextActivePresetId: string;
  replaceTarget: LoadedPresetItem | null;
  newItem: LoadedPresetItem;
}): { nextActivePresetId: string; replaceTarget: LoadedPresetItem | null } {
  const { nextPresets, newItem } = params;
  let { nextActivePresetId } = params;
  const { replaceTarget } = params;

  if (replaceTarget) {
    const replacedIdx = nextPresets.findIndex((p) => p.id === replaceTarget.id);
    revokePresetObjectUrls(replaceTarget);
    if (replacedIdx >= 0) {
      nextPresets[replacedIdx] = newItem;
    } else {
      nextPresets.push(newItem);
    }
    return { nextActivePresetId: newItem.id, replaceTarget: null };
  }

  const existingIdx = nextPresets.findIndex(
    (p) => p.filePath && p.filePath === newItem.filePath,
  );
  const existingItem = existingIdx >= 0 ? nextPresets[existingIdx] : undefined;
  if (existingIdx >= 0 && existingItem) {
    const wasActive = nextActivePresetId === existingItem.id;
    revokePresetObjectUrls(existingItem);
    nextPresets[existingIdx] = newItem;
    if (wasActive) nextActivePresetId = newItem.id;
  } else {
    nextPresets.push(newItem);
  }
  if (!nextActivePresetId) nextActivePresetId = newItem.id;
  return { nextActivePresetId, replaceTarget: null };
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
  let replaceTarget = params.replaceActive ? params.activeItem : null;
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
      // 差し替え・同一パス再読込時も新しいアイテム ID を発行し、進行中の旧非同期変換から新プリセットを完全に隔離する
      const newItem: LoadedPresetItem = {
        id: crypto.randomUUID().slice(0, 8),
        fileName: raw.fileName,
        filePath: raw.path || undefined,
        savedSnapshot,
        ...loaded,
      };
      const updated = integrateLoadedPresetItem({
        nextPresets,
        nextActivePresetId,
        replaceTarget,
        newItem,
      });
      nextActivePresetId = updated.nextActivePresetId;
      replaceTarget = updated.replaceTarget;
      loadedCount += 1;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.error(`プリセット読込失敗 (${raw.fileName}):`, err);
      failedDetails.push(`${raw.fileName}: ${reason}`);
    }
  }

  return { nextPresets, nextActivePresetId, loadedCount, failedDetails };
}
