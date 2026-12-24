import { readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { URL } from "node:url";

// Usage: node scripts/sync-dashboard-changelog.mjs <dashboard-worktree>
const dashboard = process.argv[2];
if (!dashboard || process.argv.length !== 3) throw new Error("Provide the dashboard worktree path.");
const source = await readFile(new URL("../CHANGELOG.md", import.meta.url), "utf8");
const normalized = source.replace(/\r\n/g, "\n");
const firstRelease = normalized.search(/^## \[\d+\.\d+\.\d+\] - \d{4}-\d{2}-\d{2}$/m);
if (firstRelease < 0) throw new Error("No dated stable bot releases found.");
const history = normalized.slice(firstRelease).trimEnd() + "\n";
const headings = [...history.matchAll(/^## (.*)$/gm)];
const versions = new Set();
for (const heading of headings) {
  const match = /^\[((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))\] - (\d{4}-\d{2}-\d{2})$/.exec(heading[1]);
  if (!match || versions.has(match[1]) || Number.isNaN(Date.parse(match[2])) || new Date(match[2]).toISOString().slice(0, 10) !== match[2]) {
    throw new Error(`Invalid or duplicate bot release heading: ${heading[0]}`);
  }
  versions.add(match[1]);
}
const target = path.resolve(dashboard, "docs/changelog/bot.md");
const marker = "<!-- Generated from the bot repository CHANGELOG.md; do not edit manually. -->";
const existing = await readFile(target, "utf8").catch((error) => {
  if (error.code === "ENOENT") return undefined;
  throw error;
});
if (existing !== undefined && !existing.startsWith(`# Arrakis Control Bot release history\n\n${marker}\n`)) {
  throw new Error("Refusing to overwrite a file that is not the generated bot history.");
}
const output = `# Arrakis Control Bot release history\n\n${marker}\n\n${history}`;
async function replace(file, content) {
  const temporary = `${file}.tmp`;
  await writeFile(temporary, content, { flag: "wx" });
  try { await rename(temporary, file); } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}
if (existing !== output) await replace(target, output);

// The dashboard's CI refuses release notes that any of its languages lacks or leaves in English (dashboard #112). Each
// language's notes come from `.github/changelog-translations/<language>.md` here; the English text is only a fallback,
// and the dashboard check then reports it.
const newest = history.slice(0, headings[1]?.index ?? history.length).trimEnd();
const release = `## [${headings[0][1].slice(1, headings[0][1].indexOf("]"))}]`;
/** The newest release as translated here, or undefined when that language has no notes for it. */
async function translated(language) {
  const text = await readFile(new URL(`../.github/changelog-translations/${language}.md`, import.meta.url), "utf8").catch((error) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  return text.replace(/\r\n/g, "\n").split(/^(?=## \[)/m).find((block) => block.startsWith(release))?.trimEnd();
}
const translations = path.resolve(dashboard, "docs/changelog/translations");
const languages = await readdir(translations, { withFileTypes: true }).catch((error) => {
  if (error.code === "ENOENT") return [];
  throw error;
});
for (const language of languages.filter((entry) => entry.isDirectory())) {
  const file = path.join(translations, language.name, "bot.md");
  const text = (await readFile(file, "utf8")).replace(/\r\n/g, "\n");
  if (text.includes(`\n${release}`)) continue;
  const notes = (await translated(language.name)) ?? newest;
  const at = text.search(/^## \[/m);
  await replace(file, at < 0 ? `${text.trimEnd()}\n\n${notes}\n` : `${text.slice(0, at)}${notes}\n\n${text.slice(at)}`);
}
