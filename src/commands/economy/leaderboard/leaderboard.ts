import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { friendsBoard } from "../../../modules/players/leaderboard/friendsLeaderboard.js";
import { getSolariSnapshot } from "../../../modules/players/leaderboard/solariLeaderboard.js";
import { formatHallOfFame } from "../../../modules/players/leaderboard/hallOfFame.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { createContainer, createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

import { renderSolariLeaderboard } from "../../../modules/players/leaderboard/solariLeaderboardBrowser.js";
import { createLeaderboardSession, isLeaderboardKind, type LeaderboardKind } from "../../../modules/players/leaderboard/solariLeaderboardSessions.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "achievements", title: "Hall of Fame", subtitle: "Community records", detail: "Arrakis Control" };

const data = new SlashCommandBuilder()
  .setName("leaderboard")
  .setDescription("Server leaderboards: the wealthiest players and the fastest dungeon runs.")
  .addSubcommand((subcommand) =>
    subcommand
      .setName("solaris")
      .setDescription("The wealthiest players: banked Solari, coins carried and coins in their bases.")
      .addIntegerOption((option) => option.setName("page").setDescription("Leaderboard page to display.").setMinValue(1))
      .addStringOption((option) => option.setName("player").setDescription("Jump to a character's rank; part of the name works.").setMaxLength(40)),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("dungeons")
      .setDescription("The fastest run for every dungeon and difficulty.")
      .addIntegerOption((option) => option.setName("page").setDescription("Leaderboard page to display.").setMinValue(1)),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("playtime")
      .setDescription("The players with the most time in game.")
      .addIntegerOption((option) => option.setName("page").setDescription("Leaderboard page to display.").setMinValue(1))
      .addStringOption((option) => option.setName("player").setDescription("Jump to a character's rank; part of the name works.").setMaxLength(40)),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("pvp")
      .setDescription("The players with the most PvP kills, with their deaths and K/D ratio.")
      .addIntegerOption((option) => option.setName("page").setDescription("Leaderboard page to display.").setMinValue(1))
      .addStringOption((option) => option.setName("player").setDescription("Jump to a character's rank; part of the name works.").setMaxLength(40)),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("ice")
      .setDescription("The players with the most Processed Ice, carried and in their bases.")
      .addIntegerOption((option) => option.setName("page").setDescription("Leaderboard page to display.").setMinValue(1))
      .addStringOption((option) => option.setName("player").setDescription("Jump to a character's rank; part of the name works.").setMaxLength(40)),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("builders")
      .setDescription("The top base builders: most building pieces across the bases they own.")
      .addIntegerOption((option) => option.setName("page").setDescription("Leaderboard page to display.").setMinValue(1))
      .addStringOption((option) => option.setName("player").setDescription("Jump to a character's rank; part of the name works.").setMaxLength(40)),
  )
  .addSubcommand((subcommand) => subcommand.setName("friends").setDescription("Solari ranking of only the players you follow with /friends."))
  .addSubcommand((subcommand) => subcommand.setName("halloffame").setDescription("Past weekly race winners and the most weekly wins."));

function subcommandKind(name: string | null): LeaderboardKind {
  return isLeaderboardKind(name) ? name : "solaris";
}

async function showHallOfFame(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardHallOfFame;
  const reply = (body: string, color: number = PANEL_COLORS.accent) => ({ ...createV2Response([createContainer({ title: "## 🏛️ Hall of Fame", body, color })], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
  if (!source) {
    await interaction.editReply(reply("The hall of fame needs the dashboard (`DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning));
    return;
  }
  try {
    await interaction.editReply(reply(formatHallOfFame(await source.getHallOfFame())));
  } catch (error: unknown) {
    scopedLogger(container.logger, "PLAYERS").warn("Unable to read the hall of fame from the dashboard.", error);
    await interaction.editReply(reply("The hall of fame is unavailable right now. Please try again shortly.", PANEL_COLORS.danger));
  }
}

async function showFriends(interaction: ChatInputCommandInteraction): Promise<void> {
  const reply = (body: string, color: number = PANEL_COLORS.accent) => ({ ...createV2Response([createContainer({ title: "## 🤝 Friends leaderboard", body, color })], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
  const { friends, duneApi } = interaction.client;
  if (!friends || !duneApi || !interaction.guildId) {
    await interaction.editReply(reply("The friends leaderboard isn't available on this server.", PANEL_COLORS.warning));
    return;
  }
  try {
    const follows = await friends.list(interaction.guildId, interaction.user.id);
    if (!follows.length) {
      await interaction.editReply(reply("You don't follow anyone yet. Add players with `/friends add`."));
      return;
    }
    await interaction.editReply(reply(truncateDiscordText(friendsBoard((await getSolariSnapshot(duneApi)).entries, follows), 3_000)));
  } catch (error: unknown) {
    scopedLogger(container.logger, "PLAYERS").warn("Unable to build the friends leaderboard.", error);
    await interaction.editReply(reply("The leaderboard is unavailable right now. Please try again shortly.", PANEL_COLORS.danger));
  }
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  // Who a member follows is theirs alone, so this answer is private.
  if (interaction.options.getSubcommand(false) === "friends") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await showFriends(interaction);
    return;
  }
  await interaction.deferReply();
  if (interaction.options.getSubcommand(false) === "halloffame") {
    await showHallOfFame(interaction);
    return;
  }

  const session = createLeaderboardSession({
    ownerId: interaction.user.id,
    requestedBy: interaction.user.tag,
    page: interaction.options.getInteger("page") ?? 1,
    kind: subcommandKind(interaction.options.getSubcommand(false)),
    find: interaction.options.getString("player") ?? undefined,
  });

  await renderSolariLeaderboard(interaction, session, true);
}

class LeaderboardCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "leaderboard", description: "Show the Solari or dungeon leaderboard.", preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { LeaderboardCommand, data, execute };
