/** UI 構造美・アクセシビリティ・フォント統一・キーボードショートカット安全性の自動検査テスト */

// --- 外部・標準モジュール import ---

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  closeTopmostSubPanel,
  isShortcutBlockedByUi,
  resolveGlobalUiShortcutAction,
} from "../src/core/driverFileOps.ts";

// --- 定数 ---

const REPO_ROOT = resolve(import.meta.dir, "..");
const SRC_DIR = join(REPO_ROOT, "src");

/** 各 Svelte コンポーネントを配置する親見出しレベル（0 = トップ、3 = SettingsDialog の h2→h3 配下） */
const COMPONENT_PARENT_HEADING_LEVEL: Record<string, number> = {
  "src/App.svelte": 0,
  "src/views/Starf.svelte": 0,
  "src/views/Editor.svelte": 0,
  "src/views/EditorRouteWorkspace.svelte": 1,
  "src/views/EditorRouteTimetableCard.svelte": 1,
  "src/views/EditorRouteMapCard.svelte": 1,
  "src/views/EditorRouteStopsSection.svelte": 1,
  "src/views/EditorRouteInterruptsCard.svelte": 1,
  "src/views/EditorLcdWorkspace.svelte": 1,
  "src/views/EditorLcdCanvas.svelte": 1,
  "src/views/EditorLcdInspector.svelte": 1,
  "src/views/EditorAudioWorkspace.svelte": 1,
  "src/views/Settings.svelte": 0,
  "src/views/SettingsAboutContent.svelte": 3,
  "src/views/SettingsMicInjectCard.svelte": 3,
  "src/views/SettingsOscCard.svelte": 3,
  "src/views/SettingsVrOverlayCard.svelte": 3,
  "src/views/SettingsVrAdvancedDetails.svelte": 3,
};

/** 外部フォント CDN 参照として禁止するドメインパターン */
const FORBIDDEN_FONT_CDN_PATTERNS = [
  /fonts\.googleapis\.com/i,
  /fonts\.gstatic\.com/i,
  /cdn\.jsdelivr\.net/i,
];

/** PC / モバイル二重ナビツリーを示唆する禁止クラス名パターン */
const DUPLICATE_NAV_CLASS_PATTERN =
  /\b(?:desktop|pc|mobile)-(?:nav|navbar|sidebar|drawer|menu)\b/i;

// --- 内部補助関数 ---

/** 指定ディレクトリ配下のファイルを再帰収集する */
function collectFiles(dir: string, exts: readonly string[]): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

/** Svelte ファイルから `<script>`・`<style>`・HTML コメントを除いたマークアップを取り出す */
function extractSvelteMarkup(source: string): string {
  return source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
}

/** マークアップ内の見出しタグ（h1〜h6）のレベル配列を出現順で返す */
function extractHeadingLevels(markup: string): number[] {
  const levels: number[] = [];
  for (const match of markup.matchAll(/<h([1-6])\b[^>]*>/gi)) {
    levels.push(Number(match[1]));
  }
  return levels;
}

/** テスト用の最小キーボードイベントオブジェクトを生成する */
function createKeyEvent(
  overrides: Partial<{
    key: string;
    code: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    repeat: boolean;
    target: EventTarget | null;
  }>,
) {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    target: null,
    ...overrides,
  };
}

// --- テスト ---

describe("構造美・マウント・レスポンシブ原則", () => {
  test("index.html に div#app が存在せず src/main.ts で document.body 直下にマウントしている", () => {
    const indexHtml = readFileSync(join(REPO_ROOT, "index.html"), "utf8");
    const mainTs = readFileSync(join(SRC_DIR, "main.ts"), "utf8");

    expect(indexHtml).not.toMatch(/<div[^>]*\bid=["']app["']/i);
    expect(indexHtml).toContain('<script type="module" src="/src/main.ts">');
    expect(mainTs).toMatch(/mount\(\s*App\s*,\s*\{\s*target:\s*document\.body/);
  });

  test("全ビュー・コンポーネントの見出し階層（h1→h2→h3→h4）に飛び越しがない", () => {
    const svelteFiles = collectFiles(SRC_DIR, [".svelte"]);
    const violations: string[] = [];

    for (const filePath of svelteFiles) {
      const relPath = relative(REPO_ROOT, filePath).replace(/\\/g, "/");
      const markup = extractSvelteMarkup(readFileSync(filePath, "utf8"));
      const levels = extractHeadingLevels(markup);
      if (levels.length === 0) continue;

      let prevLevel = COMPONENT_PARENT_HEADING_LEVEL[relPath] ?? 0;
      for (const level of levels) {
        if (prevLevel === 0 && level !== 1) {
          violations.push(`${relPath}: 先頭見出しが h1 ではなく h${level}`);
        } else if (level > prevLevel + 1) {
          violations.push(
            `${relPath}: h${prevLevel} から h${level} への飛び越し`,
          );
        }
        prevLevel = Math.max(prevLevel, level);
      }
    }

    expect(violations).toEqual([]);
  });

  test("PC / モバイル二重ナビツリーや重複 tablist / nav aria-label が存在しない", () => {
    const svelteFiles = collectFiles(SRC_DIR, [".svelte"]);
    const violations: string[] = [];

    for (const filePath of svelteFiles) {
      const relPath = relative(REPO_ROOT, filePath).replace(/\\/g, "/");
      const source = readFileSync(filePath, "utf8");
      const markup = extractSvelteMarkup(source);

      if (DUPLICATE_NAV_CLASS_PATTERN.test(source)) {
        violations.push(`${relPath}: PC/モバイル二重ナビクラスを検出`);
      }

      const tablistCount = (markup.match(/role=["']tablist["']/gi) ?? [])
        .length;
      if (tablistCount > 1) {
        violations.push(`${relPath}: role="tablist" が ${tablistCount} 個重複`);
      }

      const navLabels = new Set<string>();
      for (const match of markup.matchAll(
        /<nav\b[^>]*aria-label=["']([^"']+)["'][^>]*>/gi,
      )) {
        const label = match[1].trim();
        if (navLabels.has(label)) {
          violations.push(`${relPath}: <nav aria-label="${label}"> が重複`);
        }
        navLabels.add(label);
      }
    }

    expect(violations).toEqual([]);
  });
});

describe("CSS アクセシビリティ・ローカルフォント統一", () => {
  test("src/app.css に :focus-visible と prefers-reduced-motion: reduce が定義されている", () => {
    const appCss = readFileSync(join(SRC_DIR, "app.css"), "utf8");

    expect(appCss).toContain(":focus-visible");
    expect(appCss).toMatch(/outline\s*:/);
    expect(appCss).toMatch(
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/,
    );
  });

  test("src/app.css に BeerCSS :has(> main) 回避の縦スクロール復旧ガードが定義されている", () => {
    const appCss = readFileSync(join(SRC_DIR, "app.css"), "utf8");

    expect(appCss).toMatch(/\.ank-app-scroll\s*\{[^}]*display\s*:\s*block\s*;/);
    expect(appCss).toMatch(
      /\.ank-app-scroll\s*>\s*main\s*\{[^}]*grid-area\s*:\s*auto\s*;/,
    );
    expect(appCss).toMatch(
      /\.ank-app-scroll\s*>\s*main\s*\{[^}]*overflow\s*:\s*visible\s*;/,
    );
  });

  test("Noto Sans JP Variable 単体と Monaspace Neon（calt / tnum）を読み込み、外部フォント CDN 参照がない", () => {
    const mainTs = readFileSync(join(SRC_DIR, "main.ts"), "utf8");
    const appCss = readFileSync(join(SRC_DIR, "app.css"), "utf8");
    const packageJson = readFileSync(join(REPO_ROOT, "package.json"), "utf8");

    expect(mainTs).toContain('import "@fontsource-variable/noto-sans-jp";');
    expect(mainTs).not.toContain("@fontsource/noto-sans-jp");
    expect(packageJson).toContain('"@fontsource-variable/noto-sans-jp"');
    expect(packageJson).not.toContain('"@fontsource/noto-sans-jp"');
    expect(mainTs).toContain('import "@fontsource/monaspace-neon/400.css";');
    expect(mainTs).toContain('import "@fontsource/monaspace-neon/700.css";');

    expect(appCss).toContain('"Noto Sans JP Variable"');
    expect(appCss).toContain('"Monaspace Neon"');
    expect(appCss).toContain('"calt" 1');
    expect(appCss).toContain('"tnum" 1');
    expect(appCss).toContain("tabular-nums");

    const scanTargets = [
      join(REPO_ROOT, "index.html"),
      join(REPO_ROOT, "vite.config.ts"),
      ...collectFiles(SRC_DIR, [".ts", ".svelte", ".css"]),
    ];
    const cdnViolations: string[] = [];
    for (const filePath of scanTargets) {
      const content = readFileSync(filePath, "utf8");
      for (const pattern of FORBIDDEN_FONT_CDN_PATTERNS) {
        if (pattern.test(content)) {
          cdnViolations.push(
            `${relative(REPO_ROOT, filePath).replace(/\\/g, "/")}: ${pattern.source}`,
          );
        }
      }
    }
    expect(cdnViolations).toEqual([]);
  });
});

describe("キーボードショートカット UX と誤爆防止", () => {
  test("Ctrl+, / Meta+, で設定開閉し、Escape でオーバーレイ閉じを返す", () => {
    expect(
      resolveGlobalUiShortcutAction(
        createKeyEvent({ key: ",", code: "Comma", ctrlKey: true }),
        { editableFocused: false, dropdownOpen: false },
      ),
    ).toBe("toggle-settings");

    expect(
      resolveGlobalUiShortcutAction(
        createKeyEvent({ key: ",", code: "Comma", metaKey: true }),
        { editableFocused: false, dropdownOpen: false },
      ),
    ).toBe("toggle-settings");

    expect(
      resolveGlobalUiShortcutAction(
        createKeyEvent({ key: "Escape", code: "Escape" }),
        { editableFocused: false, dropdownOpen: false },
      ),
    ).toBe("close-overlay");

    // 入力長押しや余計な修飾キー併用時は発火しない
    expect(
      resolveGlobalUiShortcutAction(
        createKeyEvent({
          key: ",",
          code: "Comma",
          ctrlKey: true,
          repeat: true,
        }),
        { editableFocused: false, dropdownOpen: false },
      ),
    ).toBeNull();
    expect(
      resolveGlobalUiShortcutAction(
        createKeyEvent({
          key: ",",
          code: "Comma",
          ctrlKey: true,
          shiftKey: true,
        }),
        { editableFocused: false, dropdownOpen: false },
      ),
    ).toBeNull();
    expect(
      resolveGlobalUiShortcutAction(
        createKeyEvent({ key: "Escape", code: "Escape", altKey: true }),
        { editableFocused: false, dropdownOpen: false },
      ),
    ).toBeNull();
  });

  test("テキスト入力・textarea・select フォーカス中およびドロップダウン展開中は誤爆しない", () => {
    const origDocument = globalThis.document;
    const origElement = globalThis.Element;
    const origHTMLElement = globalThis.HTMLElement;

    class MockElement {
      tagName: string;
      isContentEditable: boolean;
      private readonly attrs: Record<string, string>;
      constructor(tagName: string, attrs: Record<string, string> = {}) {
        this.tagName = tagName;
        this.attrs = attrs;
        this.isContentEditable = attrs.contenteditable === "true";
      }
      getAttribute(name: string): string | null {
        return this.attrs[name] ?? null;
      }
    }

    (globalThis as { Element?: unknown }).Element = MockElement;
    (globalThis as { HTMLElement?: unknown }).HTMLElement = MockElement;

    try {
      for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) {
        const el = new MockElement(tag);
        (globalThis as { document?: unknown }).document = {
          activeElement: el,
          querySelector: () => null,
        };
        expect(
          resolveGlobalUiShortcutAction(
            createKeyEvent({
              key: ",",
              code: "Comma",
              ctrlKey: true,
              target: el as unknown as EventTarget,
            }),
          ),
        ).toBeNull();
        expect(
          resolveGlobalUiShortcutAction(
            createKeyEvent({
              key: "Escape",
              code: "Escape",
              target: el as unknown as EventTarget,
            }),
          ),
        ).toBeNull();
        expect(isShortcutBlockedByUi()).toBe(true);
      }

      // ドロップダウン展開中は Escape をドロップダウン側に委譲する
      (globalThis as { document?: unknown }).document = {
        activeElement: new MockElement("BODY"),
        querySelector: (selector: string) =>
          selector.includes("[data-field-dropdown-panel]") ? {} : null,
      };
      expect(
        resolveGlobalUiShortcutAction(
          createKeyEvent({ key: "Escape", code: "Escape" }),
        ),
      ).toBeNull();
      expect(isShortcutBlockedByUi()).toBe(true);

      // ネイティブ <dialog open> 表示中は背後の車載器ショートカットをブロックする
      (globalThis as { document?: unknown }).document = {
        activeElement: new MockElement("BODY"),
        querySelector: (selector: string) =>
          selector.includes("dialog[open]") ? {} : null,
      };
      expect(isShortcutBlockedByUi()).toBe(true);
    } finally {
      (globalThis as { document?: unknown }).document = origDocument;
      (globalThis as { Element?: unknown }).Element = origElement;
      (globalThis as { HTMLElement?: unknown }).HTMLElement = origHTMLElement;
    }
  });

  test("App.svelte と BarTitle.svelte に設定ショートカット属性と案内があり、サブパネルを閉じられる", () => {
    const appSvelte = readFileSync(join(SRC_DIR, "App.svelte"), "utf8");
    const barTitleSvelte = readFileSync(
      join(SRC_DIR, "components/BarTitle.svelte"),
      "utf8",
    );

    expect(appSvelte).toContain('aria-keyshortcuts="Control+, Meta+,"');
    expect(appSvelte).toContain("resolveGlobalUiShortcutAction");
    expect(appSvelte).toContain("closeTopmostSubPanel");
    expect(barTitleSvelte).toContain('shortcut: "Ctrl+,"');

    const mockDetails = { open: true };
    const closed = closeTopmostSubPanel({
      querySelector: (selector: string) =>
        selector === "details.driver-route-map-details[open]"
          ? (mockDetails as unknown as Element)
          : null,
    } as unknown as ParentNode);
    expect(closed).toBe(true);
    expect(mockDetails.open).toBe(false);
  });

  test("BarTitle.svelte の表示メニューに重複する open-about 項目が無い", () => {
    const barTitleSvelte = readFileSync(
      join(SRC_DIR, "components/BarTitle.svelte"),
      "utf8",
    );
    const viewMenuMatch = barTitleSvelte.match(
      /id:\s*"view"[\s\S]*?id:\s*"help"/,
    );
    expect(viewMenuMatch).not.toBeNull();
    expect(viewMenuMatch?.[0]).not.toContain('id: "open-about"');
    expect(viewMenuMatch?.[0]).not.toContain("ソフトウェア情報");
    expect(barTitleSvelte).toContain('id: "about"');
  });
});
