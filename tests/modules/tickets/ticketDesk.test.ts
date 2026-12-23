import { ChannelType } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TicketDeskService } from "../../../src/modules/tickets/desk/TicketDeskService.js";
import { DashboardTicketDeskClient, TicketDeskUnsupportedError, type DeskAction } from "../../../src/infrastructure/http/dashboard/DashboardTicketDeskClient.js";

const STAFF_ROLE = "900000000000000001";
const ticket = {
  id: 7, guildId: "g", channelId: "c", ticketMessageId: null, openerId: "800000000000000001", status: "open",
  category: "Technical Support", subject: "Help", description: "d", claimedBy: null, createdAt: new Date("2026-12-22T00:00:00Z"), closedAt: null, duneAccount: null,
};

function setup(roles: string[], found: object | null = ticket) {
  const send = vi.fn().mockResolvedValue({ id: "m1" });
  const channel = { id: "c", type: ChannelType.GuildText, send, messages: { edit: vi.fn() } };
  const member = { id: "700000000000000001", displayName: "Sam", roles: { cache: new Set(roles) } };
  const guild = { id: "g", members: { fetch: vi.fn().mockResolvedValue(member), cache: new Map() }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
  const assistant = { onClaimed: vi.fn().mockResolvedValue(undefined) };
  const waits = { onClaimed: vi.fn().mockResolvedValue(undefined) };
  const tickets = { findById: vi.fn().mockResolvedValue(found), claim: vi.fn().mockResolvedValue(null), deskList: vi.fn().mockResolvedValue([]) };
  const client = { tickets, ticketAssistant: assistant, ticketWaits: waits, guilds: { cache: new Map([["g", guild]]) }, users: { fetch: vi.fn() } };
  const sync = vi.fn().mockResolvedValue({ actions: [], watching: false });
  const service = new TicketDeskService(client as never, { sync }, "g", { info: vi.fn(), warn: vi.fn() });
  return { service, guild: guild as never, send, assistant, waits, tickets, sync };
}

const action = (type: DeskAction["type"], text: string | null = null): DeskAction => ({ id: "a".repeat(36), type, ticketId: 7, actorId: "700000000000000001", text });

describe("dashboard ticket desk", () => {
  const before = process.env.MODERATOR_ROLE_ID;
  beforeEach(() => { process.env.MODERATOR_ROLE_ID = STAFF_ROLE; });
  afterEach(() => { if (before === undefined) delete process.env.MODERATOR_ROLE_ID; else process.env.MODERATOR_ROLE_ID = before; });

  it("posts a staff reply that can only mention the member, and counts it as answered", async () => {
    const { service, guild, send, assistant, waits } = setup([STAFF_ROLE]);
    const result = await service.run(guild, action("reply", "Hello @everyone"));
    expect(result.ok).toBe(true);
    expect(send).toHaveBeenCalledWith({
      content: "-# 🖥️ **Sam** · via the dashboard\nHello @everyone",
      allowedMentions: { parse: [], users: [ticket.openerId] },
    });
    expect(assistant.onClaimed).toHaveBeenCalled();
    expect(waits.onClaimed).toHaveBeenCalledWith("c");
  });

  it("refuses a member without a staff role", async () => {
    const { service, guild, send } = setup([]);
    const result = await service.run(guild, action("reply", "Hi"));
    expect(result).toMatchObject({ ok: false, message: "Your Discord roles do not let you work on this ticket." });
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses tickets from another server, closed tickets and taken claims", async () => {
    const other = setup([STAFF_ROLE], { ...ticket, guildId: "other" });
    expect((await other.service.run(other.guild, action("reply", "Hi"))).ok).toBe(false);
    const closed = setup([STAFF_ROLE], { ...ticket, status: "closed" });
    expect(await closed.service.run(closed.guild, action("reply", "Hi"))).toMatchObject({ ok: false, message: "This ticket is closed." });
    const taken = setup([STAFF_ROLE]);
    expect(await taken.service.run(taken.guild, action("claim"))).toMatchObject({ ok: false, message: "Another staff member has already claimed this ticket." });
  });

  it("reports job results on the next check and asks again sooner while watched", async () => {
    const { service, sync } = setup([STAFF_ROLE]);
    sync.mockResolvedValueOnce({ actions: [action("reply", "Hi")], watching: true }).mockResolvedValueOnce({ actions: [], watching: true });
    expect(await service.check()).toBe(250);
    expect(await service.check()).toBe(2_500);
    expect(sync.mock.calls[1]![1]).toEqual([{ id: "a".repeat(36), ok: true, message: "Sent." }]);
    expect(await service.check()).toBe(10_000);
    expect(sync.mock.calls[2]![1]).toEqual([]);
  });

  it("drops jobs it cannot read and stops on an older dashboard", async () => {
    const good = action("close");
    const answer = new DashboardTicketDeskClient("https://dashboard.example", "t", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, watching: true, actions: [good, { ...good, type: "delete" }, { ...good, actorId: "x" }] })))) ;
    await expect(answer.sync([], [])).resolves.toEqual({ actions: [good], watching: true });
    const old = new DashboardTicketDeskClient("https://dashboard.example", "t", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
    await expect(old.sync([], [])).rejects.toBeInstanceOf(TicketDeskUnsupportedError);
  });
});
