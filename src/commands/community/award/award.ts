import { Command } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import type { Award, AwardsAnswer } from "../../../infrastructure/http/dashboard/DashboardAwardsClient.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Vote for the community awards.";

const data = new SlashCommandBuilder()
  .setName("award")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub.setName("list").setDescription("See the awards, your votes and the winners."))
  .addSubcommand((sub) => sub
    .setName("vote")
    .setDescription("Vote in an open award.")
    .addStringOption((option) => option.setName("id").setDescription("The award ID from /award list.").setRequired(true).setMaxLength(8))
    .addStringOption((option) => option.setName("name").setDescription("Who should win.").setRequired(true).setMaxLength(60)));

function formatAwards(awards: readonly Award[]): string {
  if (!awards.length) return "There are no awards to vote on yet.";
  const lines = awards.map((award) => {
    const state = award.open
      ? award.mine ? `open · your vote: ${escapeMarkdown(award.mine)}` : "open"
      : (award.results ?? []).slice(0, 3).map((result) => `${escapeMarkdown(result.name)} (${result.votes})`).join(", ") || "closed without votes";
    return `\`${award.id}\` **${escapeMarkdown(award.title)}** · ${state}`;
  });
  return `## Community awards\n${lines.join("\n")}`.slice(0, 2000);
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const reply = async (content: string): Promise<void> => { await interaction.editReply({ content, allowedMentions: { parse: [] } }); };
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const client = interaction.client.dashboardAwards;
  if (!client) return reply("Awards need the dashboard connection, which isn't set up here.");
  const member = { userId: interaction.user.id, username: interaction.user.username };
  const vote = interaction.options.getSubcommand() === "vote";
  let answer: AwardsAnswer;
  try {
    answer = await client.run(member, vote
      ? { action: "vote", id: interaction.options.getString("id", true).trim().toLowerCase(), name: interaction.options.getString("name", true) }
      : { action: "list" });
  } catch (error: unknown) {
    interaction.client.logger.error("Unable to reach the dashboard awards.", error);
    return reply("I couldn't reach the awards just now. Try again shortly.");
  }
  if (answer.status === "refused") return reply(answer.message);
  if (answer.status !== "ok") return reply("I couldn't reach the awards just now. Try again shortly.");
  return reply(`${vote ? "Your vote is in.\n" : ""}${formatAwards(answer.awards)}`);
}

class AwardCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "award", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { AwardCommand, data, execute, formatAwards };
