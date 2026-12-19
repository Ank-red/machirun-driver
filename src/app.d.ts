/** アプリ全体のグローバル型宣言（@ankred/toolkit-dev/env および BeerCSS） */
/// <reference types="svelte" />
/// <reference types="vite/client" />
/// <reference types="@ankred/toolkit-dev/env" />

import type {} from "beercss";

declare global {
  interface AnkredAppEnvOverrides {
    changelog: AppFlatCommitEntry[];
  }
}
