#!/usr/bin/env node
/**
 * Writes `data/commands.json`: every slash command and "Apps" (right-click) menu command the bot registers, with its
 * options, choices and default permission, taken from the built command code (roadmap issue #64).
 *
 *   npm run build && npm run commands:export          # rewrite data/commands.json
 *   npm run build && npm run commands:export -- --check   # exit 1 when data/commands.json is out of date
 *
 * Why a committed file: the documentation site's Release Sync workflow builds its command reference page
 * (`bot/command-reference.md`, written by the docs repository's `scripts/command-reference.py`) from this file in the
 * released bot tag. That workflow holds a token that can push and open pull requests, so it only reads files from the
 * released apps and never runs their code. The bot's test suite (`tests/ci/command-export.test.ts`) fails while this
 * file differs from what the commands register, so a release can never ship a stale list.
 *
 * How the definitions are read without Discord: the client's command store is loaded the same way the bot loads it at
 * start, and each command's `registerApplicationCommands` is called with a stand-in registry that records what it is
 * given. Nothing logs in to the gateway and no command is sent to Discord. `DISCORD_SHARD_ID=0` makes this process the
 * primary shard, the only one that registers commands (see `src/support/commands/registerApplicationCommand.ts`).
 *
 * The output keeps only what a reader needs (English names and descriptions, option types, `required`, choices and
 * `default_member_permissions`); translations, contexts and integration types are left out so the file stays small and
 * its diffs read as command changes. Commands are sorted by name, so the store's file loading order never shows up as a
 * change. Context menu commands carry `ctx: "message"` or `ctx: "user"`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUTPUT = join(ROOT, 'data', 'commands.json');

/** Discord's application command types (ApplicationCommandType): 1 slash, 2 user menu, 3 message menu. */
const MENU_TYPES = { 2: 'user', 3: 'message' };

/**
 * Reduces one command or option to the fields the reference needs, in a fixed key order.
 * @param {Record<string, any>} node a command or option as Discord JSON (camelCase menu data is accepted too)
 * @returns {Record<string, unknown>}
 */
export function slim(node) {
  const out = { name: node.name };
  if (node.description) out.description = node.description;
  if (node.type !== undefined) out.type = node.type;
  if (node.required) out.required = true;
  if (node.autocomplete) out.autocomplete = true;
  const permission = node.default_member_permissions ?? node.defaultMemberPermissions;
  if (permission !== undefined && permission !== null) out.default_member_permissions = String(permission);
  if (Array.isArray(node.choices) && node.choices.length) out.choices = node.choices.map((choice) => ({ name: choice.name, value: choice.value }));
  if (Array.isArray(node.options) && node.options.length) out.options = node.options.map(slim);
  return out;
}

/**
 * Turns what a command handed the registry into plain JSON. Builders have toJSON; a callback is given a fresh
 * SlashCommandBuilder, as Sapphire does.
 * @param {unknown} definition
 * @param {typeof import('discord.js')} discord
 */
function toJson(definition, discord) {
  if (typeof definition === 'function') {
    const builder = new discord.SlashCommandBuilder();
    return (definition(builder) ?? builder).toJSON();
  }
  if (definition && typeof definition === 'object' && typeof definition.toJSON === 'function') return definition.toJSON();
  return definition;
}

/**
 * Loads the built bot's command store and returns every registered command, sorted by name.
 * @returns {Promise<Record<string, unknown>[]>}
 */
export async function collectCommands() {
  process.env.DISCORD_SHARD_ID = '0';
  const discord = await import('discord.js');
  const clientPath = join(ROOT, 'dist', 'src', 'client', 'ArrakisClient.js');
  let ArrakisClient;
  try {
    ({ ArrakisClient } = await import(pathToFileURL(clientPath).href));
  } catch (error) {
    throw new Error(`Could not load ${clientPath}; run npm run build first. (${error instanceof Error ? error.message : error})`, { cause: error });
  }
  const client = new ArrakisClient({ intents: [discord.GatewayIntentBits.Guilds] });
  const commands = [];
  try {
    const store = client.stores.get('commands');
    await store.loadAll();
    for (const command of store.values()) {
      command.registerApplicationCommands?.({
        registerChatInputCommand: (definition) => commands.push(slim(toJson(definition, discord))),
        registerContextMenuCommand: (definition) => {
          const json = toJson(definition, discord);
          commands.push({ ...slim({ ...json, type: undefined }), ctx: MENU_TYPES[json.type] ?? 'message' });
        },
      });
    }
  } finally {
    await client.destroy();
  }
  const names = commands.map((command) => `${command.ctx ?? 'slash'}:${command.name}`);
  const repeated = names.filter((name, index) => names.indexOf(name) !== index);
  if (repeated.length) throw new Error(`Commands registered twice: ${[...new Set(repeated)].join(', ')}`);
  return commands.sort((a, b) => (a.ctx ? 1 : 0) - (b.ctx ? 1 : 0) || a.name.localeCompare(b.name, 'en'));
}

/** The file's exact text: two-space JSON with a trailing newline. */
export function render(commands) {
  return `${JSON.stringify(commands, null, 2)}\n`;
}

async function main() {
  const check = process.argv.includes('--check');
  const text = render(await collectCommands());
  let current = '';
  try {
    current = readFileSync(OUTPUT, 'utf8');
  } catch {
    // A missing file is simply out of date.
  }
  if (check) {
    if (current !== text) {
      globalThis.console.error('data/commands.json is out of date. Run: npm run build && npm run commands:export');
      process.exitCode = 1;
    } else {
      globalThis.console.log('data/commands.json matches the registered commands.');
    }
    return;
  }
  if (current !== text) writeFileSync(OUTPUT, text);
  globalThis.console.log(`Wrote ${JSON.parse(text).length} commands to data/commands.json.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    globalThis.console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
