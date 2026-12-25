/** リリース URL 検証・SemVer 比較・更新エンドポイント選択・README リンク変換の単体テスト */
import { describe, expect, test } from "bun:test";
import { renderSafeReadmeMarkdown } from "@ankred/toolkit-dev/readme";
import {
  classifyVersionUpgrade,
  compareReleaseSemver,
  formatByteSize,
  parseSemverTag,
  selectUpdateEndpointsFromReleases,
  validateReleaseDownloadUrl,
} from "../src/core/updater.ts";

describe("updater (@ankred/toolkit-ui/updater) URL 厳格検証・SemVer 解析・比較", () => {
  test("validateReleaseDownloadUrl が許可ホストの HTTPS のみ許可し危険 URL を拒否する", () => {
    expect(
      validateReleaseDownloadUrl(
        "https://github.com/Ank-red/machirun-driver/releases/download/v2.0.1/Machirun.Driver_2.0.1_x64-setup.exe",
      ),
    ).toBe(
      "https://github.com/Ank-red/machirun-driver/releases/download/v2.0.1/Machirun.Driver_2.0.1_x64-setup.exe",
    );
    expect(
      validateReleaseDownloadUrl(
        "https://objects.githubusercontent.com/github-production-release-asset/foo.AppImage",
      ),
    ).not.toBeNull();
    expect(
      validateReleaseDownloadUrl(
        "https://release-assets.githubusercontent.com/bar.deb",
      ),
    ).not.toBeNull();

    // 危険スキーム・非 HTTPS・許可外ホスト・資格情報付き・ポート付きをすべて拒否
    expect(
      validateReleaseDownloadUrl(
        "http://github.com/Ank-red/machirun-driver/releases",
      ),
    ).toBeNull();
    expect(validateReleaseDownloadUrl("javascript:alert(1)")).toBeNull();
    expect(validateReleaseDownloadUrl("data:text/html,evil")).toBeNull();
    expect(
      validateReleaseDownloadUrl("https://evil.github.com/malware.exe"),
    ).toBeNull();
    expect(
      validateReleaseDownloadUrl("https://github.com.evil.example/a.exe"),
    ).toBeNull();
    expect(
      validateReleaseDownloadUrl("https://user:pass@github.com/a.exe"),
    ).toBeNull();
    expect(
      validateReleaseDownloadUrl("https://github.com:8443/a.exe"),
    ).toBeNull();
  });

  test("parseSemverTag・compareReleaseSemver・formatByteSize が期待どおり動作する", () => {
    expect(parseSemverTag("v2.0.1")).toEqual({
      major: 2,
      minor: 0,
      patch: 1,
      prerelease: [],
    });
    expect(parseSemverTag("v2.1.0-pre.10+build.1")).toEqual({
      major: 2,
      minor: 1,
      patch: 0,
      prerelease: ["pre", "10"],
    });
    expect(parseSemverTag("invalid")).toBeNull();

    expect(
      compareReleaseSemver("v1.4.0-pre.10", "v1.4.0-pre.2"),
    ).toBeGreaterThan(0);
    expect(compareReleaseSemver("v1.4.0", "v1.4.0-pre.10")).toBeGreaterThan(0);
    expect(compareReleaseSemver("v1.4.0", "v1.3.9")).toBeGreaterThan(0);

    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(2048)).toBe("2.0 KB");
    expect(formatByteSize(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  test("selectUpdateEndpointsFromReleases が安定版未公開時は空を返し、プレリリースチャンネルは最高 SemVer を返す", () => {
    const preOnlyReleases = [
      {
        tag_name: "v1.4.0-pre.2",
        draft: false,
        prerelease: true,
        published_at: "2026-12-12T00:00:00Z",
        assets: [
          {
            name: "latest.json",
            browser_download_url:
              "https://github.com/Ank-red/machirun-driver/releases/download/v1.4.0-pre.2/latest.json",
          },
        ],
      },
      {
        tag_name: "v1.4.0-pre.10",
        draft: false,
        prerelease: true,
        published_at: "2026-12-10T00:00:00Z",
        assets: [
          {
            name: "latest.json",
            browser_download_url:
              "https://github.com/Ank-red/machirun-driver/releases/download/v1.4.0-pre.10/latest.json",
          },
        ],
      },
    ];

    expect(
      selectUpdateEndpointsFromReleases(
        preOnlyReleases,
        "stable",
        "1.4.0-pre.1",
      ).sameMajorEndpoint,
    ).toBeNull();
    expect(
      selectUpdateEndpointsFromReleases(
        preOnlyReleases,
        "pre-release",
        "1.4.0-pre.1",
      ).sameMajorEndpoint,
    ).toBe(
      "https://github.com/Ank-red/machirun-driver/releases/download/v1.4.0-pre.10/latest.json",
    );
  });

  test("classifyVersionUpgrade が同一メジャー更新・メジャー引き上げ・対象外を正確に分類する", () => {
    expect(classifyVersionUpgrade("1.5.0", "1.5.0")).toBeNull();
    expect(classifyVersionUpgrade("1.5.0", "1.4.9")).toBeNull();
    expect(classifyVersionUpgrade("2.0.0", "1.9.9")).toBeNull();
    expect(classifyVersionUpgrade("1.5.0-pre.1", "1.5.0-pre.2")).toBe(
      "same-major",
    );
    expect(classifyVersionUpgrade("1.5.0-pre.2", "1.5.0")).toBe("same-major");
    expect(classifyVersionUpgrade("1.4.2", "1.5.0")).toBe("same-major");
    expect(classifyVersionUpgrade("1.5.0", "2.0.0-pre.1")).toBe("major");
    expect(classifyVersionUpgrade("1.5.0", "2.0.0")).toBe("major");
  });

  test("selectUpdateEndpointsFromReleases が同一メジャーのパッチ・マイナー更新を優先しメジャー引き上げを分離する", () => {
    const mixedReleases = [
      {
        tag_name: "v2.0.0-pre.1",
        draft: false,
        prerelease: true,
        published_at: "2026-12-20T00:00:00Z",
        assets: [
          {
            name: "latest.json",
            browser_download_url:
              "https://github.com/Ank-red/machirun-driver/releases/download/v2.0.0-pre.1/latest.json",
          },
        ],
      },
      {
        tag_name: "v2.0.0",
        draft: false,
        prerelease: false,
        published_at: "2026-12-22T00:00:00Z",
        assets: [
          {
            name: "latest.json",
            browser_download_url:
              "https://github.com/Ank-red/machirun-driver/releases/download/v2.0.0/latest.json",
          },
        ],
      },
      {
        tag_name: "v1.5.0-pre.2",
        draft: false,
        prerelease: true,
        published_at: "2026-12-16T00:00:00Z",
        assets: [
          {
            name: "latest.json",
            browser_download_url:
              "https://github.com/Ank-red/machirun-driver/releases/download/v1.5.0-pre.2/latest.json",
          },
        ],
      },
      {
        tag_name: "v1.5.0",
        draft: false,
        prerelease: false,
        published_at: "2026-12-18T00:00:00Z",
        assets: [
          {
            name: "latest.json",
            browser_download_url:
              "https://github.com/Ank-red/machirun-driver/releases/download/v1.5.0/latest.json",
          },
        ],
      },
    ];

    const from142Stable = selectUpdateEndpointsFromReleases(
      mixedReleases,
      "stable",
      "1.4.2",
    );
    expect(from142Stable.sameMajorTag).toBe("v1.5.0");
    expect(from142Stable.sameMajorEndpoint).toBe(
      "https://github.com/Ank-red/machirun-driver/releases/download/v1.5.0/latest.json",
    );
    expect(from142Stable.majorUpgradeTag).toBe("v2.0.0");
    expect(from142Stable.majorUpgradeEndpoint).toBe(
      "https://github.com/Ank-red/machirun-driver/releases/download/v2.0.0/latest.json",
    );

    const from150Stable = selectUpdateEndpointsFromReleases(
      mixedReleases,
      "stable",
      "1.5.0",
    );
    expect(from150Stable.sameMajorEndpoint).toBeNull();
    expect(from150Stable.majorUpgradeTag).toBe("v2.0.0");

    const preOnlyMajor = mixedReleases.filter((r) => r.prerelease);
    const from150Pre1 = selectUpdateEndpointsFromReleases(
      preOnlyMajor,
      "pre-release",
      "1.5.0-pre.1",
    );
    expect(from150Pre1.sameMajorTag).toBe("v1.5.0-pre.2");
    expect(from150Pre1.majorUpgradeTag).toBe("v2.0.0-pre.1");

    const stableNoPreMajor = selectUpdateEndpointsFromReleases(
      preOnlyMajor,
      "stable",
      "1.5.0",
    );
    expect(stableNoPreMajor.sameMajorEndpoint).toBeNull();
    expect(stableNoPreMajor.majorUpgradeEndpoint).toBeNull();
    expect(stableNoPreMajor.hasAnyChannelRelease).toBe(false);
  });

  test("renderSafeReadmeMarkdown (linkBaseUrl) が相対ドキュメントリンクを GitHub URL へ解決し、アンカー・外部URL・画像は維持する", () => {
    const markdown = [
      "![構成図](./README/img/overview.svg)",
      "[開発ガイド](./README/DEVELOPMENT.md)",
      "[ライセンス](./LICENSE)",
      "[目次](#section-1)",
      "[外部](https://machirun.ank.red)",
    ].join("\n\n");

    const rendered = renderSafeReadmeMarkdown(markdown, {
      linkBaseUrl: "https://github.com/Ank-red/machirun-driver/blob/prime",
    });

    expect(rendered.html).toContain('src="./README/img/overview.svg"');
    expect(rendered.html).toContain(
      'href="https://github.com/Ank-red/machirun-driver/blob/prime/README/DEVELOPMENT.md"',
    );
    expect(rendered.html).toContain(
      'href="https://github.com/Ank-red/machirun-driver/blob/prime/LICENSE"',
    );
    expect(rendered.html).toContain('href="#section-1"');
    expect(rendered.html).toContain('href="https://machirun.ank.red"');
  });
});
