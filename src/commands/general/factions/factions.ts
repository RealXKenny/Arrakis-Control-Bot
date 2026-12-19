import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { HOUSE_ROLES } from "../../../modules/community/faction-roles/FactionRoleService.js";
import { factionBody } from "../../../modules/players/factions/factionBar.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See how many players are Atreides, Harkonnen or neutral.";
const TITLE = "## Atreides vs Harkonnen";

export const data = new SlashCommandBuilder()
  .setName("factions")
  .setDescription(DESCRIPTION)
  .addBooleanOption((option) => option.setName("private").setDescription("Only show the answer to you."))
  .addStringOption((option) => option.setName("role").setDescription("Hide or show your own Atreides or Harkonnen role.").addChoices(
    { name: "Hide my faction role", value: "hide" },
    { name: "Show my faction role", value: "show" },
  ));

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] } };
}

/**
 * `/factions role:hide|show` (#71): a member hides or shows their own faction role. Always private. The choice is kept
 * per server even while faction roles are off, so it holds when staff turn them on.
 */
async function setFactionRoleVisibility(interaction: ChatInputCommandInteraction, hide: boolean): Promise<void> {
  const service = interaction.client.factionRoles;
  if (!service || service.mode !== "on" || !interaction.inCachedGuild() || !interaction.client.allowedGuildIds.includes(interaction.guildId)) {
    await interaction.reply({ ...reply("Faction roles are not used on this server.", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const { shown } = await service.setHidden(interaction.guild, interaction.member, hide);
    const body = hide
      ? "Your faction role is hidden. It stays hidden until you choose **Show my faction role**."
      : shown
        ? `Your faction role is shown: **${HOUSE_ROLES[shown].name}**.`
        : "Your faction role will be shown. It appears once your character leans to Atreides or Harkonnen, within a few minutes.";
    await interaction.editReply({ ...reply(body, PANEL_COLORS.success), flags: MessageFlags.IsComponentsV2 });
  } catch (error: unknown) {
    scopedLogger(container.logger, "FACTIONS").warn("Unable to change a member's faction role visibility.", error);
    await interaction.editReply({ ...reply("Your faction role couldn't be changed right now. Please try again shortly.", PANEL_COLORS.danger), flags: MessageFlags.IsComponentsV2 });
  }
}

/** `/factions`: one bar with Atreides (green), neutral (white) and Harkonnen (red), from the dashboard's count. */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const role = interaction.options.getString("role");
  if (role === "hide" || role === "show") {
    await setFactionRoleVisibility(interaction, role === "hide");
    return;
  }
  const source = interaction.client.dashboardFactions;
  if (!source) {
    await interaction.reply({
      ...reply("The faction count is not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
    return;
  }
  const flags = interaction.options.getBoolean("private") ? MessageFlags.Ephemeral : undefined;
  await interaction.deferReply(flags ? { flags } : {});
  try {
    const split = await source.getFactions();
    await interaction.editReply({ ...reply(factionBody(split), PANEL_COLORS.info), flags: MessageFlags.IsComponentsV2 });
  } catch (error: unknown) {
    scopedLogger(container.logger, "FACTIONS").warn("Unable to read the dashboard faction count for /factions.", error);
    await interaction.editReply({ ...reply("The faction count is unavailable right now. Please try again shortly.", PANEL_COLORS.danger), flags: MessageFlags.IsComponentsV2 });
  }
}

class FactionsCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "factions", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { FactionsCommand };
