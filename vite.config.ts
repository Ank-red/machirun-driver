/** デスクトップアプリ本体向け Vite ビルド設定 */
import { resolve } from "node:path";
import {
  appHtmlPlaceholdersPlugin,
  createAppDefines,
  extractAppMeta,
  readmeAssetsPlugin,
} from "@ankred/toolkit-dev/vite";
import { beerCssFontSanitizerPlugin } from "@ankred/toolkit-ui/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import packageJson from "./package.json" with { type: "json" };

export default defineConfig(() => {
  const appMeta = extractAppMeta(packageJson, {
    APP_TITLE: packageJson.appTitle || "Machirun Driver",
  });

  return {
    root: import.meta.dirname,
    css: {
      transformer: "lightningcss" as const,
    },
    publicDir: resolve(import.meta.dirname, "public"),
    define: createAppDefines({
      packageJson,
      cwd: import.meta.dirname,
      includeChangelog: true,
      changelogFormat: "releases",
      includeReadme: true,
      rewriteReadmeRelativeLinks: true,
      overrides: {
        APP_TITLE: appMeta.APP_TITLE,
      },
    }),
    optimizeDeps: {
      exclude: ["@jsquash/avif", "wasm-media-encoders"],
    },
    plugins: [
      beerCssFontSanitizerPlugin(),
      readmeAssetsPlugin({ rootDir: import.meta.dirname }),
      appHtmlPlaceholdersPlugin({ meta: appMeta }),
      svelte(),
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
        input: resolve(import.meta.dirname, "index.html"),
        output: {
          entryFileNames: "assets/[name].[hash].js",
          chunkFileNames: "assets/[name].[hash].js",
          assetFileNames: "assets/[name].[hash].[ext]",
        },
      },
    },
  };
});
