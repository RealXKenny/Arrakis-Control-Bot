import { randomUUID } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChatInputCommandInteraction, ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder, type ButtonInteraction, type Guild, type GuildMember, type User } from "discord.js";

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

const PENDING_MS = 24 * 60 * 60_000;
const BAN_APPROVAL_PREFIX = "ban2:";

interface PendingBan {
  guildId: string;
  targetId: string;
  requesterId: string;
  reason: string;
  expiresAt: number;
}

/** Bans waiting for a second staff member. Held in memory: after a restart the first one runs /ban again. */
const pendingBans = new Map<string, PendingBan>();

const secondApprovalRequired = (): boolean => process.env.BAN_SECOND_APPROVAL?.trim().toLowerCase() === "true";

const holdBan = (request: Omit<PendingBan, "expiresAt">, now = Date.now()): string => {
  for (const [id, entry] of pendingBans) if (entry.expiresAt <= now) pendingBans.delete(id);
  const id = randomUUID();
  pendingBans.set(id, { ...request, expiresAt: now + PENDING_MS });
  return id;
};

const approvalRow = (id: string) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${BAN_APPROVAL_PREFIX}ok:${id}`).setLabel("Approve ban").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`${BAN_APPROVAL_PREFIX}no:${id}`).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
  );

const carryOutBan = async (interaction: ChatInputCommandInteraction | ButtonInteraction, guild: Guild, member: GuildMember, user: User, reason: string, moderator: User, approver?: User): Promise<ContainerBuilder> => {
  // The rules say a Discord ban applies in game too, so the linked character is found first and banned after.
  const linked = await findLinkedCharacter(interaction.client.discordAdapter, user.id);

  // With ban appeals on (#54), the member is DMed the reason and an Appeal button first: after the ban, Discord
  // usually refuses DMs from a server they are no longer in.
  const appealDm = await sendBanNotice(interaction.client, member, reason, moderator.id);

  await member.ban({ reason });

  const gameBan = await banLinkedCharacter(interaction.client.duneApi, linked, reason);
  const filed = await caseLine(interaction.client, { guildId: guild.id, action: "ban", userId: user.id, moderatorId: moderator.id, reason, detail: approver ? `Approved by ${approver.tag}` : "" });

  return new ContainerBuilder()
    .setAccentColor(ERROR_COLOR)
    .addTextDisplayComponents((text) => text.setContent("## 🔨 Member Banned"))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(["### 📋 Ban Summary", `**User:** ${user.tag}`, `**Reason:** ${reason}`, describeGameBan(gameBan), ...(interaction.client.banAppeals ? [appealDm ? "**Appeal:** the member was sent a DM with an Appeal button." : "**Appeal:** the DM with the Appeal button could not be sent (their DMs may be closed)."] : [])].join("\n")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`-# ${filed ? `${filed} · ` : ""}Banned by ${moderator.tag}${approver ? ` · Approved by ${approver.tag}` : ""}`));
};

/** Approve or Cancel on a waiting ban. The approver must be a second staff member who could ban the member. */
const pressBanApproval = async (interaction: ButtonInteraction): Promise<void> => {
  const [choice, id] = interaction.customId.slice(BAN_APPROVAL_PREFIX.length).split(":");
  const pending = id ? pendingBans.get(id) : undefined;
  const refuse = async (content: string): Promise<void> => {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  };
  if (!id || !pending || pending.expiresAt <= Date.now() || !interaction.guild || interaction.guild.id !== pending.guildId) return refuse("This ban request is no longer waiting. Run /moderation ban again.");
  const { guild } = interaction;
  const actor = await guild.members.fetch(interaction.user.id).catch(() => null);
  const member = await guild.members.fetch(pending.targetId).catch(() => null);
  if (!actor || !member || !canModerateMember(actor, member, guild.ownerId)) return refuse("You can't act on this ban, or the member has left the server.");
  if (choice === "ok" && interaction.user.id === pending.requesterId) return refuse("A second staff member has to approve this ban.");
  if (choice === "ok" && !member.bannable) return refuse("I can't ban this member. Check my role position and permissions.");

  // Taken before anything is awaited again, so two presses cannot ban twice.
  if (!pendingBans.delete(id)) return refuse("This ban request is no longer waiting.");
  await interaction.deferUpdate();
  const requester = await interaction.client.users.fetch(pending.requesterId);
  const card = choice === "ok" ? await carryOutBan(interaction, guild, member, member.user, pending.reason, requester, interaction.user) : createCard("## Ban Cancelled", `Cancelled by ${interaction.user.tag}. Nothing happened to the member.`);
  await interaction.editReply({ ...createV2Response([card], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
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

    // With two-staff bans on (#211), nothing happens to the member until a second staff member approves.
    if (secondApprovalRequired()) {
      const id = holdBan({ guildId: guild.id, targetId: user.id, requesterId: interaction.user.id, reason });
      await interaction.editReply({
        ...createV2Response([createCard("## ⏳ Ban Waiting for Approval", [`**User:** ${user.tag}`, `**Reason:** ${reason}`, `**Asked by:** ${interaction.user.tag}`], "-# A second staff member has 24 hours to approve it.").addActionRowComponents(approvalRow(id))], [], RESPONSE_BANNER),
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] },
      });
      return;
    }

    await replyWithCard(interaction, await carryOutBan(interaction, guild, member, user, reason, interaction.user));
  },
};




export const groupedAction = command;

export { BAN_APPROVAL_PREFIX, holdBan, pressBanApproval };
