import { ChatInputCommandInteraction, ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder } from "discord.js";

import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { canModerateMember, hasStaffRole } from "../../../support/access/staffAccess.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { caseLine } from "../../../modules/moderation/cases/recordCase.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Member kick", detail: "Staff action" };

const COLORS = {
  error: PANEL_COLORS.danger,
  success: PANEL_COLORS.accent,
} as const;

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

const data = new SlashCommandBuilder()
  .setName("kick")
  .setDescription("Kick a member from the server.")
  .addUserOption((option) => option.setName("user").setDescription("Member to kick.").setRequired(true))
  .addStringOption((option) => option.setName("reason").setDescription("Reason for the kick.").setMaxLength(512));

async function execute(interaction: ChatInputCommandInteraction, authorizationChecked = false): Promise<void> {
  await interaction.deferReply();

  if (!interaction.inGuild() || !interaction.guild) {
    await deny(interaction);
    return;
  }

  const { guild } = interaction;
  const staffMember = await guild.members.fetch(interaction.user.id).catch(() => null);

  if (!staffMember || (!authorizationChecked && !hasStaffRole(staffMember))) {
    await deny(interaction);
    return;
  }

  const user = interaction.options.getUser("user", true);
  const member = await guild.members.fetch(user.id).catch(() => null);

  if (!member || !canModerateMember(staffMember, member, guild.ownerId) || !member.kickable) {
    await replyWithCard(interaction, createCard("## ❌ Unable to Kick", `I can't kick **${user.tag}**. You or the bot may not have a high enough role, or the member cannot be kicked.`, COLORS.error));
    return;
  }

  const reason = interaction.options.getString("reason") ?? `Kicked by ${interaction.user.tag}`;

  await member.kick(reason);
  const filed = await caseLine(interaction.client, { guildId: guild.id, action: "kick", userId: user.id, moderatorId: interaction.user.id, reason, detail: "" });

  await replyWithCard(interaction, createCard("## 👢 Member Kicked", ["### 📋 Kick Summary", `**User:** ${user.tag}`, `**Reason:** ${reason}`].join("\n"), COLORS.success, `${filed ? `${filed} · ` : ""}Kicked by ${interaction.user.tag}`));
}

async function deny(interaction: ChatInputCommandInteraction): Promise<void> {
  await replyWithCard(interaction, createCard("## 🔒 Permission Denied", "You need a configured staff role to use this command.", COLORS.error));
}

export { execute };


export const groupedAction = { data, execute };
