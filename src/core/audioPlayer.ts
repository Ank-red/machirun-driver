/** Web Audio API / HTMLAudioElement による順次音声再生プレイヤー */
import { PresetService } from "./preset.ts";
import type { DirectionId, RoutePreset } from "./types.ts";

/** デコード済み AudioBuffer キャッシュの上限件数 */
const MAX_DECODED_BUFFER_CACHE = 64;

/** 複数の放送音声を連続再生する際に曲間へ挿入する既定の無音間隔（ミリ秒） */
export const DEFAULT_INTER_AUDIO_GAP_MS = 500;

/**
 * 車載器およびエディタで共通利用する音声シーケンス再生管理クラス
 *
 * Web Audio API（共有 AudioContext + GainNode）を優先使用することで、
 * WebView2 / Chromium 上でチャイム＋停留所案内などの複数音声を連続再生する際の
 * Autoplay 制限や `<audio>` 要素の終了イベント取りこぼしを回避する。
 * `AudioContext` 非対応環境では単一 `HTMLAudioElement` の再利用へフォールバックする。
 */
export class AudioPlayerService {
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private readonly bufferCache = new Map<string, Promise<AudioBuffer | null>>();

  private fallbackAudio: HTMLAudioElement | null = null;
  private muted: boolean = false;
  private playGeneration: number = 0;
  private readonly interAudioGapMs: number;
  private gapTimerId: ReturnType<typeof setTimeout> | null = null;
  private gapTimerResolve: (() => void) | null = null;

  constructor(interAudioGapMs: number = DEFAULT_INTER_AUDIO_GAP_MS) {
    this.interAudioGapMs = Math.max(0, interAudioGapMs);
  }

  /**
   * 進行中の曲間待機タイマーをキャンセルし、待機 Promise を解放する
   */
  private clearGapTimer(): void {
    if (this.gapTimerId !== null) {
      clearTimeout(this.gapTimerId);
      this.gapTimerId = null;
    }
    if (this.gapTimerResolve) {
      const resolve = this.gapTimerResolve;
      this.gapTimerResolve = null;
      resolve();
    }
  }

  /**
   * 連続再生の曲間として指定ミリ秒だけ待機する（途中で stop された場合は即時終了）
   */
  private waitInterAudioGap(generation: number): Promise<void> {
    if (this.interAudioGapMs <= 0 || generation !== this.playGeneration) {
      return Promise.resolve();
    }
    this.clearGapTimer();
    return new Promise<void>((resolve) => {
      if (generation !== this.playGeneration) {
        resolve();
        return;
      }
      this.gapTimerResolve = resolve;
      this.gapTimerId = setTimeout(() => {
        this.gapTimerId = null;
        this.gapTimerResolve = null;
        resolve();
      }, this.interAudioGapMs);
    });
  }

  /**
   * 共有 AudioContext とミュート制御用 GainNode を遅延初期化する
   */
  private ensureAudioContext(): {
    ctx: AudioContext;
    gain: GainNode;
  } | null {
    if (this.audioCtx && this.gainNode) {
      return { ctx: this.audioCtx, gain: this.gainNode };
    }
    const AudioCtxCtor = (globalThis as { AudioContext?: typeof AudioContext })
      .AudioContext;
    if (typeof AudioCtxCtor !== "function") {
      return null;
    }
    try {
      const ctx = new AudioCtxCtor();
      const gain = ctx.createGain();
      gain.gain.value = this.muted ? 0 : 1;
      gain.connect(ctx.destination);
      this.audioCtx = ctx;
      this.gainNode = gain;
      return { ctx, gain };
    } catch (err) {
      console.error("AudioContext Init Error:", err);
      return null;
    }
  }

  /**
   * 指定 URL の音声をデコードしてキャッシュ付きで返す（失敗時は null）
   */
  private decodeAudioUrl(
    ctx: AudioContext,
    url: string,
  ): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(url);
    if (cached) {
      return cached;
    }

    const promise = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const arrayBuf = await res.arrayBuffer();
        return await ctx.decodeAudioData(arrayBuf);
      } catch (err) {
        console.error("Audio Decode Error:", err);
        this.bufferCache.delete(url);
        return null;
      }
    })();

    if (this.bufferCache.size >= MAX_DECODED_BUFFER_CACHE) {
      const oldestKey = this.bufferCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.bufferCache.delete(oldestKey);
      }
    }
    this.bufferCache.set(url, promise);
    return promise;
  }

  /**
   * Web Audio API を用いて複数 URL を曲間 0.5 秒空けて順番に再生する
   */
  private async playSequenceWithWebAudio(
    ctx: AudioContext,
    gain: GainNode,
    urls: string[],
    generation: number,
  ): Promise<void> {
    // 後続トラック（チャイム直後の停留所案内等）も先行デコードして準備する
    const bufferPromises = urls.map((url) => this.decodeAudioUrl(ctx, url));

    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch (err) {
        console.error("AudioContext Resume Error:", err);
      }
    }

    let hasPlayedAny = false;
    for (const bufferPromise of bufferPromises) {
      if (generation !== this.playGeneration) return;
      const buffer = await bufferPromise;
      if (generation !== this.playGeneration) return;
      if (!buffer) continue;

      if (hasPlayedAny) {
        await this.waitInterAudioGap(generation);
        if (generation !== this.playGeneration) return;
      }

      await new Promise<void>((resolve) => {
        if (generation !== this.playGeneration) {
          resolve();
          return;
        }
        try {
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(gain);
          this.activeSource = source;
          let settled = false;
          const finish = (): void => {
            if (settled) return;
            settled = true;
            if (this.activeSource === source) {
              this.activeSource = null;
            }
            try {
              source.disconnect();
            } catch {
              // 既に切断済み
            }
            resolve();
          };
          source.onended = finish;
          source.start(0);
        } catch (err) {
          console.error("Audio Play Error:", err);
          resolve();
        }
      });

      hasPlayedAny = true;
    }
  }

  /**
   * `AudioContext` 非対応環境向けフォールバック（単一 HTMLAudioElement 再利用）
   */
  private playSequenceWithHtmlAudio(urls: string[], generation: number): void {
    const AudioCtor = (globalThis as { Audio?: typeof Audio }).Audio;
    if (typeof AudioCtor !== "function") return;

    if (!this.fallbackAudio) {
      this.fallbackAudio = new AudioCtor();
    }
    const audio = this.fallbackAudio;
    audio.muted = this.muted;

    let idx = 0;
    const playNext = (): void => {
      if (generation !== this.playGeneration) return;
      if (idx >= urls.length) {
        audio.onended = null;
        audio.onerror = null;
        return;
      }
      const nextUrl = urls[idx++];
      audio.src = nextUrl;
      audio.muted = this.muted;
      audio.onended = () => {
        if (generation !== this.playGeneration) return;
        if (idx < urls.length && this.interAudioGapMs > 0) {
          this.clearGapTimer();
          this.gapTimerId = setTimeout(() => {
            this.gapTimerId = null;
            playNext();
          }, this.interAudioGapMs);
        } else {
          playNext();
        }
      };
      audio.onerror = () => {
        console.error("Audio Load Error:", nextUrl);
        playNext();
      };
      audio.play().catch((err) => {
        console.error("Audio Play Error:", err);
        playNext();
      });
    };

    playNext();
  }

  /**
   * 現在進行中の音声再生を即座に停止・破棄する
   */
  stop(): void {
    this.playGeneration += 1;
    this.clearGapTimer();

    if (this.activeSource) {
      const src = this.activeSource;
      this.activeSource = null;
      src.onended = null;
      try {
        src.stop();
      } catch {
        // 既に停止済み
      }
      try {
        src.disconnect();
      } catch {
        // 既に切断済み
      }
    }

    if (this.fallbackAudio) {
      this.fallbackAudio.onended = null;
      this.fallbackAudio.onerror = null;
      this.fallbackAudio.pause();
      try {
        this.fallbackAudio.currentTime = 0;
      } catch {
        // 未ロード時は無視
      }
    }
  }

  /**
   * 進行中の音声再生を停止し、デコードキャッシュと共有 AudioContext を解放する
   */
  dispose(): void {
    this.stop();
    this.bufferCache.clear();
    const ctx = this.audioCtx;
    this.audioCtx = null;
    this.gainNode = null;
    if (ctx) {
      void ctx.close().catch(() => {});
    }
    if (this.fallbackAudio) {
      this.fallbackAudio.src = "";
      this.fallbackAudio = null;
    }
  }

  /**
   * ミュート状態を更新し、再生中の音声があれば即座に反映する
   * @param isMuted ミュートにする場合はtrue
   */
  setMuted(isMuted: boolean): void {
    this.muted = isMuted;
    if (this.gainNode) {
      this.gainNode.gain.value = isMuted ? 0 : 1;
    }
    if (this.fallbackAudio) {
      this.fallbackAudio.muted = isMuted;
    }
  }

  /**
   * 複数の音声URLを曲間 0.5 秒空けて順番に連続再生する
   * @param urls 再生するObject URLの配列
   */
  playUrls(urls: string[]): void {
    this.stop();
    if (urls.length === 0) return;

    const generation = this.playGeneration;
    const queue = [...urls];

    if (typeof fetch === "function") {
      const webAudio = this.ensureAudioContext();
      if (webAudio) {
        // ユーザージェスチャー同期スタック内で resume を開始しておく
        if (webAudio.ctx.state === "suspended") {
          void webAudio.ctx.resume().catch(() => {});
        }
        void this.playSequenceWithWebAudio(
          webAudio.ctx,
          webAudio.gain,
          queue,
          generation,
        );
        return;
      }
    }

    this.playSequenceWithHtmlAudio(queue, generation);
  }

  /**
   * ステップや割り込みの音声スロット配列（および直接指定ID）を解決して連続再生する
   * @param preset 対象のプリセット
   * @param audioUrls 音声ハッシュIDからObject URLへのマップ
   * @param stopIndex 現在の停留所インデックス
   * @param playAudioSlots チェックされた音声スロットキーの配列
   * @param directAudioId 直接指定の音声IDまたは "group:番号"
   * @param direction 現在の運行方向（方向別音声グループのフィルタに使用）
   * @param prependAudioId 先頭へ前置する共通チャイム音声IDまたは "group:番号"
   * @returns 解決された音声ファイル名配列（配信・マイク割り込みの同期トリガー用）
   */
  playStepAudios(
    preset: RoutePreset,
    audioUrls: Record<string, string>,
    stopIndex: number,
    playAudioSlots?: string[],
    directAudioId?: string,
    direction?: DirectionId,
    prependAudioId?: string,
  ): string[] {
    this.stop();
    const { urls, fileNames } = PresetService.resolveStepAudios(
      preset,
      audioUrls,
      stopIndex,
      playAudioSlots,
      directAudioId,
      direction,
      prependAudioId,
    );
    this.playUrls(urls);
    return fileNames;
  }
}
