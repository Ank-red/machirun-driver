import "beercss";
import "material-dynamic-colors";
import "../../main.scss";
import { mount } from "svelte";
import { IS_TAURI } from "../../core/lcdSync";
import DriverApp from "./Driver.svelte";

// 非 Tauri（ブラウザ単体）環境ではカスタムタイトルバーが描画されないため余白変数を 0 にする
document.documentElement.style.setProperty(
  "--machirun-titlebar-height",
  IS_TAURI ? "2.25rem" : "0px",
);

/** 車載器・エディタアプリケーションのマウントインスタンス */
const app = mount(DriverApp, {
  target: document.getElementById("app")!,
});

export default app;
