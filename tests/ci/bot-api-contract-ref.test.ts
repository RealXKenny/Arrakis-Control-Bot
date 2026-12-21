import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error The check is a directly runnable ESM script.
import { OTHER_REPOSITORY } from '../../scripts/check-updater-sync.mjs';
// @ts-expect-error The picker is a directly runnable ESM script.
import { CONTRACT_DIRECTORY, pickContractRef } from '../../scripts/pick-bot-api-contract-ref.mjs';

const copy = (entries: Record<string, string>) => new Map(Object.entries(entries));

/** A fake GitHub API answering the dashboard's example listing per ref and its open pull request list. */
function github(
  listings: Record<string, Record<string, string>>,
  pulls: { number: number; sha: string; fork?: boolean }[] = [],
) {
  return vi.fn((input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname === `/repos/${OTHER_REPOSITORY}/pulls`)
      return Promise.resolve(
        Response.json(
          pulls.map((pull) => ({
            number: pull.number,
            head: {
              sha: pull.sha,
              ref: `release/${pull.number}`,
              repo: { full_name: pull.fork ? 'someone/fork' : OTHER_REPOSITORY },
            },
          })),
        ),
      );
    const listing = listings[url.searchParams.get('ref') ?? ''];
    if (!listing || url.pathname !== `/repos/${OTHER_REPOSITORY}/contents/${CONTRACT_DIRECTORY}`)
      return Promise.resolve(new Response('', { status: 404 }));
    return Promise.resolve(
      Response.json(
        Object.entries(listing).map(([name, sha]) => ({
          type: 'file',
          name,
          path: `${CONTRACT_DIRECTORY}/${name}`,
          sha,
        })),
      ),
    );
  });
}

describe('bot API contract ref', () => {
  it('tests the dashboard main branch when the examples match it', async () => {
    const fetchImpl = github({ main: { 'bases.json': 'a' } }, [{ number: 7, sha: 'f'.repeat(40) }]);
    const result = await pickContractRef({ local: copy({ 'bases.json': 'a' }), fetchImpl, token: undefined });
    expect(result.ref).toBe('main');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('tests the head of an open dashboard pull request that carries the same examples', async () => {
    const sha = 'b'.repeat(40);
    const result = await pickContractRef({
      local: copy({ 'bases.json': 'new' }),
      fetchImpl: github({ main: { 'bases.json': 'old' }, [sha]: { 'bases.json': 'new' } }, [
        { number: 3, sha: 'c'.repeat(40) },
        { number: 9, sha },
      ]),
      token: undefined,
    });
    expect(result).toEqual({ ref: sha, message: expect.stringContaining('#9 (release/9)') });
  });

  it('falls back to main when no dashboard branch carries the examples, so a breaking change fails', async () => {
    const result = await pickContractRef({
      local: copy({ 'bases.json': 'new' }),
      fetchImpl: github({ main: { 'bases.json': 'old' } }, [{ number: 4, sha: 'd'.repeat(40) }]),
      token: undefined,
    });
    expect(result).toEqual({ ref: 'main', message: expect.stringContaining('differs') });
  });

  it('never picks a pull request from a fork', async () => {
    const sha = 'e'.repeat(40);
    const result = await pickContractRef({
      local: copy({ 'bases.json': 'new' }),
      fetchImpl: github({ main: { 'bases.json': 'old' }, [sha]: { 'bases.json': 'new' } }, [
        { number: 5, sha, fork: true },
      ]),
      token: undefined,
    });
    expect(result.ref).toBe('main');
  });

  it('fails when the dashboard main branch cannot be read', async () => {
    await expect(
      pickContractRef({ local: copy({ 'bases.json': 'a' }), fetchImpl: github({}), token: undefined }),
    ).rejects.toThrow('404');
  });
});
