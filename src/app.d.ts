/// <reference types="svelte" />
/// <reference types="vite/client" />

import type { ReadmeTocItem } from "@ankred/toolkit-dev/readme";
import type {} from "beercss";
import type { CommitEntry } from "./core/types";

declare global {
  const __APP_TITLE__: string;
  const __APP_VERSION__: string;
  const __APP_HOMEPAGE__: string;
  const __APP_DESCRIPTION__: string;
  const __APP_AUTHOR_NAME__: string;
  const __APP_AUTHOR_URL__: string;
  const __APP_REPOSITORY_URL__: string;
  const __APP_REPOSITORY_NAME__: string;
  const __APP_LICENSE__: string;
  const __APP_CHANGELOG__: CommitEntry[];
  const __APP_README_HTML__: string;
  const __APP_README_TOC__: ReadmeTocItem[];
}
