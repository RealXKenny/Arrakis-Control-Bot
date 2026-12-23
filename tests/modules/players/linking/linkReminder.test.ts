import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { LinkReminderService } from "../../../../src/modules/players/linking/linkReminder.js";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const DAY = 86_400_000;

const setup = (linked: boolean | undefined, joinedDaysAgo: number[], lookup = () => Promise.resolve({ linked })) => {
  const sent = joinedDaysAgo.map(() => vi.fn(() => Promise.resolve()));
  const guild = { name: "Sietch", members: { fetch: () => Promise.resolve(new Map(joinedDaysAgo.map((days, i) => [String(i), { id: String(i), user: { bot: false, username: `member${i}` }, roles: { cache: new Map() }, joinedTimestamp: NOW - days * DAY, guild: { id: "g", name: "Sietch" }, send: sent[i] }]))) } };
  const claimed = new Set<string>();
  const storage = { initialize: () => Promise.resolve(), claim: (id: string) => Promise.resolve(claimed.has(id) ? false : Boolean(claimed.add(id))), prune: () => Promise.resolve(0) };
  const client = { isReady: () => true, allowedGuildIds: ["g"], guilds: { cache: new Map([["g", guild]]) } } as unknown as Client;
  const service = new LinkReminderService(client, { getCurrentPlayer: lookup }, storage, { error: vi.fn() }, () => NOW);
  return { service, sent };
};

describe("link reminders", () => {
  it("messages a newer unlinked member once, and nobody who joined too recently or too long ago", async () => {
    const { service, sent } = setup(false, [1, 5, 90]);
    expect(await service.run()).toBe(1);
    expect(await service.run()).toBe(0);
    expect(sent.map((send) => send.mock.calls.length)).toEqual([0, 1, 0]);
  });

  it("asks the dashboard about the member in their own server", async () => {
    const lookup = vi.fn(() => Promise.resolve({ linked: true }));
    const { service } = setup(true, [5], lookup);
    await service.run();
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ guildId: "g", userId: "0", commandName: "link-reminder" }));
  });

  it("leaves linked members and unknown answers alone", async () => {
    for (const linked of [true, undefined]) expect(await setup(linked, [5]).service.run()).toBe(0);
  });

  it("stops at twenty a day", async () => {
    expect(await setup(false, Array.from({ length: 30 }, () => 5)).service.run()).toBe(20);
  });
});
