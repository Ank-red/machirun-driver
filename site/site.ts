/** 公式ダウンロード＆使い方ガイドページのマウントエントリ */
import "@fontsource-variable/noto-sans-jp";
import "beercss";
import "material-dynamic-colors";
import "../src/app.css";
import "./site.css";
import { mount } from "svelte";
import Site from "./Site.svelte";

/** 公式ダウンロード＆使い方ガイドページのマウントインスタンス */
const app = mount(Site, {
  target: document.getElementById("app")!,
});

export default app;
