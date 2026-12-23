import type { TicketRecord } from "../../infrastructure/database/tickets/TicketRepository.js";
import { MAX_DASHBOARD_TRANSCRIPT_BYTES, TicketTranscriptsUnsupportedError, type StoredTicketTranscript, type TicketTranscriptPayload } from "../../infrastructure/http/dashboard/DashboardTicketTranscriptsClient.js";

import type { DeskMessage } from "./desk/deskMessage.js";

/** The part of the dashboard client the close flow needs; a fake in tests. */
interface TicketTranscriptSender {
  send(payload: TicketTranscriptPayload): Promise<StoredTicketTranscript>;
}

interface TranscriptUploadLog {
  warn(message: string): void;
}

/**
 * Puts closed tickets' transcripts on the dashboard (#78). Every failure is logged and answers null, so the archive
 * post falls back to the attached text file and closing a ticket never fails because of the dashboard. After a 404
 * (a dashboard older than 2.1.1) it stops asking until the bot restarts.
 */
class TicketTranscriptUploader {
  private unsupported = false;

  public constructor(private readonly sender: TicketTranscriptSender, private readonly log: TranscriptUploadLog) {}

  public async upload(ticket: TicketRecord, transcript: string, messages?: DeskMessage[]): Promise<StoredTicketTranscript | null> {
    if (this.unsupported) return null;
    if (Buffer.byteLength(transcript, "utf8") > MAX_DASHBOARD_TRANSCRIPT_BYTES) {
      this.log.warn(`Ticket #${ticket.id}: the transcript is too large for the dashboard, so it is attached instead.`);
      return null;
    }
    try {
      return await this.sender.send({ ...transcriptPayload(ticket, transcript), ...(messages ? { messages } : {}) });
    } catch (error) {
      if (error instanceof TicketTranscriptsUnsupportedError) {
        this.unsupported = true;
        this.log.warn(`${error.message}; ticket transcripts are attached to the archive post until the bot restarts.`);
        return null;
      }
      this.log.warn(`Ticket #${ticket.id}: the dashboard did not take the transcript, so it is attached instead: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}

/** What the dashboard stores: the ticket's headline facts and the transcript text, never the form answers. */
function transcriptPayload(ticket: TicketRecord, transcript: string): TicketTranscriptPayload {
  return {
    ticketId: ticket.id,
    openerId: ticket.openerId,
    category: ticket.category.slice(0, 100),
    subject: ticket.subject.slice(0, 200),
    openedAt: ticket.createdAt.toISOString(),
    closedAt: (ticket.closedAt ?? new Date()).toISOString(),
    closedBy: ticket.closedBy,
    claimedBy: ticket.claimedBy,
    messageCount: ticket.transcriptMessageCount,
    transcript,
  };
}

export { TicketTranscriptUploader, transcriptPayload, type TicketTranscriptSender };
