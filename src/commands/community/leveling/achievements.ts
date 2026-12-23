import { Command } from "@sapphire/framework";
import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { achievementPanel } from "../../../modules/community/leveling/achievementPanel.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const data = new SlashCommandBuilder()
  .setName("achievements")
  .setDescription("View your community achievements or another member's progress.")
  .addUserOption((option) => option.setName("member").setDescription("Member whose achievements you want to view."));

const RESPONSE_BANNER: ResponseBanner = { artwork: "achievements", title: "Achievements", subtitle: "Community milestones", detail: "Messages, voice time and levels" };

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  if (!interaction.guildId || !interaction.client.leveling) {
    await interaction.editReply({ content: "Community leveling is not available here. Configure PostgreSQL and restart the bot.", allowedMentions: { parse: [] } });
    return;
  }

  try {
    const user = interaction.options.getUser("member") ?? interaction.user;
    const { profile, unlockedIds, secretFinders } = await interaction.client.leveling.achievements(interaction.guildId, user.id);
    const member = await interaction.guild?.members.fetch(user.id).catch(() => null) ?? null;
    const displayName = member?.displayName ?? user.globalName ?? user.username;
    // In-game figures are the member's own business, so they show only when looking at yourself.
    const client = interaction.client.dashboardGameAchievements;
    const inGame = client && user.id === interaction.user.id
      ? await client.read({ userId: user.id, guildId: interaction.guildId, username: user.username.slice(0, 100), roles: member ? [...member.roles.cache.keys()].slice(0, 250) : [] }).catch(() => [])
      : [];
    await interaction.editReply({ content: null, ...createV2Response([achievementPanel(displayName, profile, unlockedIds, secretFinders, inGame)], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
  } catch {
    await interaction.editReply({ content: "Achievements could not be loaded right now. Please try again shortly.", components: [], allowedMentions: { parse: [] } });
  }
}

class AchievementsCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "achievements", description: "View community achievements.", preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { AchievementsCommand, data, execute };
