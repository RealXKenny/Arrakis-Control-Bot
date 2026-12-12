#!/usr/bin/env node
/**
 * Checks that the shared updater (`scripts/updater/`) is byte-identical to the dashboard repository's
 * `scripts/deployment/updater/`. Both products install and update through the same supervisor, updater and Pterodactyl
 * sync, so a fix copied into one repository and not the other drifts unnoticed.
 *
 *   npm run updater:sync:check                           # compare with the dashboard's main branch on GitHub
 *   npm run updater:sync:check -- <dashboard-worktree>   # compare with a local dashboard checkout instead
 *
 * Files are compared by their Git blob hash, so one GitHub request reads the dashboard's whole copy. When the copies
 * differ from the dashboard's main branch but an open dashboard pull request carries an identical copy, the check passes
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
 * Open pull requests in the other repository, newest first, as refs the contents API can read.
 * @param {{ repository?: string; fetchImpl?: typeof globalThis.fetch; token?: string }} [options]
 * @returns {Promise<{ number: number; ref: string; sha: string }[]>}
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
    .map((pull) => ({ number: pull.number, ref: String(pull.head.ref ?? ''), sha: pull.head.sha }));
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
 * @param {{ local: Map<string, string>; ref?: string; fetchImpl?: typeof globalThis.fetch; token?: string }} options
 * @returns {Promise<{ ok: boolean; message: string }>}
 */
export async function checkUpdaterSync({ local, ref, fetchImpl = globalThis.fetch, token = process.env.GITHUB_TOKEN }) {
  const target = ref || 'main';
  const result = compareCopies(local, await fetchRemoteCopy({ ref: target, fetchImpl, token }));
  if (result.ok)
    return { ok: true, message: `${LOCAL_DIRECTORY}/ matches ${OTHER_REPOSITORY} ${OTHER_DIRECTORY}/ on ${target}.` };
  if (!ref)
    for (const pull of await fetchOpenPullRequests({ fetchImpl, token })) {
      const copy = await fetchRemoteCopy({ ref: pull.sha, fetchImpl, token }).catch(() => undefined);
      if (copy && compareCopies(local, copy).ok)
        return {
          ok: true,
          message: `${LOCAL_DIRECTORY}/ differs from ${OTHER_REPOSITORY} main but matches its open pull request #${pull.number} (${pull.ref}). Merge both together.`,
        };
    }
  return {
    ok: false,
    message: `${LOCAL_DIRECTORY}/ is not identical to ${OTHER_REPOSITORY} ${OTHER_DIRECTORY}/ on ${target}${ref ? '' : ' or any of its open pull requests'}:\n${result.differences.map((line) => ` - ${line}`).join('\n')}\nCopy the changed files to both repositories unchanged.`,
  };
}

/**
 * Compares with a local checkout of the other repository instead of GitHub.
 * @param {Map<string, string>} local @param {string} worktree
 */
export function checkAgainstWorktree(local, worktree) {
  const other = resolve(worktree, OTHER_DIRECTORY);
  const outcome = compareCopies(local, readLocalCopy(other));
  return {
    ok: outcome.ok,
    message: outcome.ok
      ? `${LOCAL_DIRECTORY}/ matches ${other}.`
      : `${LOCAL_DIRECTORY}/ is not identical to ${other}:\n${outcome.differences.map((line) => ` - ${line}`).join('\n')}`,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const local = readLocalCopy(resolve(root, LOCAL_DIRECTORY));
    const result = process.argv[2]
      ? checkAgainstWorktree(local, process.argv[2])
      : await checkUpdaterSync({ local, ref: process.env.UPDATER_SYNC_REF });
    if (result.ok) globalThis.console.log(result.message);
    else {
      globalThis.console.error(`Updater sync check failed: ${result.message}`);
      process.exitCode = 1;
    }
  } catch (error) {
    globalThis.console.error(`Updater sync check could not run: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
