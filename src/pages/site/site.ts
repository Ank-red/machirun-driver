import "beercss";
import "material-dynamic-colors";
import "../../main.scss";
import { mount } from "svelte";
import Site from "./Site.svelte";

/** 公式ダウンロード＆使い方ガイドページのマウントインスタンス */
const app = mount(Site, {
  target: document.getElementById("app")!,
});

export default app;
