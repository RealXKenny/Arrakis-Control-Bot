import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Staff: go on or off duty, which gives or removes the duty role.";

const data = new SlashCommandBuilder()
  .setName("duty")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) => sub.setName("on").setDescription("Go on duty and get the duty role."))
  .addSubcommand((sub) => sub.setName("off").setDescription("Go off duty and drop the duty role."));

/** `/duty` (#166): the role in `DUTY_ROLE_ID` shows who is available, so members can mention only those on duty. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const answer = async (content: string): Promise<void> => { await interaction.editReply({ content, allowedMentions: { parse: [] } }); };
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const member = await resolveActingMember(interaction);
  if (!hasStaffRole(member)) return answer("You need a configured staff role to use this command.");
  const roleId = process.env.DUTY_ROLE_ID?.trim();
  if (!roleId) return answer("Staff duty is not set up on this bot (`DUTY_ROLE_ID`).");
  const on = interaction.options.getSubcommand(true) === "on";
  if (member.roles.cache.has(roleId) === on) return answer(on ? "You are already on duty." : "You are already off duty.");
  try {
    await (on ? member.roles.add(roleId, "/duty on") : member.roles.remove(roleId, "/duty off"));
  } catch {
    return answer("I couldn't change the duty role. Check that my role is above it and that I can manage roles.");
  }
  await answer(on ? "You are on duty." : "You are off duty.");
}

class DutyCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "duty", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { DutyCommand, data, execute };
