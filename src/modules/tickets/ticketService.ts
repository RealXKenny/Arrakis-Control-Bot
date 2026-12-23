import {
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  PermissionFlagsBits,
  type Guild,
  type GuildMember,
  type Message,
  type ModalSubmitInteraction,
  type TextChannel,
} from "discord.js";

import type { TicketDuneAccount, TicketDuneLookupStatus, TicketIntake, TicketRecord } from "../../infrastructure/database/tickets/TicketRepository.js";
import { createLogger } from "../../client/logger.js";
import { createV2Response, type ResponseBanner } from "../../shared/discord/componentFactory.js";
import { createActorContext } from "../../shared/actors/createActorContext.js";
import { getConfiguredStaffRoleIds, hasStaffRole } from "../../support/access/staffAccess.js";
import { truncateDiscordText } from "../../shared/discord/discordLimits.js";
import { escapeDiscordText, publishTicketArchive } from "./ticketArchive.js";
import { PANEL_COLORS } from "../../shared/discord/panelStyle.js";
import { sendMemberDm } from "../../shared/discord/memberDm.js";
import { collectComponentText } from "./ticketComponentText.js";
import { deskMessages } from "./desk/deskMessage.js";
import { playerReportButtons } from "./reports/playerReports.js";
import { isPlayerReportCategory, ticketCategoryValueForLabel, ticketFieldLabels } from "./ticketCategories.js";
import { ticketCategoryRole, type TicketRoutingConfig } from "../../infrastructure/config/ticketRouting.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "tickets", title: "Support ticket", subtitle: "Private help from the staff team", detail: "Private • Tracked • Transcript saved" };

const logger = createLogger("TICKETS");
const MAX_TRANSCRIPT_MESSAGES = 10_000;
const MAX_TRANSCRIPT_BYTES = 7_000_000;

interface CreateTicketResult {
  created: boolean;
  ticket: TicketRecord;
  channel: TextChannel | null;
}

interface CloseTicketResult {
  ticket: TicketRecord;
  transcript: string;
  dmSent: boolean;
}

/** A player report to store with the ticket, removed with it if creation fails. */
interface TicketReportTarget {
  reportedName: string;
  reportedUserId: string | null;
}

async function createTicket(interaction: ModalSubmitInteraction, intake: TicketIntake, report?: TicketReportTarget): Promise<CreateTicketResult> {
  const repository = interaction.client.tickets;
  const guild = interaction.guild;

  if (!repository || !guild) {
    throw new Error("Ticket storage or guild context is unavailable.");
  }

  const duneLookup = await loadDuneAccount(interaction);
  const reservation = await repository.reserve(guild.id, interaction.user.id, intake, duneLookup.status, duneLookup.account);

  if (!reservation) {
    const existing = await repository.findActiveForMember(guild.id, interaction.user.id);

    if (!existing) {
      throw new Error("An active ticket exists but could not be loaded.");
    }

    const existingChannel = existing.channelId ? await guild.channels.fetch(existing.channelId).catch(() => null) : null;

    return {
      created: false,
      ticket: existing,
      channel: existingChannel?.isTextBased() && existingChannel.type === ChannelType.GuildText ? existingChannel : null,
    };
  }

  let channel: TextChannel | null = null;

  try {
    if (report) {
      const reports = interaction.client.playerReports;
      if (!reports) throw new Error("Player report storage is unavailable.");
      await reports.create({ ticketId: reservation.id, guildId: guild.id, reporterId: interaction.user.id, reportedName: report.reportedName, reportedUserId: report.reportedUserId });
    }

    channel = await guild.channels.create({
      name: buildTicketChannelName(reservation.id, interaction.user.username, reservation.category),
      type: ChannelType.GuildText,
      parent: interaction.client.discordTicketCategoryId,
      topic: `Ticket #${reservation.id} opened by ${interaction.user.tag} (${interaction.user.id})`,
      permissionOverwrites: buildPermissionOverwrites(guild, interaction.user.id, interaction.client.user.id, ticketStaffRole(interaction.client.ticketRouting, intake.category)),
    });

    const ticketMessage = await channel.send({
      ...createV2Response([buildTicketCard(reservation)], [], RESPONSE_BANNER),
      allowedMentions: { users: [interaction.user.id] },
    });

    const activeTicket = await repository.activate(reservation.id, channel.id, ticketMessage.id);

    return { created: true, ticket: activeTicket, channel };
  } catch (error) {
    if (channel) {
      // Dev note: If storage loses the ticket, Discord does not keep the receipt.
      await channel.delete("Rolling back a failed ticket creation").catch(() => undefined);
    }

    await repository.remove(reservation.id).catch(() => undefined);
    throw error;
  }
}

/** Opens a closed ticket again in a new channel (its old one was deleted). The saved transcript is kept. */
async function reopenTicket(guild: Guild, ticket: TicketRecord, member: GuildMember): Promise<TicketRecord> {
  const client = guild.client;
  const repository = client.tickets;
  if (!repository) throw new Error("Ticket storage is not configured.");
  if (ticket.status !== "closed") throw new TicketReopenError("This ticket is not closed.");
  if (await repository.findActiveForMember(guild.id, ticket.openerId)) throw new TicketReopenError("This member already has an open ticket.");
  const opener = await guild.members.fetch(ticket.openerId).catch(() => null);
  if (!opener) throw new TicketReopenError("The member who opened this ticket has left the server.");

  const channel = await guild.channels.create({
    name: buildTicketChannelName(ticket.id, opener.user.username, ticket.category),
    type: ChannelType.GuildText,
    parent: client.discordTicketCategoryId,
    topic: `Ticket #${ticket.id} opened by ${opener.user.tag} (${opener.id})`,
    permissionOverwrites: buildPermissionOverwrites(guild, opener.id, client.user.id, ticketStaffRole(client.ticketRouting, ticket.category)),
  });
  try {
    const card = await channel.send({ ...createV2Response([buildTicketCard({ ...ticket, status: "open" })], [], RESPONSE_BANNER), allowedMentions: { users: [] } });
    const reopened = await repository.reopenInChannel(ticket.id, channel.id, card.id);
    await channel.send({ content: `<@${opener.id}> Ticket #${ticket.id} was reopened by ${escapeDiscordText(member.displayName)}.`, allowedMentions: { parse: [], users: [opener.id] } });
    return reopened;
  } catch (error) {
    await channel.delete("Rolling back a failed ticket reopen").catch(() => undefined);
    throw error;
  }
}

class TicketReopenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TicketPermissionError";
  }
}

async function closeTicket(channel: TextChannel, member: GuildMember): Promise<CloseTicketResult | null> {
  const repository = channel.client.tickets;

  if (!repository) {
    throw new Error("Ticket storage is not configured.");
  }

  const ticket = await repository.findByChannel(channel.id);

  if (!ticket || ticket.status !== "open") {
    return null;
  }

  const memberIsStaff = hasStaffRole(member);

  if (ticket.openerId !== member.id && !memberIsStaff) {
    throw new TicketPermissionError();
  }

  if (memberIsStaff && ticket.claimedBy && ticket.claimedBy !== member.id) {
    throw new TicketClaimedByAnotherStaffError(ticket.claimedBy);
  }

  const fetched = await fetchTicketMessages(channel);
  const draftTranscript = buildTicketTranscript(ticket, member, fetched.messages, fetched.truncated) + (ticket.transcript ? `\n\n${ticket.transcript}` : "");
  const closed = await repository.closeByChannel(channel.id, member.id, draftTranscript, fetched.messages.length, memberIsStaff ? member.id : null);

  if (!closed) {
    const latest = await repository.findByChannel(channel.id);
    if (memberIsStaff && latest?.status === "open" && latest.claimedBy && latest.claimedBy !== member.id) {
      throw new TicketClaimedByAnotherStaffError(latest.claimedBy);
    }
    return null;
  }

  channel.client.ticketAssistant?.onTicketClosed(channel.id);
  channel.client.ticketWaits?.onClosed(channel.id);
  // A reopened ticket keeps what was said before it was reopened.
  const earlier = ticket.transcript ? `\n\nEARLIER CONVERSATION (before the ticket was reopened)\n${ticket.transcript}` : "";
  const transcript = truncateUtf8(buildTicketTranscript(closed, member, fetched.messages, fetched.truncated) + earlier, MAX_TRANSCRIPT_BYTES);
  let finalized = await repository.updateTranscript(closed.id, transcript, fetched.messages.length);
  // The transcript goes to the dashboard (#78); the archive post links there, or attaches the file when it couldn't.
  const stored = await channel.client.ticketTranscripts?.upload(finalized, transcript, ticket.transcript ? undefined : deskMessages(fetched.messages));
  if (stored) finalized = await repository.setTranscriptUrl(finalized.id, stored.url).catch(() => ({ ...finalized, transcriptUrl: stored.url }));

  try {
    await channel.permissionOverwrites.edit(ticket.openerId, {
      SendMessages: false,
      AddReactions: false,
      AttachFiles: false,
    });
  } catch (error) {
    await repository.reopen(ticket.id).catch(() => undefined);
    throw error;
  }

  const closedName = `closed-${ticket.id}-${slugify(channel.name.replace(/^ticket-\d+-/, ""))}`.slice(0, 100);
  await channel.setName(closedName, `Ticket closed by ${member.user.tag}`).catch(() => undefined);

  const archived = await publishTicketArchive(channel, finalized);
  const dmSent = await sendClosureDm(channel, archived, transcript, member);

  return { ticket: archived, transcript, dmSent };
}

async function sendClosureDm(ticketChannel: TextChannel, ticket: TicketRecord, transcript: string, closedBy: GuildMember): Promise<boolean> {
  try {
    const recipient = await ticketChannel.client.users.fetch(ticket.openerId);
    const closedAt = ticket.closedAt?.toISOString() ?? new Date().toISOString();
    const labels = ticketFieldLabels(ticket.category);
    const summary = new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(`## Ticket #${ticket.id} has been closed`))
      .addTextDisplayComponents((text) =>
        text.setContent(
          truncateDiscordText(`Your **${escapeDiscordText(ticket.category)}** ticket in **${escapeDiscordText(ticketChannel.guild.name)}** was opened on ${ticket.createdAt.toISOString()} and closed by **${escapeDiscordText(closedBy.user.tag)}** on ${closedAt}. ${ticket.claimedBy ? `It was handled by <@${ticket.claimedBy}>. ` : ""}A complete transcript is attached for your records.`, 450),
        ),
      )
      .addTextDisplayComponents((text) =>
        text.setContent(
          truncateDiscordText([
            "### Your request",
            `**Subject:** ${escapeDiscordText(ticket.subject)}`,
            `**${labels.description}:**\n${escapeDiscordText(ticket.description)}`,
            `**${labels.stepsTried}:**\n${escapeDiscordText(ticket.stepsTried || "None provided")}`,
            `**${labels.impact}:**\n${escapeDiscordText(ticket.impact)}`,
          ].join("\n\n"), 2_200),
        ),
      )
      .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(formatDuneAccount(ticket), 450)))
      .addTextDisplayComponents((text) => text.setContent("### How did we do?\nPlease leave a quick review. Your rating and comments help the staff team improve future support."))
      .addActionRowComponents((row) => row.setComponents(new ButtonBuilder().setCustomId(`ticket-review:${ticket.id}`).setLabel("Leave a Review").setEmoji("⭐").setStyle(ButtonStyle.Primary)));

    await sendMemberDm(ticketChannel.client, recipient, {
      ...createV2Response([summary], [new AttachmentBuilder(Buffer.from(transcript, "utf8"), { name: `ticket-${ticket.id}-transcript.txt` })], RESPONSE_BANNER),
      allowedMentions: { users: [] },
    });

    return true;
  } catch (error) {
    logger.warn(`Ticket #${ticket.id} was closed, but the creator could not be sent a DM: ${error instanceof Error ? error.message : String(error)}`);
    // Closed DMs (#116): a quiet mention in the notice channel. The transcript itself stays in the ticket archive.
    await ticketChannel.client.dmFallback?.afterDmFailure(ticket.openerId, "ticket", error);
    return false;
  }
}

async function fetchTicketMessages(channel: TextChannel): Promise<{ messages: Message[]; truncated: boolean }> {
  const messages: Message[] = [];
  let before: string | undefined;
  let truncated = false;

  while (messages.length < MAX_TRANSCRIPT_MESSAGES) {
    const remaining = MAX_TRANSCRIPT_MESSAGES - messages.length;
    const batch = await channel.messages.fetch({ limit: Math.min(remaining, 100), before });

    if (batch.size === 0) break;

    messages.push(...batch.values());
    before = batch.last()?.id;

    if (batch.size < 100) break;
    if (messages.length >= MAX_TRANSCRIPT_MESSAGES) truncated = true;
  }

  messages.sort((left, right) => left.createdTimestamp - right.createdTimestamp);
  return { messages, truncated };
}

function buildTicketTranscript(ticket: TicketRecord, closedBy: GuildMember, messages: Message[], messageLimitReached = false): string {
  const duneAccount = ticket.duneAccount;
  const labels = ticketFieldLabels(ticket.category);
  const header = [
    `SUPPORT TICKET #${ticket.id}`,
    `Guild ID: ${ticket.guildId}`,
    `Channel ID: ${ticket.channelId ?? "Unavailable"}`,
    `Opened by: ${ticket.openerId}`,
    `Opened at: ${ticket.createdAt.toISOString()}`,
    `Closed by: ${closedBy.user.tag} (${closedBy.id})`,
    `Handled by: ${ticket.claimedBy ?? (hasStaffRole(closedBy) ? closedBy.id : "No staff handler claimed")}`,
    `Claimed at: ${ticket.claimedAt?.toISOString() ?? "Not claimed"}`,
    `Closed at: ${ticket.closedAt?.toISOString() ?? new Date().toISOString()}`,
    "",
    "REQUEST DETAILS",
    `Subject: ${ticket.subject}`,
    `Type: ${ticket.category}`,
    `${labels.description}: ${ticket.description}`,
    `${labels.stepsTried}: ${ticket.stepsTried || "None provided"}`,
    `${labels.impact}: ${ticket.impact}`,
    "",
    "LINKED DUNE ACCOUNT",
    `Lookup status: ${ticket.duneLookupStatus}`,
    `Character: ${duneAccount?.characterName ?? "Unavailable"}`,
    `Online status: ${duneAccount?.onlineStatus ?? "Unavailable"}`,
    `Pawn ID: ${duneAccount?.pawnId ?? "Unavailable"}`,
    `Controller ID: ${duneAccount?.controllerId ?? "Unavailable"}`,
    "",
    `CONVERSATION (${messages.length} messages${messageLimitReached ? ", limit reached" : ""})`,
    "=".repeat(72),
  ];

  const conversation = messages.map(formatTranscriptMessage);
  const fullTranscript = [...header, ...conversation, messageLimitReached ? "\n[Transcript stopped at the 10,000-message safety limit.]" : ""].join("\n");

  return truncateUtf8(fullTranscript, MAX_TRANSCRIPT_BYTES);
}

function formatTranscriptMessage(message: Message): string {
  const sections = [`\n[${message.createdAt.toISOString()}] ${message.author.tag} (${message.author.id})`];

  if (message.content) sections.push(message.content);

  for (const embed of message.embeds) {
    const embedText = [embed.title, embed.description, ...embed.fields.map((field) => `${field.name}: ${field.value}`)].filter(Boolean).join("\n");
    if (embedText) sections.push(`[Embed]\n${embedText}`);
  }

  const componentText = collectComponentText(message.components.map((component) => component.toJSON()));
  if (componentText.length > 0) sections.push(`[Panel]\n${componentText.join("\n")}`);

  for (const attachment of message.attachments.values()) {
    sections.push(`[Attachment] ${attachment.name ?? "file"}: ${attachment.url}`);
  }

  if (sections.length === 1) sections.push("[No text content]");

  return sections.join("\n");
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, "utf8") <= maxBytes) return value;

  const suffix = "\n\n[Transcript truncated at the configured size safety limit.]";
  const suffixBytes = Buffer.byteLength(suffix, "utf8");
  let end = Math.min(value.length, maxBytes - suffixBytes);

  while (end > 0 && Buffer.byteLength(value.slice(0, end), "utf8") + suffixBytes > maxBytes) {
    end -= Math.max(1, Math.ceil(end * 0.01));
  }

  return value.slice(0, end) + suffix;
}

/**
 * The staff role for a stored ticket's category (#77): `TICKET_<CATEGORY>_ROLE_ID`, else `TICKET_STAFF_ROLE_ID`.
 * Tickets store the category label, so the label is mapped back to its value first.
 */
function ticketStaffRole(routing: TicketRoutingConfig | undefined, categoryLabel: string): string | undefined {
  return ticketCategoryRole(routing, ticketCategoryValueForLabel(categoryLabel));
}

/**
 * Pings the ticket category's staff role once in a new ticket (#77). Only that role can be mentioned; with no role
 * configured, or a role that no longer exists, nothing is sent, as before categories had roles.
 */
async function announceTicketToStaff(channel: TextChannel, ticket: TicketRecord, roleId: string | undefined): Promise<boolean> {
  if (!roleId || !channel.guild.roles.cache.has(roleId)) return false;
  await channel.send({ content: `<@&${roleId}> New ticket #${ticket.id} (${ticket.category}) is waiting for staff.`, allowedMentions: { parse: [], roles: [roleId] } });
  return true;
}

function buildPermissionOverwrites(guild: Guild, openerId: string, botId: string, categoryRoleId?: string) {
  const memberPermissions = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];
  const staffPermissions = [...memberPermissions, PermissionFlagsBits.ManageMessages];
  // The category's own staff role (#77) sees its tickets like the staff tiers do; a deleted role is skipped.
  const staffRoleIds = [...new Set([...getConfiguredStaffRoleIds(), ...(categoryRoleId ? [categoryRoleId] : [])])].filter((roleId) => guild.roles.cache.has(roleId));

  return [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: openerId, allow: memberPermissions },
    { id: botId, allow: [...staffPermissions, PermissionFlagsBits.ManageChannels] },
    ...staffRoleIds.map((id) => ({ id, allow: staffPermissions })),
  ];
}

function buildTicketCard(ticket: TicketRecord): ContainerBuilder {
  const labels = ticketFieldLabels(ticket.category);
  const report = isPlayerReportCategory(ticket.category);
  const card = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(`## Ticket #${ticket.id}: ${escapeDiscordText(ticket.subject)}`, 250)))
    .addTextDisplayComponents((text) => text.setContent(`<@${ticket.openerId}>${report ? " reported a player. Staff will review it privately here; you can add clips or screenshots below." : " opened this ticket. Staff will respond here as soon as possible."}`))
    .addTextDisplayComponents((text) =>
      text.setContent(
        truncateDiscordText(
        [
          report ? "### Report details" : "### Request details",
          `**Type:** ${escapeDiscordText(ticket.category)}`,
          `**${labels.description}:**\n${escapeDiscordText(ticket.description)}`,
          `**${labels.stepsTried}:**\n${escapeDiscordText(ticket.stepsTried || "None provided")}`,
          `**${labels.impact}:**\n${escapeDiscordText(ticket.impact)}`,
        ].join("\n\n"), 2_400),
      ),
    )
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(formatDuneAccount(ticket), 450)))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(formatStaffAssignment(ticket), 450)));

  card.addActionRowComponents((row) =>
    row.setComponents(
      ticket.claimedBy
        ? new ButtonBuilder().setCustomId(`ticket-unclaim:${ticket.id}`).setLabel("Release Ticket").setStyle(ButtonStyle.Secondary)
        : new ButtonBuilder().setCustomId(`ticket-claim:${ticket.id}`).setLabel("Claim Ticket").setEmoji("✋").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("ticket-close").setLabel("Close Ticket").setStyle(ButtonStyle.Danger),
    ),
  );
  // Staff-only tools for a player report; the handlers check staff roles when pressed.
  if (report) card.addActionRowComponents((row) => row.setComponents(...playerReportButtons(ticket.id)));
  return card;
}

function formatStaffAssignment(ticket: TicketRecord): string {
  if (ticket.claimedBy) return `### Staff assignment\nClaimed by <@${ticket.claimedBy}>${ticket.claimedAt ? ` on ${ticket.claimedAt.toISOString()}` : ""}.`;
  if (ticket.assistantState === "handed_off") return `### Staff assignment\n**Waiting for staff.** The ticket helper handed this ticket over${ticket.handoffReason ? `: ${escapeDiscordText(ticket.handoffReason)}` : "."} A staff member can take ownership below.`;
  if (ticket.assistantState === "active") return "### Staff assignment\nUnclaimed — the ticket helper is answering first. A staff member can claim it below or reply here to take over.";
  return "### Staff assignment\nUnclaimed — a staff member can take ownership below.";
}

async function loadDuneAccount(interaction: ModalSubmitInteraction): Promise<{ status: TicketDuneLookupStatus; account: TicketDuneAccount | null }> {
  const adapter = interaction.client.discordAdapter;

  if (!adapter) {
    return { status: "unavailable", account: null };
  }

  try {
    const player = await adapter.getCurrentPlayer(createActorContext(interaction, "ticket-create"));

    if (player?.linked !== true) {
      return { status: "unlinked", account: null };
    }

    return {
      status: "linked",
      account: {
        characterName: player.characterName ?? null,
        pawnId: toNullableString(player.pawnId),
        controllerId: toNullableString(player.controllerId),
        onlineStatus: player.onlineStatus ?? (player.online === true ? "Online" : player.online === false ? "Offline" : null),
      },
    };
  } catch (error) {
    logger.warn(`Unable to enrich ticket with linked Dune account data: ${error instanceof Error ? error.message : String(error)}`);
    return { status: "unavailable", account: null };
  }
}

function formatDuneAccount(ticket: TicketRecord): string {
  if (ticket.duneLookupStatus === "unavailable") {
    return "### Linked Dune account\nAccount lookup was unavailable when this ticket was opened.";
  }

  if (!ticket.duneAccount) {
    return "### Linked Dune account\nNo linked Dune character was found.";
  }

  return [
    "### Linked Dune account",
    `**Character:** ${escapeDiscordText(ticket.duneAccount.characterName ?? "Unknown")}`,
    `**Status:** ${escapeDiscordText(ticket.duneAccount.onlineStatus ?? "Unknown")}`,
    `**Pawn ID:** ${escapeDiscordText(ticket.duneAccount.pawnId ?? "Unavailable")}`,
    `**Controller ID:** ${escapeDiscordText(ticket.duneAccount.controllerId ?? "Unavailable")}`,
  ].join("\n");
}

function toNullableString(value: string | number | null | undefined): string | null {
  return value === null || value === undefined ? null : String(value);
}

function buildTicketChannelName(ticketId: number, username: string, category?: string): string {
  const categorySegment = category ? `${slugify(category)}-` : "";
  return `ticket-${ticketId}-${categorySegment}${slugify(username)}`.slice(0, 100);
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "member";
}

class TicketPermissionError extends Error {
  constructor() {
    super("Only the ticket creator or a configured staff member can close this ticket.");
    this.name = "TicketPermissionError";
  }
}

class TicketClaimedByAnotherStaffError extends Error {
  constructor(staffId: string) {
    super(`This ticket is currently claimed by <@${staffId}>. They must release it before another staff member can close it.`);
    this.name = "TicketClaimedByAnotherStaffError";
  }
}

export type { TicketReportTarget };
export { TicketClaimedByAnotherStaffError, TicketPermissionError, announceTicketToStaff, buildPermissionOverwrites, ticketStaffRole, buildTicketCard, buildTicketChannelName, buildTicketTranscript, closeTicket, createTicket, formatDuneAccount, reopenTicket };
