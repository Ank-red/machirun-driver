/** 実行環境判定および安全な localStorage 永続化ヘルパー */
import {
  isTauriRuntime,
  readStorageBoolean,
  readStorageJson as aquarimReadStorageJson,
  readStorageString,
  writeStorageBoolean,
  writeStorageJson,
  writeStorageString,
} from "aquarim";

/** Tauri デスクトップ環境で動作しているかどうかの判定フラグ */
export const IS_TAURI = isTauriRuntime();

/** Tauri 環境外でエラーメッセージ付きの結果を返す場合の標準メッセージ */
export const TAURI_ONLY_ERROR_MESSAGE =
  "この機能はデスクトップアプリ版でのみ利用できます";

export {
  readStorageBoolean,
  readStorageString,
  writeStorageBoolean,
  writeStorageJson,
  writeStorageString,
};

/**
 * LocalStorage から JSON 値を安全に読み込む（プロトタイプ汚染キー遮断付き、未保存・不正時は `null`）
 *
 * @param key 保存キー
 */
export function readStorageJson(key: string): unknown {
  return aquarimReadStorageJson<unknown>(key, null);
}

/**
 * 任意の入力値を有限数値へ変換して指定範囲 `[min, max]` に丸める
 *
 * `null`・`undefined`・`boolean`・空白文字列・非有限値は `0` へ潰さず `fallback` を返す。
 *
 * @param raw 検査対象の入力値
 * @param min 最小値
 * @param max 最大値
 * @param fallback 無効入力時に返す既定値
 * @returns クランプ済みの有限数値
 */
export function clampFiniteNumber(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (
    raw === null ||
    raw === undefined ||
    typeof raw === "boolean" ||
    (typeof raw === "string" && raw.trim().length === 0)
  ) {
    return fallback;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

/**
 * 文字列をクリップボードへ安全にコピーする
 *
 * @param text コピーする文字列
 * @returns コピー成功時は `true`
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
