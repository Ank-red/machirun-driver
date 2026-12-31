/** 保存系およびグローバル UI ショートカット判定の単体テスト */
import { describe, expect, test } from "bun:test";
import {
  resolveGlobalUiShortcutAction,
  resolveSaveShortcutAction,
} from "../src/core/driverFiles.ts";

function makeKeyEvent(
  overrides: Partial<{
    key: string;
    code: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    repeat: boolean;
    isComposing: boolean;
  }> = {},
) {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    ...overrides,
  };
}

describe("保存系ショートカット判定 (Ctrl+S / Ctrl+Shift+S)", () => {
  test("Windows/Linux の Ctrl+S と macOS の Cmd+S で save、Shift 併用で save-as を返す", () => {
    expect(
      resolveSaveShortcutAction(
        makeKeyEvent({ key: "s", code: "KeyS", ctrlKey: true }),
      ),
    ).toBe("save");
    expect(
      resolveSaveShortcutAction(
        makeKeyEvent({ key: "s", code: "KeyS", metaKey: true }),
      ),
    ).toBe("save");
    expect(
      resolveSaveShortcutAction(
        makeKeyEvent({
          key: "S",
          code: "KeyS",
          ctrlKey: true,
          shiftKey: true,
        }),
      ),
    ).toBe("save-as");
    expect(
      resolveSaveShortcutAction(
        makeKeyEvent({
          key: "s",
          code: "KeyS",
          metaKey: true,
          shiftKey: true,
        }),
      ),
    ).toBe("save-as");
  });

  test("CapsLock 有効時や非ラテン配列でも物理 KeyS から正確に判定できる", () => {
    expect(
      resolveSaveShortcutAction(
        makeKeyEvent({ key: "S", code: "KeyS", ctrlKey: true }),
      ),
    ).toBe("save");
    expect(
      resolveSaveShortcutAction(
        makeKeyEvent({ key: "とし", code: "KeyS", ctrlKey: true }),
      ),
    ).toBe("save");
  });

  test("テキスト入力欄フォーカス中やドロップダウン展開中でも保存ショートカットは無条件に有効となる", () => {
    expect(
      resolveGlobalUiShortcutAction(
        makeKeyEvent({ key: "s", code: "KeyS", ctrlKey: true }),
        { editableFocused: true, dropdownOpen: true },
      ),
    ).toBe("save");
    expect(
      resolveGlobalUiShortcutAction(
        makeKeyEvent({
          key: "S",
          code: "KeyS",
          ctrlKey: true,
          shiftKey: true,
        }),
        { editableFocused: true, dropdownOpen: true },
      ),
    ).toBe("save-as");
  });

  test("IME 変換中・Alt 併用・キーリピート時は誤発火せず、他のショートカットは入力欄で遮断される", () => {
    expect(
      resolveSaveShortcutAction(
        makeKeyEvent({
          key: "s",
          code: "KeyS",
          ctrlKey: true,
          isComposing: true,
        }),
      ),
    ).toBeNull();
    expect(
      resolveSaveShortcutAction(
        makeKeyEvent({
          key: "s",
          code: "KeyS",
          ctrlKey: true,
          altKey: true,
        }),
      ),
    ).toBeNull();
    expect(
      resolveGlobalUiShortcutAction(
        makeKeyEvent({
          key: "s",
          code: "KeyS",
          ctrlKey: true,
          repeat: true,
        }),
      ),
    ).toBeNull();

    expect(
      resolveGlobalUiShortcutAction(
        makeKeyEvent({ key: ",", code: "Comma", ctrlKey: true }),
        { editableFocused: true },
      ),
    ).toBeNull();
    expect(
      resolveGlobalUiShortcutAction(
        makeKeyEvent({ key: ",", code: "Comma", ctrlKey: true }),
        { editableFocused: false },
      ),
    ).toBe("toggle-settings");
    expect(
      resolveGlobalUiShortcutAction(
        makeKeyEvent({ key: "Escape", code: "Escape" }),
        { editableFocused: false, dropdownOpen: false },
      ),
    ).toBe("close-overlay");
  });

  test("別モーダル <dialog> が最前面で開いている間は保存のみ許可し、Ctrl+, 二重起動と Escape 横取りを遮断する", () => {
    expect(
      resolveGlobalUiShortcutAction(
        makeKeyEvent({ key: "s", code: "KeyS", ctrlKey: true }),
        { blockingDialogOpen: true },
      ),
    ).toBe("save");
    expect(
      resolveGlobalUiShortcutAction(
        makeKeyEvent({ key: ",", code: "Comma", ctrlKey: true }),
        { editableFocused: false, blockingDialogOpen: true },
      ),
    ).toBeNull();
    expect(
      resolveGlobalUiShortcutAction(
        makeKeyEvent({ key: "Escape", code: "Escape" }),
        {
          editableFocused: false,
          dropdownOpen: false,
          blockingDialogOpen: true,
        },
      ),
    ).toBeNull();
  });
});
