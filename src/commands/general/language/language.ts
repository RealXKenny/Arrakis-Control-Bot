import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { AUTOMATIC, LANGUAGE_CHOICES, languageCardBody } from "../../../modules/community/language/languageCard.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { resolveLanguage, supportedLanguage } from "../../../shared/i18n/languages.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Choose the language Arrakis Control answers you in, here and on the dashboard.";
const TITLE = "## Your language";

export const data = new SlashCommandBuilder()
  .setName("language")
  .setDescription(DESCRIPTION)
  .addStringOption((option) => option
    .setName("language")
    .setDescription("The language to use. Leave it out to see your current choice.")
    .setRequired(false)
    .addChoices(...LANGUAGE_CHOICES));

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] } };
}

/**
 * `/language` (#115): shows, sets or clears the member's own language, always privately. The choice is stored on the
 * dashboard account (keyed by Discord id), so it applies to the dashboard too, and this shard's `MemberLanguages`
 * is updated before replying so the reply itself is already in the new language. Other shards pick it up at their
 * next five-minute sync.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardLanguage;
  if (!source) {
    await interaction.reply({
      ...reply("Language choices are not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
    return;
  }
  const choice = interaction.options.getString("language");
  // Discord only sends the listed choices, but the value is still checked before it reaches the dashboard.
  const locale = choice && choice !== AUTOMATIC ? supportedLanguage(choice) : null;
  const action = choice === null ? "status" : choice === AUTOMATIC ? "clear" : "set";
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (action === "set" && !locale) throw new Error(`Unknown /language choice: ${choice}`);
    const result = await source.change(interaction.user.id, action, action === "set" ? locale! : undefined);
    // status also refreshes this shard, in case the choice changed on the dashboard since the last sync.
    if (result.status === "ok") interaction.client.memberLanguages?.pick(interaction.user.id, result.locale);
    const body = languageCardBody(action, result, resolveLanguage(interaction.locale, interaction.guildLocale));
    await interaction.editReply({ ...reply(body, result.status === "ok" ? PANEL_COLORS.success : PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 });
  } catch (error: unknown) {
    scopedLogger(container.logger, "LANGUAGES").warn("Unable to read or change the member's language on the dashboard for /language.", error);
    await interaction.editReply({ ...reply("Your language setting is unavailable right now. Please try again shortly.", PANEL_COLORS.danger), flags: MessageFlags.IsComponentsV2 });
  }
}

class LanguageCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "language", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { LanguageCommand };
