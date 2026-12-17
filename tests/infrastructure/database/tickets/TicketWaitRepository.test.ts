import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { TicketWaitRepository } from "../../../../src/infrastructure/database/tickets/TicketWaitRepository.js";

describe("ticket wait storage (#77)", () => {
  it("creates its table after tickets, removed with the ticket", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await new TicketWaitRepository({ query } as unknown as Pool).initialize();
    const sql = String(query.mock.calls[0]![0]);
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_ticket_waits");
    expect(sql).toContain("REFERENCES tickets (id) ON DELETE CASCADE");
  });

  it("tracks a ticket once and stops the timer only the first time", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [], rowCount: 1 }).mockResolvedValueOnce({ rows: [], rowCount: 1 }).mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const storage = new TicketWaitRepository({ query } as unknown as Pool);
    await storage.track({ ticketId: 7, guildId: "g", channelId: "c", category: "technical-support", openedAt: new Date(5) });
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT (ticket_id) DO NOTHING");
    expect(query.mock.calls[0]![1]).toEqual([7, "g", "c", "technical-support", new Date(5)]);
    expect(await storage.markAnswered("c", new Date(6))).toBe(true);
    expect(query.mock.calls[1]![0]).toContain("answered_at IS NULL");
    expect(await storage.markAnswered("c", new Date(7))).toBe(false);
  });

  it("claims overdue open tickets in one statement and maps them oldest first", async () => {
    const rows = [
      { ticket_id: "9", guild_id: "g", channel_id: "c9", category: "general-other", label: "General & Other", opened_at: new Date(20) },
      { ticket_id: "7", guild_id: "g", channel_id: "c7", category: "player-report", label: "Report a Player", opened_at: new Date(10) },
    ];
    const query = vi.fn().mockResolvedValue({ rows });
    const overdue = await new TicketWaitRepository({ query } as unknown as Pool).claimOverdue(new Date(100), 10);
    const sql = String(query.mock.calls[0]![0]);
    expect(sql).toContain("SET flagged_at = NOW()");
    expect(sql).toContain("FOR UPDATE OF w2 SKIP LOCKED");
    expect(sql).toContain("t2.status = 'open'");
    expect(query.mock.calls[0]![1]).toEqual([new Date(100), 10]);
    expect(overdue.map((ticket) => ticket.ticketId)).toEqual([7, 9]);
    expect(overdue[0]).toMatchObject({ channelId: "c7", category: "player-report", label: "Report a Player" });
  });

  it("lists waiting channels with their opener", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ channel_id: "c", opener_id: "u", category: "general-other" }] });
    expect(await new TicketWaitRepository({ query } as unknown as Pool).waitingChannels()).toEqual([{ channelId: "c", openerId: "u", category: "general-other" }]);
  });
});
