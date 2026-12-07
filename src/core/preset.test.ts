import { describe, expect, test } from "bun:test";
import { PresetService } from "./preset";
import type { ActionStep } from "./types";

describe("PresetService 停留所スキップ算出ロジック", () => {
  const stops = ["町林駅", "市役所前", "中央公園", "港ターミナル"];

  test("標準3段階フェーズで各停留所の先頭アクションインデックスを正確に算出できる", () => {
    const preset = PresetService.createDefault();
    const actions = PresetService.buildEffectiveActions(preset, stops);

    // 始発(#0): 到着(0), 発車(1)
    // 途中(#1): 案内(2), 到着(3), 発車(4)
    // 途中(#2): 案内(5), 到着(6), 発車(7)
    // 終点(#3): 案内(8), 到着(9)
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 0)).toBe(
      0,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 1)).toBe(
      2,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 2)).toBe(
      5,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 3)).toBe(
      8,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 4)).toBe(
      -1,
    );
  });

  test("insertAfterStopIdx の例外差し込みステップが含まれても指定停留所の先頭を正確に算出できる", () => {
    const preset = PresetService.createDefault();
    preset.actions = [
      {
        stepNo: 1,
        label: "始発前 業務放送",
        insertAfterStopIdx: -1,
        playAudioSlots: [],
      },
      {
        stepNo: 2,
        label: "始発後 特別案内",
        insertAfterStopIdx: 0,
        playAudioSlots: [],
      },
      {
        stepNo: 3,
        label: "市役所前直後 マナー放送",
        insertAfterStopIdx: 1,
        playAudioSlots: [],
      },
    ];

    const actions = PresetService.buildEffectiveActions(preset, stops);

    // 0: 始発前 業務放送 (insertAfterStopIdx: -1)
    // 1: 町林駅 - 到着 (setStopIndex: 0)
    // 2: 町林駅 - 発車
    // 3: 始発後 特別案内 (insertAfterStopIdx: 0)
    // 4: 市役所前 - 次停留所案内 (setStopIndex: 1)
    // 5: 市役所前 - 到着
    // 6: 市役所前 - 発車
    // 7: 市役所前直後 マナー放送 (insertAfterStopIdx: 1)
    // 8: 中央公園 - 次停留所案内 (setStopIndex: 2)
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 0)).toBe(
      1,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 1)).toBe(
      4,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 2)).toBe(
      8,
    );
    expect(PresetService.findFirstActionIndexForStop(preset, actions, 3)).toBe(
      11,
    );

    // resolveStateUpTo と結果が一致することを検証
    for (let s = 0; s < stops.length; s++) {
      const idx = PresetService.findFirstActionIndexForStop(
        preset,
        actions,
        s,
        stops.length - 1,
      );
      const resolved = PresetService.resolveStateUpTo(
        preset,
        idx,
        stops.length - 1,
        actions,
      );
      expect(resolved.stopIndex).toBe(s);
    }
  });

  test("レガシー形式の setStopIndex: '+1' ステップでも resolveStateUpTo 準拠で算出できる", () => {
    const preset = PresetService.createDefault();
    const legacyActions: ActionStep[] = [
      { stepNo: 1, label: "始発発車" },
      { stepNo: 2, label: "次停留所", setStopIndex: "+1" },
      { stepNo: 3, label: "到着" },
      { stepNo: 4, label: "終点へ", setStopIndex: "+1" },
    ];

    expect(
      PresetService.findFirstActionIndexForStop(preset, legacyActions, 0, 2),
    ).toBe(0);
    expect(
      PresetService.findFirstActionIndexForStop(preset, legacyActions, 1, 2),
    ).toBe(1);
    expect(
      PresetService.findFirstActionIndexForStop(preset, legacyActions, 2, 2),
    ).toBe(3);
  });

  test("findNextStopIndex が運行準備中・途中・終点で適切な次の停留所インデックスを返す", () => {
    const preset = PresetService.createDefault();
    const actions = PresetService.buildEffectiveActions(preset, stops);

    // 運行準備中 (-1) -> 次の停留所は #1 (市役所前)
    expect(
      PresetService.findNextStopIndex(preset, actions, -1, 0, stops.length),
    ).toBe(1);

    // 始発(#0)の途中 -> #1
    expect(
      PresetService.findNextStopIndex(preset, actions, 0, 0, stops.length),
    ).toBe(1);

    // 途中(#1)の途中 -> #2
    expect(
      PresetService.findNextStopIndex(preset, actions, 3, 1, stops.length),
    ).toBe(2);

    // 途中(#2)の途中 -> #3 (終点)
    expect(
      PresetService.findNextStopIndex(preset, actions, 6, 2, stops.length),
    ).toBe(3);

    // 終点(#3) -> スキップ先なし (null)
    expect(
      PresetService.findNextStopIndex(preset, actions, 8, 3, stops.length),
    ).toBeNull();

    // 空アクション・単一停留所 -> null
    expect(PresetService.findNextStopIndex(preset, [], -1, 0, 3)).toBeNull();
    expect(
      PresetService.findNextStopIndex(preset, actions, -1, 0, 1),
    ).toBeNull();
  });
});
