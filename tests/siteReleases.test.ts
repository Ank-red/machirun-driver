import { describe, expect, test } from "bun:test";
import { rewriteReadmeHtmlLinks } from "../scripts/viteReadmeAssets";
import {
  classifyInstallerAsset,
  compareReleaseSemver,
  fetchGitHubReleases,
  formatAssetSize,
  formatReleaseDate,
  GITHUB_RELEASES_PAGE_URL,
  parseGitHubReleases,
  validateReleaseDownloadUrl,
} from "../src/core/siteReleases";
import { selectUpdateEndpointFromReleases } from "../src/core/updater";

describe("siteReleases URL 厳格検証・インストーラ分類・API 取得", () => {
  test("validateReleaseDownloadUrl が許可ホストの HTTPS のみ許可し危険 URL を拒否する", () => {
    expect(
      validateReleaseDownloadUrl(
        "https://github.com/Ank-red/machirun-driver/releases/download/v1.3.2/Machirun.Driver_1.3.2_x64-setup.exe",
      ),
    ).toBe(
      "https://github.com/Ank-red/machirun-driver/releases/download/v1.3.2/Machirun.Driver_1.3.2_x64-setup.exe",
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

  test("classifyInstallerAsset が Windows/Linux インストーラのみ抽出し .sig や latest.json を除外する", () => {
    expect(classifyInstallerAsset("Machirun.Driver_1.3.2_x64-setup.exe")).toBe(
      "windows-nsis",
    );
    expect(classifyInstallerAsset("machirun-driver_1.3.2_amd64.AppImage")).toBe(
      "linux-appimage",
    );
    expect(classifyInstallerAsset("machirun-driver_1.3.2_amd64.deb")).toBe(
      "linux-deb",
    );
    expect(classifyInstallerAsset("machirun-driver-1.3.2-1.x86_64.rpm")).toBe(
      "linux-rpm",
    );
    expect(
      classifyInstallerAsset("Machirun.Driver_1.3.2_x64-setup.exe.sig"),
    ).toBeNull();
    expect(classifyInstallerAsset("latest.json")).toBeNull();
  });

  test("parseGitHubReleases が draft・不正 URL を除外し安定版／プレリリースを所定順序で抽出する", () => {
    const parsed = parseGitHubReleases([
      {
        tag_name: "v1.4.0-draft",
        draft: true,
        prerelease: true,
        assets: [],
      },
      {
        tag_name: "v1.3.2-pre.5",
        name: "v1.3.2-pre.5",
        draft: false,
        prerelease: true,
        published_at: "2026-12-08T01:00:00Z",
        html_url:
          "https://github.com/Ank-red/machirun-driver/releases/tag/v1.3.2-pre.5",
        body: "プレリリース変更点",
        assets: [
          {
            name: "machirun-driver-1.3.2-pre.5.x86_64.rpm",
            browser_download_url:
              "https://github.com/Ank-red/machirun-driver/releases/download/v1.3.2-pre.5/machirun-driver-1.3.2-pre.5.x86_64.rpm",
            size: 15_000_000,
          },
          {
            name: "evil_x64-setup.exe",
            browser_download_url: "https://evil.example/evil_x64-setup.exe",
            size: 123,
          },
          {
            name: "Machirun.Driver_1.3.2-pre.5_x64-setup.exe",
            browser_download_url:
              "https://github.com/Ank-red/machirun-driver/releases/download/v1.3.2-pre.5/Machirun.Driver_1.3.2-pre.5_x64-setup.exe",
            size: 25_000_000,
          },
          {
            name: "machirun-driver_1.3.2-pre.5_amd64.AppImage",
            browser_download_url:
              "https://release-assets.githubusercontent.com/machirun-driver.AppImage",
            size: 30_000_000,
          },
        ],
      },
      {
        tag_name: "v1.3.1",
        draft: false,
        prerelease: false,
        published_at: "2026-11-01T00:00:00Z",
        html_url: "javascript:alert(1)",
        assets: [
          {
            name: "machirun-driver_1.3.1_amd64.deb",
            browser_download_url:
              "https://objects.githubusercontent.com/machirun-driver_1.3.1_amd64.deb",
            size: 20_000_000,
          },
        ],
      },
    ]);

    expect(parsed.prerelease?.tagName).toBe("v1.3.2-pre.5");
    expect(parsed.prerelease?.installers.map((a) => a.platform)).toEqual([
      "windows-nsis",
      "linux-appimage",
      "linux-rpm",
    ]);
    expect(parsed.stable?.tagName).toBe("v1.3.1");
    expect(parsed.stable?.htmlUrl).toBe(GITHUB_RELEASES_PAGE_URL);
    expect(parsed.stable?.installers.map((a) => a.platform)).toEqual([
      "linux-deb",
    ]);
  });

  test("fetchGitHubReleases が 403 レート制限・オフライン時にも二重リクエストせずフォールバック情報を返す", async () => {
    let callCount = 0;
    const rateLimitedFetch = (async () => {
      callCount += 1;
      return new Response("API rate limit exceeded", { status: 403 });
    }) as unknown as typeof fetch;

    const rateRes = await fetchGitHubReleases(rateLimitedFetch);
    expect(callCount).toBe(1);
    expect(rateRes.ok).toBe(false);
    expect(rateRes.rateLimited).toBe(true);
    expect(rateRes.errorMessage).toContain("レート制限");

    let offlineCount = 0;
    const offlineFetch = (async () => {
      offlineCount += 1;
      throw new TypeError("NetworkError");
    }) as unknown as typeof fetch;

    const offlineRes = await fetchGitHubReleases(offlineFetch);
    expect(offlineCount).toBe(1);
    expect(offlineRes.ok).toBe(false);
    expect(offlineRes.rateLimited).toBe(false);
    expect(offlineRes.errorMessage).toContain("GitHub Releases");
  });

  test("formatAssetSize と formatReleaseDate が安全にフォーマットする", () => {
    expect(formatAssetSize(0)).toBe("");
    expect(formatAssetSize(512)).toBe("512 B");
    expect(formatAssetSize(2048)).toBe("2.0 KB");
    expect(formatAssetSize(10 * 1024 * 1024)).toBe("10.0 MB");
    expect(formatReleaseDate("2026-12-08T01:00:00Z")).toBe("2026-12-08");
  });

  test("compareReleaseSemver と parseGitHubReleases が SemVer 優先（pre.10 > pre.2・バックポート順序逆転耐性）で最新を選ぶ", () => {
    expect(
      compareReleaseSemver("v1.4.0-pre.10", "v1.4.0-pre.2"),
    ).toBeGreaterThan(0);
    expect(compareReleaseSemver("v1.4.0", "v1.4.0-pre.10")).toBeGreaterThan(0);
    expect(compareReleaseSemver("v1.4.0", "v1.3.9")).toBeGreaterThan(0);

    // 配列先頭に古いマイナーのバックポート (v1.3.5) や pre.2 が来ていても、最高 SemVer を選ぶこと
    const parsed = parseGitHubReleases([
      {
        tag_name: "v1.3.5",
        draft: false,
        prerelease: false,
        published_at: "2026-12-10T00:00:00Z",
        assets: [],
      },
      {
        tag_name: "v1.4.0",
        draft: false,
        prerelease: false,
        published_at: "2026-12-01T00:00:00Z",
        assets: [],
      },
      {
        tag_name: "v1.4.1-pre.2",
        draft: false,
        prerelease: true,
        published_at: "2026-12-11T00:00:00Z",
        assets: [],
      },
      {
        tag_name: "v1.4.1-pre.10",
        draft: false,
        prerelease: true,
        published_at: "2026-12-09T00:00:00Z",
        assets: [],
      },
    ]);

    expect(parsed.stable?.tagName).toBe("v1.4.0");
    expect(parsed.prerelease?.tagName).toBe("v1.4.1-pre.10");
  });

  test("selectUpdateEndpointFromReleases が安定版未公開時は null を返し、プレリリースチャンネルは最高 SemVer を返す", () => {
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

    // 安定版未公開時は 404 を起こさず null を返す
    expect(
      selectUpdateEndpointFromReleases(preOnlyReleases, "stable"),
    ).toBeNull();
    // プレリリースは pre.2 より pre.10 を選択
    expect(
      selectUpdateEndpointFromReleases(preOnlyReleases, "pre-release"),
    ).toBe(
      "https://github.com/Ank-red/machirun-driver/releases/download/v1.4.0-pre.10/latest.json",
    );
  });

  test("rewriteReadmeHtmlLinks が相対ドキュメントリンクを GitHub URL へ解決し、アンカー・外部URL・画像は維持する", () => {
    const input = [
      '<img src="./README/img/overview.svg" alt="構成図" />',
      '<a href="./README/DEVELOPMENT.md">開発ガイド</a>',
      '<a href="./LICENSE">ライセンス</a>',
      '<a href="#section-1">目次</a>',
      '<a href="https://machirun.ank.red">外部</a>',
    ].join("\n");

    const rewritten = rewriteReadmeHtmlLinks(
      input,
      "https://github.com/Ank-red/machirun-driver.git",
    );

    expect(rewritten).toContain('<img src="./README/img/overview.svg"');
    expect(rewritten).toContain(
      'href="https://github.com/Ank-red/machirun-driver/blob/prime/README/DEVELOPMENT.md"',
    );
    expect(rewritten).toContain(
      'href="https://github.com/Ank-red/machirun-driver/blob/prime/LICENSE"',
    );
    expect(rewritten).toContain('href="#section-1"');
    expect(rewritten).toContain('href="https://machirun.ank.red"');
  });
});
