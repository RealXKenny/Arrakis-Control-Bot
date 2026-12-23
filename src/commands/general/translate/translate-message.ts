import { Command } from "@sapphire/framework";
import { MessageFlags, type MessageContextMenuCommandInteraction } from "discord.js";

import { TRANSLATE_MESSAGE_COMMAND, translateCommandNames, translateMessage } from "../../../modules/community/translation/messageTranslation.js";
import { registerMessageContextMenuCommand } from "../../../support/commands/registerApplicationCommand.js";
import { translationLanguage } from "../../../support/i18n/localizeInteractions.js";

const PRIVATE_V2 = MessageFlags.Ephemeral | MessageFlags.IsComponentsV2;

/** Right-click a message → Apps → Translate: a private copy of the message in the clicker's Discord language. */
async function execute(interaction: MessageContextMenuCommandInteraction): Promise<void> {
  // Dev note: The AI model can take a while, like a sandworm deciding whether you're worth the trip.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const replies = await translateMessage(translationLanguage(interaction), interaction.targetMessage, interaction.client.messageTranslator, interaction.client.user.id);
  const [first, ...rest] = replies;
  await interaction.editReply({ ...first!, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  for (const reply of rest) await interaction.followUp({ ...reply, flags: PRIVATE_V2, allowedMentions: { parse: [] } });
}

class TranslateMessageCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "translate-message", description: "Translate a message into your Discord language.", preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerMessageContextMenuCommand(registry, { name: TRANSLATE_MESSAGE_COMMAND, name_localizations: translateCommandNames() });
  }

  public override async contextMenuRun(interaction: Command.ContextMenuCommandInteraction): Promise<void> {
    if (interaction.isMessageContextMenuCommand()) await execute(interaction);
  }
}

export { TranslateMessageCommand, execute };
