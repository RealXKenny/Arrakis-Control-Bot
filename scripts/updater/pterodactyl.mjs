/**
 * Optional Pterodactyl panel integration for the update supervisor (shared by the dashboard and the bot; keep both
 * copies identical).
 *
 * After an update, the server's panel settings can fall behind the release: a new Docker image, a new startup
 * command, or new egg variables. With PTERODACTYL_URL and an application API key the supervisor brings the server's
 * startup command and Docker image in line with the egg that ships inside the verified release, and with a client
 * API key it restarts the server once so the change takes effect. Variable values are never changed: every current
 * value is sent back exactly as the panel holds it. Pterodactyl has no API for editing an egg itself, so variables a
 * newer egg adds are reported by name and the egg is re-imported in the admin area.
 *
 * Nothing here runs without the keys, and a panel that cannot be reached only produces a log line: the application
 * keeps running either way.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { URL, pathToFileURL } from 'node:url';

const KEY = /^[A-Za-z0-9_]{20,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE = /^[a-z0-9][a-z0-9._/-]{0,200}(:[\w.-]{1,128})?(@sha256:[0-9a-f]{64})?$/;
const PRIVATE_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\])$/;
const STATE_FILE = path.join('.arrakis', 'pterodactyl.json');

/** Environment variables only the supervisor needs; the application itself never receives them. */
export const SUPERVISOR_ONLY_ENV = Object.freeze(['PTERODACTYL_APPLICATION_KEY', 'PTERODACTYL_CLIENT_KEY']);

/**
 * Panel settings, or null when the integration is not configured. Throws a plain Error with a readable message for
 * a value that is set but malformed, so the supervisor can say what to fix.
 */
export function pterodactylSettings(env = process.env) {
  const url = String(env.PTERODACTYL_URL ?? '').trim();
  const applicationKey = String(env.PTERODACTYL_APPLICATION_KEY ?? '').trim();
  const clientKey = String(env.PTERODACTYL_CLIENT_KEY ?? '').trim();
  const enabled = !/^(0|false|no|off)$/i.test(String(env.PTERODACTYL_SYNC ?? '').trim());
  if (!url && !applicationKey && !clientKey) return null;
  if (!enabled) return null;
  if (!url) throw new Error('PTERODACTYL_URL is empty, so the panel keys cannot be used');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('PTERODACTYL_URL must be the panel address, such as https://panel.example.com');
  }
  const local = parsed.protocol === 'http:' && PRIVATE_HOST.test(parsed.hostname);
  if ((parsed.protocol !== 'https:' && !local) || parsed.username || parsed.password || parsed.search)
    throw new Error('PTERODACTYL_URL must use https (http only on a private network) and carry no credentials');
  if (applicationKey && !KEY.test(applicationKey)) throw new Error('PTERODACTYL_APPLICATION_KEY is malformed');
  if (clientKey && !KEY.test(clientKey)) throw new Error('PTERODACTYL_CLIENT_KEY is malformed');
  const serverUuid = String(env.P_SERVER_UUID ?? '').trim();
  if (!UUID.test(serverUuid))
    throw new Error('P_SERVER_UUID is missing; the panel integration only works on Pterodactyl');
  return {
    panel: parsed.origin + parsed.pathname.replace(/\/+$/, ''),
    applicationKey: applicationKey || null,
    clientKey: clientKey || null,
    serverUuid,
  };
}

/** The environment the application is started with: everything except the panel keys. */
export function applicationEnvironment(env = process.env) {
  const copy = { ...env };
  for (const name of SUPERVISOR_ONLY_ENV) delete copy[name];
  return copy;
}

/**
 * The egg that ships with the installed release, named by package.json `arrakisRelease.egg`: a JSON file, or a
 * script exporting `createPterodactylEgg()`. Returns null when the release names none.
 */
export async function loadReleaseEgg(root, config) {
  const relative = config?.egg;
  if (!relative) return null;
  if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..'))
    throw new Error('arrakisRelease.egg must be a path inside the install');
  const file = path.join(root, relative);
  if (relative.endsWith('.json')) return JSON.parse(await fs.readFile(file, 'utf8'));
  if (!relative.endsWith('.mjs')) throw new Error('arrakisRelease.egg must be a .json or .mjs file');
  const loaded = await import(pathToFileURL(file).href);
  if (typeof loaded.createPterodactylEgg !== 'function')
    throw new Error(`${relative} does not export createPterodactylEgg()`);
  return loaded.createPterodactylEgg();
}

/**
 * Compare the panel's view of this server with the release egg. Returns what to change (`image`, `startup`, either
 * may be null) and which egg variables the panel does not know yet.
 */
export function planSync(egg, server) {
  const images = Object.values(egg?.docker_images ?? {}).filter(
    (value) => typeof value === 'string' && IMAGE.test(value),
  );
  const currentImage = server.container?.image ?? '';
  const image = images.length && !images.includes(currentImage) ? images[0] : null;
  const startup = typeof egg?.startup === 'string' ? egg.startup.trim() : '';
  const currentStartup = String(server.container?.startup_command ?? '').trim();
  const panelVariables = new Set(serverVariables(server).map((variable) => variable.env_variable));
  const missingVariables = (egg?.variables ?? [])
    .map((variable) => variable?.env_variable)
    .filter((name) => typeof name === 'string' && !panelVariables.has(name));
  return {
    image,
    startup: startup && startup !== currentStartup ? startup : null,
    missingVariables,
  };
}

function serverVariables(server) {
  return (server.relationships?.variables?.data ?? [])
    .map((entry) => entry?.attributes)
    .filter((variable) => variable && typeof variable.env_variable === 'string');
}

/** Every variable value exactly as the panel holds it, so a startup update changes no setting. */
export function currentEnvironment(server) {
  const environment = {};
  for (const variable of serverVariables(server))
    environment[variable.env_variable] = variable.server_value ?? variable.default_value ?? '';
  return environment;
}

async function panelRequest(settings, key, method, route, body, fetchImpl) {
  const response = await fetchImpl(`${settings.panel}${route}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'User-Agent': 'arrakis-control-updater',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(15_000),
  });
  if (response.status === 204) return null;
  const text = await response.text();
  if (!response.ok) {
    let detail = '';
    try {
      detail = JSON.parse(text)?.errors?.[0]?.detail ?? '';
    } catch {
      // Not JSON; the status says enough.
    }
    throw new Error(`the panel answered ${response.status}${detail ? ` (${String(detail).slice(0, 200)})` : ''}`);
  }
  if (text.length > 4 * 1024 * 1024) throw new Error('the panel response was too large');
  return text ? JSON.parse(text) : null;
}

/** This server as the application API sees it, with its variables. */
export async function findServer(settings, fetchImpl = globalThis.fetch) {
  const query = `filter[uuid]=${encodeURIComponent(settings.serverUuid)}&include=variables`;
  const list = await panelRequest(
    settings,
    settings.applicationKey,
    'GET',
    `/api/application/servers?${query}`,
    undefined,
    fetchImpl,
  );
  const match = (list?.data ?? [])
    .map((entry) => entry?.attributes)
    .find((server) => server?.uuid === settings.serverUuid);
  if (!match) throw new Error('the application API key cannot see this server');
  return match;
}

async function readState(root) {
  try {
    return JSON.parse(await fs.readFile(path.join(root, STATE_FILE), 'utf8'));
  } catch {
    return {};
  }
}

async function writeState(root, state) {
  await fs.mkdir(path.join(root, '.arrakis'), { recursive: true });
  await fs.writeFile(path.join(root, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

/**
 * Bring the panel's startup command and Docker image in line with the installed release's egg, then restart the
 * server once when that changed something (a new image or startup command only applies on the next container start).
 * Returns `{ changed, restarting }`. A restart is asked for at most once per release and target, so a panel that
 * keeps the old values can never cause a restart loop.
 */
export async function syncPanel({ root, config, version, settings, log, fetchImpl = globalThis.fetch }) {
  if (!settings) return { changed: false, restarting: false };
  if (!settings.applicationKey) {
    log('PTERODACTYL_CLIENT_KEY is set without PTERODACTYL_APPLICATION_KEY; the panel settings are not synced.');
    return { changed: false, restarting: false };
  }
  const egg = await loadReleaseEgg(root, config);
  if (!egg) return { changed: false, restarting: false };
  const server = await findServer(settings, fetchImpl);
  const plan = planSync(egg, server);
  if (plan.missingVariables.length)
    log(
      `The panel's egg is older than ${version}: it lacks ${plan.missingVariables.join(', ')}. ` +
        'Import the new egg (Admin → Nests → the egg → Update egg) to add them; until then they use their defaults.',
    );
  if (!plan.image && !plan.startup) return { changed: false, restarting: false };

  const image = plan.image ?? server.container.image;
  const startup = plan.startup ?? server.container.startup_command;
  await panelRequest(
    settings,
    settings.applicationKey,
    'PATCH',
    `/api/application/servers/${encodeURIComponent(server.id)}/startup`,
    {
      startup,
      environment: currentEnvironment(server),
      egg: server.egg,
      image,
      skip_scripts: server.container?.skip_scripts === true,
    },
    fetchImpl,
  );
  if (plan.image) log(`Panel: Docker image set to ${image}.`);
  if (plan.startup) log('Panel: startup command updated to the one in the release egg.');

  const target = `${version}|${image}|${startup}`;
  const state = await readState(root);
  if (state.restartedFor === target) return { changed: true, restarting: false };
  if (!settings.clientKey) {
    log(
      'Restart the server from the panel once to use the new settings (or set PTERODACTYL_CLIENT_KEY to do it automatically).',
    );
    return { changed: true, restarting: false };
  }
  await writeState(root, { ...state, restartedFor: target, restartedAt: new Date().toISOString() });
  await panelRequest(
    settings,
    settings.clientKey,
    'POST',
    `/api/client/servers/${encodeURIComponent(server.identifier)}/power`,
    { signal: 'restart' },
    fetchImpl,
  );
  log('Panel: restarting the server so the new settings take effect.');
  return { changed: true, restarting: true };
}
