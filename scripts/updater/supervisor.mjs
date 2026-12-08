#!/usr/bin/env node
/**
 * Arrakis Control process supervisor with optional automatic updates (shared by the dashboard and the bot; keep both
 * copies identical). It runs the application as one child process, forwards Pterodactyl's stop signal, and exits with
 * the child's exit code so Wings' own crash detection keeps working. It never restarts a crashing application in a
 * loop: the only restart it performs is the one an update needs, plus at most one rollback to the previous version.
 *
 * Usage (from the install directory): node <path>/supervisor.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';
import { URL } from 'node:url';
import {
  UpdateError,
  checkAndUpdate,
  confirmHealthy,
  insideWindow,
  installStatus,
  readProductConfig,
  readReleaseSignal,
  validWebhookSignature,
  webhookRelease,
  recover,
  rollbackUnhealthy,
  signalWantsUpdate,
  updaterSettings,
  waitForHealth,
} from './updater.mjs';
import { applicationEnvironment, pterodactylSettings, syncPanel } from './pterodactyl.mjs';

const root = process.cwd();
const timestampFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const TROUBLE = /\b(fail|failed|could not|did not|unavailable|conflict|restoring|rollback|exited|off until)\b/i;

/** Colour policy shared with both applications' loggers: LOG_COLOR, NO_COLOR, FORCE_COLOR, terminal or Pterodactyl. */
function colourEnabled(env = process.env) {
  const mode = env.LOG_COLOR?.trim().toLowerCase() || 'auto';
  if (mode === 'always' || mode === 'true') return true;
  if (mode === 'never' || mode === 'false') return false;
  if (env.NO_COLOR !== undefined || env.TERM === 'dumb') return false;
  if (env.FORCE_COLOR !== undefined) return env.FORCE_COLOR !== '0';
  return Boolean(process.stdout.isTTY || env.P_SERVER_UUID?.trim());
}

/**
 * Control characters become spaces, so a message can never forge lines or terminal escapes. The trailing newline strip
 * changes nothing (newlines are already spaces by then); it is the form CodeQL's log-injection check recognises.
 */
function printable(message) {
  return Array.from(String(message), (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || (code >= 127 && code < 160) ? ' ' : character;
  })
    .join('')
    .replace(/\n/g, '');
}

/** One line in the Arrakis console style: `date time  ● LEVEL UPDATES      │ message`. */
function formatLine(message, at = new Date()) {
  const values = Object.fromEntries(timestampFormat.formatToParts(at).map(({ type, value }) => [type, value]));
  const timestamp = `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`;
  const warn = TROUBLE.test(message);
  const colour = colourEnabled();
  const paint = (text, code) => (colour ? `\u001b[${code}m${text}\u001b[0m` : text);
  const level = warn ? '▲ WARN ' : '● INFO ';
  return `${paint(timestamp, '2')}  ${paint(level, warn ? '33' : '32')} ${paint('UPDATES'.padEnd(12), '93')} ${paint('│', '2')} ${printable(message)}`;
}

const log = (message) => globalThis.console.info(formatLine(message));
const STOP_GRACE_MS = 30_000;
const WINDOW_RETRY_MS = 15 * 60_000;

let child = null;
let childExit = null;
let shuttingDown = false;
let updating = false;
let timer = null;
let signalTimer = null;
let webhookServer = null;
let panel = null;
const MAX_WEBHOOK_BYTES = 2_000_000;
const PANEL_RESTART_WAIT_MS = 60_000;
const SIGNAL_ERROR_REPEAT_MS = 3_600_000;

function describe(error) {
  const text = error instanceof UpdateError ? error.message : `${error?.name ?? 'Error'}: ${error?.message ?? error}`;
  return text.replace(/\.+$/, '');
}

/** Start the application and resolve `ready` once its ready line appears. */
function startChild(config) {
  const pattern = config.readyPattern ? new RegExp(config.readyPattern) : null;
  let markReady;
  const ready = new Promise((resolve) => (markReady = resolve));
  if (!pattern) markReady();
  const process_ = spawn(config.start[0], config.start.slice(1), {
    cwd: root,
    env: applicationEnvironment(process.env),
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  let tail = '';
  const forward = (stream, target) =>
    stream.on('data', (chunk) => {
      target.write(chunk);
      if (!pattern) return;
      tail = (tail + chunk.toString()).slice(-4_096);
      if (pattern.test(tail)) markReady();
    });
  forward(process_.stdout, process.stdout);
  forward(process_.stderr, process.stderr);
  const exited = new Promise((resolve) =>
    process_.on('exit', (code, signal) => resolve({ code: code ?? (signal ? 1 : 0), signal })),
  );
  process_.on('error', (error) => log(`Could not start the application: ${error.message}`));
  child = process_;
  childExit = exited;
  return { ready, exited };
}

/** Ask the application to stop the way Pterodactyl would, then escalate only if it ignores the request. */
async function stopChild() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = childExit;
  child.kill('SIGINT');
  const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve('timeout'), ms).unref());
  if ((await Promise.race([exited, timeout(STOP_GRACE_MS)])) === 'timeout') {
    log('The application did not stop in time; sending SIGTERM.');
    child.kill('SIGTERM');
    if ((await Promise.race([exited, timeout(10_000)])) === 'timeout') child.kill('SIGKILL');
  }
  await exited;
}

/**
 * Run the application after an activation and decide whether the new version is healthy. Healthy means the ready
 * line appeared and the process was still running when the health period ended.
 */
async function superviseNewVersion(config, settings) {
  const { ready, exited } = startChild(config);
  const outcome = await waitForHealth({ ready, exited, healthMs: settings.healthMs });
  if (outcome === 'healthy' && child.exitCode === null) {
    await confirmHealthy(root, log);
    await syncPanelSafely();
    return true;
  }
  if (shuttingDown) return true;
  if (outcome === 'unready') log('The new version did not print its ready line in time; rolling it back.');
  await stopChild();
  await rollbackUnhealthy(root, log);
  log('Starting the previous version again.');
  startChild(config);
  return false;
}

function watchChild() {
  const current = child;
  childExit.then(({ code, signal }) => {
    if (current !== child || updating) return;
    clearTimeout(timer);
    if (!shuttingDown) log(`The application exited (${signal ?? `code ${code}`}).`);
    process.exit(code);
  });
}

function scheduleCheck(config, settings, delay) {
  clearTimeout(timer);
  timer = setTimeout(() => void periodicCheck(config, settings), delay);
  timer.unref?.();
}

function jittered(ms) {
  return Math.round(ms * (0.9 + Math.random() * 0.2));
}

/** The version last reported as up to date, so routine checks stay quiet until something changes. */
let reportedCurrent = null;

/** Log "Up to date" once per version; repeat checks that find the same version log nothing. */
function reportCurrent(version) {
  if (reportedCurrent === version) return;
  reportedCurrent = version;
  log(`Up to date (${version}).`);
}

async function periodicCheck(config, settings) {
  if (shuttingDown) return;
  let nextDelay = jittered(settings.intervalMs);
  if (!insideWindow(settings.window)) {
    scheduleCheck(config, settings, WINDOW_RETRY_MS);
    return;
  }
  updating = true;
  let stopped = false;
  try {
    const result = await checkAndUpdate({
      root,
      config,
      settings,
      log,
      beforeActivate: async (version) => {
        if (shuttingDown) throw new UpdateError('The server is stopping; the update will be retried later.');
        log(`Stopping the application to install ${version}.`);
        stopped = true;
        await stopChild();
      },
    });
    if (result.status === 'activated') {
      log(`Installed ${result.version}; starting it.`);
      await superviseNewVersion(config, settings);
    } else if (result.status === 'current') {
      reportCurrent(result.version);
    }
  } catch (error) {
    log(`Update check failed: ${describe(error)}. The current version keeps running.`);
    const retryAt = error instanceof UpdateError ? error.details?.retryAt : null;
    if (Number.isFinite(retryAt)) nextDelay = Math.max(nextDelay, retryAt - Date.now());
    if (stopped && !shuttingDown) {
      log('Starting the current version again.');
      startChild(config);
    }
  } finally {
    updating = false;
  }
  if (shuttingDown) return;
  watchChild();
  scheduleCheck(config, settings, nextDelay);
}

/** Start a check now because a release was announced, unless one is already running or it is not wanted. */
async function checkAnnounced(config, settings, version, source) {
  if (shuttingDown || updating) return false;
  const status = await installStatus(root);
  if (!signalWantsUpdate(version, { ...status, channel: settings.channel, pin: settings.pin })) return false;
  log(`Release ${version} was just published (${source}); checking for it now.`);
  clearTimeout(timer);
  await periodicCheck(config, settings);
  return true;
}

/**
 * Optional: take GitHub's release webhook directly on AUTO_UPDATE_WEBHOOK_PORT (for an app without its own web
 * server, such as the bot). Only signed "release" deliveries for this app's repository start a check; anything
 * else gets an empty answer. Like the release signal, a delivery only starts a normal verified check early.
 */
function listenForWebhook(config, settings) {
  if (!settings.webhookPort || !settings.webhookSecret) return;
  if (config.signalPath && String(settings.webhookPort) === String(process.env.SERVER_PORT ?? '').trim()) {
    log('AUTO_UPDATE_WEBHOOK_PORT is the port this application serves on; use its own webhook route instead.');
    return;
  }
  webhookServer = createServer((request, response) => {
    const answer = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'POST') return answer(405, { ok: false });
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_WEBHOOK_BYTES) request.destroy();
      else chunks.push(chunk);
    });
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      if (!validWebhookSignature(settings.webhookSecret, body, request.headers['x-hub-signature-256'])) {
        log('Rejected a release webhook with a missing or wrong signature.');
        return answer(401, { ok: false, error: 'Invalid signature.' });
      }
      const event = String(request.headers['x-github-event'] ?? '');
      if (event === 'ping') return answer(200, { ok: true });
      let payload;
      try {
        payload = JSON.parse(body.toString('utf8'));
      } catch {
        return answer(400, { ok: false, error: 'Invalid JSON.' });
      }
      const version = webhookRelease(event, payload, config.repository);
      answer(version ? 200 : 202, { ok: true, ...(version ? {} : { ignored: true }) });
      if (version)
        void checkAnnounced(config, settings, version, 'GitHub webhook').catch((error) =>
          log(`Could not act on the release webhook: ${describe(error)}`),
        );
    });
    request.on('error', () => undefined);
  });
  webhookServer.requestTimeout = 10_000;
  webhookServer.on('error', (error) => log(`Release webhook listener failed: ${describe(error)}`));
  webhookServer.listen(settings.webhookPort, '0.0.0.0', () =>
    log(`Listening for GitHub release webhooks on port ${settings.webhookPort}.`),
  );
  webhookServer.unref();
}

/** Keep the panel's startup command and Docker image in line with the installed release; never fatal. */
async function syncPanelSafely() {
  if (!panel) return { restarting: false };
  try {
    const config = await readProductConfig(root);
    const { current } = await installStatus(root);
    return await syncPanel({ root, config, version: current, settings: panel, log });
  } catch (error) {
    log(`Panel sync failed: ${describe(error)}. The application keeps running.`);
    return { restarting: false };
  }
}

/** Where to hear about new releases: AUTO_UPDATE_SIGNAL_URL, or this application's own endpoint when it has one. */
function signalUrlFor(config, settings) {
  if (settings.signalUrl) return settings.signalUrl;
  const port = String(process.env.SERVER_PORT ?? '').trim();
  if (!config.signalPath || !/^\d{1,5}$/.test(port) || !String(config.signalPath).startsWith('/')) return null;
  return `http://127.0.0.1:${port}${config.signalPath}`;
}

/**
 * Check the release signal every few seconds and start an update check as soon as a newer release is announced,
 * instead of waiting for the next scheduled check. The scheduled check stays as the fallback, and the maintenance
 * window, verification and health checks apply exactly as they do to it.
 */
function watchReleaseSignal(config, settings) {
  const url = signalUrlFor(config, settings);
  if (!url) return;
  log(`Listening for new releases at ${new URL(url).origin}.`);
  let announced = null;
  let lastError = { text: '', at: 0 };
  const tick = async () => {
    if (shuttingDown || updating) return;
    try {
      const signal = await readReleaseSignal({ url, repository: config.repository });
      lastError = { text: '', at: 0 };
      if (!signal || signal.version === announced) return;
      if (await checkAnnounced(config, settings, signal.version, 'release signal')) announced = signal.version;
    } catch (error) {
      // A dashboard that is restarting or unreachable is normal; say so once an hour at most.
      const text = describe(error);
      if (text !== lastError.text || Date.now() - lastError.at > SIGNAL_ERROR_REPEAT_MS) {
        log(`Release signal unavailable (${text}); scheduled checks continue.`);
        lastError = { text, at: Date.now() };
      }
    }
  };
  signalTimer = setInterval(() => void tick(), settings.signalMs);
  signalTimer.unref?.();
}

function forwardSignals() {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      shuttingDown = true;
      clearTimeout(timer);
      clearInterval(signalTimer);
      webhookServer?.close();
      if (!child || child.exitCode !== null) process.exit(0);
      child.kill(signal === 'SIGHUP' ? 'SIGTERM' : signal);
      childExit.then(({ code }) => process.exit(code));
    });
  }
}

async function main() {
  forwardSignals();
  const config = await readProductConfig(root);
  let settings;
  try {
    settings = updaterSettings(process.env);
  } catch (error) {
    // A malformed updater setting never keeps the application down; updates simply stay off until it is fixed.
    log(`${describe(error)}. Automatic updates are off until this is corrected.`);
    settings = { ...updaterSettings({ AUTO_UPDATE_ENABLED: 'false' }) };
  }
  try {
    panel = pterodactylSettings(process.env);
  } catch (error) {
    log(`${error?.message ?? error}. The panel integration is off until this is corrected.`);
  }
  if (settings.enabled && settings.intervalMs > settings.requestedIntervalMs)
    log(
      `Checking GitHub every ${settings.intervalMs / 60_000} minutes: without AUTO_UPDATE_GITHUB_TOKEN GitHub ` +
        'allows only 60 requests an hour per server. Add a token (no scopes needed) for checks every 2 minutes.',
    );

  try {
    await recover(root, log);
  } catch (error) {
    log(`Could not finish restoring the previous version: ${describe(error)}`);
    process.exit(1);
  }

  if (settings.enabled && settings.onStartup) {
    try {
      const result = await checkAndUpdate({ root, config, settings, log });
      if (result.status === 'activated') {
        log(`Installed ${result.version}; starting it.`);
        await superviseNewVersion(config, settings);
        watchChild();
        scheduleCheck(config, settings, jittered(settings.intervalMs));
        watchReleaseSignal(config, settings);
        listenForWebhook(config, settings);
        return;
      }
      if (result.status === 'current') reportCurrent(result.version);
    } catch (error) {
      log(`Startup update check failed: ${describe(error)}. Starting the installed version.`);
    }
  } else if (!settings.enabled && process.env.AUTO_UPDATE_ENABLED !== undefined) {
    log('Automatic updates are disabled (AUTO_UPDATE_ENABLED=false).');
  }

  const run = () => {
    if (shuttingDown) return;
    startChild(config);
    watchChild();
    if (settings.enabled) {
      scheduleCheck(config, settings, jittered(settings.intervalMs));
      watchReleaseSignal(config, settings);
      listenForWebhook(config, settings);
    }
  };
  // A changed image or startup command needs a container restart; ask for it before the application starts, and
  // start anyway if the panel has not restarted the server a minute later.
  if ((await syncPanelSafely()).restarting) {
    setTimeout(() => {
      log('The panel did not restart the server; starting the application with the current settings.');
      run();
    }, PANEL_RESTART_WAIT_MS);
    return;
  }
  run();
}

main().catch((error) => {
  log(`Supervisor failed: ${describe(error)}`);
  process.exit(1);
});
