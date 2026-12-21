/** BeerCSS の CSS から外部 CDN フォールバックと未使用アイコンフォント定義を除去する Vite プラグイン */

// --- 型インポート ---

import type { Plugin } from "vite";

// --- 定数 ---

/** 対象とする BeerCSS スタイルシートのパス末尾パターン */
const BEER_CSS_PATH_PATTERN = /\/beercss\/dist\/cdn\/beer(?:\.min)?\.css$/i;

/** CSS 内の `@font-face` ブロック抽出パターン */
const FONT_FACE_BLOCK_PATTERN = /@font-face\s*\{[^}]*\}/gi;

/** 除外対象の未使用 Material Symbols バリアント判定パターン */
const UNUSED_MATERIAL_SYMBOLS_PATTERN =
  /font-family\s*:\s*["']?Material Symbols (?:Rounded|Sharp|Subset)["']?\s*[;}]/i;

/** `cdn.jsdelivr.net` への外部フォント URL フォールバック（先頭・後続カンマ含む） */
const JSDELIVR_FALLBACK_AFTER_PATTERN =
  /\s*,\s*url\(\s*["']?https?:\/\/cdn\.jsdelivr\.net\/[^)"']*["']?\s*\)(?:\s*format\([^)]*\))?/gi;
const JSDELIVR_FALLBACK_BEFORE_PATTERN =
  /url\(\s*["']?https?:\/\/cdn\.jsdelivr\.net\/[^)"']*["']?\s*\)(?:\s*format\([^)]*\))?\s*,\s*/gi;

// --- 公開関数 ---

/**
 * BeerCSS のスタイルシート文字列から未使用 `Material Symbols`（Rounded / Sharp / Subset）の
 * `@font-face` 定義と、`cdn.jsdelivr.net` の外部フォントフォールバック URL を除去する
 * @param css BeerCSS の元 CSS テキスト
 * @returns サニタイズ済み CSS テキスト
 */
export function sanitizeBeerCssFonts(css: string): string {
  return css.replace(FONT_FACE_BLOCK_PATTERN, (block) => {
    if (UNUSED_MATERIAL_SYMBOLS_PATTERN.test(block)) {
      return "";
    }
    return block
      .replace(JSDELIVR_FALLBACK_AFTER_PATTERN, "")
      .replace(JSDELIVR_FALLBACK_BEFORE_PATTERN, "");
  });
}

/**
 * `node_modules/beercss/dist/cdn/beer(.min).css` 変換時に外部フォント参照と
 * 未使用アイコンフォント定義を除去する Vite プラグインを生成する
 * @returns Vite プラグインインスタンス
 */
export function beerCssFontSanitizerPlugin(): Plugin {
  return {
    name: "machirun-beercss-font-sanitizer",
    enforce: "pre",
    transform(code: string, id: string) {
      const normalizedPath = id.split("?")[0]?.replace(/\\/g, "/") ?? "";
      if (!BEER_CSS_PATH_PATTERN.test(normalizedPath)) {
        return null;
      }
      const sanitized = sanitizeBeerCssFonts(code);
      if (sanitized === code) {
        return null;
      }
      return {
        code: sanitized,
        map: null,
      };
    },
  };
}
