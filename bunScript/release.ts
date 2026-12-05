/**
 * Machirun Driver リリース自動化スクリプト
 *
 * 使い方:
 *   bun bunScript/release.ts <major|minor|patch|pre|release> [--dry-run] [--skip-check] [--no-push]
 *
 * 主な安全機能:
 *   1. 未コミット変更の巻き込みを防ぐクリーンツリー検査
 *   2. 事前検証ゲート（bun run check / cargo fmt --check / cargo clippy -- -D warnings）
 *   3. package.json / src-tauri/tauri.conf.json / src-tauri/Cargo.toml / Cargo.lock の一括同期
 *   4. 既存タグ重複チェックと pubkey 未設定警告
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

type BumpCommand = "major" | "minor" | "patch" | "pre" | "release";

const ROOT_DIR = resolve(import.meta.dir, "..");
const PACKAGE_JSON_PATH = resolve(ROOT_DIR, "package.json");
const TAURI_CONF_PATH = resolve(ROOT_DIR, "src-tauri", "tauri.conf.json");
const CARGO_TOML_PATH = resolve(ROOT_DIR, "src-tauri", "Cargo.toml");
const SRC_TAURI_DIR = resolve(ROOT_DIR, "src-tauri");
const CRATE_NAME = "machirun-driver";

interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  preTag: string | null;
  preNum: number | null;
}

function runCommand(
  cmd: string[],
  options: { cwd?: string; capture?: boolean } = {},
): string {
  const proc = Bun.spawnSync(cmd, {
    cwd: options.cwd ?? ROOT_DIR,
    stdout: options.capture ? "pipe" : "inherit",
    stderr: options.capture ? "pipe" : "inherit",
  });
  if (proc.exitCode !== 0) {
    const stderr = options.capture
      ? new TextDecoder().decode(proc.stderr).trim()
      : "";
    throw new Error(
      `コマンド実行に失敗しました (${cmd.join(" ")})${stderr ? `: ${stderr}` : ""}`,
    );
  }
  return options.capture ? new TextDecoder().decode(proc.stdout).trim() : "";
}

function parseSemver(version: string): ParsedVersion {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([a-zA-Z]+)\.(\d+))?$/.exec(
    version.trim(),
  );
  if (!match) {
    throw new Error(`サポートされていないバージョン形式です: ${version}`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    preTag: match[4] ?? null,
    preNum: match[5] !== undefined ? Number(match[5]) : null,
  };
}

function computeNextVersion(current: string, command: BumpCommand): string {
  const v = parseSemver(current);
  switch (command) {
    case "major":
      return v.preTag ? `${v.major}.${v.minor}.${v.patch}` : `${v.major + 1}.0.0`;
    case "minor":
      return v.preTag ? `${v.major}.${v.minor}.${v.patch}` : `${v.major}.${v.minor + 1}.0`;
    case "patch":
      // プレリリース版から patch を指定した場合は安定版へ昇格する
      return v.preTag ? `${v.major}.${v.minor}.${v.patch}` : `${v.major}.${v.minor}.${v.patch + 1}`;
    case "pre":
      if (v.preTag && v.preNum !== null) {
        return `${v.major}.${v.minor}.${v.patch}-${v.preTag}.${v.preNum + 1}`;
      }
      return `${v.major}.${v.minor}.${v.patch + 1}-pre.1`;
    case "release":
      return current;
  }
}

function ensureCleanWorkingTree(): void {
  const status = runCommand(["git", "status", "--porcelain"], {
    capture: true,
  });
  if (status.length > 0) {
    throw new Error(
      "未コミットの変更が残っています。先に変更をコミットまたは退避してから実行してください。\n" +
        status,
    );
  }
}

function runPreflightChecks(): void {
  console.log("[release] 1/3 フロントエンド型・構文チェック (bun run check)...");
  runCommand(["bun", "run", "check"]);

  console.log("[release] 2/3 Rust フォーマットチェック (cargo fmt --check)...");
  runCommand(["cargo", "fmt", "--check"], { cwd: SRC_TAURI_DIR });

  console.log("[release] 3/3 Rust Lint チェック (cargo clippy -- -D warnings)...");
  runCommand(["cargo", "clippy", "--", "-D", "warnings"], {
    cwd: SRC_TAURI_DIR,
  });
}

function updatePackageJsonVersion(nextVersion: string): void {
  const raw = readFileSync(PACKAGE_JSON_PATH, "utf8");
  const pkg = JSON.parse(raw) as Record<string, unknown>;
  pkg.version = nextVersion;
  writeFileSync(PACKAGE_JSON_PATH, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
}

function updateTauriConfVersion(nextVersion: string): void {
  const raw = readFileSync(TAURI_CONF_PATH, "utf8");
  const conf = JSON.parse(raw) as Record<string, unknown>;
  conf.version = nextVersion;
  writeFileSync(TAURI_CONF_PATH, `${JSON.stringify(conf, null, 2)}\n`, "utf8");
}

function updateCargoTomlVersion(nextVersion: string): void {
  const raw = readFileSync(CARGO_TOML_PATH, "utf8");
  const lines = raw.split(/\r?\n/);
  let inPackageSection = false;
  let replaced = false;

  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) {
      inPackageSection = trimmed === "[package]";
      return line;
    }
    if (inPackageSection && !replaced && /^version\s*=\s*"[^"]+"/.test(trimmed)) {
      replaced = true;
      return `version = "${nextVersion}"`;
    }
    return line;
  });

  if (!replaced) {
    throw new Error("src-tauri/Cargo.toml の [package] version 行が見つかりません");
  }
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  writeFileSync(CARGO_TOML_PATH, updatedLines.join(eol), "utf8");
}

function warnIfUpdaterPubkeyMissing(): void {
  const raw = readFileSync(TAURI_CONF_PATH, "utf8");
  const conf = JSON.parse(raw) as {
    plugins?: { updater?: { pubkey?: string } };
  };
  const pubkey = conf.plugins?.updater?.pubkey?.trim() ?? "";
  if (!pubkey) {
    console.warn(
      "[release][警告] src-tauri/tauri.conf.json の plugins.updater.pubkey が未設定です。" +
        "署名付き自動更新を有効にする場合は事前に鍵ペアを生成し pubkey を設定してください。",
    );
  }
}

function main(): void {
  const args = Bun.argv.slice(2);
  const command = args[0] as BumpCommand | undefined;
  const dryRun = args.includes("--dry-run");
  const skipCheck = args.includes("--skip-check");
  const noPush = args.includes("--no-push");

  if (
    !command ||
    !["major", "minor", "patch", "pre", "release"].includes(command)
  ) {
    console.error(
      "使い方: bun bunScript/release.ts <major|minor|patch|pre|release> [--dry-run] [--skip-check] [--no-push]",
    );
    process.exit(1);
  }

  const pkg = JSON.parse(readFileSync(PACKAGE_JSON_PATH, "utf8")) as {
    version: string;
  };
  const currentVersion = pkg.version;
  const nextVersion = computeNextVersion(currentVersion, command);

  console.log(
    `[release] コマンド: ${command} / 現在バージョン: v${currentVersion} → 対象: v${nextVersion}`,
  );
  if (dryRun) {
    console.log("[release] --dry-run モードのため変更・コミット・push は行いません。");
  }

  if (!dryRun) {
    ensureCleanWorkingTree();
  }

  if (!skipCheck) {
    runPreflightChecks();
  } else {
    console.log("[release] --skip-check により事前チェックをスキップしました。");
  }

  if (command === "release") {
    const tag = `v${currentVersion}`;
    const existingTag = runCommand(["git", "tag", "-l", tag], {
      capture: true,
    });
    if (existingTag === tag) {
      throw new Error(
        `タグ ${tag} は既に存在します。先にバージョンを上げてからリリースしてください。`,
      );
    }

    warnIfUpdaterPubkeyMissing();

    if (dryRun) {
      console.log(`[release][dry-run] タグ作成予定: ${tag}`);
      return;
    }

    runCommand(["git", "tag", "-a", tag, "-m", `Release ${tag}`]);
    console.log(`[release] 注釈付きタグ ${tag} を作成しました。`);

    if (!noPush) {
      runCommand(["git", "push", "origin", "HEAD"]);
      runCommand(["git", "push", "origin", tag]);
      console.log(
        `[release] ${tag} を origin へ push しました。GitHub Actions が開始されます。`,
      );
    } else {
      console.log("[release] --no-push 指定のため push をスキップしました。");
    }
    return;
  }

  if (dryRun) {
    console.log(
      `[release][dry-run] 更新予定ファイル: package.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock (${currentVersion} -> ${nextVersion})`,
    );
    return;
  }

  updatePackageJsonVersion(nextVersion);
  updateTauriConfVersion(nextVersion);
  updateCargoTomlVersion(nextVersion);

  console.log(`[release] Cargo.lock (${CRATE_NAME}) を同期しています...`);
  runCommand(["cargo", "update", "-p", CRATE_NAME], { cwd: SRC_TAURI_DIR });

  const filesToStage = [
    "package.json",
    "src-tauri/tauri.conf.json",
    "src-tauri/Cargo.toml",
  ];
  if (existsSync(resolve(SRC_TAURI_DIR, "Cargo.lock"))) {
    filesToStage.push("src-tauri/Cargo.lock");
  }

  runCommand(["git", "add", ...filesToStage]);
  runCommand(["git", "commit", "-m", `Dev: バージョンを v${nextVersion} へ更新`]);
  console.log(`[release] バージョン更新コミット v${nextVersion} を作成しました。`);

  if (!noPush) {
    runCommand(["git", "push", "origin", "HEAD"]);
    console.log("[release] 変更を origin へ push しました。");
  } else {
    console.log("[release] --no-push 指定のため push をスキップしました。");
  }

  console.log(
    `[release] 完了！リリースビルドを開始するには続けて \`bun run release:r\` を実行してください。`,
  );
}

try {
  main();
} catch (err) {
  console.error(
    `[release][エラー] ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
}
