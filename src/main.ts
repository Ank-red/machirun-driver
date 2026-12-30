/** デスクトップアプリの起動エントリポイント（フォント・テーマ・アイコン登録・マウント） */
import "@fontsource-variable/noto-sans-jp";
import "@fontsource/monaspace-neon/400.css";
import "@fontsource/monaspace-neon/700.css";
import "aquarim/styles.css";
import "./app.css";
import { mount } from "svelte";
import App from "./App.svelte";
import { registerDriverIcons } from "./core/driverIcons.ts";

registerDriverIcons();

/** 車載器・エディタアプリケーションのマウントインスタンス */
const app = mount(App, {
  target: document.body,
});

export default app;
