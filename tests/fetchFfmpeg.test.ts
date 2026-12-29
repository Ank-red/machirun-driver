/** FFmpeg 定期安定版自動解決・SHA-256 厳格検証の単体テスト */
import { describe, expect, test } from "bun:test";
import {
  ALLOWED_DOWNLOAD_URL_PREFIX,
  FFMPEG_LATEST_RELEASE_API_URL,
  FFMPEG_RELEASES_FALLBACK_API_URL,
  getPlatformSpec,
  parseSha256FromDigestOrChecksums,
  parseStableGplAssetName,
  resolveStableFfmpegTarget,
  selectBestStableFfmpegAsset,
  verifySha256Hex,
} from "../scripts/fetchFfmpeg.ts";

const HASH_A =
  "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B =
  "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function makeAsset(
  name: string,
  options: { url?: string; digest?: unknown; tag?: string } = {},
) {
  const tag = options.tag ?? "latest";
  return {
    name,
    browser_download_url:
      options.url ?? `${ALLOWED_DOWNLOAD_URL_PREFIX}${tag}/${name}`,
    digest: options.digest,
  };
}

function resolveFetchInputUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function makeMockFetch(
  responder: (url: string, init?: RequestInit) => Response | Promise<Response>,
): typeof fetch {
  return (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    const url = resolveFetchInputUrl(input);
    return await responder(url, init);
  }) as typeof fetch;
}

describe("fetchFfmpeg 定期安定版自動解決・SHA-256 検証", () => {
  test("getPlatformSpec が win32 / linux の仕様を返し未対応 OS を拒否する", () => {
    expect(getPlatformSpec("win32")).toEqual({
      osToken: "win64",
      ext: "zip",
      outName: "ffmpeg-x86_64-pc-windows-msvc.exe",
      isWindows: true,
    });
    expect(getPlatformSpec("linux")).toEqual({
      osToken: "linux64",
      ext: "tar.xz",
      outName: "ffmpeg-x86_64-unknown-linux-gnu",
      isWindows: false,
    });
    expect(() => getPlatformSpec("darwin")).toThrow(
      "未対応のプラットフォームです: darwin",
    );
  });

  test("parseStableGplAssetName が定期安定版 GPL のみを通過させ非対象を除外する", () => {
    expect(
      parseStableGplAssetName("ffmpeg-n9.1-latest-win64-gpl-9.1.zip", "win32"),
    ).toEqual({ major: 9, minor: 1, patch: 0, series: "9.1" });
    expect(
      parseStableGplAssetName(
        "ffmpeg-n9.1-7-gb19b76de55-win64-gpl-9.1.zip",
        "win32",
      ),
    ).toEqual({ major: 9, minor: 1, patch: 0, series: "9.1" });
    expect(
      parseStableGplAssetName(
        "ffmpeg-n8.1.3-latest-linux64-gpl-8.1.tar.xz",
        "linux",
      ),
    ).toEqual({ major: 8, minor: 1, patch: 3, series: "8.1" });

    // 非対象形式・別プラットフォーム・系列不一致を除外
    expect(
      parseStableGplAssetName("ffmpeg-master-latest-win64-gpl.zip", "win32"),
    ).toBeNull();
    expect(
      parseStableGplAssetName("ffmpeg-n9.1-latest-win64-lgpl-9.1.zip", "win32"),
    ).toBeNull();
    expect(
      parseStableGplAssetName(
        "ffmpeg-n9.1-latest-win64-gpl-shared-9.1.zip",
        "win32",
      ),
    ).toBeNull();
    expect(
      parseStableGplAssetName(
        "ffmpeg-n9.1-latest-winarm64-gpl-9.1.zip",
        "win32",
      ),
    ).toBeNull();
    expect(
      parseStableGplAssetName(
        "ffmpeg-n9.1-latest-linux64-gpl-9.1.tar.xz",
        "win32",
      ),
    ).toBeNull();
    expect(
      parseStableGplAssetName("ffmpeg-n9.1-latest-win64-gpl-8.1.zip", "win32"),
    ).toBeNull();
  });

  test("parseSha256FromDigestOrChecksums が digest 優先・checksums フォールバック・小文字化を行う", () => {
    expect(
      parseSha256FromDigestOrChecksums(
        `SHA256:${HASH_A.toUpperCase()}`,
        "ffmpeg-n9.1-latest-win64-gpl-9.1.zip",
        `${HASH_B} *ffmpeg-n9.1-latest-win64-gpl-9.1.zip`,
      ),
    ).toBe(HASH_A);

    const checksums = [
      `${HASH_A}  other-file.zip`,
      `${HASH_B.toUpperCase()} *ffmpeg-n9.1-latest-win64-gpl-9.1.zip`,
    ].join("\r\n");
    expect(
      parseSha256FromDigestOrChecksums(
        null,
        "ffmpeg-n9.1-latest-win64-gpl-9.1.zip",
        checksums,
      ),
    ).toBe(HASH_B);

    expect(
      parseSha256FromDigestOrChecksums(
        "sha256:short",
        "ffmpeg-n9.1-latest-win64-gpl-9.1.zip",
        `${HASH_A}  another.zip`,
      ),
    ).toBeNull();
  });

  test("selectBestStableFfmpegAsset が最高バージョンを選定し不正ホスト・非対象形式を除外する", () => {
    const release = {
      tag_name: "latest",
      assets: [
        makeAsset("ffmpeg-master-latest-win64-gpl.zip", {
          digest: `sha256:${HASH_A}`,
        }),
        makeAsset("ffmpeg-n9.1-latest-win64-lgpl-9.1.zip", {
          digest: `sha256:${HASH_A}`,
        }),
        makeAsset("ffmpeg-n9.1-latest-win64-gpl-shared-9.1.zip", {
          digest: `sha256:${HASH_A}`,
        }),
        makeAsset("ffmpeg-n9.1-latest-winarm64-gpl-9.1.zip", {
          digest: `sha256:${HASH_A}`,
        }),
        makeAsset("ffmpeg-n10.0-latest-win64-gpl-10.0.zip", {
          url: "https://evil.example/FFmpeg-Builds/ffmpeg-n10.0-latest-win64-gpl-10.0.zip",
          digest: `sha256:${HASH_A}`,
        }),
        makeAsset("ffmpeg-n8.1-latest-win64-gpl-8.1.zip", {
          digest: `sha256:${HASH_A}`,
        }),
        makeAsset("ffmpeg-n9.1-7-gb19b76de55-win64-gpl-9.1.zip", {
          digest: `sha256:${HASH_B.toUpperCase()}`,
        }),
        makeAsset("checksums.sha256"),
      ],
    };

    const selected = selectBestStableFfmpegAsset(release, "win32");
    expect(selected).not.toBeNull();
    expect(selected?.name).toBe("ffmpeg-n9.1-7-gb19b76de55-win64-gpl-9.1.zip");
    expect(selected?.version.series).toBe("9.1");
    expect(selected?.sha256).toBe(HASH_B);
    expect(selected?.checksumsUrl).toBe(
      `${ALLOWED_DOWNLOAD_URL_PREFIX}latest/checksums.sha256`,
    );
    expect(selected?.outName).toBe("ffmpeg-x86_64-pc-windows-msvc.exe");
  });

  test("resolveStableFfmpegTarget が digest 欠落時に checksums.sha256 を取得し確定する", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = makeMockFetch((url) => {
      requestedUrls.push(url);
      if (url === FFMPEG_LATEST_RELEASE_API_URL) {
        return Response.json({
          tag_name: "latest",
          assets: [
            makeAsset("ffmpeg-n9.1-latest-linux64-gpl-9.1.tar.xz"),
            makeAsset("checksums.sha256"),
          ],
        });
      }
      if (url === `${ALLOWED_DOWNLOAD_URL_PREFIX}latest/checksums.sha256`) {
        return new Response(
          `${HASH_A}  ffmpeg-n9.1-latest-linux64-gpl-9.1.tar.xz\n`,
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const target = await resolveStableFfmpegTarget("linux", fetchMock);
    expect(target.assetName).toBe("ffmpeg-n9.1-latest-linux64-gpl-9.1.tar.xz");
    expect(target.series).toBe("9.1");
    expect(target.sha256).toBe(HASH_A);
    expect(target.isWindows).toBe(false);
    expect(requestedUrls).toEqual([
      FFMPEG_LATEST_RELEASE_API_URL,
      `${ALLOWED_DOWNLOAD_URL_PREFIX}latest/checksums.sha256`,
    ]);
  });

  test("resolveStableFfmpegTarget が tags/latest 不調時に直近リリース一覧へフォールバックする", async () => {
    const fetchMock = makeMockFetch((url) => {
      if (url === FFMPEG_LATEST_RELEASE_API_URL) {
        return new Response("temporary error", { status: 503 });
      }
      if (url === FFMPEG_RELEASES_FALLBACK_API_URL) {
        return Response.json([
          {
            tag_name: "draft-tag",
            draft: true,
            assets: [
              makeAsset("ffmpeg-n9.9-latest-win64-gpl-9.9.zip", {
                tag: "draft-tag",
                digest: `sha256:${HASH_A}`,
              }),
            ],
          },
          {
            tag_name: "autobuild-2026-12-20-12-00",
            draft: false,
            assets: [
              makeAsset("ffmpeg-n9.1-7-gb19b76de55-win64-gpl-9.1.zip", {
                tag: "autobuild-2026-12-20-12-00",
                digest: `sha256:${HASH_B}`,
              }),
            ],
          },
        ]);
      }
      return new Response("not found", { status: 404 });
    });

    const target = await resolveStableFfmpegTarget("win32", fetchMock);
    expect(target.tagName).toBe("autobuild-2026-12-20-12-00");
    expect(target.assetName).toBe(
      "ffmpeg-n9.1-7-gb19b76de55-win64-gpl-9.1.zip",
    );
    expect(target.sha256).toBe(HASH_B);
  });

  test("resolveStableFfmpegTarget が digest・checksums 双方欠落時に Fail-Closed で例外送出する", async () => {
    const fetchMock = makeMockFetch((url) => {
      if (url === FFMPEG_LATEST_RELEASE_API_URL) {
        return Response.json({
          tag_name: "latest",
          assets: [makeAsset("ffmpeg-n9.1-latest-win64-gpl-9.1.zip")],
        });
      }
      if (url === FFMPEG_RELEASES_FALLBACK_API_URL) {
        return Response.json([
          {
            tag_name: "autobuild-2026-12-20-12-00",
            assets: [
              makeAsset("ffmpeg-n9.1-latest-win64-gpl-9.1.zip", {
                tag: "autobuild-2026-12-20-12-00",
              }),
            ],
          },
        ]);
      }
      return new Response("not found", { status: 404 });
    });

    await expect(resolveStableFfmpegTarget("win32", fetchMock)).rejects.toThrow(
      "SHA-256 検証済みの定期安定版 FFmpeg を解決できませんでした",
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
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;
    expect(() => verifySha256Hex(tampered, expected)).toThrow(
      "SHA-256 ハッシュ検証に失敗しました",
    );

    expect(() => verifySha256Hex(sample, "not-a-valid-sha256")).toThrow(
      "SHA-256 ハッシュ形式が不正です",
    );
  });
});
