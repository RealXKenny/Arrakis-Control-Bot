import { ChatInputCommandInteraction, ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder } from "discord.js";

import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { canModerateMember } from "../../../support/access/staffAccess.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { caseLine } from "../../../modules/moderation/cases/recordCase.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Member timeout", detail: "Staff action" };

const COLORS = {
  error: PANEL_COLORS.danger,
  success: PANEL_COLORS.accent,
} as const;

const data = new SlashCommandBuilder()
  .setName("timeout")
  .setDescription("Timeout a member.")
  .addUserOption((option) => option.setName("user").setDescription("Member to timeout.").setRequired(true))
  .addIntegerOption((option) => option.setName("minutes").setDescription("Timeout duration in minutes.").setMinValue(1).setMaxValue(40320).setRequired(true))
  .addStringOption((option) => option.setName("reason").setDescription("Reason for the timeout.").setMaxLength(512));

const createCard = (title: string, content: string, accentColor: number, footer?: string): ContainerBuilder => {
  const card = new ContainerBuilder()
    .setAccentColor(accentColor)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(content));

  if (footer) {
    card.addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small)).addTextDisplayComponents((text) => text.setContent(`-# ${footer}`));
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

async function deny(interaction: ChatInputCommandInteraction): Promise<void> {
  await replyWithCard(interaction, createCard("## 🔒 Permission Denied", "You need a configured staff role to use this command.", COLORS.error));
}

async function denyServerOnly(interaction: ChatInputCommandInteraction): Promise<void> {
  await replyWithCard(interaction, createCard("## ⚠️ Server Only", "This command can only be used inside a server.", COLORS.error));
}

const command = {
  data,

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();

    if (!interaction.inGuild() || !interaction.guild) {
      await denyServerOnly(interaction);
      return;
    }

    const { guild } = interaction;

    const staffMember = await guild.members.fetch(interaction.user.id).catch(() => null);

    if (!staffMember) {
      await deny(interaction);
      return;
    }

    const user = interaction.options.getUser("user", true);
    const targetMember = await guild.members.fetch(user.id).catch(() => null);

    if (!targetMember || !canModerateMember(staffMember, targetMember, guild.ownerId) || !targetMember.moderatable) {
      await replyWithCard(interaction, createCard("## ❌ Unable to Timeout", `I can't timeout **${user.tag}**. You or the bot may not have a high enough role, or the member cannot be moderated.`, COLORS.error));
      return;
    }

    const minutes = interaction.options.getInteger("minutes", true);
    const reason = interaction.options.getString("reason") ?? `Timed out by ${interaction.user.tag}`;

    await targetMember.timeout(minutes * 60_000, reason);

    const duration = `${minutes} minute${minutes === 1 ? "" : "s"}`;
    const filed = await caseLine(interaction.client, { guildId: guild.id, action: "timeout", userId: user.id, moderatorId: interaction.user.id, reason, detail: duration });

    await replyWithCard(interaction, createCard("## 🔇 Member Timed Out", ["### 📋 Timeout Summary", `**User:** ${user.tag}`, `**Duration:** ${duration}`, `**Reason:** ${reason}`].join("\n"), COLORS.success, `${filed ? `${filed} · ` : ""}Timed out by ${interaction.user.tag}`));
  },
};




export const groupedAction = command;
