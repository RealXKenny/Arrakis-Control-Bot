import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { loadSupporterRoleConfig } from "../../../../src/infrastructure/config/donations.js";
import type { Donation } from "../../../../src/infrastructure/http/dashboard/DashboardDonationsClient.js";
import { REMOVE_SUPPORTER_ROLE_ID, SupporterRoleService, buildSupporterRoleDm } from "../../../../src/modules/community/donations/supporterRole.js";

const ROLE = "500000000000000001";
const MEMBER = "400000000000000001";
const donation = (overrides: Partial<Donation> = {}): Donation => ({
  id: "3a1fac0c-f960-4506-a60e-824979a74e74",
  receivedAt: Date.parse("2026-12-08T18:12:00.000Z"),
  kind: "tip",
  amount: "5.00",
  currency: "USD",
  public: true,
  name: "Jo Example",
  message: null,
  tier: null,
  firstPayment: false,
  discordUserId: MEMBER,
  test: false,
  ...overrides,
});

function setup(options: { donations?: Donation[]; hasRole?: boolean; inGuild?: boolean; optedOut?: string[]; roleInGuild?: boolean } = {}) {
  const roles = new Set<string>(options.hasRole ? [ROLE] : []);
  const add = vi.fn((id: string) => { roles.add(id); return Promise.resolve(); });
  const remove = vi.fn((id: string) => { roles.delete(id); return Promise.resolve(); });
  const send = vi.fn().mockResolvedValue({});
  const member = { roles: { cache: { has: (id: string) => roles.has(id) }, add, remove }, send };
  const guild = {
    id: "900000000000000001",
    name: "Crimson Skies",
    roles: { cache: { has: (id: string) => options.roleInGuild !== false && id === ROLE, get: () => ({ name: "Supporter" }) } },
    members: { fetch: vi.fn(() => (options.inGuild === false ? Promise.reject(new Error("Unknown Member")) : Promise.resolve(member))) },
  };
  const client = {
    isReady: () => true,
    allowedGuildIds: [guild.id],
    guilds: { cache: { find: (test: (value: typeof guild) => boolean) => (test(guild) ? guild : undefined) } },
  } as unknown as Client;
  const claimed = new Set<string>();
  const claims = { initialize: vi.fn(), prune: vi.fn(), claim: vi.fn((id: string) => Promise.resolve(!claimed.has(id) && Boolean(claimed.add(id)))) };
  const optedOut = new Set(options.optedOut ?? []);
  const optOuts = { initialize: vi.fn(), has: vi.fn((id: string) => Promise.resolve(optedOut.has(id))), add: vi.fn((id: string) => { optedOut.add(id); return Promise.resolve(); }) };
  const feed = { getDonations: vi.fn().mockResolvedValue({ donations: options.donations ?? [donation()], month: { since: 0, count: 1, totals: [] } }) };
  const log = { warn: vi.fn(), error: vi.fn() };
  const service = new SupporterRoleService(client, feed, claims, optOuts, { roleId: ROLE }, log);
  return { service, add, remove, send, roles, optOuts, log };
}

describe("Ko-fi supporter role", () => {
  it("reads KOFI_SUPPORTER_ROLE_ID, off when empty, and refuses anything but a role id", () => {
    expect(loadSupporterRoleConfig({})).toBeUndefined();
    expect(loadSupporterRoleConfig({ KOFI_SUPPORTER_ROLE_ID: ` ${ROLE} ` })).toEqual({ roleId: ROLE });
    expect(() => loadSupporterRoleConfig({ KOFI_SUPPORTER_ROLE_ID: "supporter" })).toThrow(/KOFI_SUPPORTER_ROLE_ID/);
  });

  it("gives the role once per payment and sends the member a DM with the remove button", async () => {
    const { service, add, send } = setup();
    await expect(service.run()).resolves.toBe(1);
    await expect(service.run()).resolves.toBe(0);
    expect(add).toHaveBeenCalledOnce();
    expect(add).toHaveBeenCalledWith(ROLE, "Ko-fi supporter");
    expect(send).toHaveBeenCalledOnce();
    const dm = send.mock.calls[0][0] as ReturnType<typeof buildSupporterRoleDm>;
    expect(dm.content).toContain("**Supporter** role");
    expect(dm.allowedMentions).toEqual({ parse: [] });
    expect(JSON.stringify(dm.components)).toContain(REMOVE_SUPPORTER_ROLE_ID);
  });

  it("skips test payments, payments without a Discord account, members who opted out and members not in the server", async () => {
    expect(await setup({ donations: [donation({ test: true }), donation({ id: "abcdef12-0000", discordUserId: null })] }).service.run()).toBe(0);
    const optedOut = setup({ optedOut: [MEMBER] });
    expect(await optedOut.service.run()).toBe(0);
    expect(optedOut.add).not.toHaveBeenCalled();
    expect(await setup({ inGuild: false }).service.run()).toBe(0);
    const holder = setup({ hasRole: true });
    expect(await holder.service.run()).toBe(0);
    expect(holder.send).not.toHaveBeenCalled();
  });

  it("warns when the role isn't in a server the bot serves", async () => {
    const { service, log, add } = setup({ roleInGuild: false });
    expect(await service.run()).toBe(0);
    expect(add).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining(ROLE));
  });

  it("takes the role off on request and never gives it back", async () => {
    const { service, remove, optOuts, add } = setup({ hasRole: true });
    await expect(service.remove(MEMBER)).resolves.toBe("removed");
    expect(remove).toHaveBeenCalledWith(ROLE, expect.any(String));
    expect(optOuts.add).toHaveBeenCalledWith(MEMBER);
    await expect(service.remove(MEMBER)).resolves.toBe("not-held");
    await expect(service.run()).resolves.toBe(0);
    expect(add).not.toHaveBeenCalled();
  });
});
