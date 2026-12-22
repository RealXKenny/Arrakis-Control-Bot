import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Staff: announce planned maintenance in this channel.";

const data = new SlashCommandBuilder()
  .setName("maintenance")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addIntegerOption((option) => option.setName("in_minutes").setDescription("How many minutes from now it starts.").setRequired(true).setMinValue(0).setMaxValue(10_080))
  .addIntegerOption((option) => option.setName("length_minutes").setDescription("How long you expect it to take, in minutes.").setRequired(true).setMinValue(1).setMaxValue(1_440))
  .addStringOption((option) => option.setName("note").setDescription("What is changing.").setMaxLength(500));

/** The posted notice. Discord shows the timestamps in each reader's own time zone. */
function maintenanceNotice(startsAt: number, lengthMinutes: number, note: string | null): string {
  const start = Math.floor(startsAt / 1000);
  const end = start + lengthMinutes * 60;
  return ["🛠️ **Planned maintenance**", `Starts <t:${start}:F> (<t:${start}:R>)`, `Expected back <t:${end}:t>`, ...(note ? [note] : [])].join("\n");
}

/** `/maintenance` (#197): one clear notice instead of staff working out times by hand. Nothing in it can ping. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!hasStaffRole(await resolveActingMember(interaction))) {
    await interaction.reply({ content: "You need a configured staff role to use this command.", flags: MessageFlags.Ephemeral });
    return;
  }
  const startsAt = Date.now() + interaction.options.getInteger("in_minutes", true) * 60_000;
  const content = maintenanceNotice(startsAt, interaction.options.getInteger("length_minutes", true), interaction.options.getString("note")?.trim() || null);
  await interaction.reply({ content, allowedMentions: { parse: [] } });
}

class MaintenanceCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "maintenance", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { MaintenanceCommand, data, execute, maintenanceNotice };
