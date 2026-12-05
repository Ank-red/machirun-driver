import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import packageJson from "./package.json" with { type: "json" };
import type { CommitEntry } from "./src/core/types";

export default defineConfig(() => {
  const changelog = getGitChangelog();

  const rawRepoUrl =
    typeof packageJson.repository === "string"
      ? packageJson.repository
      : (packageJson.repository?.url ?? "");
  const normalizedRepoUrl =
    rawRepoUrl.replace(/^git\+/, "").replace(/\.git$/, "") ||
    "https://github.com/Ank-red/machirun-driver";

  const appMeta: Record<string, string> = {
    APP_TITLE: packageJson.appTitle || "Machirun Driver",
    APP_VERSION: packageJson.version || "0.0.0",
    APP_HOMEPAGE: packageJson.homepage || normalizedRepoUrl,
    APP_DESCRIPTION: packageJson.description || "",
    APP_AUTHOR_NAME: packageJson.author?.name || "ANKRED",
    APP_AUTHOR_URL: packageJson.author?.url || "https://ank.red",
    APP_REPOSITORY_URL: normalizedRepoUrl,
    APP_LICENSE: packageJson.license || "GPL-3.0-only",
  };

  return {
    root: resolve(import.meta.dirname, "src/pages/driver"),
    publicDir: resolve(import.meta.dirname, "public"),
    define: {
      __APP_TITLE__: JSON.stringify(appMeta.APP_TITLE),
      __APP_VERSION__: JSON.stringify(appMeta.APP_VERSION),
      __APP_HOMEPAGE__: JSON.stringify(appMeta.APP_HOMEPAGE),
      __APP_DESCRIPTION__: JSON.stringify(appMeta.APP_DESCRIPTION),
      __APP_AUTHOR_NAME__: JSON.stringify(appMeta.APP_AUTHOR_NAME),
      __APP_AUTHOR_URL__: JSON.stringify(appMeta.APP_AUTHOR_URL),
      __APP_REPOSITORY_URL__: JSON.stringify(appMeta.APP_REPOSITORY_URL),
      __APP_LICENSE__: JSON.stringify(appMeta.APP_LICENSE),
      __APP_CHANGELOG__: JSON.stringify(changelog),
    },
    optimizeDeps: {
      exclude: ["@jsquash/avif", "wasm-media-encoders"],
    },
    plugins: [
      {
        name: "html-transform",
        transformIndexHtml: {
          order: "pre",
          handler: (html: string): string =>
            html.replace(/\{(.*?)\}/g, (match, key) => appMeta[key] ?? match),
        },
      },
      svelte({
        compilerOptions: {
          warningFilter: (warning) => !warning.code.startsWith("a11y_"),
        },
      }),
    ],
    clearScreen: false,
    server: {
      port: 5173,
      strictPort: true,
      watch: {
        ignored: ["**/src-tauri/**"],
      },
    },
    build: {
      outDir: resolve(import.meta.dirname, "dist"),
      emptyOutDir: true,
      rollupOptions: {
        input: resolve(import.meta.dirname, "src/pages/driver/index.html"),
        output: {
          entryFileNames: "assets/[name].[hash].js",
          chunkFileNames: "assets/[name].[hash].js",
          assetFileNames: "assets/[name].[hash].[ext]",
        },
      },
    },
  };
});

/**
 * Git のコミット履歴からユーザー向け変更履歴配列を生成する
 * （`Dev:` / `Chore:` 等の内部コミットやバージョン番号のみのコミットを除外）
 */
function getGitChangelog(): CommitEntry[] {
  try {
    const raw = execFileSync(
      "git",
      [
        "log",
        "--no-merges",
        "-n",
        "120",
        "--date=short",
        "--pretty=format:%h%x1f%ad%x1f%s%x1f%D%x1e",
      ],
      { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
    );

    const entries: CommitEntry[] = [];
    for (const record of raw.split("\x1e")) {
      const trimmedRecord = record.trim();
      if (!trimmedRecord) continue;
      const parts = trimmedRecord.split("\x1f");
      if (parts.length < 3) continue;

      const hash = (parts[0] ?? "").trim();
      const date = (parts[1] ?? "").trim();
      const subject = (parts[2] ?? "").trim();
      const refs = (parts[3] ?? "").trim();
      if (!hash || !subject) continue;

      // -pre.1 等が後ろに続くプレリリースタグは安定版セクションの区切りにしない
      const tagMatch = refs.match(
        /tag:\s*(?:app-v|v)?([0-9]+\.[0-9]+\.[0-9]+)(?![0-9A-Za-z.-])/,
      );
      let isVersionCommit = /^[0-9]+\.[0-9]+\.[0-9]+$/.test(subject);
      if (/^0\.4\./i.test(subject)) isVersionCommit = false;
      const versionTag =
        tagMatch?.[1] ?? (isVersionCommit ? subject : undefined);

      const isDevOrInternal =
        /^(?:dev|chore|ci|test|build)(?:\([^)]*\))?!?\s*[:：]/i.test(subject) ||
        /^temp$/i.test(subject);
      const isPreReleaseCommit = /^[0-9]+\.[0-9]+\.[0-9]+-[0-9A-Za-z.]+$/.test(
        subject,
      );
      const isBetaCommit = /^0\.4\./i.test(subject);

      // タグ自体が付いたバージョンコミットはセクション区切り用に残し、表示側で本文を隠す
      if (
        !versionTag &&
        (isDevOrInternal || isPreReleaseCommit || isBetaCommit)
      ) {
        continue;
      }

      entries.push({ hash, date, subject, versionTag });
    }
    return entries;
  } catch {
    return [];
  }
}
