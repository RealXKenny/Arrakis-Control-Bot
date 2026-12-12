#!/usr/bin/env node
/**
 * Moves the dashboard's bot changelog tests to the newest release in its `docs/changelog/bot.md` snapshot.
 *
 *   node scripts/update-dashboard-changelog-tests.mjs <dashboard-worktree>
 *
 * Run it after `scripts/sync-dashboard-changelog.mjs`. Two dashboard tests name the newest bot release:
 * `tests/unit/release/public-api.test.ts` checks its id and date, and `tests/browser/changelog.spec.ts` checks that the
 * first page of bot releases runs from the newest to the eighth newest and hides the ninth. Both are rewritten from the
 * snapshot, so they fail loudly (instead of being guessed at) when the dashboard changes their shape.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

/** Bot releases the dashboard's changelog shows on its first page. */
export const FIRST_PAGE = 8;
export const PUBLIC_API_TEST = "tests/unit/release/public-api.test.ts";
export const BROWSER_TEST = "tests/browser/changelog.spec.ts";
const SNAPSHOT = "docs/changelog/bot.md";
const STABLE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** @param {string} left @param {string} right */
function compareVersions(left, right) {
  const a = STABLE.exec(left).slice(1).map(Number);
  const b = STABLE.exec(right).slice(1).map(Number);
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

/**
 * Dated releases of a bot snapshot, newest first.
 * @param {string} markdown
 * @returns {{ version: string; date: string }[]}
 */
export function snapshotReleases(markdown) {
  const releases = [];
  for (const [, version, date] of markdown.replace(/\r\n/g, "\n").matchAll(/^## \[([^\]]+)\] - (\d{4}-\d{2}-\d{2})$/gm)) {
    if (!STABLE.test(version)) throw new Error(`Invalid bot release version in the snapshot: ${version}`);
    releases.push({ version, date });
  }
  for (let index = 1; index < releases.length; index += 1) {
    if (compareVersions(releases[index - 1].version, releases[index].version) <= 0) {
      throw new Error(`Bot releases are not listed newest first: ${releases[index - 1].version} before ${releases[index].version}`);
    }
  }
  return releases;
}

/**
 * @param {string} source
 * @param {RegExp} pattern
 * @param {(match: RegExpExecArray) => string} replace
 * @param {string} description
 */
function replaceOnce(source, pattern, replace, description) {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  const matches = [...source.matchAll(global)];
  if (matches.length !== 1) throw new Error(`Expected exactly one ${description}, found ${matches.length}.`);
  const [match] = matches;
  return source.slice(0, match.index) + replace(match) + source.slice(match.index + match[0].length);
}

/** @param {string} source @param {{ version: string; date: string }} newest */
export function updatePublicApiTest(source, newest) {
  return replaceOnce(
    source,
    /(project: 'bot', id: 'bot:)\d+\.\d+\.\d+(', date: ')\d{4}-\d{2}-\d{2}(')/,
    (match) => `${match[1]}${newest.version}${match[2]}${newest.date}${match[3]}`,
    `bot release expectation in ${PUBLIC_API_TEST}`,
  );
}

/** @param {string} version */
const heading = (version) => `page.getByRole('heading', { name: 'Version ${version}', exact: true })`;

/** @param {string} source @param {{ version: string }[]} releases newest first */
export function updateBrowserTest(source, releases) {
  if (releases.length <= FIRST_PAGE) {
    throw new Error(`The bot snapshot needs more than ${FIRST_PAGE} releases for ${BROWSER_TEST}; it has ${releases.length}.`);
  }
  const newest = releases[0].version;
  const last = releases[FIRST_PAGE - 1].version;
  const hidden = releases[FIRST_PAGE].version;
  const version = String.raw`'Version \d+\.\d+\.\d+'`;
  let updated = replaceOnce(
    source,
    new RegExp(
      String.raw`( *)// The first page shows the eight newest bot releases \(\d+\.\d+\.\d+ back to \d+\.\d+\.\d+\)\.\n` +
        String.raw` *await expect\(page\.getByRole\('heading', \{ name: ${version}, exact: true \}\)\)\.toBeVisible\(\);\n` +
        String.raw` *await expect\(page\.getByRole\('heading', \{ name: ${version}, exact: true \}\)\)\.toBeVisible\(\);\n` +
        String.raw` *await expect\(page\.getByRole\('heading', \{ name: ${version}, exact: true \}\)\)\.toHaveCount\(0\);\n`,
    ),
    (match) => {
      const indent = match[1];
      return [
        `${indent}// The first page shows the eight newest bot releases (${newest} back to ${last}).`,
        `${indent}await expect(${heading(newest)}).toBeVisible();`,
        `${indent}await expect(${heading(last)}).toBeVisible();`,
        `${indent}await expect(${heading(hidden)}).toHaveCount(0);`,
        "",
      ].join("\n");
    },
    `first-page bot release block in ${BROWSER_TEST}`,
  );
  // After "Show all", the release the first page hid must appear.
  const showAll = /( *)await page\.getByRole\('link', \{ name: \/\^Show all \\d\+ releases\$\/ \}\)\.click\(\);\n/;
  const visibleHidden = `await expect(${heading(hidden)}).toBeVisible();`;
  updated = replaceOnce(
    updated,
    showAll,
    (match) => {
      const after = updated.slice(match.index + match[0].length);
      const nextTest = after.indexOf("\ntest(");
      const rest = nextTest < 0 ? after : after.slice(0, nextTest);
      return rest.includes(visibleHidden) ? match[0] : `${match[0]}${match[1]}${visibleHidden}\n`;
    },
    `bot "Show all" step in ${BROWSER_TEST}`,
  );
  return updated;
}

/** @param {string} dashboard dashboard worktree @returns {Promise<string[]>} files that changed */
export async function updateDashboardChangelogTests(dashboard) {
  const releases = snapshotReleases(await readFile(path.join(dashboard, SNAPSHOT), "utf8"));
  if (releases.length === 0) throw new Error(`${SNAPSHOT} has no dated bot releases.`);
  const changed = [];
  for (const [file, update] of [
    [PUBLIC_API_TEST, (source) => updatePublicApiTest(source, releases[0])],
    [BROWSER_TEST, (source) => updateBrowserTest(source, releases)],
  ]) {
    const target = path.join(dashboard, file);
    const source = (await readFile(target, "utf8")).replace(/\r\n/g, "\n");
    const output = update(source);
    if (output !== source) {
      await writeFile(target, output);
      changed.push(file);
    }
  }
  return changed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dashboard = process.argv[2];
  if (!dashboard || process.argv.length !== 3) throw new Error("Provide the dashboard worktree path.");
  const changed = await updateDashboardChangelogTests(path.resolve(dashboard));
  globalThis.console.log(changed.length ? `Updated ${changed.join(", ")}.` : "The dashboard's bot changelog tests are already current.");
}
