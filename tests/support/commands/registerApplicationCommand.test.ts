import { RegisterBehavior } from "@sapphire/framework";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApplicationCommandType, ApplicationIntegrationType, InteractionContextType, SlashCommandBuilder } from "discord.js";
import { registerApplicationCommand, registerMessageContextMenuCommand, restrictToGuilds, withLocalizations } from "../../../src/support/commands/registerApplicationCommand.js";

const originalShard = process.env.DISCORD_SHARD_ID;
afterEach(() => {
  vi.unstubAllEnvs();
  if (originalShard === undefined) delete process.env.DISCORD_SHARD_ID;
  else process.env.DISCORD_SHARD_ID = originalShard;
});

describe("registerApplicationCommand", () => {
  it("registers with overwrite behavior on shard zero", () => {
    process.env.DISCORD_SHARD_ID = "0";
    const registry = { registerChatInputCommand: vi.fn() };
    const command = { name: "help", description: "Help" };
    registerApplicationCommand(registry as never, command);
    expect(registry.registerChatInputCommand).toHaveBeenCalledWith({ ...command, contexts: [InteractionContextType.Guild], integration_types: [ApplicationIntegrationType.GuildInstall] },
      { behaviorWhenNotIdentical: RegisterBehavior.Overwrite });
  });

  it("does not register duplicate global commands on secondary shards", () => {
    process.env.DISCORD_SHARD_ID = "2";
    const registry = { registerChatInputCommand: vi.fn() };
    registerApplicationCommand(registry as never, { name: "help", description: "Help" });
    expect(registry.registerChatInputCommand).not.toHaveBeenCalled();
  });
});

it("uses Discord.js SHARDS to prevent secondary-shard global registration", () => {
  vi.stubEnv("SHARDS", "1");
  vi.stubEnv("DISCORD_SHARD_ID", "0");
  const registry = { registerChatInputCommand: vi.fn() };
  registerApplicationCommand(registry as never, { name: "help", description: "Help" });
  expect(registry.registerChatInputCommand).not.toHaveBeenCalled();
});

it("restricts builder and callback commands to guild installs and guild contexts", () => {
  const builder = restrictToGuilds(new SlashCommandBuilder().setName("help").setDescription("Help")) as SlashCommandBuilder;
  expect(builder.toJSON()).toMatchObject({ contexts: [InteractionContextType.Guild], integration_types: [ApplicationIntegrationType.GuildInstall] });
  const callback = restrictToGuilds((command) => command.setName("help").setDescription("Help")) as (builder: SlashCommandBuilder) => SlashCommandBuilder;
  const built = new SlashCommandBuilder();
  callback(built);
  expect(built.toJSON()).toMatchObject({ contexts: [InteractionContextType.Guild] });
});

it("adds translated descriptions and choice names to builders", () => {
  const builder = new SlashCommandBuilder().setName("music").setDescription("Music requests, playback and controls.")
    .addStringOption((option) => option.setName("period").setDescription("History window (default: hour)").addChoices({ name: "hour", value: "hour" }));
  const json = withLocalizations(builder) as unknown as { description_localizations?: Record<string, string>; options: Array<{ description_localizations?: Record<string, string>; choices: Array<{ name_localizations?: Record<string, string>; value: string }> }> };
  expect(json.description_localizations).toMatchObject({ de: "Musikwünsche, Wiedergabe und Steuerung.", fr: "Demandes de musique, lecture et contrôles." });
  expect(Object.keys(json.description_localizations ?? {}).sort()).toEqual(["de", "es-419", "es-ES", "fr", "it", "ja", "ko", "pl", "pt-BR", "ru", "tr", "zh-CN", "zh-TW"]);
  expect(json.options[0].description_localizations?.de).toBe("Verlaufszeitraum (Standard: Stunde)");
  expect(json.options[0].choices[0]).toMatchObject({ value: "hour", name_localizations: { de: "Stunde", fr: "heure" } });
});

it("registers message Apps commands with translated names, guild-only, on shard zero", () => {
  process.env.DISCORD_SHARD_ID = "0";
  const registry = { registerContextMenuCommand: vi.fn() };
  registerMessageContextMenuCommand(registry as never, { name: "Translate", name_localizations: { de: "Übersetzen" } });
  expect(registry.registerContextMenuCommand).toHaveBeenCalledWith({
    name: "Translate", type: ApplicationCommandType.Message, nameLocalizations: { de: "Übersetzen" },
    contexts: [InteractionContextType.Guild], integrationTypes: [ApplicationIntegrationType.GuildInstall],
  }, { behaviorWhenNotIdentical: RegisterBehavior.Overwrite });
  process.env.DISCORD_SHARD_ID = "1";
  vi.stubEnv("SHARDS", "1");
  registerMessageContextMenuCommand(registry as never, { name: "Translate" });
  expect(registry.registerContextMenuCommand).toHaveBeenCalledOnce();
});
