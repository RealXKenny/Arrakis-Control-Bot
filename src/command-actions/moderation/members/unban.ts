import { ChatInputCommandInteraction, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorSpacingSize, SlashCommandBuilder, escapeMarkdown } from "discord.js";

import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { caseLine } from "../../../modules/moderation/cases/recordCase.js";
import { describeGameUnban, findLinkedCharacter, gameUnbanNote, unbanLinkedCharacter } from "../../../modules/moderation/game-ban/linkedCharacterBan.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Member unban", detail: "Staff action" };
const MAX_REASON = 512;

const createCard = (title: string, content: string | string[], accent: number = PANEL_COLORS.danger): ContainerBuilder => new ContainerBuilder()
  .setAccentColor(accent)
  .addTextDisplayComponents((text) => text.setContent(title))
  .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
  .addTextDisplayComponents((text) => text.setContent(Array.isArray(content) ? content.join("\n") : content));

const replyWithCard = async (interaction: ChatInputCommandInteraction, card: ContainerBuilder): Promise<void> => {
  await interaction.editReply({ ...createV2Response([card], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
};

/**
 * Lifts a member's Discord ban and, the way `/moderation ban` bans both, their linked character's game ban (#150). The
 * linked character is looked up and its ban lifted before the Discord unban, so the unban's audit log reason (which the
 * dashboard shows on the member's history) can say what happened in game.
 */
const command = {
  data: new SlashCommandBuilder()
    .setName("unban")
    .setDescription("Unban a member, and lift their linked character's game ban.")
    .addUserOption((option) => option.setName("user").setDescription("Member to unban (pick them or paste their user ID).").setRequired(true))
    .addStringOption((option) => option.setName("reason").setDescription("Reason for the unban.").setMaxLength(400)),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();
    if (!interaction.inGuild() || !interaction.guild) {
      await replyWithCard(interaction, createCard("## 🔒 Permission Denied", "You need a configured staff role to use this command."));
      return;
    }
    const { guild } = interaction;
    const staffMember = await guild.members.fetch(interaction.user.id).catch(() => null);
    if (!staffMember || (staffMember.id !== guild.ownerId && !hasStaffRole(staffMember))) {
      await replyWithCard(interaction, createCard("## 🔒 Permission Denied", "You need a configured staff role to use this command."));
      return;
    }
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.BanMembers)) {
      await replyWithCard(interaction, createCard("## ❌ Unable to Unban", "I need the Ban Members permission to unban members."));
      return;
    }

    const user = interaction.options.getUser("user", true);
    const ban = await guild.bans.fetch(user.id).catch(() => null);
    if (!ban) {
      await replyWithCard(interaction, createCard("## ❌ Not Banned", `**${escapeMarkdown(user.tag)}** isn't banned here. To lift only a game ban, use \`/player actions unban\`.`));
      return;
    }

    const reason = (interaction.options.getString("reason")?.trim() || `Unbanned by ${interaction.user.tag}`).slice(0, 400);
    const linked = await findLinkedCharacter(interaction.client.discordAdapter, user.id, "moderation-unban");
    const gameUnban = await unbanLinkedCharacter(interaction.client.duneApi, linked);

    try {
      await guild.bans.remove(user.id, `${reason} · ${gameUnbanNote(gameUnban)}`.slice(0, MAX_REASON));
    } catch {
      await replyWithCard(interaction, createCard("## ❌ Unable to Unban", [`Discord refused to unban **${escapeMarkdown(user.tag)}**.`, describeGameUnban(gameUnban)]));
      return;
    }

    const filed = await caseLine(interaction.client, { guildId: guild.id, action: "unban", userId: user.id, moderatorId: interaction.user.id, reason, detail: "" });
    await replyWithCard(
      interaction,
      createCard("## 🕊️ Member Unbanned", ["### 📋 Unban Summary", `**User:** ${escapeMarkdown(user.tag)}`, `**Reason:** ${escapeMarkdown(reason)}`, describeGameUnban(gameUnban)], PANEL_COLORS.success)
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents((text) => text.setContent(`-# ${filed ? `${filed} · ` : ""}Unbanned by ${interaction.user.tag}`)),
    );
  },
};

export const groupedAction = command;
