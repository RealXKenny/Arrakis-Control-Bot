import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { ComponentType, MessageFlags, type ButtonInteraction } from "discord.js";
import { TRANSLATE_POST_ID, translatedPost } from "../../../shared/discord/translateButton";
import { interactionLanguage } from "../../../support/i18n/localizeInteractions";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler";

async function handleTranslatePost(interaction: ButtonInteraction): Promise<void> {
  const language = interactionLanguage(interaction);
  if (language === "en") {
    await interaction.reply({
      content: "This post is already in English. Set your Discord language (User Settings → Language) to Deutsch or Français to read it translated.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const parts = translatedPost(language, interaction.message);
  if (!parts.length) {
    await interaction.reply({ content: "This post has no text to translate.", flags: MessageFlags.Ephemeral });
    return;
  }
  const notice = language === "de"
    ? "-# Automatisch übersetzt. Text ohne Übersetzung bleibt Englisch."
    : "-# Traduction automatique. Le texte sans traduction reste en anglais.";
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
