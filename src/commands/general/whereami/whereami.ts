import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { whereamiCardBody } from "../../../modules/players/whereami/whereamiCard.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See where your character is on the map, with the nearest named place.";
const TITLE = "## Where you are";

export const data = new SlashCommandBuilder().setName("whereami").setDescription(DESCRIPTION);

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] } };
}

/**
 * `/whereami` (#113): the member's own character's position from the dashboard, always private. The dashboard decides
 * everything (which character, online or just logged out, the place name); the bot only sends who asked.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardWhereami;
  if (!source) {
    await interaction.reply({
      ...reply("Character positions are not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const actor = createActorContext(interaction, "whereami");
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  try {
    if (!guildId) throw new Error("No community server for the whereami lookup");
    const reading = await source.whereami({ userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds });
    await interaction.editReply({ ...reply(whereamiCardBody(reading), reading.status === "ok" ? PANEL_COLORS.info : PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 });
  } catch (error: unknown) {
    scopedLogger(container.logger, "PLAYERS").warn("Unable to read the member's position from the dashboard for /whereami.", error);
    await interaction.editReply({ ...reply("Your position is unavailable right now. Please try again shortly.", PANEL_COLORS.danger), flags: MessageFlags.IsComponentsV2 });
  }
}

class WhereamiCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "whereami", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { WhereamiCommand };
