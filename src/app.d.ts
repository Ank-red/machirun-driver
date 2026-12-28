/** アプリ全体のグローバル型宣言（@ankred/toolkit-dev/env・Svelte・BeerCSS） */
/// <reference types="svelte" />
/// <reference types="vite/client" />
/// <reference types="@ankred/toolkit-dev/env" />
/// <reference types="beercss" />

declare module "*.svelte" {
  const component: import("svelte").Component;
  export default component;
}
