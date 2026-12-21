import type { Message } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TicketRoutingConfig } from "../../../../src/infrastructure/config/ticketRouting.js";
import type { TicketWaitStorage, WaitingTicket } from "../../../../src/infrastructure/database/tickets/TicketWaitRepository.js";
import { TicketWaitService, buildWaitAlert, describeWait, type TicketWaitPoster } from "../../../../src/modules/tickets/waits/TicketWaitService.js";

const OPENER = "300000000000000003";
const STAFF = "400000000000000004";
const OUTSIDER = "500000000000000005";
const STAFF_ROLE = "700000000000000007";
const TECH_ROLE = "710000000000000071";
const ALERT_CHANNEL = "800000000000000008";

const config: TicketRoutingConfig = { categoryRoles: { "technical-support": TECH_ROLE }, defaultRoleId: undefined, waitAlert: { minutes: 30, channelId: ALERT_CHANNEL } };
const log = { info: vi.fn(), warn: vi.fn() };

function memoryStore(overdue: WaitingTicket[] = []) {
  return {
    initialize: vi.fn(() => Promise.resolve()),
    track: vi.fn(() => Promise.resolve()),
    waitingChannels: vi.fn(() => Promise.resolve([{ channelId: "restored", openerId: OPENER, category: "general-other" }])),
    markAnswered: vi.fn(() => Promise.resolve(true)),
    claimOverdue: vi.fn(() => Promise.resolve(overdue.splice(0))),
  } satisfies TicketWaitStorage;
}

function poster(fail = false) {
  return {
    post: vi.fn(() => (fail ? Promise.reject(new Error("Missing Access")) : Promise.resolve())),
    runsTimer: vi.fn(() => true),
  } satisfies TicketWaitPoster;
}

function message(channelId: string, authorId: string, roles: string[] = [], bot = false) {
  return {
    channelId, webhookId: null, system: false, inGuild: () => true,
    author: { id: authorId, bot },
    member: { roles: { cache: new Map(roles.map((id) => [id, {}])) } },
  } as unknown as Message;
}

const waiting = (overrides: Partial<WaitingTicket> = {}): WaitingTicket => ({ ticketId: 7, guildId: "1", channelId: "c7", category: "technical-support", label: "Technical Support", openedAt: new Date(0), ...overrides });

describe("ticket answer timers (#77)", () => {
  beforeEach(() => { process.env.MODERATOR_ROLE_ID = STAFF_ROLE; });
  afterEach(() => { delete process.env.MODERATOR_ROLE_ID; vi.useRealTimers(); });

  it("describes wait times in words", () => {
    expect(describeWait(30_000)).toBe("1 minute");
    expect(describeWait(45 * 60_000)).toBe("45 minutes");
    expect(describeWait(60 * 60_000)).toBe("1 hour");
    expect(describeWait(125 * 60_000)).toBe("2 hours 5 minutes");
    expect(describeWait((3 * 24 + 4) * 3_600_000)).toBe("3 days 4 hours");
  });

  it("writes the alert with the role ping first and the ticket link", () => {
    expect(buildWaitAlert(waiting(), TECH_ROLE, 90 * 60_000)).toBe(`<@&${TECH_ROLE}> Ticket #7 (Technical Support) has waited 1 hour 30 minutes without a staff reply: <#c7>`);
    expect(buildWaitAlert(waiting(), undefined, 90 * 60_000)).not.toContain("<@&");
  });

  it("stops the timer on the first staff or category-staff message only", async () => {
    const store = memoryStore();
    const service = new TicketWaitService(config, store, poster(), log, () => 1_000);
    await service.track({ id: 7, guildId: "1", openerId: OPENER, createdAt: new Date(0) }, "c7", "technical-support");
    expect(store.track).toHaveBeenCalledWith({ ticketId: 7, guildId: "1", channelId: "c7", category: "technical-support", openedAt: new Date(0) });

    await service.handleMessage(message("c7", OPENER, [STAFF_ROLE]));
    await service.handleMessage(message("c7", OUTSIDER));
    await service.handleMessage(message("c7", STAFF, [STAFF_ROLE], true));
    expect(store.markAnswered).not.toHaveBeenCalled();

    await service.handleMessage(message("c7", STAFF, [TECH_ROLE]));
    await service.handleMessage(message("c7", STAFF, [TECH_ROLE]));
    expect(store.markAnswered).toHaveBeenCalledTimes(1);
    expect(store.markAnswered).toHaveBeenCalledWith("c7", new Date(1_000));
  });

  it("resumes waiting channels after a restart and stops on a claim", async () => {
    const store = memoryStore();
    const service = new TicketWaitService(config, store, poster(), log);
    await service.initialize();
    expect(store.initialize).toHaveBeenCalled();
    await service.onClaimed("restored");
    await service.onClaimed("restored");
    expect(store.markAnswered).toHaveBeenCalledTimes(1);
  });

  it("forgets a closed ticket", async () => {
    const store = memoryStore();
    const service = new TicketWaitService(config, store, poster(), log);
    await service.track({ id: 7, guildId: "1", openerId: OPENER }, "c7", "general-other");
    service.onClosed("c7");
    await service.handleMessage(message("c7", STAFF, [STAFF_ROLE]));
    expect(store.markAnswered).not.toHaveBeenCalled();
  });

  it("flags overdue tickets once in the alert channel, pinging only the category role", async () => {
    const store = memoryStore([waiting(), waiting({ ticketId: 9, channelId: "c9", category: "general-other", label: "General & Other" })]);
    const out = poster();
    const service = new TicketWaitService(config, store, out, log, () => 31 * 60_000);
    expect(await service.checkOverdue()).toBe(2);
    expect(store.claimOverdue).toHaveBeenCalledWith(new Date(60_000), 10);
    expect(out.post).toHaveBeenNthCalledWith(1, ALERT_CHANNEL, expect.stringContaining(`<@&${TECH_ROLE}> Ticket #7`), [TECH_ROLE]);
    expect(out.post).toHaveBeenNthCalledWith(2, ALERT_CHANNEL, expect.not.stringContaining("<@&"), []);
    expect(await service.checkOverdue()).toBe(0);
    expect(out.post).toHaveBeenCalledTimes(2);
  });

  it("logs a failed alert post and carries on", async () => {
    const service = new TicketWaitService(config, memoryStore([waiting()]), poster(true), log, () => 31 * 60_000);
    expect(await service.checkOverdue()).toBe(1);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Ticket #7: unable to post the wait alert"));
  });

  it("runs no timer when alerts are off or on another shard", () => {
    vi.useFakeTimers();
    const off = new TicketWaitService({ ...config, waitAlert: null }, memoryStore(), poster(), log);
    off.start();
    const otherShard = poster();
    otherShard.runsTimer.mockReturnValue(false);
    const elsewhere = new TicketWaitService(config, memoryStore(), otherShard, log);
    elsewhere.start();
    expect(vi.getTimerCount()).toBe(0);
    const on = new TicketWaitService(config, memoryStore(), poster(), log);
    on.start();
    expect(vi.getTimerCount()).toBe(1);
    on.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
