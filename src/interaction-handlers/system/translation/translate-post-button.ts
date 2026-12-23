import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { ComponentType, MessageFlags, type ButtonInteraction } from "discord.js";
import { TRANSLATE_POST_ID, translatedPost } from "../../../shared/discord/translateButton.js";
import { translate } from "../../../shared/i18n/botPhrases.js";
import { translationLanguage } from "../../../support/i18n/localizeInteractions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

async function handleTranslatePost(interaction: ButtonInteraction): Promise<void> {
  const language = translationLanguage(interaction);
  if (language === "en") {
    await interaction.reply({
      content: "This post is already in English. Set your Discord language (User Settings → Language) to read it in another language.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const parts = translatedPost(language, interaction.message);
  if (!parts.length) {
    await interaction.reply({ content: "This post has no text to translate.", flags: MessageFlags.Ephemeral });
    return;
  }
  const notice = `-# ${translate(language, "Translated automatically. Text without a translation stays in English.")}`;
  // Dev note: Already translated here, so the reply translator finds nothing left to do and passes it through.
  const [first, ...rest] = parts.map((text, index) => index === parts.length - 1 ? `${text}\n\n${notice}` : text);
  await interaction.reply({ components: [{ type: ComponentType.TextDisplay, content: first! }], flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  for (const text of rest) {
    await interaction.followUp({ components: [{ type: ComponentType.TextDisplay, content: text }], flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  }
}

export class TranslatePostButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }
  public override parse(interaction: ButtonInteraction) { return interaction.customId === TRANSLATE_POST_ID ? this.some() : this.none(); }
  protected override async handle(interaction: ButtonInteraction): Promise<void> { await handleTranslatePost(interaction); }
}

export { handleTranslatePost };
