/// <reference types="svelte" />
/// <reference types="vite/client" />
/// <reference types="@ankred/toolkit-dev/env" />

import type {} from "beercss";

declare global {
  interface AnkredAppEnvOverrides {
    changelog: AppFlatCommitEntry[];
  }
}
