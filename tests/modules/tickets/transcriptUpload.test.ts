import { ContainerBuilder } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import type { TicketRecord } from "../../../src/infrastructure/database/tickets/TicketRepository.js";
import { TicketTranscriptsUnsupportedError } from "../../../src/infrastructure/http/dashboard/DashboardTicketTranscriptsClient.js";
import { buildTicketArchiveContainer, buildTicketJson } from "../../../src/modules/tickets/ticketArchive.js";
import { TicketTranscriptUploader } from "../../../src/modules/tickets/transcriptUpload.js";

const URL_7 = "https://dashboard.example.com/tickets/7/transcript";

function ticket(overrides: Partial<TicketRecord> = {}): TicketRecord {
  return {
    id: 7, guildId: "1", channelId: "c", ticketMessageId: null, openerId: "300000000000000003", subject: "Can't link", category: "Account & Linking",
    description: "The link panel rejects my code.", stepsTried: "", impact: "Can't verify.", duneLookupStatus: "unlinked", duneAccount: null,
    status: "closed", createdAt: new Date(0), closedAt: new Date(60_000), closedBy: "400000000000000004", claimedBy: null, claimedAt: null, transcript: "Ticket #7\n", transcriptCreatedAt: new Date(60_000),
    transcriptMessageCount: 2, reviewRating: null, reviewResolved: null, reviewComment: null, reviewedAt: null, archiveChannelId: null, archiveMessageId: null,
    assistantState: "off", assistantReplies: 0, handedOffAt: null, handoffReason: null, transcriptUrl: null, ...overrides,
  };
}

function json(container: ContainerBuilder): string {
  return JSON.stringify(container.toJSON());
}

describe("ticket transcripts on the dashboard (#78)", () => {
  it("answers the dashboard's link", async () => {
    const send = vi.fn().mockResolvedValue({ url: URL_7, expiresAt: "2027-01-01T00:00:00.000Z" });
    const log = { warn: vi.fn() };
    expect(await new TicketTranscriptUploader({ send }, log).upload(ticket(), "Ticket #7\n")).toEqual({ url: URL_7, expiresAt: "2027-01-01T00:00:00.000Z" });
    expect(send.mock.calls[0]![0]).toMatchObject({ ticketId: 7, transcript: "Ticket #7\n", messageCount: 2 });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("falls back to the attachment on any failure, and stops asking an older dashboard", async () => {
    const log = { warn: vi.fn() };
    const failing = new TicketTranscriptUploader({ send: vi.fn().mockRejectedValue(new Error("HTTP 503")) }, log);
    expect(await failing.upload(ticket(), "x")).toBeNull();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("attached instead"));

    const send = vi.fn().mockRejectedValue(new TicketTranscriptsUnsupportedError());
    const old = new TicketTranscriptUploader({ send }, log);
    expect(await old.upload(ticket(), "x")).toBeNull();
    expect(await old.upload(ticket(), "x")).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps an oversized transcript as a file without sending it", async () => {
    const send = vi.fn();
    expect(await new TicketTranscriptUploader({ send }, { warn: vi.fn() }).upload(ticket(), "x".repeat(7_000_001))).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("links the archive post to the dashboard instead of attaching the text", () => {
    const linked = json(buildTicketArchiveContainer(ticket({ transcriptUrl: URL_7 })));
    expect(linked).toContain(URL_7);
    expect(linked).toContain("View transcript");
    expect(linked).not.toContain("ticket-7-transcript.txt");
    expect(linked).toContain("attachment://ticket-7.json");
    expect(JSON.parse(buildTicketJson(ticket({ transcriptUrl: URL_7 }))).ticket.transcript).toMatchObject({ url: URL_7, filename: null });

    const attached = json(buildTicketArchiveContainer(ticket()));
    expect(attached).toContain("attachment://ticket-7-transcript.txt");
    expect(attached).not.toContain("View transcript");
  });
});
