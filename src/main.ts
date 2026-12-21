/** デスクトップアプリの起動エントリポイント（テーマ・マウント・旧 Service Worker 掃除） */
import "@fontsource-variable/noto-sans-jp";
import "beercss";
import "material-dynamic-colors";
import "./app.css";
import { mount } from "svelte";
import App from "./App.svelte";
import { IS_TAURI } from "./core/platform.ts";

// 旧バージョンが登録した Service Worker とそのキャッシュが残っていると古い画面が表示され続けるため、
// 起動時にすべて解除・削除する（本アプリは Service Worker を使用しない）
if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => {
      for (const registration of registrations) {
        void registration.unregister().then((unregistered) => {
          if (unregistered) {
            console.log("Service Workerの解除に成功しました");
          }
        });
      }
    })
    .catch(() => {});
}
if ("caches" in globalThis) {
  caches
    .keys()
    .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
    .catch(() => {});
}

// 非 Tauri（ブラウザ単体）環境ではカスタムタイトルバーが描画されないため余白変数を 0 にする
document.documentElement.style.setProperty(
  "--machirun-titlebar-height",
  IS_TAURI ? "2.25rem" : "0px",
);

/** 車載器・エディタアプリケーションのマウントインスタンス */
const app = mount(App, {
  target: document.getElementById("app")!,
});

export default app;
