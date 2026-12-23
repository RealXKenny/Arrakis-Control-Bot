import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";

import { translateMessage } from "../../../modules/community/translation/messageTranslation.js";
import { announcementSource, TRANSLATE_ANNOUNCEMENT_ID } from "../../../modules/system/dashboardJobs.js";
import { postText } from "../../../shared/discord/translateButton.js";
import { translationLanguage } from "../../../support/i18n/localizeInteractions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

const PRIVATE_V2 = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;

/**
 * The Translate button on announcements staff send from the dashboard: a private copy of the announcement in the
 * member's Discord language, written by the chatbot's AI model (staff text is not in the phrase catalog). Translations
 * are cached per text and language, so the next member with the same language gets it without asking the model again.
 * With the model off or busy the member gets a Google Translate link instead.
 */
async function handleTranslateAnnouncement(interaction: ButtonInteraction): Promise<void> {
  const language = translationLanguage(interaction);
  if (language === "en") {
    await interaction.reply({
      content: "This post is already in English. Set your Discord language (User Settings → Language) to read it in another language.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  // Dev note: The model reads at the pace of a Fremen crossing open sand, so Discord gets its answer first.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const source = announcementSource(postText(interaction.message));
  // No bot id on purpose: the phrase catalog would translate only the bits of staff text that look like bot text.
  const replies = await translateMessage(language, { content: source }, interaction.client.messageTranslator);
  const [first, ...rest] = replies;
  await interaction.editReply({ ...first!, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  for (const reply of rest) await interaction.followUp({ ...reply, flags: PRIVATE_V2, allowedMentions: { parse: [] } });
}

export class TranslateAnnouncementButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }
  public override parse(interaction: ButtonInteraction) { return interaction.customId === TRANSLATE_ANNOUNCEMENT_ID ? this.some() : this.none(); }
  protected override async handle(interaction: ButtonInteraction): Promise<void> { await handleTranslateAnnouncement(interaction); }
}

export { handleTranslateAnnouncement };
