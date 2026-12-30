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
