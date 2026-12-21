import { container } from "@sapphire/framework";
import { ChatInputCommandInteraction, ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Message cleanup", detail: "Staff action" };

const COLORS = {
  error: PANEL_COLORS.danger,
  success: PANEL_COLORS.accent,
} as const;

const createCard = (title: string, content: string | string[], accentColor: number, footer?: string): ContainerBuilder => {
  const card = new ContainerBuilder()
    .setAccentColor(accentColor)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(Array.isArray(content) ? content.join("\n") : content));

  if (footer) {
    card.addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small)).addTextDisplayComponents((text) => text.setContent(footer));
  }

  return card;
};

const replyWithCard = async (interaction: ChatInputCommandInteraction, card: ContainerBuilder): Promise<void> => {
  await interaction.editReply({
    ...createV2Response([card], [], RESPONSE_BANNER),
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: {
      parse: [],
    },
  });
};

const command = {
  data: new SlashCommandBuilder()
    .setName("purge")
    .setDescription("Delete recent messages from this channel.")
    .addIntegerOption((option) => option.setName("amount").setDescription("Number of messages to delete (1–100).").setMinValue(1).setMaxValue(100).setRequired(true)),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    // The reply must be ephemeral. A public deferred reply is a real channel
    // message, so bulkDelete sweeps it up with the purged messages and the
    // following editReply fails with DiscordAPIError 10008 Unknown Message.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (!interaction.inGuild() || !interaction.guild) {
      await replyWithCard(interaction, createCard("## ⚠️ Server Only", "This command can only be used inside a server.", COLORS.error));

      return;
    }

    const amount = interaction.options.getInteger("amount", true);

    let deletedCount: number;

    try {
      if (!interaction.channel?.isTextBased()) {
        throw new Error("This command can only be used in a text channel.");
      }

      deletedCount = (await interaction.channel.bulkDelete(amount, true)).size;
    } catch (error: unknown) {
      scopedLogger(container.logger, "MODERATION").error("Failed to purge messages", {
        error,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        userId: interaction.user.id,
        amount,
      });

      await replyWithCard(interaction, createCard("## ❌ Purge Failed", "I couldn't delete the requested messages. Make sure I have the required permissions and that this is a supported text channel.", COLORS.error));

      return;
    }

    // Kept outside the try block so a failed summary is not reported as a failed purge.
    await replyWithCard(interaction, createCard("## 🧹 Messages Purged", ["### 📋 Purge Summary", `**Requested:** ${amount}`, `**Deleted:** ${deletedCount}`], COLORS.success, `-# Purged by ${interaction.user.tag}`));
  },
};

export const groupedAction = command;
