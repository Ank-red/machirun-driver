/** Vite ビルド時に README 内ローカル画像パスおよび相対リンクを解決する補助 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { Plugin } from "vite";

/** README/img 配下で配信・同梱する静的画像の拡張子別 Content-Type */
const MIME_TYPES: Record<string, string> = {
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
};

/**
 * README 変換済み HTML 内の相対ドキュメントリンク (`./README/*.md`, `./LICENSE` 等) を
 * GitHub リポジトリ上の絶対 URL へ書き換え、外部リンク属性を補完する
 * @param html 変換済みの README HTML
 * @param repositoryUrl リポジトリのベース URL
 * @param branch 参照先ブランチ名（既定: `"prime"`）
 * @returns 相対リンク解決済みの HTML
 */
export function rewriteReadmeHtmlLinks(
  html: string,
  repositoryUrl: string,
  branch: string = "prime",
): string {
  const repoBase = repositoryUrl.replace(/\.git$/i, "").replace(/\/+$/, "");
  if (!repoBase) return html;

  return html.replace(
    /<a\b([^>]*?)\bhref="([^"]+)"([^>]*)>/gi,
    (fullMatch, before: string, rawHref: string, after: string) => {
      const href = rawHref.trim();
      if (
        !href ||
        href.startsWith("#") ||
        /^(?:https?:|mailto:|tel:|data:|javascript:)/i.test(href)
      ) {
        return fullMatch;
      }

      const normalized = href.replace(/^\.\//, "").replace(/^\/+/, "");
      if (!normalized) return fullMatch;

      const resolvedUrl = `${repoBase}/blob/${branch}/${normalized}`;
      const attrs = `${before}href="${resolvedUrl}"${after}`;
      const hasTarget = /\btarget\s*=/i.test(attrs);
      const hasRel = /\brel\s*=/i.test(attrs);
      const extraTarget = hasTarget ? "" : ' target="_blank"';
      const extraRel = hasRel ? "" : ' rel="noopener noreferrer"';
      return `<a${attrs}${extraTarget}${extraRel}>`;
    },
  );
}

/**
 * `createAppDefines` の結果に含まれる `__APP_README_HTML__` の相対リンクを書き換える
 */
export function patchReadmeDefines<T extends Record<string, string>>(
  defines: T,
  repositoryUrl: string,
  branch: string = "prime",
): T {
  const rawJson = defines.__APP_README_HTML__;
  if (typeof rawJson !== "string") return defines;
  try {
    const parsed = JSON.parse(rawJson);
    if (typeof parsed === "string") {
      return {
        ...defines,
        __APP_README_HTML__: JSON.stringify(
          rewriteReadmeHtmlLinks(parsed, repositoryUrl, branch),
        ),
      };
    }
  } catch {
    // パース不可時はそのまま返す
  }
  return defines;
}

/**
 * `README/img/` 配下の画像ファイルを開発サーバー・プレビューサーバーで配信し、
 * ビルド時にも出力先 (`dist/README/img/`, `dist-site/README/img/`) へ同梱する Vite プラグイン
 */
export function readmeAssetsPlugin(projectRoot: string): Plugin {
  const imgDir = resolve(projectRoot, "README", "img");

  const registerMiddleware = (middlewares: {
    use: (
      handler: (
        req: { url?: string },
        res: {
          statusCode: number;
          setHeader: (k: string, v: string) => void;
          end: (body: Buffer) => void;
        },
        next: () => void,
      ) => void,
    ) => void;
  }): void => {
    middlewares.use((req, res, next) => {
      const reqUrl = (req.url ?? "").split("?")[0];
      const prefix = "/README/img/";
      const idx = reqUrl.indexOf(prefix);
      if (idx < 0) {
        next();
        return;
      }

      const relName = decodeURIComponent(reqUrl.slice(idx + prefix.length));
      if (
        !relName ||
        relName.includes("..") ||
        relName.includes("/") ||
        relName.includes("\\")
      ) {
        next();
        return;
      }

      const fullPath = resolve(imgDir, relName);
      if (!fullPath.startsWith(imgDir)) {
        next();
        return;
      }

      try {
        const stat = statSync(fullPath);
        if (!stat.isFile()) {
          next();
          return;
        }
        const mime =
          MIME_TYPES[extname(relName).toLowerCase()] ??
          "application/octet-stream";
        res.statusCode = 200;
        res.setHeader("Content-Type", mime);
        res.end(readFileSync(fullPath));
      } catch {
        next();
      }
    });
  };

  return {
    name: "machirun-readme-assets",
    configureServer(server) {
      registerMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      registerMiddleware(server.middlewares);
    },
    generateBundle() {
      let entries: string[] = [];
      try {
        entries = readdirSync(imgDir);
      } catch {
        return;
      }
      for (const name of entries) {
        const fullPath = join(imgDir, name);
        try {
          if (!statSync(fullPath).isFile()) continue;
          this.emitFile({
            type: "asset",
            fileName: `README/img/${name}`,
            source: readFileSync(fullPath),
          });
        } catch {
          // 読み込み不可ファイルは無視
        }
      }
    },
  };
}
