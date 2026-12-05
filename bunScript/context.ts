import path from "node:path";
import { $ } from "bun";

/** 出力先Markdownファイル名 */
const OUTPUT_FILE = "context_machirun-driver.md";

/** 対象とする拡張子とシンタックスハイライト言語の対応表 */
const EXT_LANG_MAP: Record<string, string> = {
  ".ts": "typescript",
  ".js": "javascript",
  ".svelte": "svelte",
  ".rs": "rust",
  ".toml": "toml",
  ".json": "json",
  ".html": "html",
  ".css": "css",
  ".scss": "scss",
  ".md": "markdown",
  ".yml": "yaml",
  ".yaml": "yaml",
};

/** 除外するファイル・ディレクトリパターン */
const EXTRA_IGNORE = [
  ".vscode/",
  "src-tauri/icons/",
  "src-tauri/binaries/",
  "src-tauri/capabilities/",
  "src-tauri/target/",
  "bun.lockb",
  "bun.lock",
  "package-lock.json",
  "Cargo.lock",
  ".release-notes.md",
  OUTPUT_FILE,
];

/**
 * Git管理下および未追跡の対象ファイル一覧を取得する
 * @returns ソート済みの相対ファイルパス配列
 */
async function getTargetFiles(): Promise<string[]> {
  const gitOutput =
    await $`git ls-files --cached --others --exclude-standard`.text();

  return gitOutput
    .split("\n")
    .map((line) => line.trim().replace(/\\/g, "/"))
    .filter((filePath) => {
      if (!filePath) return false;
      if (/^context.*\.md$/i.test(path.basename(filePath))) return false;

      const ext = path.extname(filePath);
      if (!(ext in EXT_LANG_MAP)) return false;

      const isExtraIgnored = EXTRA_IGNORE.some(
        (pattern) => filePath.startsWith(pattern) || filePath === pattern,
      );
      return !isExtraIgnored;
    })
    .sort();
}

/**
 * 対象ファイルを1つのMarkdownファイルへ結合して出力する
 */
async function generateMarkdown(): Promise<void> {
  const matchedFiles = await getTargetFiles();
  let output = `# ※以前のコード差分は無視して、以下の最新コードを前提にしてください\n\n`;
  let count = 0;

  for (const relPath of matchedFiles) {
    const file = Bun.file(relPath);
    if (!(await file.exists())) continue;

    const ext = path.extname(relPath);
    const lang = EXT_LANG_MAP[ext] ?? "";
    const content = await file.text();

    const fence = content.includes("```") ? "````" : "```";
    output += `## ${relPath}\n\n${fence}${lang}\n${content.trimEnd()}\n${fence}\n\n`;
    count++;
  }

  await Bun.write(OUTPUT_FILE, output);
  console.log(`✅ ${count} 個のファイルを ${OUTPUT_FILE} に出力しました`);
}

await generateMarkdown();
