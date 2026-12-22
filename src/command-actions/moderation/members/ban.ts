import { ChatInputCommandInteraction, ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder } from "discord.js";

import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { canModerateMember } from "../../../support/access/staffAccess.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { caseLine } from "../../../modules/moderation/cases/recordCase.js";
import { banLinkedCharacter, describeGameBan, findLinkedCharacter } from "../../../modules/moderation/game-ban/linkedCharacterBan.js";
import { sendBanNotice } from "../../../modules/moderation/appeals/banAppealActions.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Member ban", detail: "Staff action" };

const ERROR_COLOR = PANEL_COLORS.danger;

const createCard = (title: string, content: string | string[], footer?: string): ContainerBuilder => {
  const card = new ContainerBuilder()
    .setAccentColor(ERROR_COLOR)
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

const deny = async (interaction: ChatInputCommandInteraction): Promise<void> => {
  await replyWithCard(interaction, createCard("## 🔒 Permission Denied", "You need a configured staff role to use this command."));
};

const command = {
  data: new SlashCommandBuilder()
    .setName("ban")
    .setDescription("Ban a member from the server.")
    .addUserOption((option) => option.setName("user").setDescription("Member to ban.").setRequired(true))
    .addStringOption((option) => option.setName("reason").setDescription("Reason for the ban.").setMaxLength(512)),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();

    if (!interaction.inGuild() || !interaction.guild) {
      await deny(interaction);
      return;
    }

    const { guild } = interaction;

    const staffMember = await guild.members.fetch(interaction.user.id).catch(() => null);

    if (!staffMember) {
      await deny(interaction);
      return;
    }

    const user = interaction.options.getUser("user", true);

    const member = await guild.members.fetch(user.id).catch(() => null);

    if (!member || !canModerateMember(staffMember, member, guild.ownerId) || !member.bannable) {
      await replyWithCard(interaction, createCard("## ❌ Unable to Ban", `I can't ban **${user.tag}**. You or the bot may not have a high enough role, or the member cannot be banned.`));

      return;
    }

    const reason = interaction.options.getString("reason") ?? `Banned by ${interaction.user.tag}`;

    // The rules say a Discord ban applies in game too, so the linked character is found first and banned after.
    const linked = await findLinkedCharacter(interaction.client.discordAdapter, user.id);

    // With ban appeals on (#54), the member is DMed the reason and an Appeal button first: after the ban, Discord
    // usually refuses DMs from a server they are no longer in.
    const appealDm = await sendBanNotice(interaction.client, member, reason, interaction.user.id);

    await member.ban({ reason });

    const gameBan = await banLinkedCharacter(interaction.client.duneApi, linked, reason);
    const filed = await caseLine(interaction.client, { guildId: guild.id, action: "ban", userId: user.id, moderatorId: interaction.user.id, reason, detail: "" });

    await replyWithCard(
      interaction,
      new ContainerBuilder()
        .setAccentColor(ERROR_COLOR)
        .addTextDisplayComponents((text) => text.setContent("## 🔨 Member Banned"))
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents((text) => text.setContent(["### 📋 Ban Summary", `**User:** ${user.tag}`, `**Reason:** ${reason}`, describeGameBan(gameBan), ...(interaction.client.banAppeals ? [appealDm ? "**Appeal:** the member was sent a DM with an Appeal button." : "**Appeal:** the DM with the Appeal button could not be sent (their DMs may be closed)."] : [])].join("\n")))
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents((text) => text.setContent(`-# ${filed ? `${filed} · ` : ""}Banned by ${interaction.user.tag}`)),
    );
  },
};




export const groupedAction = command;
