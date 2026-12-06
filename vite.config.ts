import { resolve } from "node:path";
import { createAppDefines, extractAppMeta } from "@ankred/toolkit-dev/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import packageJson from "./package.json" with { type: "json" };

export default defineConfig(() => {
  const appMeta = extractAppMeta(packageJson, {
    APP_TITLE: packageJson.appTitle || "Machirun Driver",
  });

  return {
    root: resolve(import.meta.dirname, "src/pages/driver"),
    publicDir: resolve(import.meta.dirname, "public"),
    define: createAppDefines({
      packageJson,
      includeChangelog: true,
      changelogFormat: "flat",
      overrides: {
        APP_TITLE: appMeta.APP_TITLE,
      },
    }),
    optimizeDeps: {
      exclude: ["@jsquash/avif", "wasm-media-encoders"],
    },
    plugins: [
      {
        name: "html-transform",
        transformIndexHtml: {
          order: "pre",
          handler: (html: string): string =>
            html.replace(/\{(.*?)\}/g, (match: string, key: string) =>
              key in appMeta
                ? (appMeta[key as keyof typeof appMeta] ?? match)
                : match,
            ),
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
