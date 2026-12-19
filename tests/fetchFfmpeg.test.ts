/** FFmpeg 取得スクリプトの固定タグ・SHA-256 検証単体テスト */
import { describe, expect, test } from "bun:test";
import { getTargetInfo, verifySha256Hex } from "../scripts/fetchFfmpeg.ts";

describe("fetchFfmpeg 固定タグ・SHA-256 検証", () => {
  test("win32 / linux のターゲットが固定タグ URL と 64 文字 SHA-256 でピン留めされている", () => {
    const win = getTargetInfo("win32");
    expect(win.isWindows).toBe(true);
    expect(win.outName).toBe("ffmpeg-x86_64-pc-windows-msvc.exe");
    expect(win.url).toBe(
      "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-07-13-42/ffmpeg-n9.1-12-g79619c55e3-win64-gpl-9.1.zip",
    );
    expect(win.url).not.toContain("/latest/");
    expect(win.sha256).toBe(
      "59012303ddd4821c18f2b45e39a1e09a370cdc272a5b126bae7e8f6838aa1e3c",
    );

    const linux = getTargetInfo("linux");
    expect(linux.isWindows).toBe(false);
    expect(linux.outName).toBe("ffmpeg-x86_64-unknown-linux-gnu");
    expect(linux.url).toBe(
      "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-07-13-42/ffmpeg-n9.1-12-g79619c55e3-linux64-gpl-9.1.tar.xz",
    );
    expect(linux.url).not.toContain("/latest/");
    expect(linux.sha256).toBe(
      "1457804afa34a9fd0b68b1736ca6c76d0c36cb91748e3128e53d32adb2ed4a11",
    );
  });

  test("未対応プラットフォームを指定すると明快なエラーを送出する", () => {
    expect(() => getTargetInfo("darwin")).toThrow(
      "未対応のプラットフォームです: darwin",
    );
  });

  test("verifySha256Hex が一致するバイト列を許可し改ざん・不正形式を拒否する", () => {
    const sample = new TextEncoder().encode("machirun-driver-ffmpeg-check");
    const hasher = new Bun.CryptoHasher("sha256");
    hasher.update(sample);
    const expected = hasher.digest("hex");

    expect(verifySha256Hex(sample, expected)).toBe(expected);
    expect(verifySha256Hex(sample.buffer, expected.toUpperCase())).toBe(
      expected,
    );

    const tampered = new Uint8Array(sample);
    tampered[0] ^= 0xff;
    expect(() => verifySha256Hex(tampered, expected)).toThrow(
      "SHA-256 ハッシュ検証に失敗しました",
    );

    expect(() => verifySha256Hex(sample, "not-a-valid-sha256")).toThrow(
      "SHA-256 ハッシュ形式が不正です",
    );
  });
});
