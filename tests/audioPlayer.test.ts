import { afterEach, describe, expect, test } from "bun:test";
import { AudioPlayerService } from "../src/core/audioPlayer";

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

describe("AudioPlayerService", () => {
  test("Web Audio API 経路でチャイムと停留所案内の複数音声を順番に最後まで再生し、ミュートも即時反映される", async () => {
    let createdCtx: MockAudioContext | null = null;
    (globalThis as { AudioContext?: unknown }).AudioContext = class extends (
      MockAudioContext
    ) {
      constructor() {
        super();
        createdCtx = this;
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

    const player = new AudioPlayerService();
    player.playUrls(["blob:chime", "blob:announce", "blob:extra"]);
    await flushMicrotasks();

    expect(createdCtx).not.toBeNull();
    const ctx = createdCtx!;
    expect(ctx.resumeCount).toBeGreaterThanOrEqual(1);
    expect(ctx.startedNodes.length).toBe(1);
    expect(
      (ctx.startedNodes[0].buffer as unknown as { __label: string }).__label,
    ).toBe("blob:chime");

    // 再生途中のミュート切替が GainNode へ即時反映される
    player.setMuted(true);
    expect(ctx.gainNode.gain.value).toBe(0);
    player.setMuted(false);
    expect(ctx.gainNode.gain.value).toBe(1);

    // 1本目終了 → 2本目（停留所案内）が確実に開始される
    ctx.startedNodes[0].triggerEnded();
    await flushMicrotasks();
    expect(ctx.startedNodes.length).toBe(2);
    expect(
      (ctx.startedNodes[1].buffer as unknown as { __label: string }).__label,
    ).toBe("blob:announce");

    // 2本目終了 → 3本目が開始される
    ctx.startedNodes[1].triggerEnded();
    await flushMicrotasks();
    expect(ctx.startedNodes.length).toBe(3);
    expect(
      (ctx.startedNodes[2].buffer as unknown as { __label: string }).__label,
    ).toBe("blob:extra");

    // 3本目終了で完了
    ctx.startedNodes[2].triggerEnded();
    await flushMicrotasks();
    expect(ctx.startedNodes.length).toBe(3);
  });

  test("Web Audio API 経路で1本目のデコードに失敗してもチェーンを止めず2本目を再生する", async () => {
    let createdCtx: MockAudioContext | null = null;
    (globalThis as { AudioContext?: unknown }).AudioContext = class extends (
      MockAudioContext
    ) {
      constructor() {
        super();
        createdCtx = this;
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

      const player = new AudioPlayerService();
      player.playUrls(["blob:broken", "blob:announce"]);
      await flushMicrotasks();

      expect(createdCtx!.startedNodes.length).toBe(1);
      expect(
        (createdCtx!.startedNodes[0].buffer as unknown as { __label: string })
          .__label,
      ).toBe("blob:announce");
    } finally {
      console.error = origError;
    }
  });

  test("Web Audio API 経路で stop() や新規 playUrls() を呼ぶと前のシーケンスが即停止し混線しない", async () => {
    let createdCtx: MockAudioContext | null = null;
    (globalThis as { AudioContext?: unknown }).AudioContext = class extends (
      MockAudioContext
    ) {
      constructor() {
        super();
        createdCtx = this;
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

    const player = new AudioPlayerService();
    player.playUrls(["blob:chime", "blob:old_announce"]);
    await flushMicrotasks();

    const firstNode = createdCtx!.startedNodes[0];
    player.stop();
    expect(firstNode.stopped).toBe(true);
    expect(firstNode.disconnected).toBe(true);

    // 停止後に古いノードの終了通知が来ても2本目は始まらない
    firstNode.triggerEnded();
    await flushMicrotasks();
    expect(createdCtx!.startedNodes.length).toBe(1);

    // 新しいシーケンスへ即座に切り替えられる
    player.playUrls(["blob:new_announce"]);
    await flushMicrotasks();
    expect(createdCtx!.startedNodes.length).toBe(2);
    expect(
      (createdCtx!.startedNodes[1].buffer as unknown as { __label: string })
        .__label,
    ).toBe("blob:new_announce");
  });

  test("AudioContext 非対応環境では単一 HTMLAudioElement を再利用し、エラー時も次トラックへ進む", async () => {
    (globalThis as { AudioContext?: unknown }).AudioContext = undefined;
    (globalThis as { Audio?: unknown }).Audio = MockHtmlAudioElement;

    const origError = console.error;
    console.error = () => {};
    try {
      const player = new AudioPlayerService();
      player.playUrls(["blob:chime", "blob:bad", "blob:announce"]);
      await flushMicrotasks();

      expect(MockHtmlAudioElement.instances.length).toBe(1);
      const elem = MockHtmlAudioElement.instances[0];
      expect(elem.playedSrcs).toEqual(["blob:chime"]);

      elem.triggerEnded();
      await flushMicrotasks();
      expect(elem.playedSrcs).toEqual(["blob:chime", "blob:bad"]);

      // 2本目でロードエラーが起きても3本目へ継続する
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
});
