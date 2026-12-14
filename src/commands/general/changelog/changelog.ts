import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { buildReleaseNotesView, releaseVersionChoices } from "../../../modules/changelog/releaseNotesView.js";
import { createContainer, createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "release", title: "Release notes", subtitle: "What's new", detail: "Bot and dashboard" };

const DESCRIPTION = "Show the release notes of the bot or the dashboard.";

export const data = new SlashCommandBuilder()
  .setName("changelog")
  .setDescription(DESCRIPTION)
  .addStringOption((option) => option.setName("product").setDescription("Which product (default: the bot).").addChoices({ name: "Bot", value: "bot" }, { name: "Dashboard", value: "dashboard" }))
  .addStringOption((option) => option.setName("version").setDescription("A version such as 2.0.10 (default: the newest).").setMaxLength(20).setAutocomplete(true));

function message(title: string, body: string, color: number = PANEL_COLORS.warning) {
  return { ...createV2Response([createContainer({ title: `## ${title}`, body, color })], [], RESPONSE_BANNER), allowedMentions: { parse: [] } };
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardChangelog;
  if (!source) {
    await interaction.reply({ ...message("Changelog", "Release notes are not set up on this bot (it needs `DASHBOARD_URL`)."), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply();
  const projectKey = interaction.options.getString("product") ?? "bot";
  const version = interaction.options.getString("version");
  try {
    const snapshot = await source.getReleases();
    const view = buildReleaseNotesView({ releases: snapshot.releases, projectKey, version, origin: source.origin, stale: snapshot.stale });
    await interaction.editReply(view
      ? { ...createV2Response([view], [], RESPONSE_BANNER), allowedMentions: { parse: [] } }
      : message("Changelog", version ? `There is no ${projectKey === "dashboard" ? "dashboard" : "bot"} release called \`${version.slice(0, 20).replace(/`/g, "")}\`.` : "No releases have been published yet."));
  } catch (error: unknown) {
    scopedLogger(container.logger, "CHANGELOG").warn("Unable to read the dashboard changelog for /changelog.", error);
    await interaction.editReply(message("Changelog", "The release notes are unavailable right now. Please try again shortly.", PANEL_COLORS.danger));
  }
}

/** Suggests published versions of the chosen product, newest first. */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const source = interaction.client.dashboardChangelog;
  const snapshot = source ? await source.getReleases().catch(() => null) : null;
  await interaction.respond(snapshot ? releaseVersionChoices(snapshot.releases, interaction.options.getString("product") ?? "bot", String(interaction.options.getFocused())) : []);
}

class ChangelogCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "changelog", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }

  public override autocompleteRun(interaction: Command.AutocompleteInteraction): Promise<void> {
    return autocomplete(interaction);
  }
}

export { ChangelogCommand };
