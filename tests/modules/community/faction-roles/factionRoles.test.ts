import { Collection, PermissionFlagsBits, type Client, type Guild, type GuildMember } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { loadFactionRolesConfig, type FactionRolesConfig } from "../../../../src/infrastructure/config/factionRoles.js";
import { FactionRoleRepository, type ManagedFactionRole } from "../../../../src/infrastructure/database/roles/FactionRoleRepository.js";
import { FactionRoleService, SIDE_TTL_MS, type FactionRoleDeps } from "../../../../src/modules/community/faction-roles/FactionRoleService.js";
import { factionSide, planFactionRoles } from "../../../../src/modules/community/faction-roles/factionRolePlan.js";
import { describeFactionPass, runFactionRolesAction } from "../../../../src/modules/community/faction-roles/factionRolesAdmin.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const CONFIG: FactionRolesConfig = { mode: "on", refreshMinutes: 10 };
const reading = (atreides: number, harkonnen: number) => ({
  capabilities: { factions: true },
  rows: [{ faction_name: "Atreides", reputation_amount: atreides }, { faction_name: "Harkonnen", reputation_amount: harkonnen }],
});

function memoryStorage(initial: ManagedFactionRole[] = [], enabled: boolean | null = null) {
  const roles = [...initial];
  const hidden = new Set<string>();
  let saved = enabled;
  return {
    roles,
    hiddenSet: hidden,
    initialize: vi.fn(() => Promise.resolve()),
    list: vi.fn(() => Promise.resolve(roles.map((role) => ({ ...role })))),
    save: vi.fn((_g: string, role: ManagedFactionRole) => {
      if (roles.some((entry) => entry.house === role.house)) return Promise.resolve(false);
      roles.push(role);
      return Promise.resolve(true);
    }),
    forget: vi.fn((_g: string, house: string) => { const i = roles.findIndex((role) => role.house === house); if (i >= 0) roles.splice(i, 1); return Promise.resolve(); }),
    enabled: vi.fn(() => Promise.resolve(saved)),
    saveEnabled: vi.fn((_g: string, next: boolean | null) => { saved = next; return Promise.resolve(); }),
    hidden: vi.fn(() => Promise.resolve(new Set(hidden))),
    setHidden: vi.fn((_g: string, userId: string, hide: boolean) => { if (hide) hidden.add(userId); else hidden.delete(userId); return Promise.resolve(); }),
  };
}

function fakeGuild(memberRoles: Record<string, string[]>, existingRoles: string[] = []) {
  const roleCache = new Collection<string, { id: string }>(existingRoles.map((id) => [id, { id }]));
  let next = 0;
  const members = new Collection(Object.entries(memberRoles).map(([id, roleIds]) => {
    const held = new Collection<string, unknown>(roleIds.map((roleId) => [roleId, {}]));
    return [id, {
      id,
      user: { bot: false, tag: id, username: id },
      roles: {
        cache: held,
        add: vi.fn((roleId: string) => { held.set(roleId, {}); return Promise.resolve(); }),
        remove: vi.fn((roleId: string) => { held.delete(roleId); return Promise.resolve(); }),
      },
    }] as const;
  }));
  const guild = {
    id: "g1",
    name: "Crimson Skies",
    members: { me: { permissions: { has: (flag: bigint) => flag === PermissionFlagsBits.ManageRoles } }, cache: members },
    roles: {
      cache: roleCache,
      create: vi.fn(({ name }: { name: string }) => {
        const role = { id: `new${next++}`, name, delete: vi.fn(() => Promise.resolve()) };
        roleCache.set(role.id, role);
        return Promise.resolve(role);
      }),
      delete: vi.fn((id: string) => { roleCache.delete(id); return Promise.resolve(); }),
    },
  };
  return { guild, members };
}

/** a: linked, Atreides; b: linked, Harkonnen; c: not linked. */
const adapter = { getCurrentPlayer: vi.fn(({ userId }: { userId: string }) => Promise.resolve(userId === "c" ? { linked: false } : { linked: true, pawnId: userId === "a" ? 11 : 22, controllerId: 99 })) };
const consoleFor = (sides: Record<string, unknown>) => ({ call: vi.fn((_m: string, _r: string, options?: { routeParams?: Record<string, string> }) => Promise.resolve(sides[options!.routeParams!.playerId!])) });
const log = { info: vi.fn(), warn: vi.fn() };
const service = (deps: Partial<FactionRoleDeps> & Pick<FactionRoleDeps, "storage" | "console">, config = CONFIG, now?: () => number) =>
  new FactionRoleService({ guilds: { cache: new Collection() }, allowedGuildIds: ["g1"] } as unknown as Client, config, { adapter, log, ...(now ? { now } : {}), ...deps });

describe("faction side (#71)", () => {
  it("follows the faction bar: more reputation wins, a tie or none is unaligned", () => {
    expect(factionSide(reading(500, 100))).toBe("atreides");
    expect(factionSide(reading(0, 1))).toBe("harkonnen");
    expect(factionSide(reading(50, 50))).toBe("unaligned");
    expect(factionSide({ capabilities: { factions: true }, rows: [{ faction_id: 2, reputation_amount: 9 }] })).toBe("harkonnen");
  });

  it("treats an unusable reading as unknown so the member is left alone", () => {
    expect(factionSide(null)).toBeNull();
    expect(factionSide({ capabilities: { factions: false }, rows: [] })).toBeNull();
    expect(factionSide({ capabilities: { factions: true } })).toBeNull();
  });
});

describe("faction role plan (#71)", () => {
  const managed = [{ house: "atreides" as const, roleId: "ra" }, { house: "harkonnen" as const, roleId: "rh" }];
  const existing = new Set(["ra", "rh"]);

  it("swaps the role when a member's faction changes and takes it from hidden, unaligned and unlinked members", () => {
    const plan = planFactionRoles({ enabled: true, managed, existingRoleIds: existing, members: [
      { userId: "switch", side: "harkonnen", hidden: false, roleIds: new Set(["ra"]) },
      { userId: "hidden", side: "atreides", hidden: true, roleIds: new Set(["ra"]) },
      { userId: "neutral", side: "unaligned", hidden: false, roleIds: new Set(["rh"]) },
      { userId: "gone", side: "unlinked", hidden: false, roleIds: new Set(["ra"]) },
      { userId: "same", side: "atreides", hidden: false, roleIds: new Set(["ra"]) },
      { userId: "unknown", side: null, hidden: false, roleIds: new Set(["rh"]) },
    ] });
    expect(plan.create).toEqual([]);
    expect(plan.members).toEqual([
      { userId: "switch", add: "harkonnen", removeRoleIds: ["ra"] },
      { userId: "hidden", add: null, removeRoleIds: ["ra"] },
      { userId: "neutral", add: null, removeRoleIds: ["rh"] },
      { userId: "gone", add: null, removeRoleIds: ["ra"] },
    ]);
  });

  it("recreates a role deleted in Discord, and deletes both when turned off", () => {
    expect(planFactionRoles({ enabled: true, managed, existingRoleIds: new Set(["rh"]), members: [] })).toMatchObject({ create: ["atreides"], forget: ["atreides"] });
    expect(planFactionRoles({ enabled: false, managed, existingRoleIds: existing, members: [] })).toMatchObject({ remove: managed, members: [] });
  });
});

describe("faction role service (#71)", () => {
  it("creates both roles and gives each linked member their House, leaving unlinked members alone", async () => {
    const storage = memoryStorage();
    const adapter = { getCurrentPlayer: vi.fn(({ userId }: { userId: string }) => Promise.resolve(userId === "c" ? { linked: false } : { linked: true, pawnId: userId === "a" ? 11 : 22, controllerId: 99 })) };
    const { guild, members } = fakeGuild({ a: [], b: [], c: [] });
    const result = await service({ storage, console: consoleFor({ "11": reading(10, 0), "22": reading(0, 10) }), adapter }).run(guild as unknown as Guild);
    expect(result).toMatchObject({ status: "done", created: 2, added: 2, removed: 0, pending: 0 });
    expect(guild.roles.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Atreides", permissions: [], mentionable: false }));
    expect(members.get("a")!.roles.add).toHaveBeenCalledWith("new0", expect.any(String));
    expect(members.get("b")!.roles.add).toHaveBeenCalledWith("new1", expect.any(String));
    expect(members.get("c")!.roles.add).not.toHaveBeenCalled();
    expect(adapter.getCurrentPlayer).toHaveBeenCalledWith(expect.objectContaining({
      guildId: "g1",
      channelId: "background",
      userId: "a",
      username: "a",
      roleIds: [],
      commandName: "faction-roles",
    }));
  });

  it("moves a member to the other House once the cached reading expires", async () => {
    let now = 1_000_000;
    const storage = memoryStorage();
    const sides: Record<string, unknown> = { "11": reading(10, 0), "22": reading(0, 10) };
    const { guild, members } = fakeGuild({ a: [], b: [] });
    const roles = service({ storage, console: consoleFor(sides) }, CONFIG, () => now);
    await roles.run(guild as unknown as Guild);
    sides["11"] = reading(10, 50);
    now += SIDE_TTL_MS;
    const result = await roles.run(guild as unknown as Guild);
    expect(result).toMatchObject({ added: 1, removed: 1 });
    expect([...members.get("a")!.roles.cache.keys()]).toEqual(["new1"]);
  });

  it("keeps roles when the Console reading fails", async () => {
    const storage = memoryStorage([{ house: "atreides", roleId: "ra" }, { house: "harkonnen", roleId: "rh" }]);
    const { guild, members } = fakeGuild({ a: ["ra"] }, ["ra", "rh"]);
    const failing = { call: vi.fn(() => Promise.reject(new Error("Console down"))) };
    const result = await service({ storage, console: failing }).run(guild as unknown as Guild);
    expect(result).toMatchObject({ status: "done", added: 0, removed: 0 });
    expect(members.get("a")!.roles.remove).not.toHaveBeenCalled();
  });

  it("hides at once, shows again from a fresh reading, and keeps hidden members out of passes", async () => {
    const storage = memoryStorage([{ house: "atreides", roleId: "ra" }, { house: "harkonnen", roleId: "rh" }]);
    const { guild, members } = fakeGuild({ a: ["ra"] }, ["ra", "rh"]);
    const roles = service({ storage, console: consoleFor({ "11": reading(10, 0) }) });
    const member = members.get("a")! as unknown as GuildMember;
    expect(await roles.setHidden(guild as unknown as Guild, member, true)).toEqual({ shown: null });
    expect(members.get("a")!.roles.cache.has("ra")).toBe(false);
    expect(await roles.run(guild as unknown as Guild)).toMatchObject({ added: 0 });
    expect(await roles.setHidden(guild as unknown as Guild, member, false)).toEqual({ shown: "atreides" });
    expect(members.get("a")!.roles.cache.has("ra")).toBe(true);
  });

  it("deletes both roles when staff turn it off, and refuses without Manage Roles", async () => {
    const storage = memoryStorage([{ house: "atreides", roleId: "ra" }, { house: "harkonnen", roleId: "rh" }], false);
    const { guild } = fakeGuild({}, ["ra", "rh"]);
    expect(await service({ storage, console: consoleFor({}) }).run(guild as unknown as Guild)).toMatchObject({ deleted: 2 });
    expect(storage.roles).toEqual([]);
    guild.members.me.permissions.has = () => false;
    expect((await service({ storage, console: consoleFor({}) }).run(guild as unknown as Guild)).status).toBe("no-permission");
  });
});

describe("faction roles config, admin and storage (#71)", () => {
  it("is off by default and validates its settings", () => {
    expect(loadFactionRolesConfig({})).toEqual({ mode: "off", refreshMinutes: 10 });
    expect(loadFactionRolesConfig({ FACTION_ROLES: "on", FACTION_ROLES_REFRESH_MINUTES: "30" })).toEqual({ mode: "on", refreshMinutes: 30 });
    expect(() => loadFactionRolesConfig({ FACTION_ROLES: "maybe" })).toThrow("FACTION_ROLES");
    expect(() => loadFactionRolesConfig({ FACTION_ROLES_REFRESH_MINUTES: "2" })).toThrow("5 to 60");
  });

  it("answers /roles factions and translates the replies", async () => {
    const storage = memoryStorage();
    const { guild } = fakeGuild({});
    expect(await runFactionRolesAction(undefined, guild as unknown as Guild, "staff", "status")).toContain("FACTION_ROLES=on");
    const roles = service({ storage, console: consoleFor({}) });
    expect(await runFactionRolesAction(roles, guild as unknown as Guild, "staff", "off")).toMatch(/^Faction roles are off\. Faction roles updated/);
    expect(storage.saveEnabled).toHaveBeenCalledWith("g1", false, "staff");
    expect(await runFactionRolesAction(roles, guild as unknown as Guild, "staff", "status")).toContain("Faction roles are off for this server.");
    const pass = describeFactionPass({ status: "done", created: 2, deleted: 0, added: 3, removed: 1, pending: 1 });
    expect(translate("de", pass)).toContain("Fraktionsrollen aktualisiert");
    const status = await runFactionRolesAction(roles, guild as unknown as Guild, "staff", "status");
    for (const line of status.split("\n")) expect(translate("de", line), line).not.toBe(line);
    const texts = [
      "Faction roles are not used on this server.",
      "Your faction role is hidden. It stays hidden until you choose **Show my faction role**.",
      "Your faction role is shown: **Atreides**.",
      "Your faction role will be shown. It appears once your character leans to Atreides or Harkonnen, within a few minutes.",
      "Faction roles can only be managed inside the community server.",
      "You need the Manage Roles permission to change faction roles.",
      describeFactionPass({ status: "no-permission", created: 0, deleted: 0, added: 0, removed: 0, pending: 0 }),
    ];
    for (const text of texts) expect(translate("de", text), text).not.toBe(text);
  });

  it("stores roles, the staff choice and hidden members with plain parameterized SQL", async () => {
    const query = vi.fn(() => Promise.resolve({ rows: [{ house: "atreides", role_id: "r1" }, { house: "bogus", role_id: "r2" }], rowCount: 1 }));
    const repository = new FactionRoleRepository({ query } as never);
    expect(await repository.list("g1")).toEqual([{ house: "atreides", roleId: "r1" }]);
    expect(await repository.save("g1", { house: "harkonnen", roleId: "r3" })).toBe(true);
    await repository.setHidden("g1", "u1", true);
    await repository.setHidden("g1", "u1", false);
    expect(query.mock.calls.map((call) => (call as unknown[])[1])).toEqual([["g1"], ["g1", "harkonnen", "r3"], ["g1", "u1"], ["g1", "u1"]]);
  });
});

describe("/factions role: (#71)", () => {
  it("offers hide and show, and answers privately when faction roles are not in use", async () => {
    const { data, execute } = await import("../../../../src/commands/general/factions/factions.js");
    const role = data.toJSON().options?.find((option) => option.name === "role") as { choices?: Array<{ value: string }> } | undefined;
    expect(role?.choices?.map((choice) => choice.value)).toEqual(["hide", "show"]);
    const interaction = {
      options: { getString: () => "hide", getBoolean: () => null },
      client: { factionRoles: undefined, allowedGuildIds: ["g1"] },
      inCachedGuild: () => true,
      guildId: "g1",
      reply: vi.fn(() => Promise.resolve()),
      deferReply: vi.fn(),
    };
    await execute(interaction as never);
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.reply.mock.calls[0])).toContain("Faction roles are not used on this server.");
  });
});
