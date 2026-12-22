/** デスクトップアプリの起動エントリポイント（テーマ・マウント） */
import "@fontsource-variable/noto-sans-jp";
import "beercss";
import "material-dynamic-colors";
import "./app.css";
import { mount } from "svelte";
import App from "./App.svelte";
import { IS_TAURI } from "./core/platform.ts";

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
