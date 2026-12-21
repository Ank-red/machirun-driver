/** BeerCSS フォントサニタイザの単体テスト */
import { describe, expect, test } from "bun:test";
import { sanitizeBeerCssFonts } from "../scripts/viteBeerCssFonts.ts";

describe("sanitizeBeerCssFonts", () => {
  test("beer.css 形式（引用符あり）から未使用アイコンフォントと jsdelivr フォールバックを除去する", () => {
    const input = `
@font-face {
  font-family: "Material Symbols Outlined";
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(material-symbols-outlined.woff2) format("woff2"), url(https://cdn.jsdelivr.net/npm/beercss@5.0.3/dist/cdn/material-symbols-outlined.woff2) format("woff2");
}
@font-face {
  font-family: "Material Symbols Rounded";
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(material-symbols-rounded.woff2) format("woff2"), url(https://cdn.jsdelivr.net/npm/beercss@5.0.3/dist/cdn/material-symbols-rounded.woff2) format("woff2");
}
@font-face {
  font-family: "Material Symbols Sharp";
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(material-symbols-sharp.woff2) format("woff2"), url(https://cdn.jsdelivr.net/npm/beercss@5.0.3/dist/cdn/material-symbols-sharp.woff2) format("woff2");
}
@font-face {
  font-family: "Material Symbols Subset";
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(material-symbols-subset.woff2) format("woff2"), url(https://cdn.jsdelivr.net/npm/beercss@5.0.3/dist/cdn/material-symbols-subset.woff2) format("woff2");
}
:root { --font-icon: "Material Symbols Outlined"; }`;

    const output = sanitizeBeerCssFonts(input);

    expect(output).toContain('font-family: "Material Symbols Outlined"');
    expect(output).toContain("url(material-symbols-outlined.woff2)");
    expect(output).not.toContain("cdn.jsdelivr.net");
    expect(output).not.toContain("Material Symbols Rounded");
    expect(output).not.toContain("Material Symbols Sharp");
    expect(output).not.toContain("Material Symbols Subset");
    expect(output).toContain(
      ':root { --font-icon: "Material Symbols Outlined"; }',
    );
  });

  test("beer.min.css 形式（引用符なし）および先頭 jsdelivr URL でも正しく除去する", () => {
    const input =
      '@font-face{font-family:Material Symbols Outlined;font-style:normal;font-weight:400;font-display:swap;src:url(https://cdn.jsdelivr.net/npm/beercss@5.0.3/dist/cdn/material-symbols-outlined.woff2) format("woff2"),url(material-symbols-outlined.woff2) format("woff2")}@font-face{font-family:Material Symbols Rounded;src:url(material-symbols-rounded.woff2) format("woff2")}';

    const output = sanitizeBeerCssFonts(input);

    expect(output).toContain("font-family:Material Symbols Outlined");
    expect(output).toContain(
      'src:url(material-symbols-outlined.woff2) format("woff2")',
    );
    expect(output).not.toContain("cdn.jsdelivr.net");
    expect(output).not.toContain("Material Symbols Rounded");
  });
});
