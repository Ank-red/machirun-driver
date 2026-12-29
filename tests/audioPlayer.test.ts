/** AudioPlayerService の順次再生・キャンセル・フォールバック単体テスト */
import { afterEach, describe, expect, test } from "bun:test";
import {
  AudioPlayerService,
  DEFAULT_INTER_AUDIO_GAP_MS,
} from "../src/core/audioPlayer.ts";

/** モック AudioBufferSourceNode */
class MockBufferSourceNode {
  buffer: AudioBuffer | null = null;
  onended: (() => void) | null = null;
  stopped = false;
  disconnected = false;
  connectedTo: unknown = null;
  private readonly onStart: (node: MockBufferSourceNode) => void;

  constructor(onStart: (node: MockBufferSourceNode) => void) {
    this.onStart = onStart;
  }

  connect(dest: unknown): void {
    this.connectedTo = dest;
  }

  disconnect(): void {
    this.disconnected = true;
  }

  start(): void {
    this.onStart(this);
  }

  stop(): void {
    this.stopped = true;
  }

  triggerEnded(): void {
    this.onended?.();
  }
}

/** モック AudioContext */
class MockAudioContext {
  state: AudioContextState = "suspended";
  destination = {};
  gainNode = {
    gain: { value: 1 },
    connect: () => {},
  };
  startedNodes: MockBufferSourceNode[] = [];
  resumeCount = 0;
  closeCount = 0;

  createGain(): GainNode {
    return this.gainNode as unknown as GainNode;
  }

  createBufferSource(): AudioBufferSourceNode {
    return new MockBufferSourceNode((node) => {
      this.startedNodes.push(node);
    }) as unknown as AudioBufferSourceNode;
  }

  async resume(): Promise<void> {
    this.resumeCount += 1;
    this.state = "running";
  }

  async close(): Promise<void> {
    this.closeCount += 1;
    this.state = "closed";
  }

  async decodeAudioData(buf: ArrayBuffer): Promise<AudioBuffer> {
    const view = new Uint8Array(buf);
    const label = new TextDecoder().decode(view);
    if (label === "CORRUPT") {
      throw new Error("decode failed");
    }
    return { duration: 1, __label: label } as unknown as AudioBuffer;
  }
}

/** モック HTMLAudioElement（フォールバック経路検証用） */
class MockHtmlAudioElement {
  static instances: MockHtmlAudioElement[] = [];
  src = "";
  muted = false;
  currentTime = 0;
  paused = true;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  playedSrcs: string[] = [];

  constructor() {
    MockHtmlAudioElement.instances.push(this);
  }

  play(): Promise<void> {
    this.paused = false;
    this.playedSrcs.push(this.src);
    return Promise.resolve();
  }

  pause(): void {
    this.paused = true;
  }

  triggerEnded(): void {
    this.onended?.();
  }

  triggerError(): void {
    this.onerror?.();
  }
}

const origAudioContext = (globalThis as { AudioContext?: unknown })
  .AudioContext;
const origAudio = (globalThis as { Audio?: unknown }).Audio;
const origFetch = globalThis.fetch;

afterEach(() => {
  (globalThis as { AudioContext?: unknown }).AudioContext = origAudioContext;
  (globalThis as { Audio?: unknown }).Audio = origAudio;
  globalThis.fetch = origFetch;
  MockHtmlAudioElement.instances = [];
});

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("AudioPlayerService", () => {
  test("既定の曲間インターバル定数が 500ms（0.5秒）である", () => {
    expect(DEFAULT_INTER_AUDIO_GAP_MS).toBe(500);
  });

  test("Web Audio API 経路でチャイムと停留所案内の間に間隔を空けて順番に最後まで再生し、ミュートも即時反映される", async () => {
    let createdCtx: MockAudioContext | null = null;
    const capture = (ctx: MockAudioContext): void => {
      createdCtx = ctx;
    };
    (globalThis as { AudioContext?: unknown }).AudioContext = class extends (
      MockAudioContext
    ) {
      constructor() {
        super();
        capture(this);
      }
    };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      const bytes = new TextEncoder().encode(url);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => bytes.buffer,
      } as Response;
    }) as typeof fetch;

    const player = new AudioPlayerService(25);
    player.playUrls(["blob:chime", "blob:announce", "blob:extra"]);
    await flushMicrotasks();

    expect(createdCtx).not.toBeNull();
    const ctx = createdCtx!;
    expect(ctx.resumeCount).toBeGreaterThanOrEqual(1);
    expect(ctx.startedNodes.length).toBe(1);
    expect(
      (ctx.startedNodes[0]!.buffer as unknown as { __label: string }).__label,
    ).toBe("blob:chime");

    // 再生途中のミュート切替が GainNode へ即時反映される
    player.setMuted(true);
    expect(ctx.gainNode.gain.value).toBe(0);
    player.setMuted(false);
    expect(ctx.gainNode.gain.value).toBe(1);

    // 1本目終了直後はまだ曲間待機中で2本目が開始されない
    ctx.startedNodes[0]!.triggerEnded();
    await flushMicrotasks();
    expect(ctx.startedNodes.length).toBe(1);

    // 曲間経過後に2本目（停留所案内）が開始される
    await waitMs(45);
    expect(ctx.startedNodes.length).toBe(2);
    expect(
      (ctx.startedNodes[1]!.buffer as unknown as { __label: string }).__label,
    ).toBe("blob:announce");

    // 2本目終了 → 曲間待機後に3本目が開始される
    ctx.startedNodes[1]!.triggerEnded();
    await flushMicrotasks();
    expect(ctx.startedNodes.length).toBe(2);
    await waitMs(45);
    expect(ctx.startedNodes.length).toBe(3);
    expect(
      (ctx.startedNodes[2]!.buffer as unknown as { __label: string }).__label,
    ).toBe("blob:extra");

    // 3本目終了で完了
    ctx.startedNodes[2]!.triggerEnded();
    await flushMicrotasks();
    expect(ctx.startedNodes.length).toBe(3);
  });

  test("曲間待機中に stop() を呼ぶと待機タイマーが即キャンセルされ2本目が再生されない", async () => {
    let createdCtx: MockAudioContext | null = null;
    const capture = (ctx: MockAudioContext): void => {
      createdCtx = ctx;
    };
    (globalThis as { AudioContext?: unknown }).AudioContext = class extends (
      MockAudioContext
    ) {
      constructor() {
        super();
        capture(this);
      }
    };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      const bytes = new TextEncoder().encode(url);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => bytes.buffer,
      } as Response;
    }) as typeof fetch;

    const player = new AudioPlayerService(40);
    player.playUrls(["blob:chime", "blob:announce"]);
    await flushMicrotasks();
    expect(createdCtx!.startedNodes.length).toBe(1);

    // 1本目終了で曲間待機に入った直後に stop() する
    createdCtx!.startedNodes[0]!.triggerEnded();
    await flushMicrotasks();
    player.stop();

    // 曲間時間より長く待っても2本目が再生されないこと
    await waitMs(70);
    expect(createdCtx!.startedNodes.length).toBe(1);
  });

  test("Web Audio API 経路で1本目のデコードに失敗してもチェーンを止めず2本目を再生する", async () => {
    let createdCtx: MockAudioContext | null = null;
    const capture = (ctx: MockAudioContext): void => {
      createdCtx = ctx;
    };
    (globalThis as { AudioContext?: unknown }).AudioContext = class extends (
      MockAudioContext
    ) {
      constructor() {
        super();
        capture(this);
      }
    };
    const origError = console.error;
    console.error = () => {};
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        const payload = url === "blob:broken" ? "CORRUPT" : url;
        const bytes = new TextEncoder().encode(payload);
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => bytes.buffer,
        } as Response;
      }) as typeof fetch;

      const player = new AudioPlayerService(25);
      player.playUrls(["blob:broken", "blob:announce"]);
      await flushMicrotasks();

      expect(createdCtx!.startedNodes.length).toBe(1);
      expect(
        (createdCtx!.startedNodes[0]!.buffer as unknown as { __label: string })
          .__label,
      ).toBe("blob:announce");
    } finally {
      console.error = origError;
    }
  });

  test("Web Audio API 経路で stop() や新規 playUrls() を呼ぶと前のシーケンスが即停止し混線しない", async () => {
    let createdCtx: MockAudioContext | null = null;
    const capture = (ctx: MockAudioContext): void => {
      createdCtx = ctx;
    };
    (globalThis as { AudioContext?: unknown }).AudioContext = class extends (
      MockAudioContext
    ) {
      constructor() {
        super();
        capture(this);
      }
    };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      const bytes = new TextEncoder().encode(url);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => bytes.buffer,
      } as Response;
    }) as typeof fetch;

    const player = new AudioPlayerService(25);
    player.playUrls(["blob:chime", "blob:old_announce"]);
    await flushMicrotasks();

    const firstNode = createdCtx!.startedNodes[0]!;
    player.stop();
    expect(firstNode.stopped).toBe(true);
    expect(firstNode.disconnected).toBe(true);

    // 停止後に古いノードの終了通知が来ても2本目は始まらない
    firstNode.triggerEnded();
    await waitMs(45);
    expect(createdCtx!.startedNodes.length).toBe(1);

    // 新しいシーケンスへ即座に切り替えられる
    player.playUrls(["blob:new_announce"]);
    await flushMicrotasks();
    expect(createdCtx!.startedNodes.length).toBe(2);
    expect(
      (createdCtx!.startedNodes[1]!.buffer as unknown as { __label: string })
        .__label,
    ).toBe("blob:new_announce");
  });

  test("AudioContext 非対応環境では単一 HTMLAudioElement を再利用し、曲間待機とエラー時スキップを行う", async () => {
    (globalThis as { AudioContext?: unknown }).AudioContext = undefined;
    (globalThis as { Audio?: unknown }).Audio = MockHtmlAudioElement;

    const origError = console.error;
    console.error = () => {};
    try {
      const player = new AudioPlayerService(25);
      player.playUrls(["blob:chime", "blob:bad", "blob:announce"]);
      await flushMicrotasks();

      expect(MockHtmlAudioElement.instances.length).toBe(1);
      const elem = MockHtmlAudioElement.instances[0]!;
      expect(elem.playedSrcs).toEqual(["blob:chime"]);

      // 1本目終了直後は曲間待機中
      elem.triggerEnded();
      await flushMicrotasks();
      expect(elem.playedSrcs).toEqual(["blob:chime"]);

      await waitMs(45);
      expect(elem.playedSrcs).toEqual(["blob:chime", "blob:bad"]);

      // 2本目でロードエラーが起きても待機なしで3本目へ継続する
      elem.triggerError();
      await flushMicrotasks();
      expect(elem.playedSrcs).toEqual([
        "blob:chime",
        "blob:bad",
        "blob:announce",
      ]);
      // 同一インスタンスが再利用されていること
      expect(MockHtmlAudioElement.instances.length).toBe(1);
    } finally {
      console.error = origError;
    }
  });

  test("dispose() が再生停止・キャッシュ解放・AudioContext クローズを行い、再再生時には新 AudioContext を生成する", async () => {
    const createdContexts: MockAudioContext[] = [];
    (globalThis as { AudioContext?: unknown }).AudioContext = class extends (
      MockAudioContext
    ) {
      constructor() {
        super();
        createdContexts.push(this);
      }
    };
    let fetchCount = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCount += 1;
      const bytes = new TextEncoder().encode(String(input));
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => bytes.buffer,
      } as Response;
    }) as typeof fetch;

    const player = new AudioPlayerService(25);
    player.playUrls(["blob:chime"]);
    await flushMicrotasks();

    expect(createdContexts).toHaveLength(1);
    expect(fetchCount).toBe(1);
    const firstCtx = createdContexts[0]!;
    const firstNode = firstCtx.startedNodes[0]!;

    player.dispose();
    expect(firstNode.stopped).toBe(true);
    expect(firstNode.disconnected).toBe(true);
    expect(firstCtx.closeCount).toBe(1);

    // dispose 後はキャッシュと AudioContext が解放済みのため再生成・再フェッチされる
    player.playUrls(["blob:chime"]);
    await flushMicrotasks();
    expect(createdContexts).toHaveLength(2);
    expect(fetchCount).toBe(2);
    player.dispose();
    expect(createdContexts[1]!.closeCount).toBe(1);
  });
});
