import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LOCAL_DIRECTORY,
  OTHER_DIRECTORY,
  OTHER_REPOSITORY,
  SHARED_COPIES,
  checkAgainstWorktree,
  checkSharedCopies,
  checkUpdaterSync,
  compareCopies,
  fetchRemoteCopy,
  gitBlobSha,
  readLocalCopy,
  // @ts-expect-error The check is a directly runnable ESM script.
} from '../../scripts/check-updater-sync.mjs';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const copy = (entries: Record<string, string>) => new Map(Object.entries(entries));

/** A fake GitHub API answering the updater listing per ref and the open pull request list. */
function github(
  listings: Record<string, Record<string, string>>,
  pulls: { number: number; sha: string }[] = [],
  directory: string = OTHER_DIRECTORY,
) {
  return vi.fn((input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname === `/repos/${OTHER_REPOSITORY}/pulls`)
      return Promise.resolve(
        Response.json(pulls.map((pull) => ({ ...pull, head: { sha: pull.sha, ref: `release/${pull.number}` } }))),
      );
    const listing = listings[url.searchParams.get('ref') ?? ''];
    if (!listing || url.pathname !== `/repos/${OTHER_REPOSITORY}/contents/${directory}`)
      return Promise.resolve(new Response('', { status: 404 }));
    return Promise.resolve(
      Response.json(
        Object.entries(listing).map(([name, sha]) => ({ type: 'file', name, path: `${directory}/${name}`, sha })),
      ),
    );
  });
}

describe('updater sync check', () => {
  it('hashes files the way Git and GitHub do', () => {
    expect(gitBlobSha(Buffer.from(''))).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    expect(gitBlobSha(Buffer.from('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });

  it('reads nested local files with forward slashes', () => {
    const root = mkdtempSync(join(tmpdir(), 'arrakis-updater-'));
    directories.push(root);
    mkdirSync(join(root, 'nested'));
    writeFileSync(join(root, 'updater.mjs'), 'hello\n');
    writeFileSync(join(root, 'nested', 'part.mjs'), '');
    expect(readLocalCopy(root)).toEqual(
      copy({
        'updater.mjs': 'ce013625030ba8dba906f756967f9e9ca394464a',
        'nested/part.mjs': gitBlobSha(Buffer.from('')),
      }),
    );
  });

  it('names every changed, missing and extra file', () => {
    expect(compareCopies(copy({ a: '1', b: '2' }), copy({ a: '1', b: '2' }))).toEqual({ ok: true, differences: [] });
    expect(compareCopies(copy({ a: '1', b: '2' }), copy({ a: '9', c: '3' })).differences).toEqual([
      'a differs',
      'b is missing from the other copy',
      'c exists only in the other copy',
    ]);
    expect(compareCopies(new Map(), new Map()).ok).toBe(false);
  });

  it("reads the dashboard's copy from GitHub with the token", async () => {
    const fetchImpl = github({ main: { 'updater.mjs': 'abc' } });
    await expect(
      fetchRemoteCopy({ ref: 'main', fetchImpl: fetchImpl as typeof fetch, token: 'token' }),
    ).resolves.toEqual(copy({ 'updater.mjs': 'abc' }));
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer token');
    await expect(fetchRemoteCopy({ ref: 'gone', fetchImpl: fetchImpl as typeof fetch })).rejects.toThrow('404');
  });

  it("passes when the dashboard's main branch matches", async () => {
    const fetchImpl = github({ main: { 'updater.mjs': 'abc' } });
    const result = await checkUpdaterSync({
      local: copy({ 'updater.mjs': 'abc' }),
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(result).toEqual({ ok: true, message: expect.stringContaining('on main') });
  });

  it('passes with a notice while an open dashboard pull request carries the same change', async () => {
    const fetchImpl = github({ main: { 'updater.mjs': 'old' }, 'sha-7': { 'updater.mjs': 'new' } }, [
      { number: 6, sha: 'sha-6' },
      { number: 7, sha: 'sha-7' },
    ]);
    const result = await checkUpdaterSync({
      local: copy({ 'updater.mjs': 'new' }),
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(result.ok).toBe(true);
    expect(result.message).toContain('open pull request #7');
  });

  it('fails when neither main nor an open pull request matches', async () => {
    const fetchImpl = github({ main: { 'updater.mjs': 'old' } }, [{ number: 6, sha: 'sha-6' }]);
    const result = await checkUpdaterSync({
      local: copy({ 'updater.mjs': 'new' }),
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain(LOCAL_DIRECTORY);
    expect(result.message).toContain('updater.mjs differs');
  });

  it('compares one ref only when asked', async () => {
    const fetchImpl = github({ main: { 'updater.mjs': 'old' }, 'release/2.0.27': { 'updater.mjs': 'new' } }, [
      { number: 7, sha: 'release/2.0.27' },
    ]);
    const local = copy({ 'updater.mjs': 'old' });
    expect((await checkUpdaterSync({ local, ref: 'release/2.0.27', fetchImpl: fetchImpl as typeof fetch })).ok).toBe(
      false,
    );
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('/pulls'))).toBe(false);
  });

  it('compares with a local dashboard checkout', () => {
    const worktree = mkdtempSync(join(tmpdir(), 'arrakis-dashboard-'));
    directories.push(worktree);
    mkdirSync(join(worktree, OTHER_DIRECTORY), { recursive: true });
    writeFileSync(join(worktree, OTHER_DIRECTORY, 'updater.mjs'), 'hello\n');
    const local = copy({ 'updater.mjs': gitBlobSha(Buffer.from('hello\n')) });
    expect(checkAgainstWorktree(local, worktree).ok).toBe(true);
    const changed = checkAgainstWorktree(copy({ 'updater.mjs': 'other' }), worktree);
    expect(changed.ok).toBe(false);
    expect(changed.message).toContain('updater.mjs differs');
  });

  it('also covers the shared bot API examples', () => {
    expect(SHARED_COPIES).toContainEqual({
      name: 'bot API examples',
      local: 'tests/fixtures/bot-api',
      other: 'tests/fixtures/bot-api',
    });
    expect(SHARED_COPIES).toContainEqual({ name: 'updater', local: LOCAL_DIRECTORY, other: OTHER_DIRECTORY });
  });

  it("compares the bot API examples with the dashboard's copy on GitHub", async () => {
    const directory = 'tests/fixtures/bot-api';
    const fetchImpl = github(
      { main: { 'stats.json': 'old' }, 'sha-9': { 'stats.json': 'new' } },
      [{ number: 9, sha: 'sha-9' }],
      directory,
    );
    const options = { fetchImpl: fetchImpl as typeof fetch, localDirectory: directory, otherDirectory: directory };
    const matching = await checkUpdaterSync({ local: copy({ 'stats.json': 'old' }), ...options });
    expect(matching).toEqual({ ok: true, message: `${directory}/ matches ${OTHER_REPOSITORY} ${directory}/ on main.` });
    const waiting = await checkUpdaterSync({ local: copy({ 'stats.json': 'new' }), ...options });
    expect(waiting.message).toContain('open pull request #9');
    const drifted = await checkUpdaterSync({ local: copy({ 'stats.json': 'mine' }), ...options });
    expect(drifted.ok).toBe(false);
    expect(drifted.message).toContain(`${directory}/ is not identical`);
    expect(drifted.message).toContain('stats.json differs');
  });

  it('checks every shared folder against a local dashboard checkout', async () => {
    const base = mkdtempSync(join(tmpdir(), 'arrakis-here-'));
    const worktree = mkdtempSync(join(tmpdir(), 'arrakis-dashboard-'));
    directories.push(base, worktree);
    const copies = [
      { name: 'updater', local: 'here/updater', other: 'there/updater' },
      { name: 'bot API examples', local: 'fixtures', other: 'fixtures' },
    ];
    const write = (root: string, path: string, text: string) => {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    write(base, 'here/updater/updater.mjs', 'same\n');
    write(worktree, 'there/updater/updater.mjs', 'same\n');
    write(base, 'fixtures/stats.json', '{}\n');
    write(worktree, 'fixtures/stats.json', '{}\n');
    await expect(checkSharedCopies({ root: base, worktree, copies })).resolves.toMatchObject({ ok: true });

    write(worktree, 'fixtures/stats.json', '{ "changed": true }\n');
    const drifted = await checkSharedCopies({ root: base, worktree, copies });
    expect(drifted.ok).toBe(false);
    expect(drifted.results.map(({ name, ok }: { name: string; ok: boolean }) => [name, ok])).toEqual([
      ['updater', true],
      ['bot API examples', false],
    ]);
    expect(drifted.results[1]?.message).toContain('stats.json differs');

    const missing = await checkSharedCopies({
      root: base,
      worktree,
      copies: [{ name: 'gone', local: 'nowhere', other: 'fixtures' }],
    });
    expect(missing.ok).toBe(false);
  });

  it('keeps the committed updater non-empty', () => {
    expect(readLocalCopy(LOCAL_DIRECTORY).size).toBeGreaterThan(0);
  });

  it('keeps the committed bot API examples non-empty', () => {
    expect(readLocalCopy('tests/fixtures/bot-api').size).toBeGreaterThan(0);
  });
});
