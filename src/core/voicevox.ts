/** VOICEVOX Engine 連携クライアント・設定永続化・クレジット同期ユーティリティ */
import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI, readStorageJson, writeStorageJson } from "./platform.ts";
import type { AssetCredit, PresetCredit, RoutePreset } from "./types.ts";
import type { PublicAccentDictionary } from "./voicevoxAccentDict.ts";
import { refineVoicevoxAudioQuery } from "./voicevoxProsody.ts";
import type { StopPronunciationHint } from "./voicevoxProsody.ts";

/** VOICEVOX Engine の既定ポート番号 */
const DEFAULT_VOICEVOX_PORT = 50021;

/** 通常停留所アナウンスの既定テンプレート */
export const DEFAULT_ANNOUNCE_TEMPLATE = "次は、{stop}、{stop}です。";

/** 終点停留所アナウンスの既定テンプレート */
const DEFAULT_TERMINAL_TEMPLATE =
  "次は、{stop}、終点です。ご乗車ありがとうございました。";

/** クレジット広告放送の既定テンプレート */
export const DEFAULT_CREDIT_AD_TEMPLATE =
  "車内放送の音声は、ボイスボックス、{speaker} を使用しています。";

/** VOICEVOX 設定を保存する localStorage キー */
const VOICEVOX_PREFS_STORAGE_KEY = "machirun_driver_voicevox_prefs";

/** 自動付与されたアセット由来クレジットを識別するロール名 */
export const AUTO_VOICE_CREDIT_ROLE = "voice-auto";

/** VOICEVOX 話者が持つトーク用スタイル */
export interface VoicevoxStyle {
  /** スタイル ID */
  id: number;
  /** スタイル名（例: "ノーマル"） */
  name: string;
}

/** VOICEVOX 話者（キャラクター） */
export interface VoicevoxSpeaker {
  /** キャラクター名（例: "ずんだもん"） */
  name: string;
  /** 話者 UUID */
  speakerUuid: string;
  /** 利用可能なトーク用スタイル配列 */
  styles: VoicevoxStyle[];
}

/** VOICEVOX Engine 接続検出状態 */
export interface VoicevoxEngineStatus {
  /** エンジンへ接続でき、話者一覧取得まで完了したかどうか */
  available: boolean;
  /** 接続先ポート番号 */
  port: number;
  /** エンジンバージョン（未取得時は null） */
  version: string | null;
  /** 利用可能なトーク対応話者一覧 */
  speakers: VoicevoxSpeaker[];
  /** HTTP エラーや解析失敗時の詳細（未起動時は null） */
  error: string | null;
}

/** VOICEVOX 音声合成パラメータ */
export interface VoicevoxSynthesizeParams {
  /** 接続先ポート番号 */
  port: number;
  /** 合成に使用するスタイル ID */
  styleId: number;
  /** 読み上げテキスト */
  text: string;
  /** 話速倍率（0.5〜2.0） */
  speedScale: number;
  /** 音高補正（-0.15〜0.15） */
  pitchScale: number;
  /** 抑揚倍率（0.0〜2.0） */
  intonationScale: number;
  /** 音量倍率（0.0〜2.0） */
  volumeScale: number;
  /** 公開アクセント辞書＋車内放送プロソディ規則＋/mora_data 再計算を適用するかどうか */
  naturalIntonation?: boolean;
  /** 停留所名・路線名などの読み・表層形ヒント一覧 */
  stopHints?: readonly StopPronunciationHint[];
  /** ロード済みの公開ピッチアクセント辞書 */
  publicDict?: PublicAccentDictionary | null;
}

/** 一括生成時の上書き保護ポリシー */
export type VoicevoxOverwritePolicy =
  "unassigned_only" | "voicevox_and_unassigned" | "overwrite_all";

/** クレジット広告放送の連結対象 */
export type VoicevoxCreditAdPlacement =
  "terminal" | "first_announce" | "both_ends" | "all" | "asset_only";

/** 利用者が永続化する VOICEVOX 設定 */
export interface VoicevoxPreferences {
  /** 接続先ループバックポート番号 */
  port: number;
  /** 選択中のスタイル ID（未選択時は null） */
  selectedStyleId: number | null;
  /** 話速倍率 */
  speedScale: number;
  /** 音高補正 */
  pitchScale: number;
  /** 抑揚倍率 */
  intonationScale: number;
  /** 音量倍率 */
  volumeScale: number;
  /** 公開アクセント辞書と放送語彙規則で自然なイントネーションに自動補正するかどうか */
  naturalIntonation: boolean;
  /** 通常停留所案内テンプレート */
  announceTemplate: string;
  /** 終点案内テンプレート */
  terminalTemplate: string;
  /** 一括生成の上書き保護ポリシー */
  overwritePolicy: VoicevoxOverwritePolicy;
  /** クレジット広告放送を自動生成して連結するかどうか */
  enableCreditAd: boolean;
  /** クレジット広告放送の連結先 */
  creditAdPlacement: VoicevoxCreditAdPlacement;
  /** クレジット広告放送セリフテンプレート */
  creditAdTemplate: string;
}

interface RawWebSpeakerStyle {
  id?: unknown;
  name?: unknown;
  type?: unknown;
}

interface RawWebSpeaker {
  name?: unknown;
  speaker_uuid?: unknown;
  styles?: unknown;
}

function clampFinite(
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

function normalizeOverwritePolicy(raw: unknown): VoicevoxOverwritePolicy {
  if (raw === "unassigned_only" || raw === "overwrite_all") return raw;
  return "voicevox_and_unassigned";
}

function normalizeCreditAdPlacement(raw: unknown): VoicevoxCreditAdPlacement {
  if (
    raw === "terminal" ||
    raw === "first_announce" ||
    raw === "both_ends" ||
    raw === "all" ||
    raw === "asset_only"
  ) {
    return raw;
  }
  return "terminal";
}

function normalizeTemplate(raw: unknown, fallback: string): string {
  return typeof raw === "string" && raw.trim().length > 0 ? raw : fallback;
}

/** VOICEVOX ポート番号を安全な範囲（1024〜65535 の整数）へ正規化する */
export function normalizeVoicevoxPort(raw: unknown): number {
  const num = Math.round(Number(raw));
  if (!Number.isInteger(num) || num < 1024 || num > 65535) {
    return DEFAULT_VOICEVOX_PORT;
  }
  return num;
}

/** VOICEVOX 設定の既定値を返す */
function createDefaultVoicevoxPreferences(): VoicevoxPreferences {
  return {
    port: DEFAULT_VOICEVOX_PORT,
    selectedStyleId: null,
    speedScale: 1.0,
    pitchScale: 0.0,
    intonationScale: 1.0,
    volumeScale: 1.0,
    naturalIntonation: true,
    announceTemplate: DEFAULT_ANNOUNCE_TEMPLATE,
    terminalTemplate: DEFAULT_TERMINAL_TEMPLATE,
    overwritePolicy: "voicevox_and_unassigned",
    enableCreditAd: true,
    creditAdPlacement: "terminal",
    creditAdTemplate: DEFAULT_CREDIT_AD_TEMPLATE,
  };
}

/** LocalStorage から VOICEVOX 設定を読み込んで正規化する */
export function loadVoicevoxPreferences(): VoicevoxPreferences {
  const defaults = createDefaultVoicevoxPreferences();
  const raw = readStorageJson(VOICEVOX_PREFS_STORAGE_KEY);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return defaults;
  }
  const obj = raw as Record<string, unknown>;
  const rawStyleId = obj["selectedStyleId"];
  const styleIdNum = Number(rawStyleId);
  const rawNatural = obj["naturalIntonation"];
  const rawEnableCreditAd = obj["enableCreditAd"];
  return {
    port: normalizeVoicevoxPort(obj["port"]),
    selectedStyleId:
      rawStyleId !== null &&
      rawStyleId !== undefined &&
      Number.isInteger(styleIdNum) &&
      styleIdNum >= 0
        ? styleIdNum
        : null,
    speedScale: clampFinite(obj["speedScale"], 0.5, 2.0, defaults.speedScale),
    pitchScale: clampFinite(
      obj["pitchScale"],
      -0.15,
      0.15,
      defaults.pitchScale,
    ),
    intonationScale: clampFinite(
      obj["intonationScale"],
      0.0,
      2.0,
      defaults.intonationScale,
    ),
    volumeScale: clampFinite(
      obj["volumeScale"],
      0.0,
      2.0,
      defaults.volumeScale,
    ),
    naturalIntonation:
      typeof rawNatural === "boolean" ? rawNatural : defaults.naturalIntonation,
    announceTemplate: normalizeTemplate(
      obj["announceTemplate"],
      defaults.announceTemplate,
    ),
    terminalTemplate: normalizeTemplate(
      obj["terminalTemplate"],
      defaults.terminalTemplate,
    ),
    overwritePolicy: normalizeOverwritePolicy(obj["overwritePolicy"]),
    enableCreditAd:
      typeof rawEnableCreditAd === "boolean"
        ? rawEnableCreditAd
        : defaults.enableCreditAd,
    creditAdPlacement: normalizeCreditAdPlacement(obj["creditAdPlacement"]),
    creditAdTemplate: normalizeTemplate(
      obj["creditAdTemplate"],
      defaults.creditAdTemplate,
    ),
  };
}

/** VOICEVOX 設定を localStorage へ保存する */
export function saveVoicevoxPreferences(prefs: VoicevoxPreferences): void {
  writeStorageJson(VOICEVOX_PREFS_STORAGE_KEY, {
    port: normalizeVoicevoxPort(prefs.port),
    selectedStyleId: prefs.selectedStyleId,
    speedScale: clampFinite(prefs.speedScale, 0.5, 2.0, 1.0),
    pitchScale: clampFinite(prefs.pitchScale, -0.15, 0.15, 0.0),
    intonationScale: clampFinite(prefs.intonationScale, 0.0, 2.0, 1.0),
    volumeScale: clampFinite(prefs.volumeScale, 0.0, 2.0, 1.0),
    naturalIntonation: prefs.naturalIntonation !== false,
    announceTemplate: prefs.announceTemplate,
    terminalTemplate: prefs.terminalTemplate,
    overwritePolicy: prefs.overwritePolicy,
    enableCreditAd: prefs.enableCreditAd,
    creditAdPlacement: prefs.creditAdPlacement,
    creditAdTemplate: prefs.creditAdTemplate,
  });
}

function isTalkStyleType(typeVal: unknown): boolean {
  return (
    typeVal === undefined ||
    typeVal === null ||
    typeVal === "talk" ||
    typeVal === "streaming_talk"
  );
}

function parseWebSpeakerStyles(rawStyles: unknown): VoicevoxStyle[] {
  if (!Array.isArray(rawStyles)) return [];
  const styles: VoicevoxStyle[] = [];
  for (const rawStyle of rawStyles as RawWebSpeakerStyle[]) {
    if (!isTalkStyleType(rawStyle?.type)) continue;
    const id = Number(rawStyle?.id);
    const styleName =
      typeof rawStyle?.name === "string" ? rawStyle.name.trim() : "";
    if (!Number.isInteger(id) || id < 0 || !styleName) continue;
    styles.push({ id, name: styleName });
  }
  return styles;
}

function parseWebSpeakers(rawList: unknown): VoicevoxSpeaker[] {
  if (!Array.isArray(rawList)) return [];
  const speakers: VoicevoxSpeaker[] = [];
  for (const item of rawList as RawWebSpeaker[]) {
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    if (!name) continue;
    const styles = parseWebSpeakerStyles(item.styles);
    if (styles.length > 0) {
      speakers.push({
        name,
        speakerUuid:
          typeof item.speaker_uuid === "string" ? item.speaker_uuid : "",
        styles,
      });
    }
  }
  return speakers;
}

/** 指定ループバックポートの VOICEVOX Engine 稼働状態と話者一覧を確認する */
export async function checkVoicevoxEngine(
  port: number,
): Promise<VoicevoxEngineStatus> {
  const validPort = normalizeVoicevoxPort(port);
  if (IS_TAURI) {
    try {
      return await invoke<VoicevoxEngineStatus>("check_voicevox_engine", {
        port: validPort,
      });
    } catch (err) {
      return {
        available: false,
        port: validPort,
        version: null,
        speakers: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  try {
    const baseUrl = `http://127.0.0.1:${validPort}`;
    const versionRes = await fetch(`${baseUrl}/version`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!versionRes.ok) {
      return {
        available: false,
        port: validPort,
        version: null,
        speakers: [],
        error: `VOICEVOX /version が HTTP ${versionRes.status} を返しました`,
      };
    }
    const rawVersionText = (await versionRes.text()).trim();
    let version: string | null = rawVersionText || null;
    try {
      const parsed: unknown = JSON.parse(rawVersionText);
      if (typeof parsed === "string") version = parsed;
    } catch {
      // プレーンテキスト応答はそのまま採用する
    }

    const speakersRes = await fetch(`${baseUrl}/speakers`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!speakersRes.ok) {
      return {
        available: false,
        port: validPort,
        version,
        speakers: [],
        error: `VOICEVOX /speakers が HTTP ${speakersRes.status} を返しました`,
      };
    }
    const speakersJson: unknown = await speakersRes.json();
    return {
      available: true,
      port: validPort,
      version,
      speakers: parseWebSpeakers(speakersJson),
      error: null,
    };
  } catch {
    return {
      available: false,
      port: validPort,
      version: null,
      speakers: [],
      error: null,
    };
  }
}

function normalizeRawWavBytes(
  raw: ArrayBuffer | Uint8Array | number[],
): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  return new Uint8Array(raw);
}

async function fetchVoicevoxAudioQuery(
  port: number,
  styleId: number,
  text: string,
): Promise<Record<string, unknown>> {
  if (IS_TAURI) {
    return invoke<Record<string, unknown>>("fetch_voicevox_audio_query", {
      request: { port, styleId, text },
    });
  }
  const baseUrl = `http://127.0.0.1:${port}`;
  const queryRes = await fetch(
    `${baseUrl}/audio_query?speaker=${styleId}&text=${encodeURIComponent(text)}`,
    { method: "POST", signal: AbortSignal.timeout(45_000) },
  );
  if (!queryRes.ok) {
    throw new Error(
      `VOICEVOX /audio_query が失敗しました (${queryRes.status})`,
    );
  }
  return (await queryRes.json()) as Record<string, unknown>;
}

async function refreshVoicevoxMoraData(
  port: number,
  styleId: number,
  accentPhrases: unknown,
): Promise<unknown> {
  if (IS_TAURI) {
    return invoke<unknown>("refresh_voicevox_mora_data", {
      request: { port, styleId, accentPhrases },
    });
  }
  const baseUrl = `http://127.0.0.1:${port}`;
  const moraRes = await fetch(`${baseUrl}/mora_data?speaker=${styleId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(accentPhrases),
    signal: AbortSignal.timeout(45_000),
  });
  if (!moraRes.ok) {
    throw new Error(`VOICEVOX /mora_data が失敗しました (${moraRes.status})`);
  }
  return moraRes.json();
}

async function synthesizeVoicevoxQueryWav(request: {
  port: number;
  styleId: number;
  audioQuery: Record<string, unknown>;
  speedScale: number;
  pitchScale: number;
  intonationScale: number;
  volumeScale: number;
}): Promise<Uint8Array> {
  if (IS_TAURI) {
    const raw = await invoke<ArrayBuffer | Uint8Array | number[]>(
      "synthesize_voicevox_query_wav",
      { request },
    );
    return normalizeRawWavBytes(raw);
  }
  const patchedQuery: Record<string, unknown> = {
    ...request.audioQuery,
    speedScale: request.speedScale,
    pitchScale: request.pitchScale,
    intonationScale: request.intonationScale,
    volumeScale: request.volumeScale,
    outputSamplingRate: 48_000,
  };
  const baseUrl = `http://127.0.0.1:${request.port}`;
  const synthRes = await fetch(
    `${baseUrl}/synthesis?speaker=${request.styleId}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patchedQuery),
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (!synthRes.ok) {
    throw new Error(`VOICEVOX /synthesis が失敗しました (${synthRes.status})`);
  }
  return new Uint8Array(await synthRes.arrayBuffer());
}

/** VOICEVOX Engine でテキストを音声合成し、48kHz WAV バイト列を返す */
export async function synthesizeVoicevoxWav(
  params: VoicevoxSynthesizeParams,
): Promise<Uint8Array> {
  const port = normalizeVoicevoxPort(params.port);
  const text = params.text.trim();
  if (!text) {
    throw new Error("読み上げるテキストを入力してください");
  }
  const scales = {
    speedScale: clampFinite(params.speedScale, 0.5, 2.0, 1.0),
    pitchScale: clampFinite(params.pitchScale, -0.15, 0.15, 0.0),
    intonationScale: clampFinite(params.intonationScale, 0.0, 2.0, 1.0),
    volumeScale: clampFinite(params.volumeScale, 0.0, 2.0, 1.0),
  };

  if (params.naturalIntonation) {
    const rawQuery = await fetchVoicevoxAudioQuery(port, params.styleId, text);
    const refined = refineVoicevoxAudioQuery(rawQuery, {
      originalText: text,
      stopHints: params.stopHints,
      publicDict: params.publicDict,
    });
    let finalQuery = refined.audioQuery;
    if (refined.modified) {
      try {
        const refreshed = await refreshVoicevoxMoraData(
          port,
          params.styleId,
          finalQuery["accent_phrases"],
        );
        if (Array.isArray(refreshed)) {
          finalQuery = { ...finalQuery, accent_phrases: refreshed };
        }
      } catch {
        finalQuery = rawQuery;
      }
    }
    return synthesizeVoicevoxQueryWav({
      port,
      styleId: params.styleId,
      audioQuery: finalQuery,
      ...scales,
    });
  }

  const request = {
    port,
    styleId: params.styleId,
    text,
    ...scales,
  };

  if (IS_TAURI) {
    const raw = await invoke<ArrayBuffer | Uint8Array | number[]>(
      "synthesize_voicevox_wav",
      { request },
    );
    return normalizeRawWavBytes(raw);
  }

  const audioQuery = await fetchVoicevoxAudioQuery(port, request.styleId, text);
  return synthesizeVoicevoxQueryWav({
    port,
    styleId: request.styleId,
    audioQuery,
    ...scales,
  });
}

/** 話者一覧からドロップダウン用の「話者名 / スタイル名」選択肢を構築する */
export function buildVoicevoxStyleOptions(
  speakers: readonly VoicevoxSpeaker[],
): { value: string; label: string }[] {
  const options: { value: string; label: string }[] = [];
  for (const speaker of speakers) {
    for (const style of speaker.styles) {
      options.push({
        value: String(style.id),
        label: `${speaker.name} (${style.name})`,
      });
    }
  }
  return options;
}

/** スタイル ID から対応する話者・スタイルを検索する */
export function findVoicevoxSpeakerByStyleId(
  speakers: readonly VoicevoxSpeaker[],
  styleId: number | null,
): { speaker: VoicevoxSpeaker; style: VoicevoxStyle } | null {
  if (styleId === null) return null;
  for (const speaker of speakers) {
    const style = speaker.styles.find((item) => item.id === styleId);
    if (style) return { speaker, style };
  }
  return null;
}

/** VOICEVOX 利用規約準拠のアセットクレジット情報を生成する（キャラクター名単位） */
export function createVoicevoxAssetCredit(speakerName: string): AssetCredit {
  const trimmed = speakerName.trim();
  return {
    engine: "voicevox",
    speakerName: trimmed,
    label: `VOICEVOX:${trimmed}`,
  };
}

/** 手動入力されたクレジット表記文字列を `AssetCredit` へ正規化する（空文字は undefined） */
export function parseManualAssetCredit(
  rawLabel: string,
): AssetCredit | undefined {
  const trimmed = rawLabel.trim();
  if (!trimmed) return undefined;
  const voicevoxMatch = /^VOICEVOX\s*[:：]\s*(.+)$/i.exec(trimmed);
  if (voicevoxMatch) {
    const speakerName = voicevoxMatch[1]!.trim();
    if (speakerName) {
      return createVoicevoxAssetCredit(speakerName);
    }
  }
  return {
    engine: "custom",
    label: trimmed,
  };
}

/** 手動追加クレジットを保持しつつ、登録済みアセット由来のクレジットを `preset.meta.credits` へ重複なく同期する */
export function syncPresetVoiceCredits(preset: RoutePreset): void {
  const manualCredits: PresetCredit[] = (preset.meta.credits ?? []).filter(
    (entry) => entry.role !== AUTO_VOICE_CREDIT_ROLE,
  );
  const seenLabels = new Set(manualCredits.map((entry) => entry.label.trim()));
  const autoCredits: PresetCredit[] = [];

  for (const asset of [
    ...Object.values(preset.audios ?? {}),
    ...Object.values(preset.images ?? {}),
  ]) {
    const label = asset?.credit?.label?.trim();
    if (!label || seenLabels.has(label)) continue;
    seenLabels.add(label);
    autoCredits.push({
      label,
      role: AUTO_VOICE_CREDIT_ROLE,
    });
  }

  const merged = [...manualCredits, ...autoCredits];
  if (merged.length > 0) {
    preset.meta.credits = merged;
  } else {
    delete preset.meta.credits;
  }
}
