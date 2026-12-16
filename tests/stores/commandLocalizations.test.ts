import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

import { DISCORD_LOCALES } from "../../src/shared/i18n/languages.js";

const execFileAsync = promisify(execFile);

interface CommandJson {
  name?: string;
  name_localizations?: Record<string, string> | null;
  description?: string;
  description_localizations?: Record<string, string> | null;
  choices?: Array<{ name: string; name_localizations?: Record<string, string> | null; value: string | number }>;
  options?: CommandJson[];
}

/** Discord's size rule: names, descriptions and choice values, counting only the longest localization of each field. */
function commandSize(command: CommandJson): number {
  const longest = (base: string | undefined, localized: Record<string, string> | null | undefined): number =>
    Math.max((base ?? "").length, ...Object.values(localized ?? {}).map((text) => text.length));
  let size = longest(command.name, command.name_localizations) + longest(command.description, command.description_localizations);
  for (const choice of command.choices ?? []) size += longest(choice.name, choice.name_localizations) + String(choice.value).length;
  for (const option of command.options ?? []) size += commandSize(option);
  return size;
}

/** Discord rejects the whole global command overwrite when one command passes 8,000 (APPLICATION_COMMAND_TOO_LARGE). */
const MAX_COMMAND_SIZE = 8_000;

async function registeredCommands(): Promise<CommandJson[]> {
  const script = `
    process.env.DISCORD_SHARD_ID = '0';
    const { ArrakisClient } = await import('./dist/src/client/ArrakisClient.js');
    const { GatewayIntentBits } = await import('discord.js');
    (async () => {
      const client = new ArrakisClient({ intents: [GatewayIntentBits.Guilds] });
      await client.stores.get('commands').loadAll();
      const commands = [];
      for (const command of client.stores.get('commands').values()) {
        command.registerApplicationCommands({ registerChatInputCommand: (definition) => commands.push(definition), registerContextMenuCommand: () => undefined });
      }
      console.log(JSON.stringify(commands));
      await client.destroy();
    })().catch((error) => { console.error(error); process.exitCode = 1; });
  `;
  const { stdout } = await execFileAsync(process.execPath, ["--input-type=module", "-e", script], { cwd: process.cwd() });
  return JSON.parse(stdout.trim()) as CommandJson[];
}

function untranslated(command: CommandJson, path: string[] = []): string[] {
  const here = [...path, command.name ?? "?"];
  const missing: string[] = [];
  if (command.description) {
    for (const locale of Object.values(DISCORD_LOCALES).flat()) {
      const localized = command.description_localizations?.[locale];
      if (!localized || localized.length > 100) missing.push(`${here.join(" ")} [${locale}]: ${command.description}`);
    }
  }
  for (const option of command.options ?? []) missing.push(...untranslated(option, here));
  return missing;
}

describe("slash command localizations", () => {
  it("gives every command and option description a version in every Discord language", async () => {
    const commands = await registeredCommands();
    expect(commands).toHaveLength(33);
    expect(commands.flatMap((command) => untranslated(command))).toEqual([]);
    // Translations count too: a longer German or Spanish description can push a command over the limit.
    expect(commands.map((command) => [command.name, commandSize(command)]).filter(([, size]) => (size as number) >= MAX_COMMAND_SIZE)).toEqual([]);
  });
});
