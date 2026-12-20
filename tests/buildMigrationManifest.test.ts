/** 橋渡し・署名鍵更新用 latest.json 生成スクリプトの単体テスト */
import { describe, expect, test } from "bun:test";
import path from "node:path";
import {
  composeMigrationNotes,
  parseCliOptions,
} from "../scripts/buildMigrationManifest.ts";

describe("buildMigrationManifest CLI 解析とノート整形", () => {
  test("parseCliOptions の既定値と --key-rotation / --key が正しく解析される", () => {
    const defaults = parseCliOptions(["--tag", "v2.0.0"]);
    expect(defaults.tag).toBe("v2.0.0");
    expect(defaults.repo).toBe("Ank-red/machirun-driver");
    expect(defaults.assetRepo).toBeUndefined();
    expect(defaults.dryRun).toBe(false);
    expect(defaults.keyRotation).toBe(false);
    expect(defaults.keyPath.endsWith(path.join(".tauri", "machirun.key"))).toBe(
      true,
    );
    expect(
      defaults.outPath.endsWith(path.join("dist-migration", "latest.json")),
    ).toBe(true);

    const customKey = path.join("custom", "machirun-driver.key");
    const rotated = parseCliOptions([
      "--key-rotation",
      "--tag",
      "v2.0.1",
      "--key",
      customKey,
      "--dry-run",
    ]);
    expect(rotated.tag).toBe("v2.0.1");
    expect(rotated.keyRotation).toBe(true);
    expect(rotated.dryRun).toBe(true);
    expect(rotated.keyPath).toBe(path.resolve(customKey));
  });

  test("parseCliOptions は --tag 未指定時にエラーを送出する", () => {
    expect(() => parseCliOptions(["--key-rotation"])).toThrow(
      "--tag を指定してください",
    );
  });

  test("composeMigrationNotes は従来リポ移行モードで旧独立案内を先頭付与する", () => {
    const withBody = composeMigrationNotes("  機能追加と不具合修正  ", false);
    expect(withBody).toContain(
      "デスクトップアプリが「Machirun Driver」として独立し",
    );
    expect(withBody.endsWith("\n\n---\n\n機能追加と不具合修正")).toBe(true);

    const empty = composeMigrationNotes("   ", false);
    expect(empty).toContain(
      "デスクトップアプリが「Machirun Driver」として独立し",
    );
    expect(empty).not.toContain("---");
  });

  test("composeMigrationNotes は --key-rotation モードで旧独立案内を付与せず本文または簡潔注記を返す", () => {
    const withBody = composeMigrationNotes("  不具合を修正しました。\n", true);
    expect(withBody).toBe("不具合を修正しました。");
    expect(withBody).not.toContain("Machirun Driver」として独立");

    const fromEmpty = composeMigrationNotes("", true);
    expect(fromEmpty).toBe("署名鍵の更新を含む移行リリースです。");

    const fromUndefined = composeMigrationNotes(undefined, true);
    expect(fromUndefined).toBe("署名鍵の更新を含む移行リリースです。");
  });
});
