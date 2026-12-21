/* eslint-disable @typescript-eslint/require-await -- in-memory fakes of async contracts */
import { describe, expect, it, vi } from "vitest";

import { CommunityXpService } from "../../../../src/modules/community/leveling/CommunityXpService.js";
import type { CommunityXpStorage } from "../../../../src/infrastructure/database/leveling/CommunityXpRepository.js";

const GUILD = "200000000000000001";
const ROLE = "300000000000000001";
const ADMIN_ROLE = "300000000000000002";

function setup(xp: number) {
  const held = new Set<string>();
  const sent: string[] = [];
  const role = (id: string, dangerous: boolean) => ({ id, editable: true, managed: false, permissions: { has: () => dangerous } });
  const roles = new Map([[ROLE, role(ROLE, false)], [ADMIN_ROLE, role(ADMIN_ROLE, true)]]);
  const member = {
    id: "1",
    guild: { id: GUILD, roles: { cache: roles } },
    roles: {
      cache: held,
      add: vi.fn(async (list: Array<{ id: string }>) => list.forEach((item) => held.add(item.id))),
      remove: vi.fn(async (list: Array<{ id: string }>) => list.forEach((item) => held.delete(item.id))),
    },
  };
  const guild = {
    id: GUILD,
    members: { fetch: async () => new Map([["1", member]]) },
    channels: { cache: new Map([["c", { isSendable: () => true, send: async ({ content }: { content: string }) => void sent.push(content) }]]) },
  };
  let stored: Array<{ id: string; startsAt: number; endsAt: number }> = [];
  let announced = false;
  let savedRoles: Array<{ level: number; roleId: string }> = [];
  const storage: CommunityXpStorage = {
    initialize: async () => undefined,
    boosts: async () => stored,
    saveBoosts: async (_guildId, boosts) => void (stored = [...boosts]),
    claimStarted: async (_guildId, now) => {
      if (announced) return [];
      const started = stored.filter((boost) => boost.startsAt <= now && boost.endsAt > now);
      announced = started.length > 0;
      return started;
    },
    claimEnded: async () => [],
    levelRoles: async () => savedRoles,
    saveLevelRoles: async (_guildId, next) => void (savedRoles = [...next]),
    memberXp: async () => [{ userId: "1", xp }],
  };
  const source = {
    read: vi.fn(async () => ({
      revision: 1,
      boosts: [{ id: "a", startsAt: 0, endsAt: 10_000 }],
      levelRoles: [{ level: 1, roleId: ROLE }, { level: 2, roleId: ADMIN_ROLE }],
    })),
  };
  const client = { guilds: { cache: new Map([[GUILD, guild]]) } };
  const service = new CommunityXpService(client as never, storage, source, { guildId: GUILD, announcementChannelId: "c", reservedRoleIds: [] });
  return { service, held, sent, source };
}

describe("CommunityXpService", () => {
  it("turns a scheduled boost on and announces it once", async () => {
    const { service, sent } = setup(0);
    await service.tick(5_000);
    await service.tick(6_000);
    expect(service.boostActive(GUILD, 6_000)).toBe(true);
    expect(service.boostActive(GUILD, 20_000)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("gives earned level roles, but never one with admin power", async () => {
    const { service, held } = setup(1_000_000);
    await service.tick(5_000);
    expect([...held]).toEqual([ROLE]);
  });

  it("keeps the last settings when the dashboard cannot be read", async () => {
    const { service, source } = setup(0);
    await service.tick(5_000);
    source.read.mockRejectedValueOnce(new Error("down"));
    await service.tick(6_000);
    expect(service.boostActive(GUILD, 6_000)).toBe(true);
  });
});
