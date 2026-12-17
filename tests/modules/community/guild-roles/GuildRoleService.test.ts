import { Collection, type Client, type Guild } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { loadGuildRolesConfig, type GuildRolesConfig } from "../../../../src/infrastructure/config/guildRoles.js";
import type { GuildRoleSettings, ManagedGuildRole } from "../../../../src/infrastructure/database/roles/GuildRoleRepository.js";
import { GuildRoleService, LINK_TTL_MS, consoleRows, linkFromPlayer, rosterPlayerIds, type GuildRoleDeps } from "../../../../src/modules/community/guild-roles/GuildRoleService.js";
import { describePass, runGuildRolesAction } from "../../../../src/modules/community/guild-roles/guildRolesAdmin.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const CONFIG: GuildRolesConfig = { mode: "on", minMembers: 2, refreshMinutes: 5 };

function memoryStorage(initial: ManagedGuildRole[] = [], settings: GuildRoleSettings = { enabled: null, minMembers: null }) {
  const roles = [...initial];
  let saved = settings;
  return {
    roles,
    initialize: vi.fn(() => Promise.resolve()),
    list: vi.fn(() => Promise.resolve(roles.map((role) => ({ ...role })))),
    save: vi.fn((_g: string, role: ManagedGuildRole) => {
      if (roles.some((entry) => entry.gameGuildId === role.gameGuildId)) return Promise.resolve(false);
      roles.push(role);
      return Promise.resolve(true);
    }),
    rename: vi.fn((_g: string, id: string, name: string) => { roles.find((role) => role.gameGuildId === id)!.name = name; return Promise.resolve(); }),
    forget: vi.fn((_g: string, id: string) => { roles.splice(roles.findIndex((role) => role.gameGuildId === id), 1); return Promise.resolve(); }),
    settings: vi.fn(() => Promise.resolve(saved)),
    saveSettings: vi.fn((_g: string, next: GuildRoleSettings) => { saved = next; return Promise.resolve(); }),
  };
}

function fakeGuild(memberRoles: Record<string, string[]>, existingRoles: string[] = []) {
  const roleCache = new Collection<string, { id: string }>(existingRoles.map((id) => [id, { id }]));
  let next = 0;
  const members = new Collection(Object.entries(memberRoles).map(([id, roleIds]) => {
    const held = new Collection<string, unknown>(roleIds.map((roleId) => [roleId, {}]));
    return [id, {
      id,
      user: { bot: false, tag: id },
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
    members: { me: { permissions: { has: () => true } }, cache: members },
    roles: {
      cache: roleCache,
      create: vi.fn(({ name }: { name: string }) => {
        const role = { id: `new${next++}`, name, delete: vi.fn(() => Promise.resolve()) };
        roleCache.set(role.id, role);
        return Promise.resolve(role);
      }),
      delete: vi.fn((id: string) => { roleCache.delete(id); return Promise.resolve(); }),
      edit: vi.fn(() => Promise.resolve()),
    },
  };
  return { guild, members };
}

function consoleWith(guilds: Array<{ guild_id: string; guild_name: string; member_count?: number; members: string[] }>) {
  return {
    call: vi.fn((_method: string, route: string, options?: { routeParams?: Record<string, string> }) => {
      if (route === "/api/guilds") return Promise.resolve({ rows: guilds.map((row) => ({ guild_id: row.guild_id, guild_name: row.guild_name, member_count: row.member_count })) });
      const entry = guilds.find((row) => row.guild_id === options?.routeParams?.guildId);
      return Promise.resolve(entry!.members.map((player_id) => ({ player_id })));
    }),
  };
}

const log = { info: vi.fn(), warn: vi.fn() };
const service = (deps: Partial<GuildRoleDeps> & Pick<GuildRoleDeps, "storage" | "console">, config = CONFIG) =>
  new GuildRoleService({ guilds: { cache: new Collection() }, allowedGuildIds: ["g1"] } as unknown as Client, config, { adapter: null, log, ...deps });

describe("guild roles service (#70)", () => {
  it("reads guilds and links, creates the role and gives it to the linked member", async () => {
    const storage = memoryStorage();
    const adapter = { getCurrentPlayer: vi.fn(({ userId }: { userId: string }) => Promise.resolve(userId === "a" ? { linked: true, pawnId: 11, controllerId: 12 } : { linked: false })) };
    const { guild, members } = fakeGuild({ a: [], b: [] });
    const result = await service({ storage, console: consoleWith([{ guild_id: "7", guild_name: "Sand Walkers", members: ["11", "99"] }]), adapter }).run(guild as unknown as Guild);
    expect(result).toMatchObject({ status: "done", created: 1, added: 1, pending: 0 });
    expect(guild.roles.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Sand Walkers", permissions: [], mentionable: false }));
    expect(members.get("a")!.roles.add).toHaveBeenCalledWith("new0", expect.any(String));
    expect(storage.roles).toEqual([{ gameGuildId: "7", roleId: "new0", name: "Sand Walkers" }]);
  });

  it("changes nothing when the Console guild list or a roster cannot be read", async () => {
    const storage = memoryStorage([{ gameGuildId: "7", roleId: "r7", name: "Sand" }]);
    const failing = { call: vi.fn(() => Promise.reject(new Error("down"))) };
    const { guild } = fakeGuild({ a: ["r7"] }, ["r7"]);
    const result = await service({ storage, console: failing }).run(guild as unknown as Guild);
    expect(result.status).toBe("console-unavailable");
    expect(guild.roles.delete).not.toHaveBeenCalled();
  });

  it("skips rosters of guilds the list already shows as too small", async () => {
    const consoleApi = consoleWith([{ guild_id: "1", guild_name: "Tiny", member_count: 1, members: ["5"] }, { guild_id: "2", guild_name: "Big", member_count: 4, members: ["6", "7"] }]);
    await service({ storage: memoryStorage(), console: consoleApi }).run(fakeGuild({}).guild as unknown as Guild);
    expect(consoleApi.call.mock.calls.filter(([, route]) => route !== "/api/guilds").map(([, , options]) => options?.routeParams?.guildId)).toEqual(["2"]);
  });

  it("keeps a member's role when their link read fails, and reuses fresh links", async () => {
    let now = 0;
    const storage = memoryStorage([{ gameGuildId: "7", roleId: "r7", name: "Sand" }]);
    const adapter = { getCurrentPlayer: vi.fn(() => Promise.reject(new Error("adapter down"))) };
    const { guild, members } = fakeGuild({ a: ["r7"] }, ["r7"]);
    const roles = service({ storage, console: consoleWith([{ guild_id: "7", guild_name: "Sand", members: ["1", "2"] }]), adapter, now: () => now });
    expect(await roles.run(guild as unknown as Guild)).toMatchObject({ status: "done", deleted: 0, removed: 0 });
    expect(members.get("a")!.roles.remove).not.toHaveBeenCalled();
    adapter.getCurrentPlayer.mockResolvedValue({ linked: false } as never);
    // Read now: unlinked, and with no other linked member the role itself goes.
    expect(await roles.run(guild as unknown as Guild)).toMatchObject({ deleted: 1 });
    expect(guild.roles.delete).toHaveBeenCalledWith("r7", expect.any(String));
    const calls = adapter.getCurrentPlayer.mock.calls.length;
    now += LINK_TTL_MS - 1;
    await roles.run(guild as unknown as Guild);
    expect(adapter.getCurrentPlayer.mock.calls.length).toBe(calls);
  });

  it("deletes every role it made when staff turn it off for the server", async () => {
    const storage = memoryStorage([{ gameGuildId: "7", roleId: "r7", name: "Sand" }], { enabled: false, minMembers: null });
    const consoleApi = consoleWith([]);
    const { guild } = fakeGuild({ a: ["r7"] }, ["r7"]);
    const result = await service({ storage, console: consoleApi }).run(guild as unknown as Guild);
    expect(result).toMatchObject({ deleted: 1 });
    expect(consoleApi.call).not.toHaveBeenCalled();
    expect(storage.roles).toEqual([]);
  });

  it("needs Manage Roles and never runs two passes for a server at once", async () => {
    const storage = memoryStorage();
    const { guild } = fakeGuild({});
    const noPermission = { ...guild, members: { ...guild.members, me: { permissions: { has: () => false } } } };
    expect((await service({ storage, console: consoleWith([]) }).run(noPermission as unknown as Guild)).status).toBe("no-permission");
    let release!: () => void;
    const slow = { call: vi.fn(() => new Promise((resolve) => { release = () => resolve([]); })) };
    const roles = service({ storage, console: slow });
    const first = roles.run(guild as unknown as Guild);
    await vi.waitFor(() => expect(slow.call).toHaveBeenCalled());
    expect((await roles.run(guild as unknown as Guild)).status).toBe("busy");
    release();
    expect((await first).status).toBe("done");
  });

  it("reads Console rows and adapter answers defensively", () => {
    expect(consoleRows({ data: [{ a: 1 }, null, [1]] })).toEqual([{ a: 1 }]);
    expect(rosterPlayerIds({ player_id: 5, controllerId: "c-1", pawn_id: -1, playerId: "bad id" })).toEqual(["5", "c-1"]);
    expect(linkFromPlayer(null)).toEqual({ state: "unlinked" });
    expect(linkFromPlayer({ linked: true, pawnId: null, controllerId: null })).toEqual({ state: "unknown" });
    expect(linkFromPlayer({ linked: true, pawnId: "9", controllerId: 10 })).toEqual({ state: "linked", playerIds: ["9", "10"] });
  });
});

describe("guild roles settings and /roles guilds (#70)", () => {
  it("reads the environment with safe defaults and refuses bad values", () => {
    expect(loadGuildRolesConfig({})).toEqual({ mode: "off", minMembers: 3, refreshMinutes: 5 });
    expect(loadGuildRolesConfig({ GUILD_ROLES: "remove", GUILD_ROLES_MIN_MEMBERS: "10", GUILD_ROLES_REFRESH_MINUTES: "2" })).toEqual({ mode: "remove", minMembers: 10, refreshMinutes: 2 });
    expect(() => loadGuildRolesConfig({ GUILD_ROLES: "sometimes" })).toThrow();
    expect(() => loadGuildRolesConfig({ GUILD_ROLES_REFRESH_MINUTES: "30" })).toThrow();
    expect(() => loadGuildRolesConfig({ GUILD_ROLES_MIN_MEMBERS: "0" })).toThrow();
  });

  it("saves staff choices, runs a pass and answers in translated English", async () => {
    const storage = memoryStorage();
    const roles = service({ storage, console: consoleWith([]) });
    const { guild } = fakeGuild({});
    const off = await runGuildRolesAction(roles, guild as unknown as Guild, "staff", "off", 5);
    expect(storage.saveSettings).toHaveBeenCalledWith("g1", { enabled: false, minMembers: 5 }, "staff");
    expect(off).toContain("Guild roles are off.");
    const status = await runGuildRolesAction(roles, guild as unknown as Guild, "staff", "status", null);
    expect(status).toContain("Guild roles are off for this server.");
    expect(status).toContain("at least 5 members");
    for (const line of status.split("\n")) expect(translate("de", line), line).not.toBe(line);
    expect(await runGuildRolesAction(undefined, guild as unknown as Guild, "staff", "on", null)).toContain("GUILD_ROLES=on");
    expect(await runGuildRolesAction(service({ storage, console: consoleWith([]) }, { ...CONFIG, mode: "remove" }), guild as unknown as Guild, "s", "on", null)).toContain("GUILD_ROLES=remove");
  });

  it("describes every pass outcome in English the translator knows", () => {
    const base = { created: 1, renamed: 0, deleted: 2, added: 3, removed: 0, pending: 0 };
    const texts = [
      describePass({ ...base, status: "done" }), describePass({ ...base, status: "done", pending: 1 }), describePass({ ...base, status: "done", pending: 4 }),
      describePass({ ...base, status: "busy" }), describePass({ ...base, status: "off" }), describePass({ ...base, status: "no-permission" }), describePass({ ...base, status: "console-unavailable" }),
    ];
    expect(texts[0]).toBe("Guild roles updated: 1 created, 0 renamed, 2 deleted, 3 given and 0 taken.");
    for (const text of texts) expect(translate("de", text), text).not.toBe(text);
  });
});
