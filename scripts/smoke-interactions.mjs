#!/usr/bin/env node
/**
 * Runs every slash command, subcommand, "Apps" menu command, button and select menu the bot registers against a
 * stand-in Discord client, and reports how each one answered (roadmap issue #62).
 *
 *   npm run build && npm run smoke:interactions                      # report on the line starting REPORT_PREFIX
 *   npm run build && node scripts/smoke-interactions.mjs --only=bank  # one command or custom id prefix
 *   SMOKE_TIMEOUT_MS=3000 ...                                         # how long a case may take to answer (default 5 s)
 *
 * `tests/ci/interaction-smoke.test.ts` runs this in CI and fails when any interaction never answers, reaches the
 * error handler, is refused by a precondition, or leaves an unhandled promise rejection. The list of what to run is
 * read from the built code, never written by hand, so a new command, subcommand or button is tested the moment it is
 * registered and cannot be added without passing.
 *
 * How it stands in for Discord, without a token or network:
 *
 * - The client comes from `createBotApplication`, the same wiring `shard.ts` uses (without `start()`, so no login and no
 *   database), with only the three required settings. All four stores load as at start (commands, interaction
 *   handlers, listeners, preconditions), so the real Sapphire pipeline runs: preconditions, the command,
 *   `localizeInteractions`, the denied and error listeners and the unknown-control fallback. The per-member cooldown is
 *   reset before each case, because every subcommand shares its command's cooldown key.
 * - Apps commands are found by registered name, as Sapphire does after registering them with Discord.
 * - Interactions enter through `client.actions.InteractionCreate.handle(raw)`, the path the gateway uses, as Discord API
 *   payloads built from each command's registered definition: required options get a valid value (the first choice,
 *   the minimum, a cached user, channel or role), optional ones are left out like most members do.
 * - Every REST call goes to an in-process stand-in that records interaction callbacks and answers guild, member,
 *   channel and message reads from one fake guild. Global `fetch` and outbound `http`/`https` requests fail at once, so
 *   no command reaches the Console, the dashboard or the internet; commands answer as they do when a service is down.
 * - The member is the guild owner with every permission, so permission checks pass and the command body itself runs.
 *   Services that need start-up wiring (PostgreSQL, the Console adapter, Lavalink, RabbitMQ) are not configured, so
 *   this proves every command answers safely in that state. It does not replace the feature tests.
 */
import http from 'node:http';
import https from 'node:https';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const GUILD_ID = '900000000000000001';
const CHANNEL_ID = '900000000000000002';
const OWNER_ID = '900000000000000003';
const BOT_ID = '900000000000000004';
const ROLE_ID = '900000000000000005';
const OTHER_ID = '900000000000000006';
const APPLICATION_ID = BOT_ID;
/** Every permission bit Discord defines today, as the owner holds them. */
const ALL_PERMISSIONS = ((1n << 53n) - 1n).toString();
/** How long one interaction may take before it counts as never answered. */
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS ?? 5_000);
/** Marks the report line, since the bot's own logger also writes to stdout. */
export const REPORT_PREFIX = 'INTERACTION_SMOKE_REPORT ';

let snowflake = 910000000000000000n;
const nextId = () => String((snowflake += 1n));

function rawUser(id, username, bot = false) {
  return { id, username, discriminator: '0', global_name: username, avatar: null, bot };
}

function rawChannel() {
  return { id: CHANNEL_ID, type: 0, guild_id: GUILD_ID, name: 'general', position: 0, permission_overwrites: [], nsfw: false, parent_id: null, topic: null, rate_limit_per_user: 0, last_message_id: null };
}

function rawMember(user) {
  return { user, roles: [], joined_at: '2025-01-01T00:00:00.000Z', deaf: false, mute: false, flags: 0, pending: false, nick: null, avatar: null, communication_disabled_until: null, permissions: ALL_PERMISSIONS };
}

function rawRole(id, name) {
  return { id, name, color: 0, hoist: false, position: id === GUILD_ID ? 0 : 1, permissions: id === GUILD_ID ? '0' : ALL_PERMISSIONS, managed: false, mentionable: false, flags: 0 };
}

function rawGuild() {
  return {
    id: GUILD_ID, name: 'Smoke Test Server', icon: null, owner_id: OWNER_ID, unavailable: false, member_count: 2, large: false,
    preferred_locale: 'en-US', features: [], afk_timeout: 300, verification_level: 0, default_message_notifications: 0, explicit_content_filter: 0,
    mfa_level: 0, premium_tier: 0, nsfw_level: 0, system_channel_flags: 0, emojis: [], stickers: [],
    roles: [rawRole(GUILD_ID, '@everyone'), rawRole(ROLE_ID, 'Members')],
    channels: [rawChannel()],
    members: [rawMember(rawUser(OWNER_ID, 'owner')), rawMember(rawUser(BOT_ID, 'Arrakis Control', true))],
    threads: [], voice_states: [], presences: [], stage_instances: [], guild_scheduled_events: [],
  };
}

function rawMessage(components = []) {
  return {
    id: nextId(), channel_id: CHANNEL_ID, guild_id: GUILD_ID, author: rawUser(BOT_ID, 'Arrakis Control', true), content: '', timestamp: new Date().toISOString(),
    edited_timestamp: null, tts: false, mention_everyone: false, mentions: [], mention_roles: [], attachments: [], embeds: [], pinned: false, type: 0, flags: 0, components,
  };
}

/** A value Discord would accept for a required option, and the `resolved` data it implies. */
function optionValue(option, resolved) {
  if (Array.isArray(option.choices) && option.choices.length) return option.choices[0].value;
  switch (option.type) {
    case 3: return option.min_length ? 'x'.repeat(option.min_length) : 'test';
    case 4: return Math.max(option.min_value ?? 1, 1);
    case 10: return Math.max(option.min_value ?? 1, 1);
    case 5: return false;
    case 6:
    case 9:
      resolved.users = { [OTHER_ID]: rawUser(OTHER_ID, 'member') };
      return OTHER_ID;
    case 7:
      resolved.channels = { [CHANNEL_ID]: { id: CHANNEL_ID, type: 0, name: 'general', permissions: ALL_PERMISSIONS } };
      return CHANNEL_ID;
    case 8:
      resolved.roles = { [ROLE_ID]: rawRole(ROLE_ID, 'Members') };
      return ROLE_ID;
    case 11: {
      const id = nextId();
      resolved.attachments = { [id]: { id, filename: 'test.txt', size: 4, url: 'https://cdn.discordapp.com/attachments/1/2/test.txt', proxy_url: 'https://media.discordapp.net/attachments/1/2/test.txt', content_type: 'text/plain' } };
      return id;
    }
    default: return 'test';
  }
}

/** Every path through a slash command: the command itself, or each subcommand (and subcommand in a group). */
function commandCases(definition) {
  const options = definition.options ?? [];
  const leaf = (path, leafOptions) => ({ path, options: leafOptions ?? [] });
  const subcommands = options.filter((option) => option.type === 1 || option.type === 2);
  if (!subcommands.length) return [leaf([], options)];
  return subcommands.flatMap((option) => (option.type === 1 ? [leaf([option.name], option.options)] : (option.options ?? []).map((sub) => leaf([option.name, sub.name], sub.options))));
}

function rawCommandInteraction(definition, testCase) {
  const resolved = {};
  const leafOptions = testCase.options.filter((option) => option.required).map((option) => ({ name: option.name, type: option.type, value: optionValue(option, resolved) }));
  let options = leafOptions;
  if (testCase.path.length === 2) options = [{ name: testCase.path[0], type: 2, options: [{ name: testCase.path[1], type: 1, options: leafOptions }] }];
  else if (testCase.path.length === 1) options = [{ name: testCase.path[0], type: 1, options: leafOptions }];
  if (resolved.users) {
    resolved.members = { [OTHER_ID]: { roles: [], joined_at: '2025-01-01T00:00:00.000Z', permissions: '0', nick: null, avatar: null, flags: 0, pending: false } };
  }
  return baseInteraction(2, { id: nextId(), name: definition.name, type: 1, options, ...(Object.keys(resolved).length ? { resolved } : {}) });
}

function rawMenuInteraction(definition) {
  const target = definition.type === 2 ? OTHER_ID : nextId();
  const resolved = definition.type === 2
    ? { users: { [OTHER_ID]: rawUser(OTHER_ID, 'member') }, members: { [OTHER_ID]: { roles: [], joined_at: '2025-01-01T00:00:00.000Z', permissions: '0', nick: null, avatar: null, flags: 0, pending: false } } }
    : { messages: { [target]: { ...rawMessage(), id: target, author: rawUser(OTHER_ID, 'member'), content: 'Where is the spice?' } } };
  return baseInteraction(2, { id: nextId(), name: definition.name, type: definition.type, target_id: target, resolved });
}

function rawComponentInteraction(customId, componentType, values = []) {
  const data = { custom_id: customId, component_type: componentType };
  if (componentType !== 2) data.values = values;
  return { ...baseInteraction(3, data), message: rawMessage() };
}

function baseInteraction(type, data) {
  return {
    id: nextId(), application_id: APPLICATION_ID, type, token: `smoke-${nextId()}`, version: 1, guild_id: GUILD_ID, channel_id: CHANNEL_ID,
    channel: rawChannel(), member: rawMember(rawUser(OWNER_ID, 'owner')), locale: 'en-US', guild_locale: 'en-US', app_permissions: ALL_PERMISSIONS,
    entitlements: [], authorizing_integration_owners: { 0: GUILD_ID }, context: 0, attachment_size_limit: 8_388_608, data,
  };
}

/**
 * A valid id for each prefix whose handler checks the shape of what follows it (a room, a page session, a status).
 * Prefixes not listed take "0". The ids point at nothing real, so each handler is checked on its "not found" path.
 */
const SAMPLE_SUFFIXES = {
  'voice-kick-page:': `${CHANNEL_ID}:${OTHER_ID}:0`,
  'voice-reset:': `${CHANNEL_ID}:${OTHER_ID}`,
  'voice-close:': `${CHANNEL_ID}:${OTHER_ID}`,
  'voice-cancel:': `${CHANNEL_ID}:${OTHER_ID}`,
  'voice-member:': `kick:${CHANNEL_ID}:${OTHER_ID}`,
  'help-page:': 'expired:next',
  'market-page:': 'expired:next',
  'leaderboard-page:': 'expired:next',
  'suggestion-status:': 'planned',
  'suggestion-feature:': `1:${OWNER_ID}`,
  'chat:reset:': OWNER_ID,
  'ban-appeal:': GUILD_ID,
  'ban-appeal-review:': 'accept:1',
};
/** Selected values for menus that act on a choice. */
const SAMPLE_VALUES = { 'voice-member:': [OTHER_ID] };

/** Records what one interaction sent to Discord. */
class Recorder {
  constructor() { this.reset(); }
  reset() {
    this.callbacks = [];
    this.followUps = 0;
    this.edits = 0;
    this.other = [];
  }
}

/**
 * The REST stand-in. Interaction callbacks and webhook edits are recorded; reads are answered from the fake guild;
 * anything else succeeds with an empty object, the way a permitted write would.
 */
function installRest(client, recorder) {
  client.rest.request = async (options) => {
    const route = options.fullRoute ?? '';
    const method = options.method ?? 'GET';
    if (/^\/interactions\/\d+\/[^/]+\/callback$/.test(route)) {
      recorder.callbacks.push(options.body?.type ?? 0);
      return options.query?.get?.('with_response') === 'true' ? { interaction: { id: '0', type: 0 }, resource: { type: 0, message: rawMessage() } } : undefined;
    }
    if (/^\/webhooks\/\d+\/[^/]+\/messages\/[^/]+$/.test(route)) {
      if (method === 'PATCH') recorder.edits += 1;
      return rawMessage();
    }
    if (/^\/webhooks\/\d+\/[^/]+$/.test(route) && method === 'POST') {
      recorder.followUps += 1;
      return rawMessage();
    }
    recorder.other.push(`${method} ${route}`);
    let match;
    if ((match = /^\/guilds\/\d+\/members\/(\d+)$/.exec(route)) && method === 'GET') {
      return rawMember(rawUser(match[1], match[1] === BOT_ID ? 'Arrakis Control' : 'member', match[1] === BOT_ID));
    }
    if (/^\/guilds\/\d+\/members$/.test(route) && method === 'GET') return [rawMember(rawUser(OWNER_ID, 'owner'))];
    if (/^\/guilds\/\d+\/roles$/.test(route) && method === 'GET') return rawGuild().roles;
    if (/^\/guilds\/\d+\/channels$/.test(route) && method === 'GET') return [rawChannel()];
    if (/^\/guilds\/\d+\/bans/.test(route) && method === 'GET') return [];
    if (/^\/guilds\/\d+\/invites$/.test(route)) return [];
    if (/^\/guilds\/\d+\/auto-moderation\/rules$/.test(route) && method === 'GET') return [];
    if (/^\/guilds\/\d+$/.test(route) && method === 'GET') return rawGuild();
    if (/^\/channels\/\d+$/.test(route) && method === 'GET') return rawChannel();
    if (/^\/channels\/\d+\/messages$/.test(route) && method === 'GET') return [];
    if (/^\/channels\/\d+\/messages$/.test(route) && method === 'POST') return rawMessage();
    if (/^\/channels\/\d+\/messages\/\d+$/.test(route)) return rawMessage();
    if (/^\/channels\/\d+\/webhooks$/.test(route) && method === 'GET') return [];
    if (/^\/users\/(\d+)$/.test(route)) return rawUser(/^\/users\/(\d+)$/.exec(route)[1], 'member');
    if (/^\/users\/@me\/channels$/.test(route)) return { id: nextId(), type: 1, recipients: [rawUser(OTHER_ID, 'member')] };
    if (/^\/applications\/\d+\/(guilds\/\d+\/)?commands/.test(route)) return [];
    return {};
  };
}

/** No interaction may reach the network: every outbound request fails at once, as an unreachable service would. */
function blockNetwork() {
  globalThis.fetch = () => Promise.reject(new TypeError('fetch failed (network is off in the interaction smoke test)'));
  for (const module of [http, https]) {
    module.request = module.get = () => {
      throw new Error('Network is off in the interaction smoke test.');
    };
  }
}

/**
 * Loads the built client and its stores. A stand-in bot user is attached so code that reads `client.user` works.
 * @returns {Promise<{ client: any, discord: typeof import('discord.js'), framework: typeof import('@sapphire/framework') }>}
 */
async function loadClient() {
  process.env.DISCORD_SHARD_ID = '0';
  // The same wiring production uses, with only the three required settings: every optional integration is off,
  // so each command is checked in the "not configured" state a fresh install starts in.
  process.env.TOKEN ??= 'smoke-test-token';
  process.env.CONSOLE_URL ??= 'http://console.invalid';
  process.env.CONSOLE_API_KEY ??= 'smoke-test-key';
  process.env.LOG_LEVEL ??= 'ERROR';
  const discord = await import('discord.js');
  const framework = await import('@sapphire/framework');
  const dist = (...parts) => pathToFileURL(join(ROOT, 'dist', 'src', ...parts)).href;
  const { loadEnvironment } = await import(dist('infrastructure', 'config', 'environment.js'));
  const { createBotApplication } = await import(dist('client', 'BotApplication.js'));
  const { client } = createBotApplication(loadEnvironment(['TOKEN', 'CONSOLE_URL', 'CONSOLE_API_KEY']));
  await Promise.all(['commands', 'interaction-handlers', 'listeners', 'preconditions'].map((store) => client.stores.get(store).loadAll()));
  client.user = new discord.ClientUser(client, rawUser(BOT_ID, 'Arrakis Control', true));
  client.application = new discord.ClientApplication(client, { id: APPLICATION_ID, name: 'Arrakis Control', icon: null, description: '', bot_public: false, bot_require_code_grant: false, flags: 0 });
  client.guilds._add(rawGuild());
  return { client, discord, framework };
}

/** Commands as Discord receives them, taken from each command's registration like `scripts/export-bot-commands.mjs`. */
function registeredCommands(client, discord) {
  const commands = [];
  const json = (definition) => {
    if (typeof definition === 'function') {
      const builder = new discord.SlashCommandBuilder();
      return (definition(builder) ?? builder).toJSON();
    }
    return typeof definition?.toJSON === 'function' ? definition.toJSON() : definition;
  };
  for (const command of client.stores.get('commands').values()) {
    command.registerApplicationCommands?.({
      registerChatInputCommand: (definition) => commands.push({ ...json(definition), type: 1 }),
      registerContextMenuCommand: (definition) => {
        const data = json(definition);
        commands.push(data);
        // Sapphire finds an Apps command by the id Discord gave it at registration, which this test never receives.
        // It also maps the registered name, as ApplicationCommandRegistries does once registration finishes.
        client.stores.get('commands').aliases.set(data.name, command);
      },
    });
  }
  return commands;
}

/**
 * Sends one interaction and waits until it answered and went quiet, or timed out.
 * @returns {Promise<Record<string, unknown>>}
 */
async function run(client, framework, recorder, raw, label, beforeRun) {
  beforeRun?.();
  recorder.reset();
  const errors = [];
  let denied = null;
  const onError = (error) => errors.push(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  const onDenied = (error) => { denied = error?.identifier ?? 'denied'; };
  const listeners = [
    [framework.Events.ChatInputCommandError, onError],
    [framework.Events.ContextMenuCommandError, onError],
    [framework.Events.InteractionHandlerError, onError],
    [framework.Events.InteractionHandlerParseError, onError],
    [framework.Events.ChatInputCommandDenied, onDenied],
    [framework.Events.ContextMenuCommandDenied, onDenied],
  ];
  for (const [event, listener] of listeners) client.on(event, listener);
  const started = Date.now();
  try {
    client.actions.InteractionCreate.handle(raw);
    // Answered means a callback reached Discord; then wait for a short quiet spell so later edits are counted too.
    let quietSince = Date.now();
    let seen = -1;
    while (Date.now() - started < TIMEOUT_MS) {
      await sleep(10);
      const activity = recorder.callbacks.length + recorder.edits + recorder.followUps + errors.length;
      if (activity !== seen) {
        seen = activity;
        quietSince = Date.now();
      }
      if (recorder.callbacks.length > 0 && Date.now() - quietSince > 150) break;
    }
  } finally {
    for (const [event, listener] of listeners) client.off(event, listener);
  }
  return { label, callbacks: [...recorder.callbacks], edits: recorder.edits, followUps: recorder.followUps, errors, denied, ms: Date.now() - started };
}

/**
 * Builds and runs every case. `only` limits the run to one command name or custom id prefix.
 * @param {{ only?: string }} [settings]
 */
export async function runSmoke({ only } = {}) {
  blockNetwork();
  const rejections = [];
  process.on('unhandledRejection', (reason) => rejections.push(reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason)));
  const { client, discord, framework } = await loadClient();
  const recorder = new Recorder();
  installRest(client, recorder);
  const ids = await import(pathToFileURL(join(ROOT, 'dist', 'src', 'support', 'interactions', 'componentCustomIds.js')).href);
  const { RateLimiter, InMemoryRateLimitStore } = await import(pathToFileURL(join(ROOT, 'dist', 'src', 'infrastructure', 'rate-limit', 'InMemoryRateLimiter.js')).href);
  // The per-member cooldown keys on "member:/command", so every subcommand after the first would be refused as too fast.
  // Each case starts with a fresh limiter instead; the limiter itself has its own unit tests.
  const freshLimiter = () => {
    client.interactionRateLimiter = new RateLimiter({ durationMs: 1_000, store: new InMemoryRateLimitStore({ maxEntries: 100 }) });
  };

  const results = [];
  try {
    for (const definition of registeredCommands(client, discord).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (only && definition.name !== only) continue;
      if (definition.type === 1) {
        for (const testCase of commandCases(definition)) {
          const label = `/${[definition.name, ...testCase.path].join(' ')}`;
          results.push({ kind: 'command', ...(await run(client, framework, recorder, rawCommandInteraction(definition, testCase), label, freshLimiter)) });
        }
      } else {
        results.push({ kind: 'menu', ...(await run(client, framework, recorder, rawMenuInteraction(definition), `Apps > ${definition.name}`, freshLimiter)) });
      }
    }
    const components = [
      ...ids.BUTTON_IDS.map((id) => [id, 2]),
      ...ids.BUTTON_PREFIXES.map((prefix) => [`${prefix}${SAMPLE_SUFFIXES[prefix] ?? '0'}`, 2]),
      ...ids.MENU_IDS.map((id) => [id, 3]),
      ...ids.MENU_PREFIXES.map((prefix) => [`${prefix}${SAMPLE_SUFFIXES[prefix] ?? '0'}`, 3, SAMPLE_VALUES[prefix]]),
    ];
    for (const [customId, type, values] of components) {
      if (only && !customId.startsWith(only)) continue;
      results.push({ kind: type === 2 ? 'button' : 'menu-component', ...(await run(client, framework, recorder, rawComponentInteraction(customId, type, values), customId, freshLimiter)) });
    }
  } finally {
    await client.destroy();
  }
  return { results, rejections };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const only = process.argv.find((argument) => argument.startsWith('--only='))?.slice('--only='.length);
  runSmoke({ only })
    .then((report) => {
      process.stdout.write(`${REPORT_PREFIX}${JSON.stringify(report)}\n`);
      // Timers left by commands (cooldowns, caches) must not keep the process alive.
      process.exit(0);
    })
    .catch((error) => {
      globalThis.console.error(error);
      process.exit(1);
    });
}
