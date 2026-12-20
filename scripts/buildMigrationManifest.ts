/**
 * 旧リポジトリ (Ank-red/machirun) 向け 橋渡し latest.json 生成スクリプト
 *
 * 概要:
 *   v1.3.0 以前の旧 Machirun ユーザーを新 Machirun Driver (v1.3.1) へ
 *   自動アップデートで移行させるため、Ank-red/machirun-driver で公開済みの
 *   v1.3.1 インストーラ群を取得し、旧秘密鍵で再署名した latest.json を生成します。
 *
 *   生成された latest.json（数 KB・1 ファイルのみ）を Ank-red/machirun の
 *   安定版 Release（例: v1.3.1）にアップロードするだけで、バイナリ実体は
 *   Ank-red/machirun-driver 側から直接ダウンロードされます。
 *
 * 使い方:
 *   bun run build:migration -- --tag v1.3.1 [--key ~/.tauri/machirun.key] [--out dist-migration/latest.json]
 *   bun run build:migration -- --key-rotation --tag <TAG> --key "$HOME\.tauri\machirun-driver.key"
 *
 * 環境変数（任意）:
 *   LEGACY_TAURI_SIGNING_PRIVATE_KEY_PATH     旧秘密鍵ファイルパス（既定: ~/.tauri/machirun.key）
 *   LEGACY_TAURI_SIGNING_PRIVATE_KEY_PASSWORD 旧秘密鍵パスワード（未設定時は空として署名）
 */

import { copyFile, mkdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

const DEFAULT_DRIVER_REPO = "Ank-red/machirun-driver";
const DEFAULT_KEY_PATH = path.join(homedir(), ".tauri", "machirun.key");
const DEFAULT_OUT_PATH = path.resolve(
  import.meta.dir,
  "..",
  "dist-migration",
  "latest.json",
);

const MIGRATION_NOTICE = [
  "【重要】本バージョンよりデスクトップアプリが「Machirun Driver」として独立し、更新元リポジトリおよび署名鍵が新しくなります。",
  "このアップデート（v1.3.1）を適用すると、旧版の自動アンインストールと設定引き継ぎが行われ、以後は新しいリポジトリから自動で更新されます。",
].join("\n");

const KEY_ROTATION_FALLBACK_NOTICE = "署名鍵の更新を含む移行リリースです。";

interface UpdaterPlatformEntry {
  signature: string;
  url: string;
}

interface UpdaterManifest {
  version: string;
  notes?: string;
  pub_date?: string;
  platforms: Record<string, UpdaterPlatformEntry>;
}

/** 橋渡し・鍵更新用 latest.json 生成スクリプトの CLI 解析済みオプション */
export interface MigrationCliOptions {
  /** 対象リリースタグ（例: `"v1.3.1"`） */
  tag: string;
  /** 取得元 GitHub リポジトリ（`"OWNER/REPO"` 形式、既定: `"Ank-red/machirun-driver"`） */
  repo: string;
  /** バイナリ実体を別リポジトリへ自己ホストする場合のリポジトリ名（未指定時は `undefined`） */
  assetRepo: string | undefined;
  /** 再署名に使用する旧秘密鍵ファイルの絶対パス（既定: `~/.tauri/machirun.key`） */
  keyPath: string;
  /** 旧秘密鍵のパスワード（未設定時は `undefined`、署名時に空文字扱い） */
  password: string | undefined;
  /** 生成する `latest.json` の出力先絶対パス（既定: `dist-migration/latest.json`） */
  outPath: string;
  /** ダウンロード・署名・ファイル書き出しを行わず確認のみ行うか（既定: `false`） */
  dryRun: boolean;
  /** 同一リポジトリ内の署名鍵更新モードか（既定: `false`） */
  keyRotation: boolean;
}

/**
 * CLI 引数配列から橋渡し・鍵更新用 `latest.json` 生成オプションを解析する
 * @param argv 解析対象の引数配列（既定: `Bun.argv.slice(2)`）
 * @returns 正規化済みの CLI オプション
 */
export function parseCliOptions(
  argv: readonly string[] = Bun.argv.slice(2),
): MigrationCliOptions {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      [
        "使い方: bun run build:migration -- --tag <v1.3.1> [オプション]",
        "",
        "オプション:",
        "  --tag <TAG>                 対象リリースタグ（必須、例: v1.3.1）",
        `  --repo <OWNER/REPO>         取得元リポジトリ（既定: ${DEFAULT_DRIVER_REPO}）`,
        "  --asset-repo <OWNER/REPO>   バイナリ実体も移行先リポジトリへ自己ホストする場合の指定（例: Ank-red/machirun）",
        `  --key <PATH>                旧秘密鍵ファイルパス（既定: ${DEFAULT_KEY_PATH}）`,
        "  --password <PASS>           旧秘密鍵パスワード（環境変数 LEGACY_TAURI_SIGNING_PRIVATE_KEY_PASSWORD 推奨）",
        `  --out <PATH>                出力先 latest.json パス（既定: ${DEFAULT_OUT_PATH}）`,
        "  --key-rotation              同一リポジトリ内の署名鍵更新モード（旧 v1.3.1 独立案内を付けず、gh release upload --clobber 手順を表示）",
        "  --dry-run                   ダウンロード・署名を行わず対象 URL のみ確認",
      ].join("\n"),
    );
    process.exit(0);
  }

  const tag = getArgValue(argv, "--tag")?.trim();
  if (!tag) {
    throw new Error("--tag を指定してください（例: --tag v1.3.1）");
  }

  const repo = getArgValue(argv, "--repo")?.trim() || DEFAULT_DRIVER_REPO;
  const assetRepo = getArgValue(argv, "--asset-repo")?.trim() || undefined;
  const keyPath = path.resolve(
    getArgValue(argv, "--key")?.trim() ||
      process.env.LEGACY_TAURI_SIGNING_PRIVATE_KEY_PATH?.trim() ||
      DEFAULT_KEY_PATH,
  );
  const password =
    getArgValue(argv, "--password") ??
    process.env.LEGACY_TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
  const outPath = path.resolve(
    getArgValue(argv, "--out")?.trim() || DEFAULT_OUT_PATH,
  );
  const dryRun = argv.includes("--dry-run");
  const keyRotation = argv.includes("--key-rotation");

  return {
    tag,
    repo,
    assetRepo,
    keyPath,
    password,
    outPath,
    dryRun,
    keyRotation,
  };
}

/**
 * 移行モードに応じた `latest.json` のリリースノート文面を組み立てる
 * @param originalNotes 取得元 `latest.json` の `notes` 本文（未指定可）
 * @param keyRotation 同一リポジトリ内の署名鍵更新モードか（`true` 時は旧独立案内を付けない）
 * @returns 出力用 `latest.json` に設定する `notes` 文字列
 */
export function composeMigrationNotes(
  originalNotes: string | undefined,
  keyRotation: boolean,
): string {
  const trimmed = originalNotes?.trim() ?? "";
  if (keyRotation) {
    return trimmed || KEY_ROTATION_FALLBACK_NOTICE;
  }
  return trimmed
    ? `${MIGRATION_NOTICE}\n\n---\n\n${trimmed}`
    : MIGRATION_NOTICE;
}

function getArgValue(
  args: readonly string[],
  flag: string,
): string | undefined {
  const idx = args.indexOf(flag);
  if (idx < 0) return undefined;
  return args[idx + 1];
}

/**
 * ダウンロードしたインストーラファイルを旧秘密鍵で署名し、.sig の内容を返す
 */
async function signWithLegacyKey(
  filePath: string,
  appVersion: string,
  keyPath: string,
  password: string | undefined,
): Promise<string> {
  const env: Record<string, string | undefined> = {
    ...process.env,
    TAURI_SIGNING_PRIVATE_KEY_PATH: keyPath,
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password ?? "",
  };

  const proc = Bun.spawn(
    [
      "bunx",
      "tauri",
      "signer",
      "sign",
      "--private-key-path",
      keyPath,
      "--app-version",
      appVersion,
      filePath,
    ],
    {
      cwd: path.resolve(import.meta.dir, ".."),
      env,
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    const stderr = await new Response(proc.stderr).text();
    const stdout = await new Response(proc.stdout).text();
    throw new Error(
      `旧鍵での署名に失敗しました (${path.basename(filePath)}): ${(stderr || stdout).trim()}`,
    );
  }

  const sigPath = `${filePath}.sig`;
  const sigFile = Bun.file(sigPath);
  if (!(await sigFile.exists())) {
    throw new Error(`署名ファイルが生成されませんでした: ${sigPath}`);
  }
  return (await sigFile.text()).trim();
}

async function main(): Promise<void> {
  const opts = parseCliOptions();
  const manifestUrl = `https://github.com/${opts.repo}/releases/download/${opts.tag}/latest.json`;

  console.log(`[migration] 取得元 latest.json: ${manifestUrl}`);
  if (!opts.dryRun && !(await Bun.file(opts.keyPath).exists())) {
    throw new Error(`旧秘密鍵ファイルが見つかりません: ${opts.keyPath}`);
  }

  const res = await fetch(manifestUrl);
  if (!res.ok) {
    throw new Error(
      `latest.json の取得に失敗しました (HTTP ${res.status}): ${manifestUrl}`,
    );
  }
  const sourceManifest = (await res.json()) as UpdaterManifest;
  const platformEntries = Object.entries(sourceManifest.platforms ?? {});
  if (platformEntries.length === 0) {
    throw new Error("latest.json に有効な platforms エントリがありません");
  }

  console.log(
    `[migration] 対象バージョン: ${sourceManifest.version} / プラットフォーム数: ${platformEntries.length}`,
  );
  for (const [platform, entry] of platformEntries) {
    console.log(`  - ${platform}: ${entry.url}`);
  }

  if (opts.dryRun) {
    console.log(
      "[migration] --dry-run のため署名および書き出しをスキップしました。",
    );
    return;
  }

  const workDir = path.join(
    tmpdir(),
    `machirun_migration_${Date.now()}_${Math.random().toString(36).slice(2)}`,
  );
  await mkdir(workDir, { recursive: true });

  const outDir = path.dirname(opts.outPath);
  await mkdir(outDir, { recursive: true });

  try {
    const resignedPlatforms: Record<string, UpdaterPlatformEntry> = {};
    // windows-x86_64 と windows-x86_64-nsis 等の同一 URL エイリアスを再利用して重複取得・署名を省く
    const signatureByUrl = new Map<string, { sig: string; outUrl: string }>();

    for (const [platform, entry] of platformEntries) {
      let cached = signatureByUrl.get(entry.url);
      if (!cached) {
        const fileName = decodeURIComponent(
          new URL(entry.url).pathname.split("/").pop() || `${platform}.bin`,
        );
        const localPath = path.join(workDir, fileName);

        console.log(`[migration] ダウンロード中 (${platform}): ${fileName}`);
        const assetRes = await fetch(entry.url);
        if (!assetRes.ok) {
          throw new Error(
            `インストーラのダウンロードに失敗しました (HTTP ${assetRes.status}): ${entry.url}`,
          );
        }
        await Bun.write(localPath, await assetRes.arrayBuffer());

        console.log(`[migration] 旧秘密鍵で再署名中 (${platform})...`);
        const legacySignature = await signWithLegacyKey(
          localPath,
          sourceManifest.version,
          opts.keyPath,
          opts.password,
        );

        let targetUrl = entry.url;
        if (opts.assetRepo) {
          const exportedAssetPath = path.join(outDir, fileName);
          await copyFile(localPath, exportedAssetPath);
          targetUrl = `https://github.com/${opts.assetRepo}/releases/download/${opts.tag}/${encodeURIComponent(fileName)}`;
        }

        cached = { sig: legacySignature, outUrl: targetUrl };
        signatureByUrl.set(entry.url, cached);
      } else {
        console.log(`[migration] 署名キャッシュを再利用 (${platform})`);
      }

      resignedPlatforms[platform] = {
        url: cached.outUrl,
        signature: cached.sig,
      };
    }

    const combinedNotes = composeMigrationNotes(
      sourceManifest.notes,
      opts.keyRotation,
    );

    const migrationManifest: UpdaterManifest = {
      version: sourceManifest.version,
      notes: combinedNotes,
      pub_date: sourceManifest.pub_date ?? new Date().toISOString(),
      platforms: resignedPlatforms,
    };

    await Bun.write(
      opts.outPath,
      `${JSON.stringify(migrationManifest, null, 2)}\n`,
    );

    console.log("");
    console.log(`✅ 橋渡し用 latest.json を生成しました: ${opts.outPath}`);
    console.log("次の手順:");
    if (opts.assetRepo) {
      console.log(
        `  1. GitHub の ${opts.assetRepo} にて安定版 Release (${opts.tag} / prerelease=false) を作成または編集`,
      );
      console.log(
        `  2. ${outDir} 内の全ファイル（インストーラ一式＋${path.basename(opts.outPath)}）をアップロードして公開`,
      );
    } else if (opts.keyRotation) {
      console.log(
        `  1. 以下のコマンドで ${opts.repo} の既存 Release (${opts.tag}) の latest.json を上書きアップロード:`,
      );
      console.log(
        `     gh release upload ${opts.tag} ${opts.outPath} --clobber --repo ${opts.repo}`,
      );
    } else {
      console.log(
        `  1. GitHub の Ank-red/machirun にて安定版 Release (${opts.tag} / prerelease=false) を作成`,
      );
      console.log(
        `  2. 上記の ${path.basename(opts.outPath)}（1ファイルのみ）をアセットとしてアップロードして公開`,
      );
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (err) {
    console.error(
      `[migration][エラー] ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  }
}
