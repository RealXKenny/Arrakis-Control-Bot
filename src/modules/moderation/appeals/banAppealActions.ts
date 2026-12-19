import { ChannelType, MessageFlags, PermissionFlagsBits, type ButtonInteraction, type Client, type Guild, type GuildMember, type ModalSubmitInteraction } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import { PRE_ACKNOWLEDGEMENT_DEADLINE_MS, withDeadline } from "../../../shared/async/withDeadline.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";
import { ANSWER_FIELD, CHANGE_FIELD, appealText, buildAppealModal, buildBanDm, parseAppealButton, parseAppealModal, parseReviewButton } from "./banAppealCard.js";
import type { AppealCheck, AppealGuild } from "./BanAppealService.js";

const logger = createLogger("MODERATION");
const UNAVAILABLE = "Ban appeals aren't available right now. Please try again later.";
/** Discord's "Unknown Ban": the member is not banned, which counts as unbanned. */
const UNKNOWN_BAN = 10026;

/** The server an appeal button or form is for: only one the bot serves and can see (DMs arrive on shard 0). */
function appealServer(client: Client, guildId: string): Guild | null {
  const allowed = client.allowedGuildIds ?? [];
  if (allowed.length > 0 && !allowed.includes(guildId)) return null;
  return client.guilds.cache.get(guildId) ?? null;
}

const errorCode = (error: unknown): unknown => (typeof error === "object" && error !== null && "code" in error ? (error as { code: unknown }).code : undefined);

/** The Discord side of an appeal for one server. */
function discordAppealGuild(client: Client, guild: Guild, channelId: string): AppealGuild {
  const channel = async () => {
    const found = await guild.channels.fetch(channelId);
    if (!found || (found.type !== ChannelType.GuildText && found.type !== ChannelType.GuildAnnouncement)) throw new Error("BAN_APPEAL_CHANNEL_ID is not a text channel the bot can see.");
    return found;
  };
  return {
    id: guild.id,
    name: guild.name,
    isBanned: async (userId) => {
      try {
        await guild.bans.fetch({ user: userId, force: true });
        return true;
      } catch (error: unknown) {
        if (errorCode(error) === UNKNOWN_BAN) return false;
        throw error;
      }
    },
    unban: async (userId, reason) => {
      try {
        await guild.bans.remove(userId, reason);
      } catch (error: unknown) {
        if (errorCode(error) !== UNKNOWN_BAN) throw error;
      }
    },
    postCard: async (card, threadName) => {
      const message = await (await channel()).send(card);
      // The thread is where staff talk it over; a refused thread doesn't stop the appeal.
      await message.startThread({ name: threadName }).catch((error: unknown) => logger.warn("Unable to start a thread on a ban appeal card.", error));
      return message.id;
    },
    editCard: async (messageId, card) => {
      const message = await (await channel()).messages.fetch(messageId);
      await message.edit(card);
    },
    username: async (userId) => (await client.users.fetch(userId)).username,
    dm: async (userId, payload) => {
      await sendMemberDm(client, await client.users.fetch(userId), payload);
    },
  };
}

/** The member-facing answer when an appeal can't be made now. */
function refusal(check: Exclude<AppealCheck, { kind: "ok" }>): string {
  switch (check.kind) {
    case "not-banned": return "There is no ban to appeal: you are not banned from this server, or the ban wasn't made with the bot.";
    case "pending": return "Your appeal is already with staff. You'll get a DM when they decide.";
    case "cooldown": return `Your last appeal was declined. You can appeal again from <t:${Math.floor(check.until.getTime() / 1_000)}:f>.`;
    case "final": return "Staff have already decided on this ban, and it can't be appealed again.";
  }
}

/**
 * With appeals on, records the ban and sends the member the ban DM with the Appeal button, before the ban, while they
 * still share the server (afterwards Discord usually refuses the DM). The DM waits at most 2 seconds so it never
 * holds up the ban. Returns whether the DM was sent; nothing here ever stops the ban. With appeals off, no DM is sent,
 * as before.
 */
async function sendBanNotice(client: Client, member: GuildMember, reason: string, bannedBy: string): Promise<boolean> {
  const appeals = client.banAppeals;
  if (!appeals) return false;
  try {
    await appeals.recordBan(member.guild.id, member.id, reason, bannedBy);
  } catch (error: unknown) {
    logger.warn(`Unable to record the ban of ${member.id} for appeals; no appeal DM was sent.`, error);
    return false;
  }
  try {
    await withDeadline(sendMemberDm(client, member, buildBanDm(member.guild.name, reason, member.guild.id)), 2_000);
    return true;
  } catch {
    return false;
  }
}

/** `ban-appeal:<guild id>`: checks the member may appeal, then opens the form. The check must finish before the form. */
async function openAppealForm(interaction: ButtonInteraction): Promise<void> {
  const guildId = parseAppealButton(interaction.customId);
  const service = interaction.client.banAppeals;
  const guild = guildId ? appealServer(interaction.client, guildId) : null;
  if (!service || !guild || !guildId) {
    await interaction.reply({ content: UNAVAILABLE, flags: MessageFlags.Ephemeral });
    return;
  }
  let check: AppealCheck;
  try {
    check = await withDeadline(service.check(discordAppealGuild(interaction.client, guild, service.config.channelId), interaction.user.id), PRE_ACKNOWLEDGEMENT_DEADLINE_MS);
  } catch (error: unknown) {
    logger.warn("Unable to check a ban appeal before opening the form.", error);
    await interaction.reply({ content: UNAVAILABLE, flags: MessageFlags.Ephemeral });
    return;
  }
  if (check.kind !== "ok") {
    await interaction.reply({ content: refusal(check), flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.showModal(buildAppealModal(guildId));
}

/** `ban-appeal-modal:<guild id>`: checks again (the form may have sat open) and sends the appeal to staff. */
async function submitAppeal(interaction: ModalSubmitInteraction): Promise<void> {
  const guildId = parseAppealModal(interaction.customId);
  const service = interaction.client.banAppeals;
  const guild = guildId ? appealServer(interaction.client, guildId) : null;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!service || !guild) {
    await interaction.editReply({ content: UNAVAILABLE });
    return;
  }
  const answer = appealText(interaction.fields.getTextInputValue(ANSWER_FIELD), interaction.fields.getTextInputValue(CHANGE_FIELD));
  try {
    const result = await service.submit(discordAppealGuild(interaction.client, guild, service.config.channelId), interaction.user.id, answer);
    if (result.kind === "sent") {
      await interaction.editReply({ content: "Your appeal was sent to staff. You'll get a DM when they decide." });
      // The Appeal button has done its job; take it off the DM so it isn't pressed again.
      await interaction.message?.edit({ components: [] }).catch(() => undefined);
      return;
    }
    await interaction.editReply({ content: result.kind === "failed" ? UNAVAILABLE : refusal(result) });
  } catch (error: unknown) {
    logger.error("Unable to send a ban appeal.", error);
    await interaction.editReply({ content: UNAVAILABLE });
  }
}

/**
 * `ban-appeal-review:<accept|decline>:<id>`: staff decide. Ban Members is checked now, at the press, and the card
 * must be the bot's own message in the appeal channel; who can see the channel is not the security boundary.
 */
async function reviewAppeal(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const service = interaction.client.banAppeals;
  const parsed = parseReviewButton(interaction.customId);
  if (!service || !parsed || !interaction.guild || interaction.channelId !== service.config.channelId || interaction.message.author.id !== interaction.client.user?.id) {
    await interaction.editReply({ content: "This appeal button is no longer available here." });
    return;
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers)) {
    await interaction.editReply({ content: "You need the Ban Members permission to decide ban appeals." });
    return;
  }
  try {
    const result = await service.decide(discordAppealGuild(interaction.client, interaction.guild, service.config.channelId), parsed.appealId, parsed.decision, interaction.user.id);
    await interaction.editReply({
      content: {
        accepted: `Appeal #${parsed.appealId} accepted. The member is unbanned and has been told.`,
        declined: `Appeal #${parsed.appealId} declined. The member has been told.`,
        "already-decided": `Appeal #${parsed.appealId} was already decided.`,
        missing: `Appeal #${parsed.appealId} no longer exists.`,
        "unban-failed": `Discord refused to unban the member, so appeal #${parsed.appealId} is still open. Check that the bot has Ban Members and try again.`,
      }[result],
      allowedMentions: { parse: [] },
    });
  } catch (error: unknown) {
    logger.error(`Ban appeal #${parsed.appealId} ${parsed.decision} failed.`, error);
    await interaction.editReply({ content: "Something went wrong. Try again in a moment." });
  }
}

export { discordAppealGuild, openAppealForm, refusal, reviewAppeal, sendBanNotice, submitAppeal };
