/** LcdSyncService.clearBroadcastAudio の直列キュー保証および StreamService.clearAudio 委譲テスト */
import { describe, expect, test } from "bun:test";

describe("LcdSyncService / StreamService 音声クリア直列化", () => {
  test("Tauri 環境下で dispatchBroadcastAudio と clearBroadcastAudio / StreamService.clearAudio が単一キューで直列実行され、前段エラーでも後続を止めない", () => {
    const script = `
      const events = [];
      let releaseFirst;
      const firstGate = new Promise((resolve) => { releaseFirst = resolve; });

      globalThis.window = {
        __TAURI_INTERNALS__: {
          invoke: async (cmd, args) => {
            events.push("start:" + cmd + (args?.payload?.audioNonce !== undefined ? "#" + args.payload.audioNonce : ""));
            if (cmd === "dispatch_broadcast_audio" && args?.payload?.audioNonce === 1) {
              await firstGate;
              events.push("end:" + cmd + "#1");
              return;
            }
            if (cmd === "clear_broadcast_audio" && events.filter((e) => e === "start:clear_broadcast_audio").length === 1) {
              events.push("fail:" + cmd);
              throw new Error("simulated ipc failure");
            }
            events.push("end:" + cmd + (args?.payload?.audioNonce !== undefined ? "#" + args.payload.audioNonce : ""));
          },
        },
      };

      const { LcdSyncService, lcdChannel } = await import("./src/core/lcdSync.ts");
      const { StreamService } = await import("./src/core/stream.ts");

      const origError = console.error;
      console.error = () => {};
      try {
        const p1 = LcdSyncService.dispatchBroadcastAudio({ playingAudioFiles: ["a.opus"], audioNonce: 1 });
        const p2 = LcdSyncService.clearBroadcastAudio();
        const p3 = StreamService.clearAudio();
        const p4 = LcdSyncService.dispatchBroadcastAudio({ playingAudioFiles: ["b.opus"], audioNonce: 2 });

        await Promise.resolve();
        await Promise.resolve();
        const beforeRelease = [...events];
        releaseFirst();
        await Promise.all([p1, p2, p3, p4]);
        console.log(JSON.stringify({ beforeRelease, events }));
      } finally {
        console.error = origError;
        lcdChannel?.close();
      }
    `;

    const proc = Bun.spawnSync(["bun", "-e", script], {
      cwd: `${import.meta.dir}/..`,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(proc.exitCode).toBe(0);

    const parsed = JSON.parse(proc.stdout.toString().trim()) as {
      beforeRelease: string[];
      events: string[];
    };
    // 先行タスク完了前は clear_broadcast_audio が追い越して開始されない
    expect(parsed.beforeRelease).toEqual(["start:dispatch_broadcast_audio#1"]);
    // 1回目の clear が失敗してもキューは詰まらず StreamService.clearAudio() と後続 dispatch が順に完遂する
    expect(parsed.events).toEqual([
      "start:dispatch_broadcast_audio#1",
      "end:dispatch_broadcast_audio#1",
      "start:clear_broadcast_audio",
      "fail:clear_broadcast_audio",
      "start:clear_broadcast_audio",
      "end:clear_broadcast_audio",
      "start:dispatch_broadcast_audio#2",
      "end:dispatch_broadcast_audio#2",
    ]);
  });
});
