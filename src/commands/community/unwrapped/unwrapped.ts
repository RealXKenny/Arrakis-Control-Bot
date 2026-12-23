import { Command } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import type { UnwrappedAnswer } from "../../../infrastructure/http/dashboard/DashboardUnwrappedClient.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See your own year in review.";
const data = new SlashCommandBuilder().setName("unwrapped").setDescription(DESCRIPTION);

function summary(answer: Extract<UnwrappedAnswer, { status: "ok" }>): string {
  const lines = [`## Your ${answer.year}${answer.character ? ` · ${escapeMarkdown(answer.character)}` : ""}`];
  if (answer.dungeons) lines.push(`🏛️ **${answer.dungeons.records}** personal records in **${answer.dungeons.dungeons}** dungeons, **${answer.dungeons.serverRecords}** of them server records`);
  if (answer.solaris) lines.push(`💰 Rank **${answer.solaris.rank}** of **${answer.solaris.of}** with **${escapeMarkdown(answer.solaris.balance)}** Solari`);
  if (answer.levelFrom && answer.levelTo) lines.push(`📈 Level **${escapeMarkdown(answer.levelFrom)}** → **${escapeMarkdown(answer.levelTo)}**`);
  if (lines.length === 1) lines.push("There isn't enough recorded for your year yet.");
  lines.push(`[See your full Unwrapped](${answer.url})`);
  return lines.join("\n");
}

/** `/unwrapped`: always private, because it is the member's own year. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const reply = async (content: string): Promise<void> => { await interaction.editReply({ content, allowedMentions: { parse: [] } }); };
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const client = interaction.client.dashboardUnwrapped;
  const guildId = interaction.guildId ?? interaction.client.allowedGuildIds?.[0];
  if (!client || !guildId) return reply("This needs the dashboard connection, which isn't set up here.");
  let answer: UnwrappedAnswer;
  try {
    const roles = interaction.inCachedGuild() ? [...interaction.member.roles.cache.keys()].slice(0, 250) : [];
    answer = await client.read({ userId: interaction.user.id, guildId, username: interaction.user.username.slice(0, 100), roles });
  } catch (error: unknown) {
    interaction.client.logger.error("Unable to read the year in review.", error);
    answer = { status: "unavailable" };
  }
  if (answer.status === "ok") return reply(summary(answer));
  if (answer.status === "unlinked") return reply("Link your character first, then try again.");
  return reply("Your year isn't available right now. Try again shortly.");
}

class UnwrappedCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "unwrapped", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { UnwrappedCommand, data, execute, summary };
