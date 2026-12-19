import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error The cleanup is a directly runnable ESM script.
import { cleanMergedBranches, decide } from '../../scripts/clean-merged-branches.mjs';

const REPO = 'RealXKenny/Arrakis-Control-Bot';
type Pull = Parameters<typeof decide>[1][number];
const pull = (over: Partial<Pull> & { ref: string; sha: string }): Pull => ({
  number: over.number ?? 1,
  state: over.state ?? 'closed',
  merged_at: over.merged_at === undefined ? '2026-12-14T10:00:00Z' : over.merged_at,
  head: {
    ref: over.ref,
    sha: over.sha,
    repo: over.head?.repo === undefined ? { full_name: REPO } : over.head.repo,
  },
  base: over.base ?? { ref: 'main' },
});

describe('merged branch cleanup decision', () => {
  it('deletes a release branch whose pull request was merged at its current commit', () => {
    expect(decide({ name: 'release/2.0.42', sha: 'a1' }, [pull({ ref: 'release/2.0.42', sha: 'a1' })], REPO)).toEqual({
      delete: true,
      reason: 'pull request #1 was merged',
    });
  });

  it('never touches main or other branches', () => {
    // Changelog sync branches are the dashboard's; the bot's copy of the script leaves them alone.
    for (const name of [
      'main',
      'feature/x',
      'release/next',
      'release/2.0.42-hotfix',
      'claude/work',
      'sync/bot-changelog-2.0.31',
    ])
      expect(decide({ name, sha: 'a1' }, [pull({ ref: name, sha: 'a1' })], REPO).delete).toBe(false);
  });

  it('keeps a branch with an open pull request, as head or as base', () => {
    const branch = { name: 'release/2.0.43', sha: 'c3' };
    expect(
      decide(
        branch,
        [
          pull({ ref: 'release/2.0.43', sha: 'c3' }),
          pull({
            number: 2,
            state: 'open',
            merged_at: null,
            ref: 'release/2.0.43',
            sha: 'c3',
          }),
        ],
        REPO,
      ),
    ).toEqual({ delete: false, reason: 'pull request #2 is still open' });
    expect(
      decide(
        branch,
        [
          pull({ ref: 'release/2.0.43', sha: 'c3' }),
          pull({
            number: 3,
            state: 'open',
            merged_at: null,
            ref: 'fix',
            sha: 'f',
            base: { ref: 'release/2.0.43' },
          }),
        ],
        REPO,
      ).delete,
    ).toBe(false);
  });

  it('keeps a branch that was closed without merging, moved on after the merge, or came from a fork', () => {
    const branch = { name: 'release/2.0.41', sha: 'd4' };
    expect(decide(branch, [pull({ ref: 'release/2.0.41', sha: 'd4', merged_at: null })], REPO).reason).toBe(
      'no merged pull request',
    );
    expect(decide(branch, [pull({ ref: 'release/2.0.41', sha: 'older' })], REPO).reason).toMatch(/commits after/);
    expect(
      decide(
        branch,
        [
          pull({
            ref: 'release/2.0.41',
            sha: 'd4',
            head: { repo: { full_name: 'someone/fork' } } as Pull['head'],
          }),
        ],
        REPO,
      ).delete,
    ).toBe(false);
    expect(decide(branch, [], REPO).delete).toBe(false);
  });
});

describe('merged branch cleanup run', () => {
  function github(pulls: Record<string, Pull[]>) {
    const deleted: string[] = [];
    const respond = (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (init?.method === 'DELETE') {
        deleted.push(decodeURIComponent(url.pathname.split('/git/refs/heads/')[1]));
        return new Response(null, { status: 204 });
      }
      if (url.pathname.endsWith('/branches'))
        return Response.json([
          { name: 'main', commit: { sha: 'm' } },
          { name: 'release/2.0.42', commit: { sha: 'a1' } },
          { name: 'release/2.0.43', commit: { sha: 'c3' } },
        ]);
      const head = url.searchParams.get('head')?.split(':')[1];
      const base = url.searchParams.get('base');
      if (head) return Response.json(pulls[head] ?? []);
      if (base) return Response.json((pulls[base] ?? []).filter((item) => item.state === 'open'));
      return Response.json([]);
    };
    const fetcher = vi.fn((input: string | URL | Request, init?: RequestInit) => Promise.resolve(respond(input, init)));
    return { fetcher, deleted };
  }
  const pulls = {
    'release/2.0.42': [pull({ ref: 'release/2.0.42', sha: 'a1' })],
    'release/2.0.43': [
      pull({
        number: 342,
        state: 'open',
        merged_at: null,
        ref: 'release/2.0.43',
        sha: 'c3',
      }),
    ],
  };

  it('deletes only merged branches and keeps the open release branch', async () => {
    const { fetcher, deleted } = github(pulls);
    const results = await cleanMergedBranches({
      repository: REPO,
      token: 't',
      fetcher,
    });
    expect(deleted).toEqual(['release/2.0.42']);
    expect(results).toEqual([
      {
        branch: 'release/2.0.42',
        deleted: true,
        reason: 'pull request #1 was merged',
      },
      {
        branch: 'release/2.0.43',
        deleted: false,
        reason: 'pull request #342 is still open',
      },
    ]);
    expect(
      fetcher.mock.calls.every(([, init]) => (init?.headers as Record<string, string>).Authorization === 'Bearer t'),
    ).toBe(true);
  });

  it('checks only the named branch, and deletes nothing on a dry run', async () => {
    const { fetcher, deleted } = github(pulls);
    const results = await cleanMergedBranches({
      repository: REPO,
      token: 't',
      fetcher,
      only: ['release/2.0.42'],
      dryRun: true,
    });
    expect(deleted).toEqual([]);
    expect(results).toEqual([
      {
        branch: 'release/2.0.42',
        deleted: false,
        reason: 'would delete: pull request #1 was merged',
      },
    ]);
  });
});
