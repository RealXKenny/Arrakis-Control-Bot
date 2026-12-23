import { Command } from "@sapphire/framework";
import { SlashCommandBuilder, type SlashCommandSubcommandBuilder } from "discord.js";

import { runJobCommand } from "../../../modules/community/jobs/jobActions.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Post contracts and crafting orders, or take one on.";
const byId = (name: string, description: string) => (sub: SlashCommandSubcommandBuilder) => sub
  .setName(name)
  .setDescription(description)
  .addStringOption((option) => option.setName("id").setDescription("The job ID from /job list.").setRequired(true).setMaxLength(12));

export const data = new SlashCommandBuilder()
  .setName("job")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub.setName("list").setDescription("See the open and taken jobs."))
  .addSubcommand((sub) => sub
    .setName("post")
    .setDescription("Post a job.")
    .addStringOption((option) => option.setName("kind").setDescription("What kind of job.").setRequired(true)
      .addChoices({ name: "Contract", value: "contract" }, { name: "Crafting order", value: "order" }))
    .addStringOption((option) => option.setName("title").setDescription("What you need.").setRequired(true).setMaxLength(80))
    .addStringOption((option) => option.setName("details").setDescription("More about the job.").setMaxLength(500))
    .addStringOption((option) => option.setName("reward").setDescription("What you offer.").setMaxLength(80)))
  .addSubcommand(byId("take", "Take an open job."))
  .addSubcommand(byId("done", "Mark your job done."))
  .addSubcommand(byId("release", "Release a taken job."))
  .addSubcommand(byId("cancel", "Cancel your job."));

/** `/job` (b162, b163): the jobs board shared with the dashboard. The flow lives in `modules/community/jobs/jobActions.ts`. */
class JobCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "job", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return runJobCommand(interaction);
  }
}

export { JobCommand };
