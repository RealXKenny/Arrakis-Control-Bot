import { Collection, type Client, type Guild } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { loadGuildRolesConfig, type GuildRolesConfig } from "../../../../src/infrastructure/config/guildRoles.js";
import type { GuildRoleSettings, ManagedGuildRole } from "../../../../src/infrastructure/database/roles/GuildRoleRepository.js";
import { GuildRoleService, LINK_FAILURE_RETRY_MS, LINK_TTL_MS, consoleRows, linkFromPlayer, rosterPlayerIds, type GuildRoleDeps } from "../../../../src/modules/community/guild-roles/GuildRoleService.js";
import { describePass, runGuildRolesAction } from "../../../../src/modules/community/guild-roles/guildRolesAdmin.js";
import { guildInitials } from "../../../../src/modules/community/guild-roles/guildRoleIcon.js";
import { guildRoleColors } from "../../../../src/modules/community/guild-roles/guildRoleStyle.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

// Unstyled, so the older tests keep their plain names; the style tests below turn the emoji and divider on.
const CONFIG: GuildRolesConfig = { mode: "on", minMembers: 2, refreshMinutes: 5, emoji: null, dividerName: null };
const STYLED: GuildRolesConfig = { ...CONFIG, emoji: "🛡️", dividerName: "───・🛡️ GUILDS・───" };

function memoryStorage(initial: ManagedGuildRole[] = [], settings: GuildRoleSettings = { enabled: null, minMembers: null }) {
  const roles = [...initial];
  let saved = settings;
  const layout = new Map<string, string>();
  return {
    roles,
    layoutRows: layout,
    layout: vi.fn((_g: string, kind: string) => Promise.resolve(layout.get(kind) ?? null)),
    saveLayout: vi.fn((_g: string, kind: string, id: string) => { layout.set(kind, id); return Promise.resolve(); }),
    forgetLayout: vi.fn((_g: string, kind: string) => { layout.delete(kind); return Promise.resolve(); }),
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

interface FakeRole { id: string; name?: string; position: number; colors?: { primaryColor: number; secondaryColor: number | null }; delete?: () => Promise<void> }

/** Roles listed top first; positions count down to 1 like Discord's (the bot's own role is far above at 100). */
function fakeGuild(memberRoles: Record<string, string[]>, existingRoles: Array<string | Omit<FakeRole, "position">> = [], features: string[] = []) {
  const roleCache = new Collection<string, FakeRole>(existingRoles.map((entry, index) => {
    const role = typeof entry === "string" ? { id: entry } : entry;
    return [role.id, { ...role, position: existingRoles.length - index }];
  }));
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
    features,
    members: { me: { permissions: { has: () => true }, roles: { highest: { position: 100 } } }, cache: members },
    roles: {
      cache: roleCache,
      // New roles land at the bottom (position 1) and push the others up, as in Discord.
      create: vi.fn(({ name, colors }: { name: string; colors?: { primaryColor: number; secondaryColor?: number } }) => {
        for (const role of roleCache.values()) role.position += 1;
        const role: FakeRole = { id: `new${next++}`, name, position: 1, colors: colors ? { primaryColor: colors.primaryColor, secondaryColor: colors.secondaryColor ?? null } : undefined, delete: vi.fn(() => Promise.resolve()) };
        roleCache.set(role.id, role);
        return Promise.resolve(role);
      }),
      delete: vi.fn((id: string) => { roleCache.delete(id); return Promise.resolve(); }),
      edit: vi.fn((id: string, options: { name?: string; colors?: FakeRole["colors"] }) => {
        const role = roleCache.get(id)!;
        if (options.name) role.name = options.name;
        if (options.colors) role.colors = options.colors;
        return Promise.resolve(role);
      }),
      setPositions: vi.fn((updates: Array<{ role: string; position: number }>) => {
        for (const update of updates) roleCache.get(update.role)!.position = update.position;
        return Promise.resolve();
      }),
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

describe("guild role icons", () => {
  it("uses the guild's own initials", () => {
    expect([guildInitials("House Keane"), guildInitials("Sand Walkers"), guildInitials("House"), guildInitials("~")]).toEqual(["K", "SW", "H", "?"]);
  });

  it("gives new and unmarked roles an icon when the server has role icons, and keeps a staff icon", async () => {
    const storage = memoryStorage([{ gameGuildId: "1", roleId: "r1", name: "Old Guard" }, { gameGuildId: "2", roleId: "r2", name: "Fremen" }]);
    const { guild } = fakeGuild({ a: [], b: [], c: [] }, [{ id: "r1", name: "Old Guard" }, { id: "r2", name: "Fremen" }], ["ROLE_ICONS"]);
    (guild.roles.cache.get("r2") as unknown as { icon: string }).icon = "set-by-staff";
    // A role is kept or made only for a guild with a linked member, so each guild gets one.
    const pawns: Record<string, number> = { a: 11, b: 22, c: 33 };
    const adapter = { getCurrentPlayer: vi.fn(({ userId }: { userId: string }) => Promise.resolve({ linked: true, pawnId: pawns[userId], controllerId: pawns[userId] })) };
    const guilds = [["1", "Old Guard", "22"], ["2", "Fremen", "33"], ["7", "Sand Walkers", "11"]].map(([id, name, pawn]) => ({ guild_id: id!, guild_name: name!, member_count: 2, members: [pawn!, "99"] }));
    await service({ storage, console: consoleWith(guilds), adapter }).run(guild as unknown as Guild);
    expect(guild.roles.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Sand Walkers", icon: expect.any(Buffer) }));
    const withIcon = guild.roles.edit.mock.calls.filter(([, options]) => "icon" in options).map(([id]) => id);
    expect(withIcon).toEqual(["r1"]);
  });
});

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
    expect(adapter.getCurrentPlayer).toHaveBeenCalledWith(expect.objectContaining({
      guildId: "g1",
      channelId: "background",
      userId: "a",
      username: "a",
      roleIds: [],
      commandName: "guild-roles",
    }));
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
    // A failed read is backoff-cached, so the next pass does not repeat the Console flood.
    expect(await roles.run(guild as unknown as Guild)).toMatchObject({ status: "done", deleted: 0, removed: 0 });
    expect(adapter.getCurrentPlayer).toHaveBeenCalledTimes(1);
    now += LINK_FAILURE_RETRY_MS;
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

describe("guild roles look: names, gradients, divider and A–Z order", () => {
  const sandWalkers = { guild_id: "7", guild_name: "Sand Walkers", members: ["11", "12"] };
  const atreides = { guild_id: "8", guild_name: "atreides vanguard", members: ["21", "22"] };
  const linked = (map: Record<string, number>) => ({ getCurrentPlayer: vi.fn(({ userId }: { userId: string }) => Promise.resolve(map[userId] ? { linked: true, pawnId: map[userId]!, controllerId: null } : { linked: false })) });

  it("names new roles in the server's style with a gradient picked from the guild's name, under a new divider, A–Z", async () => {
    const storage = memoryStorage();
    const { guild } = fakeGuild({ a: [], b: [] }, [{ id: "staff", name: "Staff" }, { id: "faction", name: "───・🚩 FACTIONS・───" }], ["ENHANCED_ROLE_COLORS"]);
    const result = await service({ storage, console: consoleWith([sandWalkers, atreides]), adapter: linked({ a: 11, b: 21 }) }, STYLED).run(guild as unknown as Guild);
    expect(result).toMatchObject({ status: "done", created: 2, added: 2, recolored: 0, pending: 0 });
    const sand = guild.roles.create.mock.calls.find(([options]) => options.name === "🛡️・Sand Walkers")![0];
    expect(sand.colors).toEqual(guildRoleColors("Sand Walkers", true));
    expect(sand.colors!.secondaryColor).toEqual(expect.any(Number));
    expect(guild.roles.create).toHaveBeenCalledWith(expect.objectContaining({ name: "───・🛡️ GUILDS・───", permissions: [], mentionable: false, hoist: false }));
    expect(storage.layoutRows.get("role-divider")).toBe("new2");
    const order = [...guild.roles.cache.values()].sort((x, y) => y.position - x.position).map((role) => role.name);
    // Staff roles untouched at the top; the guild roles directly below the divider, "atreides" before "Sand".
    expect(order).toEqual(["Staff", "───・🚩 FACTIONS・───", "───・🛡️ GUILDS・───", "🛡️・atreides vanguard", "🛡️・Sand Walkers"]);
    expect(result.sorted).toBe(true);
  });

  it("uses a solid colour without Discord's gradient roles, and restyles roles made before styling", async () => {
    const storage = memoryStorage([{ gameGuildId: "7", roleId: "r7", name: "Sand Walkers" }]);
    const { guild } = fakeGuild({ a: ["r7"] }, [{ id: "r7", name: "Sand Walkers" }]);
    const result = await service({ storage, console: consoleWith([sandWalkers]), adapter: linked({ a: 11 }) }, STYLED).run(guild as unknown as Guild);
    expect(result).toMatchObject({ renamed: 1, recolored: 1, created: 0, pending: 0 });
    expect(guild.roles.edit).toHaveBeenCalledWith("r7", expect.objectContaining({ name: "🛡️・Sand Walkers", colors: { primaryColor: guildRoleColors("Sand Walkers", false).primaryColor, secondaryColor: null } }));
    expect(storage.roles[0]!.name).toBe("🛡️・Sand Walkers");
    // Next pass: nothing left to change, and no Discord writes at all.
    guild.roles.edit.mockClear();
    guild.roles.setPositions.mockClear();
    guild.roles.create.mockClear();
    const again = await service({ storage, console: consoleWith([sandWalkers]), adapter: linked({ a: 11 }) }, STYLED).run(guild as unknown as Guild);
    expect(again).toMatchObject({ renamed: 0, recolored: 0, created: 0, sorted: false });
    expect(guild.roles.edit).not.toHaveBeenCalled();
    expect(guild.roles.setPositions).not.toHaveBeenCalled();
    expect(guild.roles.create).not.toHaveBeenCalled();
  });

  it("keeps a colour staff picked by hand until the guild is renamed", async () => {
    const storage = memoryStorage([{ gameGuildId: "7", roleId: "r7", name: "🛡️・Sand Walkers" }]);
    const picked = { primaryColor: 0x123456, secondaryColor: null };
    const { guild } = fakeGuild({ a: ["r7"] }, [{ id: "r7", name: "🛡️・Sand Walkers", colors: picked }]);
    const run = (name: string) => service({ storage, console: consoleWith([{ ...sandWalkers, guild_name: name }]), adapter: linked({ a: 11 }) }, STYLED).run(guild as unknown as Guild);
    expect(await run("Sand Walkers")).toMatchObject({ recolored: 0, renamed: 0 });
    expect(guild.roles.cache.get("r7")!.colors).toEqual(picked);
    expect(await run("Sand Riders")).toMatchObject({ recolored: 1, renamed: 1 });
    expect(guild.roles.cache.get("r7")!.colors).toEqual(guildRoleColors("Sand Riders", false));
  });

  it("follows a divider staff moved without moving or renaming it, and remakes it only when deleted", async () => {
    const storage = memoryStorage([{ gameGuildId: "7", roleId: "r7", name: "🛡️・Sand Walkers" }, { gameGuildId: "8", roleId: "r8", name: "🛡️・atreides vanguard" }]);
    storage.layoutRows.set("role-divider", "div");
    const colors = (name: string) => guildRoleColors(name, false);
    const { guild } = fakeGuild({ a: ["r7"], b: ["r8"] }, [
      { id: "staff", name: "Staff" }, { id: "div", name: "My own divider" }, { id: "pvp", name: "⚔️・PvP" },
      { id: "r7", name: "🛡️・Sand Walkers", colors: colors("Sand Walkers") }, { id: "r8", name: "🛡️・atreides vanguard", colors: colors("atreides vanguard") },
    ]);
    const roles = service({ storage, console: consoleWith([sandWalkers, atreides]), adapter: linked({ a: 11, b: 21 }) }, STYLED);
    const result = await roles.run(guild as unknown as Guild);
    expect(result).toMatchObject({ sorted: true, renamed: 0, recolored: 0, created: 0 });
    expect(guild.roles.cache.get("div")!.name).toBe("My own divider");
    const order = () => [...guild.roles.cache.values()].sort((x, y) => y.position - x.position).map((role) => role.id);
    expect(order()).toEqual(["staff", "div", "r8", "r7", "pvp"]);
    // Only the run between the first and last moved role was sent.
    expect(guild.roles.setPositions).toHaveBeenCalledWith([{ role: "r8", position: 3 }, { role: "r7", position: 2 }, { role: "pvp", position: 1 }]);

    guild.roles.cache.delete("div");
    await roles.run(guild as unknown as Guild);
    expect(guild.roles.create).toHaveBeenCalledWith(expect.objectContaining({ name: "───・🛡️ GUILDS・───" }));
    expect(storage.layoutRows.get("role-divider")).not.toBe("div");
  });

  it("does not sort roles above the bot's own role, and asks staff to move the bot up", async () => {
    const storage = memoryStorage([{ gameGuildId: "7", roleId: "r7", name: "🛡️・Sand Walkers" }, { gameGuildId: "8", roleId: "r8", name: "🛡️・atreides vanguard" }]);
    const { guild } = fakeGuild({ a: ["r7"], b: ["r8"] }, [{ id: "r7", name: "🛡️・Sand Walkers" }, { id: "r8", name: "🛡️・atreides vanguard" }]);
    guild.members.me.roles.highest.position = 1;
    const warn = vi.fn();
    const result = await service({ storage, console: consoleWith([sandWalkers, atreides]), adapter: linked({ a: 11, b: 21 }), log: { info: vi.fn(), warn } }, { ...STYLED, dividerName: null }).run(guild as unknown as Guild);
    expect(guild.roles.setPositions).not.toHaveBeenCalled();
    expect(result.sorted).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("move the bot's role above"));
  });

  it("deletes the divider it made when the guild roles are turned off", async () => {
    const storage = memoryStorage([{ gameGuildId: "7", roleId: "r7", name: "🛡️・Sand" }], { enabled: false, minMembers: null });
    storage.layoutRows.set("role-divider", "div");
    const { guild } = fakeGuild({ a: ["r7"] }, [{ id: "div", name: "───・🛡️ GUILDS・───" }, "r7"]);
    expect(await service({ storage, console: consoleWith([]) }, STYLED).run(guild as unknown as Guild)).toMatchObject({ deleted: 1 });
    expect(guild.roles.delete).toHaveBeenCalledWith("div", expect.any(String));
    expect(storage.layoutRows.has("role-divider")).toBe(false);
  });
});

describe("guild roles settings and /roles guilds (#70)", () => {
  it("reads the environment with safe defaults and refuses bad values", () => {
    expect(loadGuildRolesConfig({})).toEqual({ mode: "off", minMembers: 3, refreshMinutes: 5, emoji: "🛡️", roleEmoji: "", dividerName: "───・🛡️ GUILDS・───" });
    expect(loadGuildRolesConfig({ GUILD_ROLES: "remove", GUILD_ROLES_MIN_MEMBERS: "10", GUILD_ROLES_REFRESH_MINUTES: "2", GUILD_ROLES_EMOJI: "none", GUILD_ROLES_DIVIDER: " ═══・ 🏰 GUILDS ・═══ " }))
      .toEqual({ mode: "remove", minMembers: 10, refreshMinutes: 2, emoji: null, roleEmoji: null, dividerName: "═══・ 🏰 GUILDS ・═══" });
    expect(loadGuildRolesConfig({ GUILD_ROLES_DIVIDER: "off", GUILD_ROLES_EMOJI: "🏰" })).toMatchObject({ emoji: "🏰", dividerName: null });
    expect(() => loadGuildRolesConfig({ GUILD_ROLES_EMOJI: "x".repeat(11) })).toThrow(/GUILD_ROLES_EMOJI/);
    expect(() => loadGuildRolesConfig({ GUILD_ROLES_DIVIDER: "x".repeat(101) })).toThrow(/GUILD_ROLES_DIVIDER/);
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
    const base = { created: 1, renamed: 0, deleted: 2, added: 3, removed: 0, pending: 0, recolored: 0, sorted: false };
    const texts = [
      describePass({ ...base, status: "done" }), describePass({ ...base, status: "done", pending: 1 }), describePass({ ...base, status: "done", pending: 4 }),
      describePass({ ...base, status: "busy" }), describePass({ ...base, status: "off" }), describePass({ ...base, status: "no-permission" }), describePass({ ...base, status: "console-unavailable" }),
    ];
    expect(texts[0]).toBe("Guild roles updated: 1 created, 0 renamed, 2 deleted, 3 given and 0 taken.");
    for (const text of texts) expect(translate("de", text), text).not.toBe(text);
  });
});
