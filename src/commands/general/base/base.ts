import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger";
import { baseCardBody, baseNeedsCare } from "../../../modules/players/bases/baseCard";
import { createActorContext } from "../../../shared/actors/createActorContext";
import { createContainer } from "../../../shared/discord/componentFactory";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand";

const DESCRIPTION = "See your bases' water, generator fuel and how long they last.";
const TITLE = "## Your bases";

export const data = new SlashCommandBuilder()
  .setName("base")
  .setDescription(DESCRIPTION)
  .addBooleanOption((option) => option.setName("public").setDescription("Show the answer to everyone in the channel."));

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] } };
}

/** `/base`: the member's own bases from the dashboard's Upkeep readings. Private unless `public` is set. */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardBases;
  if (!source) {
    await interaction.reply({
      ...reply("Base readings are not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
    return;
  }
  const visible = interaction.options.getBoolean("public") === true;
  await interaction.deferReply(visible ? {} : { flags: MessageFlags.Ephemeral });
  const actor = createActorContext(interaction, "base");
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  try {
    if (!guildId) throw new Error("No community server for the bases lookup");
    const reading = await source.getBases({ userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds });
    const color = reading.status !== "ok"
      ? PANEL_COLORS.warning
      : (reading as Extract<typeof reading, { status: "ok" }>).bases.some((base) => baseNeedsCare(base)) ? PANEL_COLORS.danger : PANEL_COLORS.info;
    await interaction.editReply({ ...reply(baseCardBody(reading), color), flags: MessageFlags.IsComponentsV2 });
  } catch (error: unknown) {
    scopedLogger(container.logger, "BASES").warn("Unable to read the member's bases from the dashboard for /base.", error);
    await interaction.editReply({ ...reply("Your bases are unavailable right now. Please try again shortly.", PANEL_COLORS.danger), flags: MessageFlags.IsComponentsV2 });
  }
}

class BaseCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "base", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { BaseCommand };
