import { Command, container } from "@sapphire/framework";
import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { openNotifyPanel } from "../../../modules/community/notify/notifyActions.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Choose which DMs the bot sends you: upkeep, market, reminders, events and more.";

export const data = new SlashCommandBuilder().setName("notify").setDescription(DESCRIPTION);

/** `/notify`: the member's DM switches, always private. The settings live on the dashboard (#85). */
export function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  return openNotifyPanel(interaction, container.logger);
}

class NotifyCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "notify", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { NotifyCommand };
