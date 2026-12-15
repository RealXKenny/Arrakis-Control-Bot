#!/usr/bin/env node
/**
 * Picks the dashboard commit whose contract test the Bot API Contract workflow runs against this repository's shared
 * bot API examples (`tests/fixtures/bot-api/`). That is the dashboard's `main`, unless these examples differ from
 * `main` and an open dashboard pull request from a branch of the dashboard repository (never a fork) carries an
 * identical copy: then a coordinated change is waiting there, and its head commit is picked so both sides of the
 * change are tested together. With no match it stays `main`, so an example the released dashboard does not answer
 * fails the check. The workflow only picks on pull request events; pushes to `main` always test `main`.
 *
 *   node scripts/pick-bot-api-contract-ref.mjs   # prints the ref; also writes ref=<ref> and repo=<repository> to $GITHUB_OUTPUT
 *
 * Set GITHUB_TOKEN to raise GitHub's anonymous rate limit. Keep this script in step with the dashboard's
 * `scripts/maintenance/pick-bot-api-contract-ref.mjs`.
 */
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import {
  OTHER_REPOSITORY,
  compareCopies,
  fetchOpenPullRequests,
  fetchRemoteCopy,
  readLocalCopy,
} from './check-updater-sync.mjs';

export const CONTRACT_DIRECTORY = 'tests/fixtures/bot-api';
const root = fileURLToPath(new URL('../', import.meta.url));

/**
 * @param {{ local: Map<string, string>; fetchImpl?: typeof globalThis.fetch; token?: string }} options
 * @returns {Promise<{ ref: string; message: string }>}
 */
export async function pickContractRef({ local, fetchImpl = globalThis.fetch, token = process.env.GITHUB_TOKEN }) {
  const remote = (ref) => fetchRemoteCopy({ ref, directory: CONTRACT_DIRECTORY, fetchImpl, token });
  if (compareCopies(local, await remote('main')).ok)
    return { ref: 'main', message: `${CONTRACT_DIRECTORY}/ matches ${OTHER_REPOSITORY} main.` };
  for (const pull of await fetchOpenPullRequests({ fetchImpl, token })) {
    // A fork's code is not trusted to run here; only branches pushed by people with write access are picked.
    if (!pull.sameRepository) continue;
    const copy = await remote(pull.sha).catch(() => undefined);
    if (copy && compareCopies(local, copy).ok)
      return {
        ref: pull.sha,
        message: `${CONTRACT_DIRECTORY}/ matches ${OTHER_REPOSITORY} open pull request #${pull.number} (${pull.ref}); testing its head commit.`,
      };
  }
  return {
    ref: 'main',
    message: `${CONTRACT_DIRECTORY}/ differs from ${OTHER_REPOSITORY} main and every open pull request from its own branches; testing main against these examples.`,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { ref, message } = await pickContractRef({ local: readLocalCopy(resolve(root, CONTRACT_DIRECTORY)) });
    globalThis.console.error(message);
    globalThis.console.log(ref);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `ref=${ref}\nrepo=${OTHER_REPOSITORY}\n`);
  } catch (error) {
    globalThis.console.error(
      `Could not pick the dashboard commit: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
