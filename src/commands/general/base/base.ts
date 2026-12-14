import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { baseCardBody, baseNeedsCare } from "../../../modules/players/bases/baseCard.js";
import { upkeepAlertReply } from "../../../modules/players/bases/upkeepAlerts.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See your bases' water, generator fuel and how long they last.";
const TITLE = "## Your bases";

export const data = new SlashCommandBuilder()
  .setName("base")
  .setDescription(DESCRIPTION)
  .addBooleanOption((option) => option.setName("public").setDescription("Show the answer to everyone in the channel."))
  .addStringOption((option) => option
    .setName("alerts")
    .setDescription("Get DMs when your bases run low on water or generator fuel.")
    .addChoices({ name: "Turn on", value: "on" }, { name: "Turn off", value: "off" }));

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] } };
}

/**
 * `/base`: the member's own bases from the dashboard's Upkeep readings. Private unless `public` is set. With `alerts`,
 * turns the member's low-upkeep DMs on or off instead (always private), so members who never open the dashboard get them.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardBases;
  if (!source) {
    await interaction.reply({
      ...reply("Base readings are not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
    return;
  }
  const alerts = interaction.options.getString("alerts");
  if (alerts === "on" || alerts === "off") {
    await changeAlerts(interaction, source, alerts);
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

async function changeAlerts(
  interaction: ChatInputCommandInteraction,
  source: NonNullable<ChatInputCommandInteraction["client"]["dashboardBases"]>,
  action: "on" | "off",
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const actor = createActorContext(interaction, "base");
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  try {
    if (!guildId) throw new Error("No community server for the upkeep alerts change");
    const setting = await source.upkeepAlerts({ userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds }, action);
    const color = setting.status === "ok" ? PANEL_COLORS.success : PANEL_COLORS.warning;
    await interaction.editReply({ ...reply(upkeepAlertReply(setting), color), flags: MessageFlags.IsComponentsV2 });
  } catch (error: unknown) {
    scopedLogger(container.logger, "BASES").warn("Unable to change the member's upkeep DMs on the dashboard.", error);
    await interaction.editReply({ ...reply(upkeepAlertReply({ status: "unavailable" }), PANEL_COLORS.danger), flags: MessageFlags.IsComponentsV2 });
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
