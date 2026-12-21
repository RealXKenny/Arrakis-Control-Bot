#!/usr/bin/env node
/**
 * Checks that the shared updater (`scripts/updater/`) is byte-identical to the dashboard repository's
 * `scripts/deployment/updater/`. Both products install and update through the same supervisor, updater and Pterodactyl
 * sync, so a fix copied into one repository and not the other drifts unnoticed. It also checks that the shared bot API
 * examples (`tests/fixtures/bot-api/`) are byte-identical in both repositories: each repository's contract test reads
 * only its own copy, so a copy that drifts would let the dashboard and the bot each pass against a different contract.
 *
 *   npm run updater:sync:check                           # compare with the dashboard's main branch on GitHub
 *   npm run updater:sync:check -- <dashboard-worktree>   # compare with a local dashboard checkout instead
 *
 * Files are compared by their Git blob hash, so one GitHub request reads each of the dashboard's copies. When a copy
 * differs from the dashboard's main branch but an open dashboard pull request carries an identical copy, that copy passes
 * with a notice: the change is coordinated and waits for that pull request to merge. Set UPDATER_SYNC_REF to
 * compare with one dashboard branch, tag or commit only. Set GITHUB_TOKEN to raise GitHub's anonymous rate limit.
 * Keep this script in step with the dashboard's `scripts/maintenance/check-updater-sync.mjs`.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

export const OTHER_REPOSITORY = 'RealXKenny/Arrakis-Control-Dashboard';
export const OTHER_DIRECTORY = 'scripts/deployment/updater';
export const LOCAL_DIRECTORY = 'scripts/updater';
/**
 * Every folder that must stay byte-identical in both repositories: its path here (`local`) and there (`other`).
 * @type {readonly { name: string; local: string; other: string }[]}
 */
export const SHARED_COPIES = [
  { name: 'updater', local: LOCAL_DIRECTORY, other: OTHER_DIRECTORY },
  { name: 'bot API examples', local: 'tests/fixtures/bot-api', other: 'tests/fixtures/bot-api' },
];
const root = fileURLToPath(new URL('../', import.meta.url));
const API = 'https://api.github.com';

/** Git's blob hash of some bytes, the same value GitHub reports as a file's `sha`. @param {Buffer} bytes */
export function gitBlobSha(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/**
 * Blob hashes of every file below a directory, keyed by its path relative to that directory with `/` separators.
 * @param {string} directory
 * @returns {Map<string, string>}
 */
export function readLocalCopy(directory) {
  const files = new Map();
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile())
        files.set(relative(directory, path).split(sep).join('/'), gitBlobSha(readFileSync(path)));
    }
  };
  walk(directory);
  return files;
}

/** @param {string | undefined} token */
function headers(token) {
  /** @type {Record<string, string>} */
  const result = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  if (token) result.authorization = `Bearer ${token}`;
  return result;
}

/** @param {typeof globalThis.fetch} fetchImpl @param {string} url @param {string | undefined} token */
async function getJson(fetchImpl, url, token) {
  const response = await fetchImpl(url, { headers: headers(token), signal: globalThis.AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}`);
  return response.json();
}

/**
 * Blob hashes of every file in the other repository's updater at a ref, read through the contents API.
 * @param {{ ref: string; repository?: string; directory?: string; fetchImpl?: typeof globalThis.fetch; token?: string }} options
 * @returns {Promise<Map<string, string>>}
 */
export async function fetchRemoteCopy({
  ref,
  repository = OTHER_REPOSITORY,
  directory = OTHER_DIRECTORY,
  fetchImpl = globalThis.fetch,
  token = process.env.GITHUB_TOKEN,
}) {
  const files = new Map();
  const walk = async (path) => {
    const url = `${API}/repos/${repository}/contents/${path}?ref=${encodeURIComponent(ref)}`;
    const entries = await getJson(fetchImpl, url, token);
    if (!Array.isArray(entries)) throw new Error(`${repository}/${path} at ${ref} is not a directory.`);
    for (const entry of entries) {
      if (entry?.type === 'dir') await walk(entry.path);
      else if (entry?.type === 'file' && typeof entry.sha === 'string')
        files.set(String(entry.path).slice(directory.length + 1), entry.sha);
      else throw new Error(`${repository}/${entry?.path} at ${ref} is a ${entry?.type}, not a file.`);
    }
  };
  await walk(directory);
  return files;
}

/**
 * Open pull requests in the other repository, newest first, as refs the contents API can read. `sameRepository`
 * is false for a pull request from a fork, whose code nobody with write access has pushed.
 * @param {{ repository?: string; fetchImpl?: typeof globalThis.fetch; token?: string }} [options]
 * @returns {Promise<{ number: number; ref: string; sha: string; sameRepository: boolean }[]>}
 */
export async function fetchOpenPullRequests({
  repository = OTHER_REPOSITORY,
  fetchImpl = globalThis.fetch,
  token = process.env.GITHUB_TOKEN,
} = {}) {
  const pulls = await getJson(fetchImpl, `${API}/repos/${repository}/pulls?state=open&per_page=30`, token);
  if (!Array.isArray(pulls)) throw new Error(`GitHub returned no pull request list for ${repository}.`);
  return pulls
    .filter((pull) => Number.isInteger(pull?.number) && typeof pull?.head?.sha === 'string')
    .map((pull) => ({
      number: pull.number,
      ref: String(pull.head.ref ?? ''),
      sha: pull.head.sha,
      sameRepository: pull.head.repo?.full_name === repository,
    }));
}

/**
 * @param {Map<string, string>} local
 * @param {Map<string, string>} other
 * @returns {{ ok: boolean; differences: string[] }}
 */
export function compareCopies(local, other) {
  const differences = [];
  for (const [path, sha] of local) {
    if (!other.has(path)) differences.push(`${path} is missing from the other copy`);
    else if (other.get(path) !== sha) differences.push(`${path} differs`);
  }
  for (const path of other.keys()) if (!local.has(path)) differences.push(`${path} exists only in the other copy`);
  differences.sort();
  return { ok: local.size > 0 && differences.length === 0, differences: local.size ? differences : ['no files'] };
}

/**
 * Compares one shared folder with the other repository's copy on GitHub (the updater unless told otherwise).
 * @param {{ local: Map<string, string>; ref?: string; fetchImpl?: typeof globalThis.fetch; token?: string; localDirectory?: string; otherDirectory?: string }} options
 * @returns {Promise<{ ok: boolean; message: string }>}
 */
export async function checkUpdaterSync({
  local,
  ref,
  fetchImpl = globalThis.fetch,
  token = process.env.GITHUB_TOKEN,
  localDirectory = LOCAL_DIRECTORY,
  otherDirectory = OTHER_DIRECTORY,
}) {
  const target = ref || 'main';
  const remote = (at) => fetchRemoteCopy({ ref: at, directory: otherDirectory, fetchImpl, token });
  const result = compareCopies(local, await remote(target));
  if (result.ok)
    return { ok: true, message: `${localDirectory}/ matches ${OTHER_REPOSITORY} ${otherDirectory}/ on ${target}.` };
  if (!ref)
    for (const pull of await fetchOpenPullRequests({ fetchImpl, token })) {
      const copy = await remote(pull.sha).catch(() => undefined);
      if (copy && compareCopies(local, copy).ok)
        return {
          ok: true,
          message: `${localDirectory}/ differs from ${OTHER_REPOSITORY} main but matches its open pull request #${pull.number} (${pull.ref}). Merge both together.`,
        };
    }
  return {
    ok: false,
    message: `${localDirectory}/ is not identical to ${OTHER_REPOSITORY} ${otherDirectory}/ on ${target}${ref ? '' : ' or any of its open pull requests'}:\n${result.differences.map((line) => ` - ${line}`).join('\n')}\nCopy the changed files to both repositories unchanged.`,
  };
}

/**
 * Compares one shared folder with a local checkout of the other repository instead of GitHub.
 * @param {Map<string, string>} local @param {string} worktree
 * @param {{ localDirectory?: string; otherDirectory?: string }} [directories]
 */
export function checkAgainstWorktree(
  local,
  worktree,
  { localDirectory = LOCAL_DIRECTORY, otherDirectory = OTHER_DIRECTORY } = {},
) {
  const other = resolve(worktree, otherDirectory);
  const outcome = compareCopies(local, readLocalCopy(other));
  return {
    ok: outcome.ok,
    message: outcome.ok
      ? `${localDirectory}/ matches ${other}.`
      : `${localDirectory}/ is not identical to ${other}:\n${outcome.differences.map((line) => ` - ${line}`).join('\n')}`,
  };
}

/**
 * Checks every shared folder, against a local checkout when `worktree` is set and GitHub otherwise. A folder that
 * cannot be read here counts as empty, so it fails rather than being skipped.
 * @param {{ root?: string; worktree?: string; ref?: string; fetchImpl?: typeof globalThis.fetch; token?: string; copies?: readonly { name: string; local: string; other: string }[] }} [options]
 * @returns {Promise<{ ok: boolean; results: { name: string; ok: boolean; message: string }[] }>}
 */
export async function checkSharedCopies({
  root: base = root,
  worktree,
  ref,
  fetchImpl = globalThis.fetch,
  token = process.env.GITHUB_TOKEN,
  copies = SHARED_COPIES,
} = {}) {
  const results = [];
  for (const { name, local: localDirectory, other: otherDirectory } of copies) {
    /** @type {Map<string, string>} */
    let local;
    try {
      local = readLocalCopy(resolve(base, localDirectory));
    } catch {
      local = new Map();
    }
    const directories = { localDirectory, otherDirectory };
    const result = worktree
      ? checkAgainstWorktree(local, worktree, directories)
      : await checkUpdaterSync({ local, ref, fetchImpl, token, ...directories });
    results.push({ name, ...result });
  }
  return { ok: results.every((result) => result.ok), results };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { ok, results } = await checkSharedCopies({ worktree: process.argv[2], ref: process.env.UPDATER_SYNC_REF });
    for (const result of results)
      if (result.ok) globalThis.console.log(`${result.name}: ${result.message}`);
      else globalThis.console.error(`Sync check failed for the ${result.name}: ${result.message}`);
    if (!ok) process.exitCode = 1;
  } catch (error) {
    globalThis.console.error(`Sync check could not run: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
