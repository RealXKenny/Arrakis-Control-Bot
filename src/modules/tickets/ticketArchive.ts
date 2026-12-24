import { AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, FileBuilder, SeparatorSpacingSize, type Client, type TextChannel } from "discord.js";

import type { TicketRecord } from "../../infrastructure/database/tickets/TicketRepository.js";
import { createLogger } from "../../client/logger.js";
import { truncateDiscordText } from "../../shared/discord/discordLimits.js";
import { createV2Response, type ResponseBanner } from "../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../shared/discord/panelStyle.js";
import { isPlayerReportCategory, ticketFieldLabels } from "./ticketCategories.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "ticket-archive", title: "Ticket archive", subtitle: "Closed ticket record", detail: "Transcript saved" };

const logger = createLogger("TICKET ARCHIVE");

function buildTicketArchiveContainer(ticket: TicketRecord): ContainerBuilder {
  const report = isPlayerReportCategory(ticket.category);
  const labels = ticketFieldLabels(ticket.category);
  const handler = ticket.claimedBy ? `<@${ticket.claimedBy}>` : "No staff handler claimed";
  const closer = ticket.closedBy ? `<@${ticket.closedBy}>` : "Unknown";
  const review = ticket.reviewRating === null || ticket.reviewResolved === null
    ? "**Review:** Awaiting member feedback"
    : [
        `**Rating:** ${"⭐".repeat(ticket.reviewRating)} (${ticket.reviewRating}/5)`,
        `**Resolved:** ${ticket.reviewResolved ? "Yes" : "No"}`,
        `**Comments:** ${truncateDiscordText(escapeDiscordText(ticket.reviewComment || "No comments provided"), 700)}`,
        `**Reviewed:** ${ticket.reviewedAt?.toISOString() ?? "Unknown"}`,
      ].join("\n");

  const container = new ContainerBuilder()
    .setAccentColor(ticket.reviewRating === null ? PANEL_COLORS.accent : ticket.reviewRating >= 4 ? PANEL_COLORS.success : ticket.reviewRating >= 3 ? PANEL_COLORS.accent : PANEL_COLORS.danger)
    .addTextDisplayComponents((text) => text.setContent(`## Ticket #${ticket.id} archive`))
    .addTextDisplayComponents((text) =>
      text.setContent(truncateDiscordText(
        [
          `**Status:** Closed`,
          `**Opened by:** <@${ticket.openerId}>`,
          `**Handled by:** ${handler}`,
          `**Closed by:** ${closer}`,
          `**Opened:** ${ticket.createdAt.toISOString()}`,
          `**Claimed:** ${ticket.claimedAt?.toISOString() ?? "Not claimed"}`,
          `**Closed:** ${ticket.closedAt?.toISOString() ?? "Unknown"}`,
        ].join("\n"), 500)),
    )
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) =>
      text.setContent(truncateDiscordText(
        [
          "### Request",
          `**Category:** ${escapeDiscordText(ticket.category)}`,
          `**Subject:** ${escapeDiscordText(ticket.subject)}`,
          `**${report ? labels.description : "Description"}:** ${escapeDiscordText(ticket.description)}`,
          `**${report ? labels.stepsTried : "Steps tried"}:** ${escapeDiscordText(ticket.stepsTried || "None provided")}`,
          `**${report ? labels.impact : "Impact"}:** ${escapeDiscordText(ticket.impact)}`,
        ].join("\n"), 1_800)),
    )
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(formatDuneSummary(ticket), 500)))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(`### Member review\n${review}`, 850)));

  // A transcript on the dashboard (#78) is linked: only the opener and staff can open it there, and it follows the
  // dashboard's retention. Otherwise the text file is attached, as before.
  if (ticket.transcriptUrl) {
    return container
      .addTextDisplayComponents((text) => text.setContent("-# The transcript is on the dashboard, where only the member who opened the ticket and staff can read it."))
      .addActionRowComponents((row) => row.setComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("View transcript").setURL(ticket.transcriptUrl!)))
      .addFileComponents(new FileBuilder().setURL(`attachment://ticket-${ticket.id}.json`));
  }
  return container.addFileComponents(new FileBuilder().setURL(`attachment://ticket-${ticket.id}-transcript.txt`), new FileBuilder().setURL(`attachment://ticket-${ticket.id}.json`));
}

function buildTicketJson(ticket: TicketRecord): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      ticket: {
        id: ticket.id,
        guildId: ticket.guildId,
        channelId: ticket.channelId,
        ticketMessageId: ticket.ticketMessageId,
        status: ticket.status,
        openerId: ticket.openerId,
        category: ticket.category,
        subject: ticket.subject,
        description: ticket.description,
        stepsTried: ticket.stepsTried,
        impact: ticket.impact,
        duneLookupStatus: ticket.duneLookupStatus,
        duneAccount: ticket.duneAccount,
        createdAt: ticket.createdAt.toISOString(),
        claimedBy: ticket.claimedBy,
        claimedAt: ticket.claimedAt?.toISOString() ?? null,
        closedBy: ticket.closedBy,
        closedAt: ticket.closedAt?.toISOString() ?? null,
        transcriptCreatedAt: ticket.transcriptCreatedAt?.toISOString() ?? null,
        transcriptMessageCount: ticket.transcriptMessageCount,
        transcript: {
          filename: ticket.transcriptUrl ? null : `ticket-${ticket.id}-transcript.txt`,
          url: ticket.transcriptUrl,
          messageCount: ticket.transcriptMessageCount,
          createdAt: ticket.transcriptCreatedAt?.toISOString() ?? null,
          storedInPostgreSQL: true,
        },
        review: ticket.reviewedAt
          ? {
              rating: ticket.reviewRating,
              resolved: ticket.reviewResolved,
              comment: ticket.reviewComment,
              reviewedAt: ticket.reviewedAt.toISOString(),
            }
          : null,
      },
    },
    null,
    2,
  );
}

async function publishTicketArchive(ticketChannel: TextChannel, ticket: TicketRecord): Promise<TicketRecord> {
  const repository = ticketChannel.client.tickets;
  const archiveChannelId = ticketChannel.client.discordTicketTranscriptChannelId;

  if (!repository || !archiveChannelId) return ticket;
  if (archiveChannelId === ticketChannel.id) {
    logger.warn("TICKET_TRANSCRIPT_CHANNEL_ID cannot point to the ticket channel being deleted.");
    return ticket;
  }

  try {
    const channel = await ticketChannel.client.channels.fetch(archiveChannelId);
    if (!channel?.isSendable()) throw new Error(`Transcript channel ${archiveChannelId} is not sendable.`);

    const message = await channel.send({
      ...createV2Response([buildTicketArchiveContainer(ticket)], createArchiveFiles(ticket), RESPONSE_BANNER),
      allowedMentions: { parse: [] },
    });

    return await repository.setArchiveMessage(ticket.id, archiveChannelId, message.id);
  } catch (error) {
    logger.warn(`Ticket #${ticket.id} was saved to PostgreSQL, but its Discord archive could not be posted: ${error instanceof Error ? error.message : String(error)}`);
    return ticket;
  }
}

async function updateTicketArchive(client: Client, ticket: TicketRecord): Promise<void> {
  if (!ticket.archiveChannelId || !ticket.archiveMessageId) {
    logger.warn(`Ticket #${ticket.id} review was saved, but no Discord archive message is recorded.`);
    return;
  }

  try {
    const channel = await client.channels.fetch(ticket.archiveChannelId);
    if (!channel?.isTextBased()) throw new Error(`Archive channel ${ticket.archiveChannelId} is not text based.`);

    const message = await channel.messages.fetch(ticket.archiveMessageId);
    const retainedAttachments = [...message.attachments.values()]
      .filter((attachment) => attachment.name === `ticket-${ticket.id}-transcript.txt`)
      .map((attachment) => ({ id: attachment.id }));

    await message.edit({
      ...createV2Response([buildTicketArchiveContainer(ticket)], [createJsonFile(ticket)], RESPONSE_BANNER),
      attachments: retainedAttachments,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logger.warn(`Ticket #${ticket.id} review was saved, but its Discord archive could not be updated: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function createArchiveFiles(ticket: TicketRecord): AttachmentBuilder[] {
  if (ticket.transcriptUrl) return [createJsonFile(ticket)];
  return [
    new AttachmentBuilder(Buffer.from(ticket.transcript ?? "Transcript unavailable", "utf8"), { name: `ticket-${ticket.id}-transcript.txt` }),
    createJsonFile(ticket),
  ];
}

function createJsonFile(ticket: TicketRecord): AttachmentBuilder {
  return new AttachmentBuilder(Buffer.from(buildTicketJson(ticket), "utf8"), {
    name: `ticket-${ticket.id}.json`,
    description: `Structured record for support ticket #${ticket.id}`,
  });
}

function formatDuneSummary(ticket: TicketRecord): string {
  if (!ticket.duneAccount) return `### Linked Dune account\n${ticket.duneLookupStatus === "unlinked" ? "No linked character" : "Lookup unavailable"}`;

  return [
    "### Linked Dune account",
    `**Character:** ${escapeDiscordText(ticket.duneAccount.characterName ?? "Unknown")}`,
    `**Status:** ${escapeDiscordText(ticket.duneAccount.onlineStatus ?? "Unknown")}`,
    `**Pawn ID:** ${escapeDiscordText(ticket.duneAccount.pawnId ?? "Unavailable")}`,
    `**Controller ID:** ${escapeDiscordText(ticket.duneAccount.controllerId ?? "Unavailable")}`,
  ].join("\n");
}

function escapeDiscordText(value: string): string {
  return value.replace(/([\\*_~`>|])/g, "\\$1").replace(/@/g, "@\u200b");
}

export { buildTicketArchiveContainer, buildTicketJson, escapeDiscordText, publishTicketArchive, updateTicketArchive };
