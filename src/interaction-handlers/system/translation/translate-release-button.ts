import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { ComponentType, MessageFlags, type ButtonInteraction } from "discord.js";

import { parseTranslateReleaseId, TRANSLATE_RELEASE_PREFIX } from "../../../modules/changelog/changelogCard.js";
import { findChangelogProject } from "../../../modules/changelog/changelogProjects.js";
import { translatedReleaseView } from "../../../modules/changelog/releaseTranslation.js";
import { interactionLanguage } from "../../../support/i18n/localizeInteractions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

const UNAVAILABLE = "The release notes are unavailable right now. Please try again shortly.";

/**
 * The Translate button on release posts, their notes and `/changelog`: a private copy of the whole release in the
 * member's Discord language, from the dashboard's translated notes (or the bot's AI model, or English, when the
 * release has no translation yet).
 */
async function handleTranslateRelease(interaction: ButtonInteraction): Promise<void> {
  const target = parseTranslateReleaseId(interaction.customId);
  const project = target ? findChangelogProject(target.projectKey) : undefined;
  const language = interactionLanguage(interaction);
  if (language === "en") {
    await interaction.reply({
      content: "This post is already in English. Set your Discord language (User Settings → Language) to read it in another language.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const source = interaction.client.dashboardChangelog;
  if (!target || !project || !source) {
    await interaction.reply({ content: UNAVAILABLE, flags: MessageFlags.Ephemeral });
    return;
  }
  // The AI fallback can take a while, and Discord wants an answer within three seconds.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const release = await source.getTranslatedRelease(project.key, target.version, language).catch(() => null);
  if (!release) {
    await interaction.editReply({ content: UNAVAILABLE });
    return;
  }
  const url = `${source.origin}/changelog?project=${encodeURIComponent(project.key)}&show=all#v${encodeURIComponent(release.version)}`;
  const { parts } = await translatedReleaseView({ project, release, language, url, fallback: interaction.client.releaseTranslator });
  const [first, ...rest] = parts;
  if (!first) {
    await interaction.editReply({ content: UNAVAILABLE });
    return;
  }
  await interaction.editReply({ components: [{ type: ComponentType.TextDisplay, content: first }], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  for (const text of rest) {
    await interaction.followUp({ components: [{ type: ComponentType.TextDisplay, content: text }], flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  }
}

export class TranslateReleaseButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }
  public override parse(interaction: ButtonInteraction) { return interaction.customId.startsWith(TRANSLATE_RELEASE_PREFIX) ? this.some() : this.none(); }
  protected override async handle(interaction: ButtonInteraction): Promise<void> { await handleTranslateRelease(interaction); }
}

export { handleTranslateRelease };
