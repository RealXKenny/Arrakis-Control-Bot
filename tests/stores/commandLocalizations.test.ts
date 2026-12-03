import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

import { DISCORD_LOCALES } from "../../src/shared/i18n/languages";

const execFileAsync = promisify(execFile);

interface CommandJson {
  name?: string;
  description?: string;
  description_localizations?: Record<string, string> | null;
  options?: CommandJson[];
}

async function registeredCommands(): Promise<CommandJson[]> {
  const script = `
    process.env.DISCORD_SHARD_ID = '0';
    const { ArrakisClient } = require('./dist/src/client/ArrakisClient.js');
    const { GatewayIntentBits } = require('discord.js');
    (async () => {
      const client = new ArrakisClient({ intents: [GatewayIntentBits.Guilds] });
      await client.stores.get('commands').loadAll();
      const commands = [];
      for (const command of client.stores.get('commands').values()) {
        command.registerApplicationCommands({ registerChatInputCommand: (definition) => commands.push(definition) });
      }
      console.log(JSON.stringify(commands));
      await client.destroy();
    })().catch((error) => { console.error(error); process.exitCode = 1; });
  `;
  const { stdout } = await execFileAsync(process.execPath, ["-e", script], { cwd: process.cwd() });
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
    expect(commands).toHaveLength(21);
    expect(commands.flatMap((command) => untranslated(command))).toEqual([]);
  });
});
