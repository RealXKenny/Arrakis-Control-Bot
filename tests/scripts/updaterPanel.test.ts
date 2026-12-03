import { createHmac } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  UpdateError,
  rateLimitRetryAt,
  updaterSettings,
  validWebhookSignature,
  webhookRelease,
  // @ts-expect-error The updater is a dependency-free ESM script shared by the bot and the dashboard.
} from '../../scripts/updater/updater.mjs';
import {
  applicationEnvironment,
  currentEnvironment,
  loadReleaseEgg,
  planSync,
  pterodactylSettings,
  syncPanel,
  // @ts-expect-error The updater is a dependency-free ESM script shared by the bot and the dashboard.
} from '../../scripts/updater/pterodactyl.mjs';

const repository = 'RealXKenny/Arrakis-Control-Bot';
const uuid = '1a2b3c4d-1111-2222-3333-444455556666';
const appKey = 'ptla_' + 'a'.repeat(43);
const clientKey = 'ptlc_' + 'b'.repeat(43);

describe('rate limits', () => {
  const response = (status: number, headers: Record<string, string>) => new Response(null, { status, headers });
  it('waits for retry-after or the rate-limit reset, and only for rate-limit answers', () => {
    const now = 1_000_000;
    expect(rateLimitRetryAt(response(403, { 'retry-after': '120' }), now)).toBe(now + 120_000);
    expect(rateLimitRetryAt(response(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((now + 600_000) / 1000) }), now)).toBe(now + 601_000);
    expect(rateLimitRetryAt(response(429, {}), now)).toBe(now + 60_000);
    expect(rateLimitRetryAt(response(403, { 'x-ratelimit-remaining': '12' }), now)).toBeNull();
    expect(rateLimitRetryAt(response(500, { 'retry-after': '5' }), now)).toBeNull();
  });
});

describe('release webhook', () => {
  const secret = 's'.repeat(40);
  const sign = (body: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  const payload = (overrides: Record<string, unknown> = {}) => ({
    action: 'published',
    repository: { full_name: repository },
    release: { tag_name: 'v2.0.15', draft: false, prerelease: false },
    ...overrides,
  });

  it('accepts only a correct signature', () => {
    const body = JSON.stringify(payload());
    expect(validWebhookSignature(secret, Buffer.from(body), sign(body))).toBe(true);
    expect(validWebhookSignature(secret, Buffer.from(body + ' '), sign(body))).toBe(false);
    expect(validWebhookSignature(secret, Buffer.from(body), 'sha256=zz')).toBe(false);
    expect(validWebhookSignature(secret, Buffer.from(body), undefined)).toBe(false);
    expect(validWebhookSignature('', Buffer.from(body), sign(body))).toBe(false);
  });

  it('reads a published release of this repository only', () => {
    expect(webhookRelease('release', payload(), repository)).toBe('2.0.15');
    expect(webhookRelease('release', payload({ repository: { full_name: repository.toLowerCase() } }), repository)).toBe('2.0.15');
    expect(webhookRelease('push', payload(), repository)).toBeNull();
    expect(webhookRelease('release', payload({ action: 'edited' }), repository)).toBeNull();
    expect(webhookRelease('release', payload({ repository: { full_name: 'someone/else' } }), repository)).toBeNull();
    expect(webhookRelease('release', payload({ release: { tag_name: 'v2.0.15', draft: true } }), repository)).toBeNull();
    expect(webhookRelease('release', payload({ release: { tag_name: 'latest' } }), repository)).toBeNull();
  });

  it('needs a secret for the webhook port', () => {
    expect(updaterSettings({ AUTO_UPDATE_WEBHOOK_PORT: '8080', UPDATE_WEBHOOK_SECRET: secret })).toMatchObject({
      webhookPort: 8080,
      webhookSecret: secret,
    });
    expect(() => updaterSettings({ AUTO_UPDATE_WEBHOOK_PORT: '8080' })).toThrow(UpdateError);
    expect(() => updaterSettings({ AUTO_UPDATE_WEBHOOK_PORT: 'abc', UPDATE_WEBHOOK_SECRET: secret })).toThrow(UpdateError);
    expect(updaterSettings({}).webhookPort).toBeNull();
  });
});

describe('Pterodactyl panel integration', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'arrakis panel-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const egg = {
    startup: 'cd /home/container && exec node supervisor.mjs',
    docker_images: { 'Node.js 22': 'ghcr.io/ptero-eggs/yolks:nodejs_22' },
    variables: [{ env_variable: 'TOKEN' }, { env_variable: 'NEW_SETTING' }],
  };
  const server = (overrides: Record<string, unknown> = {}) => ({
    id: 7,
    uuid,
    identifier: '1a2b3c4d',
    egg: 15,
    container: { image: 'ghcr.io/pterodactyl/yolks:nodejs_22', startup_command: egg.startup, skip_scripts: false },
    relationships: {
      variables: {
        data: [
          { attributes: { env_variable: 'TOKEN', server_value: 'secret-token', default_value: '' } },
          { attributes: { env_variable: 'MODE', server_value: null, default_value: 'auto' } },
        ],
      },
    },
    ...overrides,
  });

  it('is off without settings and validates what is set', () => {
    expect(pterodactylSettings({})).toBeNull();
    expect(pterodactylSettings({ PTERODACTYL_URL: 'https://panel.example.com', PTERODACTYL_SYNC: 'false' })).toBeNull();
    expect(
      pterodactylSettings({ PTERODACTYL_URL: 'https://panel.example.com/', PTERODACTYL_APPLICATION_KEY: appKey, P_SERVER_UUID: uuid }),
    ).toMatchObject({ panel: 'https://panel.example.com', applicationKey: appKey, clientKey: null, serverUuid: uuid });
    expect(pterodactylSettings({ PTERODACTYL_URL: 'http://192.168.1.5', PTERODACTYL_APPLICATION_KEY: appKey, P_SERVER_UUID: uuid })?.panel).toBe('http://192.168.1.5');
    expect(() => pterodactylSettings({ PTERODACTYL_URL: 'http://panel.example.com', PTERODACTYL_APPLICATION_KEY: appKey, P_SERVER_UUID: uuid })).toThrow();
    expect(() => pterodactylSettings({ PTERODACTYL_APPLICATION_KEY: appKey, P_SERVER_UUID: uuid })).toThrow();
    expect(() => pterodactylSettings({ PTERODACTYL_URL: 'https://panel.example.com', PTERODACTYL_APPLICATION_KEY: 'bad key', P_SERVER_UUID: uuid })).toThrow();
    expect(() => pterodactylSettings({ PTERODACTYL_URL: 'https://panel.example.com', PTERODACTYL_APPLICATION_KEY: appKey })).toThrow();
  });

  it('never hands the panel keys to the application', () => {
    const env = applicationEnvironment({ PTERODACTYL_APPLICATION_KEY: appKey, PTERODACTYL_CLIENT_KEY: clientKey, TOKEN: 'x' });
    expect(env).toEqual({ TOKEN: 'x' });
  });

  it('plans an image and startup change and names variables the panel egg lacks', () => {
    expect(planSync(egg, server())).toEqual({
      image: 'ghcr.io/ptero-eggs/yolks:nodejs_22',
      startup: null,
      missingVariables: ['NEW_SETTING'],
    });
    const current = server({ container: { image: 'ghcr.io/ptero-eggs/yolks:nodejs_22', startup_command: 'node old.js' } });
    expect(planSync(egg, current)).toMatchObject({ image: null, startup: egg.startup });
    expect(currentEnvironment(server())).toEqual({ TOKEN: 'secret-token', MODE: 'auto' });
  });

  it('loads the release egg from JSON and refuses paths outside the install', async () => {
    await mkdir(path.join(root, 'pterodactyl'));
    await writeFile(path.join(root, 'pterodactyl', 'egg.json'), JSON.stringify(egg));
    expect(await loadReleaseEgg(root, { egg: 'pterodactyl/egg.json' })).toEqual(egg);
    expect(await loadReleaseEgg(root, {})).toBeNull();
    await expect(loadReleaseEgg(root, { egg: '../egg.json' })).rejects.toThrow();
    await expect(loadReleaseEgg(root, { egg: '/etc/egg.json' })).rejects.toThrow();
  });

  it('updates the startup settings with every value unchanged and restarts once', async () => {
    await mkdir(path.join(root, 'pterodactyl'));
    await writeFile(path.join(root, 'pterodactyl', 'egg.json'), JSON.stringify(egg));
    const calls: { method: string; url: string; body: unknown; auth: string }[] = [];
    const fetchImpl = (url: string, init: RequestInit) => {
      calls.push({
        method: init.method ?? 'GET',
        url,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        auth: String((init.headers as Record<string, string>).Authorization),
      });
      if (url.includes('/api/application/servers?')) return Promise.resolve(Response.json({ data: [{ attributes: server() }] }));
      if (url.endsWith('/power')) return Promise.resolve(new Response(null, { status: 204 }));
      return Promise.resolve(Response.json({ attributes: {} }));
    };
    const settings = { panel: 'https://panel.example.com', applicationKey: appKey, clientKey, serverUuid: uuid };
    const lines: string[] = [];
    const options = { root, config: { egg: 'pterodactyl/egg.json' }, version: '2.0.14', settings, log: (line: string) => lines.push(line), fetchImpl };

    expect(await syncPanel(options)).toEqual({ changed: true, restarting: true });
    expect(calls.map((call) => `${call.method} ${call.url.replace('https://panel.example.com', '')}`)).toEqual([
      `GET /api/application/servers?filter[uuid]=${uuid}&include=variables`,
      'PATCH /api/application/servers/7/startup',
      'POST /api/client/servers/1a2b3c4d/power',
    ]);
    expect(calls[1].body).toEqual({
      startup: egg.startup,
      environment: { TOKEN: 'secret-token', MODE: 'auto' },
      egg: 15,
      image: 'ghcr.io/ptero-eggs/yolks:nodejs_22',
      skip_scripts: false,
    });
    expect(calls[1].auth).toBe(`Bearer ${appKey}`);
    expect(calls[2].auth).toBe(`Bearer ${clientKey}`);
    expect(lines.join('\n')).toContain('NEW_SETTING');

    // A panel that keeps the old image must not cause a restart loop.
    calls.length = 0;
    expect(await syncPanel(options)).toEqual({ changed: true, restarting: false });
    expect(calls.some((call) => call.url.endsWith('/power'))).toBe(false);
    expect(JSON.parse(await readFile(path.join(root, '.arrakis', 'pterodactyl.json'), 'utf8')).restartedFor).toContain('2.0.14');
  });

  it('does nothing when the panel already matches', async () => {
    await mkdir(path.join(root, 'pterodactyl'));
    await writeFile(path.join(root, 'pterodactyl', 'egg.json'), JSON.stringify({ ...egg, variables: [] }));
    const matching = server({ container: { image: egg.docker_images['Node.js 22'], startup_command: egg.startup } });
    const methods: string[] = [];
    const fetchImpl = (_url: string, init: RequestInit) => {
      methods.push(init.method ?? 'GET');
      return Promise.resolve(Response.json({ data: [{ attributes: matching }] }));
    };
    const settings = { panel: 'https://panel.example.com', applicationKey: appKey, clientKey, serverUuid: uuid };
    const result = await syncPanel({ root, config: { egg: 'pterodactyl/egg.json' }, version: '2.0.14', settings, log: () => undefined, fetchImpl });
    expect(result).toEqual({ changed: false, restarting: false });
    expect(methods).toEqual(['GET']);
  });
});
