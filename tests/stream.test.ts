/** StreamService の配信設定永続化・音量正規化および Rust IPC 連携の単体テスト */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  DEFAULT_STREAM_AUDIO_VOLUME,
  MAX_STREAM_AUDIO_VOLUME,
  StreamService,
} from "../src/core/stream.ts";

class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

describe("StreamService 配信音量の正規化・永続化・IPC 連携", () => {
  const originalLocalStorage = globalThis.localStorage;
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  test("normalizeAudioVolume が範囲外および非有限値を安全に正規化する", () => {
    expect(StreamService.normalizeAudioVolume(undefined)).toBe(
      DEFAULT_STREAM_AUDIO_VOLUME,
    );
    expect(StreamService.normalizeAudioVolume(Number.NaN)).toBe(
      DEFAULT_STREAM_AUDIO_VOLUME,
    );
    expect(StreamService.normalizeAudioVolume(Number.POSITIVE_INFINITY)).toBe(
      DEFAULT_STREAM_AUDIO_VOLUME,
    );
    expect(StreamService.normalizeAudioVolume(-1.2)).toBe(0);
    expect(StreamService.normalizeAudioVolume(0)).toBe(0);
    expect(StreamService.normalizeAudioVolume(1.65)).toBe(1.65);
    expect(StreamService.normalizeAudioVolume(9.5)).toBe(
      MAX_STREAM_AUDIO_VOLUME,
    );
  });

  test("audioVolume 未設定の既存保存データでも既定値 1.0 で後方互換ロードされ、保存時の範囲外値はクランプされる", () => {
    storage.setItem(
      "machirun_stream_settings",
      JSON.stringify({
        rtmpBaseUrl: "rtmp://example.com/live",
        watchBaseUrl: "rtspt://example.com/live",
        streamKey: "legacy_key",
      }),
    );

    const legacy = StreamService.loadSettings();
    expect(legacy).toEqual({
      rtmpBaseUrl: "rtmp://example.com/live",
      watchBaseUrl: "rtspt://example.com/live",
      streamKey: "legacy_key",
      audioVolume: DEFAULT_STREAM_AUDIO_VOLUME,
    });

    StreamService.saveSettings({
      ...legacy,
      audioVolume: 4.2,
    });
    expect(StreamService.loadSettings().audioVolume).toBe(
      MAX_STREAM_AUDIO_VOLUME,
    );

    StreamService.saveSettings({
      ...legacy,
      audioVolume: 1.85,
    });
    expect(StreamService.loadSettings().audioVolume).toBe(1.85);
  });

  test("非 Tauri 環境でも setVolume は例外を投げず安全に完了する", async () => {
    await expect(StreamService.setVolume(2.0)).resolves.toBeUndefined();
  });

  test("Tauri 環境下では start と setVolume が正規化済み audioVolume を Rust コマンドへ送出する", () => {
    const script = `
      const calls = [];
      globalThis.window = {
        __TAURI_INTERNALS__: {
          invoke: async (cmd, args) => {
            calls.push({ cmd, args });
            if (cmd === "start_rtmp_stream") {
              return { isStreaming: true, rtmpUrl: "rtmp://topaz.chat/live/***", lastError: "", ffmpegAvailable: true };
            }
            return undefined;
          },
        },
      };

      const { StreamService } = await import("./src/core/stream.ts");
      await StreamService.start({
        rtmpBaseUrl: "rtmp://topaz.chat/live/",
        watchBaseUrl: "rtspt://topaz.chat/live",
        streamKey: "demo_key",
        audioVolume: 2.4,
      });
      await StreamService.setVolume(5.0);
      await StreamService.setVolume(-0.2);
      console.log(JSON.stringify(calls));
    `;

    const proc = Bun.spawnSync(["bun", "-e", script], {
      cwd: `${import.meta.dir}/..`,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(proc.exitCode).toBe(0);

    const calls = JSON.parse(proc.stdout.toString().trim()) as {
      cmd: string;
      args: Record<string, unknown>;
    }[];
    expect(calls).toEqual([
      {
        cmd: "start_rtmp_stream",
        args: {
          rtmpUrl: "rtmp://topaz.chat/live/demo_key",
          audioVolume: 2.4,
        },
      },
      {
        cmd: "set_stream_volume",
        args: { audioVolume: MAX_STREAM_AUDIO_VOLUME },
      },
      {
        cmd: "set_stream_volume",
        args: { audioVolume: 0 },
      },
    ]);
  });
});
