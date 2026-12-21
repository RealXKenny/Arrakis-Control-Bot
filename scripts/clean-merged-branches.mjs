#!/usr/bin/env node
/**
 * Deletes release branches (`release/<version>`) whose pull request was merged, so the branch list stays short. Used
 * by the Branch Cleanup workflow. Ported from the dashboard's `scripts/maintenance/clean-merged-branches.mjs`; the
 * changelog sync branches that script also handles are opened in the dashboard, so here only release branches match.
 *
 * A branch is deleted only when all of these hold:
 * - its name is `release/<major>.<minor>.<patch>` (never `main` or anything else);
 * - no open pull request uses it as its head or its base;
 * - a pull request from it (in this repository, never a fork) was merged, and the branch still points at that pull
 *   request's last commit, so nothing pushed after the merge is lost.
 *
 *   node scripts/clean-merged-branches.mjs                    # every matching branch
 *   node scripts/clean-merged-branches.mjs release/2.0.43     # one branch (the workflow, after a merge)
 *   DRY_RUN=true node scripts/clean-merged-branches.mjs        # only print what would go
 *
 * Needs GITHUB_REPOSITORY (owner/name) and GITHUB_TOKEN (contents: write to delete; read is enough for a dry run).
 */
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const CLEANABLE = /^release\/\d+\.\d+\.\d+$/;

/**
 * The decision for one branch, from its current head commit and every pull request that names it.
 * @param {{ name: string, sha: string }} branch
 * @param {Array<{ number: number, state: string, merged_at: string | null, head: { ref: string, sha: string, repo: { full_name: string } | null }, base: { ref: string } }>} pulls
 * @param {string} repository
 * @returns {{ delete: boolean, reason: string }}
 */
export function decide(branch, pulls, repository) {
  if (!CLEANABLE.test(branch.name)) return { delete: false, reason: 'not a release branch' };
  const open = pulls.find(
    (pull) => pull.state === 'open' && (pull.head.ref === branch.name || pull.base.ref === branch.name),
  );
  if (open)
    return {
      delete: false,
      reason: `pull request #${open.number} is still open`,
    };
  const merged = pulls.find(
    (pull) => pull.merged_at !== null && pull.head.ref === branch.name && pull.head.repo?.full_name === repository,
  );
  if (!merged) return { delete: false, reason: 'no merged pull request' };
  if (merged.head.sha !== branch.sha)
    return {
      delete: false,
      reason: `has commits after pull request #${merged.number} was merged`,
    };
  return { delete: true, reason: `pull request #${merged.number} was merged` };
}

function client(repository, token, fetcher = globalThis.fetch) {
  const call = async (path, init = {}) => {
    const response = await fetcher(`https://api.github.com/repos/${repository}${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    return response;
  };
  const list = async (path) => {
    const items = [];
    for (let page = 1; page <= 20; page++) {
      const response = await call(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`);
      const batch = await response.json();
      items.push(...batch);
      if (batch.length < 100) break;
    }
    return items;
  };
  return { call, list };
}

/**
 * Checks the named branches (or every cleanable one) and deletes those `decide` allows.
 * @returns {Promise<Array<{ branch: string, deleted: boolean, reason: string }>>}
 */
export async function cleanMergedBranches({
  repository,
  token,
  only = [],
  dryRun = false,
  fetcher = globalThis.fetch,
}) {
  const github = client(repository, token, fetcher);
  const owner = repository.split('/')[0];
  const branches = (await github.list('/branches'))
    .map((item) => ({ name: item.name, sha: item.commit.sha }))
    .filter((branch) => CLEANABLE.test(branch.name) && (only.length === 0 || only.includes(branch.name)));
  const results = [];
  for (const branch of branches) {
    const [asHead, asBase] = await Promise.all([
      github.list(`/pulls?state=all&head=${encodeURIComponent(`${owner}:${branch.name}`)}`),
      github.list(`/pulls?state=open&base=${encodeURIComponent(branch.name)}`),
    ]);
    const verdict = decide(branch, [...asHead, ...asBase], repository);
    if (!verdict.delete || dryRun) {
      results.push({
        branch: branch.name,
        deleted: false,
        reason: dryRun && verdict.delete ? `would delete: ${verdict.reason}` : verdict.reason,
      });
      continue;
    }
    const response = await github.call(`/git/refs/heads/${branch.name.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'DELETE',
    });
    results.push(
      response.status === 204
        ? { branch: branch.name, deleted: true, reason: verdict.reason }
        : {
            branch: branch.name,
            deleted: false,
            reason: `GitHub refused the delete (${response.status})`,
          },
    );
  }
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const repository = process.env.GITHUB_REPOSITORY ?? '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    globalThis.console.error('Set GITHUB_REPOSITORY to owner/name.');
    process.exit(1);
  }
  const only = process.argv.slice(2).filter((name) => CLEANABLE.test(name));
  if (process.argv.length > 2 && only.length === 0) {
    globalThis.console.log('Not a release branch; nothing to clean.');
    process.exit(0);
  }
  const results = await cleanMergedBranches({
    repository,
    token: process.env.GITHUB_TOKEN,
    only,
    dryRun: process.env.DRY_RUN === 'true',
  });
  if (!results.length) globalThis.console.log('No release branches to check.');
  for (const result of results)
    globalThis.console.log(`${result.deleted ? 'Deleted' : 'Kept'} ${result.branch}: ${result.reason}`);
}
