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
  asksForRecaptcha,
  currentEnvironment,
  eggChanges,
  importEggAsAdmin,
  isReleaseEgg,
  loadReleaseEgg,
  planSync,
  pterodactylSettings,
  signInFailure,
  syncEgg,
  syncPanel,
  totpCode,
  versionedEgg,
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

describe('egg updates', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'arrakis egg-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const releaseEgg = versionedEgg(
    {
      name: 'Arrakis Control',
      author: 'realxkenny@users.noreply.github.com',
      description: 'Arrakis Control app.',
      startup: 'cd /home/container && exec node supervisor.mjs',
      docker_images: { 'Node.js 22': 'ghcr.io/ptero-eggs/yolks:nodejs_22' },
      config: { stop: '^C' },
      scripts: { installation: { script: '#!/bin/bash\necho install', container: 'node:22-bookworm', entrypoint: 'bash' } },
      variables: [
        { name: 'Token', description: 'Bot token.', env_variable: 'TOKEN', default_value: '', user_viewable: true, user_editable: true, rules: 'required|string' },
        { name: 'New', description: 'New setting.', env_variable: 'NEW_SETTING', default_value: 'on', user_viewable: true, user_editable: true, rules: 'nullable|string' },
      ],
    },
    '2.0.20',
  );
  const panelEgg = (overrides: Record<string, unknown> = {}) => ({
    id: 15,
    uuid: '9f8e7d6c-0000-1111-2222-333344445555',
    name: 'Arrakis Control',
    author: 'realxkenny@users.noreply.github.com',
    description: 'Arrakis Control app. Release 2.0.19.',
    startup: releaseEgg.startup,
    docker_images: releaseEgg.docker_images,
    config: { stop: '^C' },
    script: { install: '#!/bin/bash\necho install', container: 'node:22-bookworm' },
    relationships: {
      variables: {
        data: [
          { attributes: { name: 'Token', description: 'Bot token.', env_variable: 'TOKEN', default_value: '', user_viewable: false, user_editable: false, rules: 'required|string' } },
          { attributes: { name: 'Old', description: 'Gone.', env_variable: 'OLD_SETTING', default_value: '', user_viewable: true, user_editable: true, rules: 'nullable|string' } },
        ],
      },
    },
    ...overrides,
  });
  const base = { panel: 'https://panel.example.com', applicationKey: appKey, clientKey: null, serverUuid: uuid, eggSync: true, admin: null };

  it('stamps the release into the description once and names every difference', () => {
    expect(releaseEgg.description).toBe('Arrakis Control app. Release 2.0.20.');
    expect(versionedEgg(releaseEgg, '2.0.21').description).toBe('Arrakis Control app. Release 2.0.21.');
    const variables = panelEgg().relationships.variables.data.map((entry) => entry.attributes);
    expect(eggChanges(releaseEgg, panelEgg(), variables)).toEqual([
      'release number 2.0.19',
      'new variables NEW_SETTING',
      'changed variables TOKEN',
      'removed variables OLD_SETTING',
    ]);
    expect(eggChanges(releaseEgg, panelEgg(), variables, { description: true })[0]).toBe('release number 2.0.19');
    expect(eggChanges(releaseEgg, panelEgg({ description: 'Arrakis Control app.' }), variables)[0]).toBe('no release number');
    const same = releaseEgg.variables.map((variable: { rules: string }) => ({ ...variable, rules: variable.rules.split('|') }));
    expect(eggChanges(releaseEgg, panelEgg({ description: releaseEgg.description }), same, { description: true })).toEqual([]);
    expect(isReleaseEgg(panelEgg({ name: 'Renamed' }), releaseEgg)).toBe(true);
    expect(isReleaseEgg({ name: 'Generic Node.js', author: 'parker@parkervcp.com' }, releaseEgg)).toBe(false);
  });

  it('computes RFC 6238 codes', () => {
    expect(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082');
    expect(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1_111_111_109_000)).toBe('081804');
  });

  it('imports the release egg through the Pelican API under the same UUID', async () => {
    const calls: { method: string; url: string; body: string }[] = [];
    const fetchImpl = (url: string, init: RequestInit) => {
      calls.push({ method: init.method ?? 'GET', url: url.replace('https://panel.example.com', ''), body: String(init.body ?? '') });
      if (url.includes('/eggs/15?')) return Promise.resolve(Response.json({ attributes: panelEgg() }));
      return Promise.resolve(Response.json({ attributes: {} }, { status: 201 }));
    };
    const lines: string[] = [];
    const server = { id: 7, uuid, egg: 15 };
    const result = await syncEgg({ root, settings: base, server, releaseEgg, version: '2.0.20', log: (line: string) => lines.push(line), fetchImpl });
    expect(result).toEqual({ updated: true });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET /api/application/eggs/15?include=variables',
      'POST /api/application/eggs/import',
    ]);
    expect(calls[1].body).not.toContain('\n');
    expect(JSON.parse(calls[1].body)).toMatchObject({ uuid: panelEgg().uuid, description: 'Arrakis Control app. Release 2.0.20.' });
    expect(lines.join('\n')).toContain('updated to 2.0.20');
  });

  it('leaves a foreign egg alone and does nothing with egg sync off', async () => {
    const methods: string[] = [];
    const fetchImpl = (_url: string, init: RequestInit) => {
      methods.push(init.method ?? 'GET');
      return Promise.resolve(Response.json({ attributes: panelEgg({ name: 'Generic Node.js', author: 'someone@example.com' }) }));
    };
    const lines: string[] = [];
    const server = { id: 7, uuid, egg: 15 };
    expect(await syncEgg({ root, settings: base, server, releaseEgg, version: '2.0.20', log: (line: string) => lines.push(line), fetchImpl })).toEqual({ updated: false });
    expect(methods).toEqual(['GET']);
    expect(lines.join('\n')).toContain('left alone');
    methods.length = 0;
    expect(await syncEgg({ root, settings: { ...base, eggSync: false }, server, releaseEgg, version: '2.0.20', log: () => undefined, fetchImpl })).toEqual({ updated: false });
    expect(methods).toEqual([]);
  });

  it('on Pterodactyl without an admin sign-in writes the egg file and reports once', async () => {
    const fetchImpl = () => Promise.resolve(Response.json({ attributes: panelEgg() }));
    const lines: string[] = [];
    const server = { id: 7, uuid, egg: 15, nest: 5 };
    const options = { root, settings: base, server, releaseEgg, version: '2.0.20', log: (line: string) => lines.push(line), fetchImpl };
    expect(await syncEgg(options)).toEqual({ updated: false });
    expect(await syncEgg(options)).toEqual({ updated: false });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('PTERODACTYL_ADMIN_USER');
    expect(JSON.parse(await readFile(path.join(root, '.arrakis', 'pterodactyl-egg.json'), 'utf8')).description).toContain('2.0.20');
  });

  it('on Pterodactyl signs in to the admin area with two-factor, imports the egg, checks it and signs out', async () => {
    const admin = { user: 'admin', password: 'hunter2-long-password', totpSecret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' };
    const settings = { ...base, admin };
    const calls: { method: string; url: string; headers: Record<string, string>; body: unknown }[] = [];
    let imported = false;
    const cookie = (name: string, value: string) => `${name}=${value}; path=/; secure; samesite=lax`;
    const fetchImpl = (url: string, init: RequestInit) => {
      const route = url.replace('https://panel.example.com', '');
      calls.push({ method: init.method ?? 'GET', url: route, headers: init.headers as Record<string, string>, body: init.body });
      const headers = new Headers();
      if (route === '/auth/login' && init.method === 'GET') {
        headers.append('set-cookie', cookie('XSRF-TOKEN', 'abc%3D'));
        headers.append('set-cookie', cookie('pterodactyl_session', 's1'));
        return Promise.resolve(new Response('<html></html>', { headers }));
      }
      if (route === '/auth/login') {
        headers.append('set-cookie', cookie('pterodactyl_session', 's2'));
        return Promise.resolve(Response.json({ data: { complete: false, confirmation_token: 't'.repeat(64) } }, { headers }));
      }
      if (route === '/auth/login/checkpoint') {
        headers.append('set-cookie', cookie('XSRF-TOKEN', 'def'));
        headers.append('set-cookie', cookie('pterodactyl_session', 's3'));
        return Promise.resolve(Response.json({ data: { complete: true, intended: '/' } }, { headers }));
      }
      if (route === '/admin/nests/egg/15') {
        imported = true;
        return Promise.resolve(new Response(null, { status: 302, headers: { location: 'https://panel.example.com/admin/nests/egg/15' } }));
      }
      if (route === '/auth/logout') return Promise.resolve(new Response(null, { status: 204 }));
      const after = imported
        ? panelEgg({ description: releaseEgg.description, relationships: { variables: { data: releaseEgg.variables.map((attributes: unknown) => ({ attributes })) } } })
        : panelEgg();
      return Promise.resolve(Response.json({ attributes: after }));
    };
    const lines: string[] = [];
    const server = { id: 7, uuid, egg: 15, nest: 5 };
    const result = await syncEgg({ root, settings, server, releaseEgg, version: '2.0.20', log: (line: string) => lines.push(line), fetchImpl });
    expect(lines.join('\n')).toContain('updated to 2.0.20');
    expect(result).toEqual({ updated: true });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET /api/application/nests/5/eggs/15?include=variables',
      'GET /auth/login',
      'POST /auth/login',
      'POST /auth/login/checkpoint',
      'POST /admin/nests/egg/15',
      'POST /auth/logout',
      'GET /api/application/nests/5/eggs/15?include=variables',
    ]);
    expect(calls[2].headers['X-XSRF-TOKEN']).toBe('abc=');
    expect(JSON.parse(String(calls[2].body))).toEqual({ user: 'admin', password: admin.password });
    expect(JSON.parse(String(calls[3].body)).authentication_code).toMatch(/^\d{6}$/);
    expect(calls[4].headers.Cookie).toBe('XSRF-TOKEN=def; pterodactyl_session=s3');
    const form = calls[4].body as FormData;
    expect(form.get('_method')).toBe('PUT');
    expect(JSON.parse(await (form.get('import_file') as Blob).text())).toMatchObject({ name: 'Arrakis Control' });
  });

  it('stops at a reCAPTCHA or wrong password, says why and waits before trying again', async () => {
    const settings = { ...base, admin: { user: 'admin', password: 'wrong', totpSecret: null } };
    let signIns = 0;
    const fetchImpl = (url: string, init: RequestInit) => {
      const route = url.replace('https://panel.example.com', '');
      if (route === '/auth/login' && init.method === 'GET')
        return Promise.resolve(new Response('', { headers: { 'set-cookie': 'XSRF-TOKEN=abc; path=/' } }));
      if (route === '/auth/login') {
        signIns += 1;
        return Promise.resolve(Response.json({ errors: [{ detail: 'Failed to validate reCAPTCHA data.' }] }, { status: 400 }));
      }
      return Promise.resolve(Response.json({ attributes: panelEgg() }));
    };
    const lines: string[] = [];
    const server = { id: 7, uuid, egg: 15, nest: 5 };
    const options = { root, settings, server, releaseEgg, version: '2.0.20', log: (line: string) => lines.push(line), fetchImpl };
    expect(await syncEgg(options)).toEqual({ updated: false });
    expect(await syncEgg(options)).toEqual({ updated: false });
    expect(signIns).toBe(1);
    expect(lines.join('\n')).toContain('reCAPTCHA');
  });


  it('stops before posting the password when the sign-in page says reCAPTCHA is on', async () => {
    const settings = { ...base, admin: { user: 'admin', password: 'hunter2-long-password', totpSecret: null } };
    const posts: string[] = [];
    // Pterodactyl 1.x prints its site configuration into the sign-in page; reCAPTCHA is on by default there.
    const page =
      '<script>window.SiteConfiguration = {"name":"Panel","locale":"en","recaptcha":{"enabled":true,"siteKey":"k"}};</script>';
    const fetchImpl = (url: string, init: RequestInit) => {
      const route = url.replace('https://panel.example.com', '');
      if (init.method === 'POST') posts.push(route);
      if (route === '/auth/login' && init.method === 'GET')
        return Promise.resolve(new Response(page, { headers: { 'set-cookie': 'XSRF-TOKEN=abc; path=/' } }));
      return Promise.resolve(Response.json({ attributes: panelEgg() }));
    };
    const lines: string[] = [];
    const server = { id: 7, uuid, egg: 15, nest: 5 };
    const options = {
      root,
      settings,
      server,
      releaseEgg,
      version: '2.0.20',
      log: (line: string) => lines.push(line),
      fetchImpl,
    };
    expect(await syncEgg(options)).toEqual({ updated: false });
    expect(posts).toEqual([]);
    expect(lines.join('\n')).toContain('asks for a reCAPTCHA at sign-in');
    expect(lines.join('\n')).not.toMatch(/user (and|or) password/);
    expect(asksForRecaptcha(page.replace('"enabled":true', '"enabled":false'))).toBe(false);
    expect(asksForRecaptcha('<html></html>')).toBe(false);
  });

  it('tells a panel server error apart from a wrong password at sign-in', async () => {
    const settings = { ...base, admin: { user: 'admin', password: 'hunter2-long-password', totpSecret: null } };
    const signIn = (answer: Response) => {
      const fetchImpl = (url: string, init: RequestInit) => {
        const route = url.replace('https://panel.example.com', '');
        if (route === '/auth/login' && init.method === 'GET')
          return Promise.resolve(new Response('<html></html>', { headers: { 'set-cookie': 'XSRF-TOKEN=abc; path=/' } }));
        if (route === '/auth/login') return Promise.resolve(answer);
        return Promise.resolve(new Response(null, { status: 204 }));
      };
      return importEggAsAdmin({ settings, eggId: 15, releaseEgg, fetchImpl }).then(
        () => 'signed in',
        (error: Error) => error.message,
      );
    };
    // What Pterodactyl 1.15 answers when its reCAPTCHA check crashes (FailedCaptcha gets a null domain).
    const crash = await signIn(
      Response.json(
        {
          errors: [
            {
              code: 'TypeError',
              status: '500',
              detail: 'An unexpected error was encountered while processing this request, please try again.',
            },
          ],
        },
        { status: 500 },
      ),
    );
    expect(crash).toContain('server error while signing in (500 TypeError)');
    expect(crash).toContain('were not checked');
    expect(crash).not.toContain('check PTERODACTYL_ADMIN');
    expect(await signIn(new Response('<html>Bad gateway</html>', { status: 502 }))).toContain('server error while signing in (502)');
    const wrong = await signIn(
      Response.json(
        { errors: [{ code: 'DisplayException', status: '400', detail: 'These credentials do not match our records.' }] },
        { status: 400 },
      ),
    );
    expect(wrong).toBe(
      'the panel rejected the admin user or password (400); check PTERODACTYL_ADMIN_USER and PTERODACTYL_ADMIN_PASSWORD',
    );
    expect(await signIn(new Response(null, { status: 419 }))).toContain('did not accept the sign-in session (419');
    expect(await signIn(new Response(null, { status: 429 }))).toContain('limiting sign-in attempts');
    expect(signInFailure(500, { errors: [{ code: '<script>' }] })).toContain('(500)');
    expect(signInFailure(404, null)).toBe('the panel refused the admin sign-in (404)');
  });
  it('on Pterodactyl 2 imports the egg through the Admin API with a root administrator client key', async () => {
    const calls: { method: string; url: string; headers: Record<string, string>; body: unknown }[] = [];
    let imported = false;
    const fetchImpl = (url: string, init: RequestInit) => {
      const route = url.replace('https://panel.example.com', '');
      const method = init.method ?? 'GET';
      calls.push({ method, url: route, headers: init.headers as Record<string, string>, body: init.body });
      if (route === '/api/application/eggs/import')
        return Promise.resolve(
          Response.json(
            {
              errors: [
                {
                  detail:
                    'The POST method is not supported for route api/application/eggs/import. Supported methods: GET, HEAD.',
                },
              ],
            },
            { status: 405 },
          ),
        );
      if (route === '/api/admin/eggs/15/import') {
        imported = true;
        return Promise.resolve(Response.json({ object: 'egg', attributes: {} }));
      }
      const after = imported
        ? panelEgg({
            description: releaseEgg.description,
            relationships: { variables: { data: releaseEgg.variables.map((attributes: unknown) => ({ attributes })) } },
          })
        : panelEgg();
      return Promise.resolve(Response.json({ attributes: after }));
    };
    const lines: string[] = [];
    const result = await syncEgg({
      root,
      settings: { ...base, clientKey },
      server: { id: 7, uuid, egg: 15, nest: null },
      releaseEgg,
      version: '2.0.20',
      log: (line: string) => lines.push(line),
      fetchImpl,
    });
    expect(result).toEqual({ updated: true });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET /api/application/eggs/15?include=variables',
      'POST /api/application/eggs/import',
      'POST /api/admin/eggs/15/import',
      'GET /api/application/eggs/15?include=variables',
    ]);
    expect(calls[2].headers.Authorization).toBe(`Bearer ${clientKey}`);
    expect(calls[2].headers['Content-Type']).toBeUndefined();
    const form = calls[2].body as FormData;
    expect(JSON.parse(await (form.get('import_file') as Blob).text())).toMatchObject({
      name: 'Arrakis Control',
      uuid: panelEgg().uuid,
      description: 'Arrakis Control app. Release 2.0.20.',
    });
    expect(lines).toEqual([expect.stringContaining('updated to 2.0.20')]);
  });

  it('on Pterodactyl 2 reads the egg without the removed nest routes and names a refused client key once', async () => {
    const routes: string[] = [];
    const fetchImpl = (url: string, init: RequestInit) => {
      const route = url.replace('https://panel.example.com', '');
      routes.push(`${init.method ?? 'GET'} ${route}`);
      if (route.startsWith('/api/application/nests/'))
        return Promise.resolve(Response.json({ errors: [{ detail: 'Not found' }] }, { status: 404 }));
      if (route === '/api/admin/eggs/15/import')
        return Promise.resolve(Response.json({ errors: [{ detail: 'Forbidden' }] }, { status: 403 }));
      return Promise.resolve(Response.json({ attributes: panelEgg() }));
    };
    const lines: string[] = [];
    const options = {
      root,
      settings: { ...base, clientKey },
      // A server made on Pterodactyl 1.x still names its nest after the upgrade to 2.
      server: { id: 7, uuid, egg: 15, nest: 5 },
      releaseEgg,
      version: '2.0.20',
      log: (line: string) => lines.push(line),
      fetchImpl,
    };
    expect(await syncEgg(options)).toEqual({ updated: false });
    expect(routes).toEqual([
      'GET /api/application/nests/5/eggs/15?include=variables',
      'GET /api/application/eggs/15?include=variables',
      'POST /api/admin/eggs/15/import',
    ]);
    expect(await syncEgg(options)).toEqual({ updated: false });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('root administrator');
    expect(lines[1]).toContain('Pterodactyl 2 updates eggs only through its Admin API');
    expect(
      JSON.parse(await readFile(path.join(root, '.arrakis', 'pterodactyl-egg.json'), 'utf8')).description,
    ).toContain('2.0.20');
  });

  it('on Pterodactyl 2 without keys for its Admin API explains the manual import once, as information', async () => {
    const posts: string[] = [];
    const fetchImpl = (url: string, init: RequestInit) => {
      const route = url.replace('https://panel.example.com', '');
      if (init.method === 'POST') {
        posts.push(route);
        return Promise.resolve(Response.json({}, { status: 405 }));
      }
      return Promise.resolve(Response.json({ attributes: panelEgg() }));
    };
    const lines: string[] = [];
    const options = {
      root,
      settings: base,
      server: { id: 7, uuid, egg: 15 },
      releaseEgg,
      version: '2.0.20',
      log: (line: string) => lines.push(line),
      fetchImpl,
    };
    expect(await syncEgg(options)).toEqual({ updated: false });
    expect(await syncEgg(options)).toEqual({ updated: false });
    expect(posts).toEqual(['/api/application/eggs/import', '/api/application/eggs/import']);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('PTERODACTYL_CLIENT_KEY');
    expect(lines[0]).toContain('.arrakis/pterodactyl-egg.json');
    // The supervisor prints a line as a warning when it reads like trouble; this one is advice.
    expect(lines[0]).not.toMatch(/\b(fail|failed|could not|did not|unavailable)\b/i);
    // The panel egg already carries this release's number: nothing to import, so nothing to say.
    const sameEgg = panelEgg({
      description: 'Arrakis Control app. Release 2.0.20.',
      relationships: { variables: { data: releaseEgg.variables.map((attributes: unknown) => ({ attributes })) } },
    });
    lines.length = 0;
    expect(
      await syncEgg({
        ...options,
        version: '2.0.20',
        fetchImpl: (_url: string, init: RequestInit) =>
          Promise.resolve(
            init.method === 'POST' ? Response.json({}, { status: 405 }) : Response.json({ attributes: sameEgg }),
          ),
      }),
    ).toEqual({ updated: false });
    expect(lines).toEqual([]);
  });

  it('on Pterodactyl 2 signs in and imports the egg through the Admin API with the session', async () => {
    const settings = { ...base, admin: { user: 'admin', password: 'hunter2-long-password', totpSecret: null } };
    const calls: { method: string; url: string; headers: Record<string, string>; body: unknown }[] = [];
    let imported = false;
    const fetchImpl = (url: string, init: RequestInit) => {
      const route = url.replace('https://panel.example.com', '');
      calls.push({
        method: init.method ?? 'GET',
        url: route,
        headers: init.headers as Record<string, string>,
        body: init.body,
      });
      if (route === '/auth/login' && init.method === 'GET') return Promise.resolve(new Response('<html></html>'));
      if (route === '/sanctum/csrf-cookie')
        return Promise.resolve(
          new Response(null, {
            status: 204,
            headers: { 'set-cookie': 'XSRF-TOKEN=abc%3D; path=/; secure; samesite=lax' },
          }),
        );
      if (route === '/auth/login')
        return Promise.resolve(
          Response.json(
            { data: { complete: true, intended: '/' } },
            { headers: { 'set-cookie': 'pterodactyl_session=s2; path=/; secure' } },
          ),
        );
      if (route === '/api/admin/eggs/15/import') {
        imported = true;
        return Promise.resolve(Response.json({ object: 'egg', attributes: {} }));
      }
      if (route === '/auth/logout') return Promise.resolve(new Response(null, { status: 204 }));
      if (route === '/api/application/eggs/import') return Promise.resolve(Response.json({}, { status: 405 }));
      const after = imported
        ? panelEgg({
            description: releaseEgg.description,
            relationships: { variables: { data: releaseEgg.variables.map((attributes: unknown) => ({ attributes })) } },
          })
        : panelEgg();
      return Promise.resolve(Response.json({ attributes: after }));
    };
    const lines: string[] = [];
    const result = await syncEgg({
      root,
      settings,
      server: { id: 7, uuid, egg: 15 },
      releaseEgg,
      version: '2.0.20',
      log: (line: string) => lines.push(line),
      fetchImpl,
    });
    expect(lines.join('\n')).toContain('updated to 2.0.20');
    expect(result).toEqual({ updated: true });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET /api/application/eggs/15?include=variables',
      'POST /api/application/eggs/import',
      'GET /auth/login',
      'GET /sanctum/csrf-cookie',
      'POST /auth/login',
      'POST /api/admin/eggs/15/import',
      'POST /auth/logout',
      'GET /api/application/eggs/15?include=variables',
    ]);
    const upload = calls[5];
    expect(upload.headers['X-XSRF-TOKEN']).toBe('abc=');
    expect(upload.headers.Origin).toBe('https://panel.example.com');
    expect(upload.headers.Cookie).toBe('XSRF-TOKEN=abc%3D; pterodactyl_session=s2');
    const form = upload.body as FormData;
    expect(form.get('_method')).toBeNull();
    expect(JSON.parse(await (form.get('import_file') as Blob).text())).toMatchObject({ name: 'Arrakis Control' });
  });

  it('validates the admin settings and keeps them away from the application', () => {
    const env = { PTERODACTYL_URL: 'https://panel.example.com', PTERODACTYL_APPLICATION_KEY: appKey, P_SERVER_UUID: uuid };
    expect(pterodactylSettings(env)).toMatchObject({ eggSync: true, admin: null });
    expect(pterodactylSettings({ ...env, PTERODACTYL_EGG_SYNC: 'false' })?.eggSync).toBe(false);
    expect(pterodactylSettings({ ...env, PTERODACTYL_ADMIN_USER: 'admin', PTERODACTYL_ADMIN_PASSWORD: 'pw', PTERODACTYL_ADMIN_TOTP_SECRET: 'gezd gnbv gy3t qojq' })?.admin).toEqual({
      user: 'admin',
      password: 'pw',
      totpSecret: 'GEZDGNBVGY3TQOJQ',
    });
    expect(() => pterodactylSettings({ ...env, PTERODACTYL_ADMIN_USER: 'admin' })).toThrow();
    expect(() => pterodactylSettings({ ...env, PTERODACTYL_ADMIN_USER: 'a', PTERODACTYL_ADMIN_PASSWORD: 'b', PTERODACTYL_ADMIN_TOTP_SECRET: '123' })).toThrow();
    expect(applicationEnvironment({ PTERODACTYL_ADMIN_USER: 'a', PTERODACTYL_ADMIN_PASSWORD: 'b', PTERODACTYL_ADMIN_TOTP_SECRET: 'c', TOKEN: 'x' })).toEqual({ TOKEN: 'x' });
    expect(typeof importEggAsAdmin).toBe('function');
  });
});
