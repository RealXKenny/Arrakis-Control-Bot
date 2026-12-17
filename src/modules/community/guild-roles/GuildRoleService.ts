import { PermissionFlagsBits, type Client, type Guild, type GuildMember } from "discord.js";

import type { GuildRolesConfig } from "../../../infrastructure/config/guildRoles.js";
import type { GuildRoleSettings, GuildRoleStorage } from "../../../infrastructure/database/roles/GuildRoleRepository.js";
import type { DiscordAdapterPlayerState } from "../../../infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { planGuildRoles, type GameGuild, type GuildRolePlan, type MemberLink, type PlanMember } from "./guildRolePlan.js";

/**
 * Guild roles (#70): keeps one Discord role per in-game guild and gives it to members whose linked character is on
 * that guild's roster. Runs on shard 0 every `GUILD_ROLES_REFRESH_MINUTES` (default 5).
 *
 * Each pass reads every guild and roster fresh from the Console; if any of that fails the pass changes nothing, so a
 * Console outage never strips roles. Player links come from the Discord Adapter, one member at a time, and are cached
 * for `LINK_TTL_MS`; a pass refreshes at most `LINK_LOOKUPS_PER_PASS` of them (never-read members first), so a large
 * server is covered over a few passes without flooding the adapter. A guild change therefore reaches Discord on the
 * next pass, within the 10 minutes the roadmap promises; a brand-new link can take up to the cache time.
 *
 * Discord writes are capped per pass (`MAX_ROLE_WRITES`, `MAX_MEMBER_WRITES`); whatever is left waits for the next
 * pass. Passes for one server never overlap (a busy guard), and only roles recorded in `bot_guild_roles` are touched.
 */
export const LINK_TTL_MS = 30 * 60_000;
export const LINK_LOOKUPS_PER_PASS = 150;
const LINK_CONCURRENCY = 4;
const ROSTER_CONCURRENCY = 3;
const GUILD_PAGE_SIZE = 100;
const MAX_GUILD_PAGES = 10;
const MAX_ROSTERS = 300;
const MAX_ROLE_WRITES = 10;
const MAX_MEMBER_WRITES = 100;
const REASON = "Guild roles: in-game guild membership";
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface GuildRoleDeps {
  /** Console reads (`client.duneApi.call`). */
  console: { call(method: "GET", route: string, options?: { query?: Record<string, string | number>; routeParams?: Record<string, string> }): Promise<unknown> };
  /** Player link reads (`client.discordAdapter`). */
  adapter: { getCurrentPlayer(actor: { userId: string; commandName: string }): Promise<DiscordAdapterPlayerState | null> } | null;
  storage: GuildRoleStorage;
  log: { info(message: string): void; warn(message: string, error?: unknown): void };
  now?: () => number;
}

export interface GuildRolePassResult {
  status: "done" | "off" | "busy" | "console-unavailable" | "no-permission";
  created: number;
  renamed: number;
  deleted: number;
  added: number;
  removed: number;
  /** Changes left for the next pass because of the per-pass caps or Discord refusals. */
  pending: number;
}

const empty = (status: GuildRolePassResult["status"]): GuildRolePassResult => ({ status, created: 0, renamed: 0, deleted: 0, added: 0, removed: 0, pending: 0 });

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Console list answers come as an array, `{ rows }` or `{ data }`. */
export function consoleRows(response: unknown): Record<string, unknown>[] {
  const rows = Array.isArray(response) ? response : record(response) ? (Array.isArray(response.rows) ? response.rows : response.data) : null;
  return Array.isArray(rows) ? rows.filter(record) : [];
}

const idText = (value: unknown): string | null => {
  if (typeof value === "number" && (!Number.isSafeInteger(value) || value < 0)) return null;
  return (typeof value === "string" || typeof value === "number") && ID.test(String(value)) ? String(value) : null;
};

/** Every player ID a roster row carries, the same fields the dashboard's guild tools read. */
export function rosterPlayerIds(row: Record<string, unknown>): string[] {
  return [row.player_id, row.playerId, row.pawnId, row.pawn_id, row.controllerId, row.controller_id].map(idText).filter((id): id is string => id !== null);
}

/** The member's link from the adapter's answer; a linked answer without a usable ID counts as unknown. */
export function linkFromPlayer(player: DiscordAdapterPlayerState | null): MemberLink {
  if (!player || player.linked !== true) return { state: "unlinked" };
  const ids = [player.pawnId, player.controllerId].map(idText).filter((id): id is string => id !== null);
  return ids.length ? { state: "linked", playerIds: ids } : { state: "unknown" };
}

export async function mapLimited<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export class GuildRoleService {
  private readonly links = new Map<string, { link: MemberLink; at: number }>();
  private readonly busy = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private lastResult: GuildRolePassResult | null = null;
  private lastPassAt: number | null = null;

  public constructor(private readonly client: Client, private readonly config: GuildRolesConfig, private readonly deps: GuildRoleDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  public initialize(): Promise<void> {
    return this.deps.storage.initialize();
  }

  /** Starts the passes on shard 0. `GUILD_ROLES=off` never starts; `remove` deletes the roles once and stops. */
  public start(): void {
    if (this.config.mode === "off" || !isPrimaryShard() || this.timer) return;
    const run = () => void this.runAll().catch((error: unknown) => this.deps.log.warn("Guild roles pass failed.", error));
    // First pass a minute after ready, when the member list is in.
    this.timer = setTimeout(() => {
      run();
      if (this.config.mode === "on") this.timer = setInterval(run, this.config.refreshMinutes * 60_000);
    }, 60_000);
  }

  public stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  public get mode(): GuildRolesConfig["mode"] {
    return this.config.mode;
  }

  public status(): { lastResult: GuildRolePassResult | null; lastPassAt: number | null } {
    return { lastResult: this.lastResult, lastPassAt: this.lastPassAt };
  }

  /** The settings in force for a server: staff's choice from `/roles guilds`, else the environment. */
  public async effectiveSettings(guildId: string): Promise<{ enabled: boolean; minMembers: number; stored: GuildRoleSettings }> {
    const stored = await this.deps.storage.settings(guildId);
    return {
      enabled: this.config.mode === "on" && (stored.enabled ?? true),
      minMembers: stored.minMembers ?? this.config.minMembers,
      stored,
    };
  }

  public saveSettings(guildId: string, settings: GuildRoleSettings, actorId: string): Promise<void> {
    return this.deps.storage.saveSettings(guildId, settings, actorId);
  }

  private async runAll(): Promise<void> {
    for (const guild of this.client.guilds.cache.values()) {
      if (!this.client.allowedGuildIds.includes(guild.id)) continue;
      const result = await this.run(guild);
      const changes = result.created + result.renamed + result.deleted + result.added + result.removed;
      if (changes) this.deps.log.info(`Guild roles in ${guild.name}: ${result.created} created, ${result.renamed} renamed, ${result.deleted} deleted, ${result.added} given, ${result.removed} taken${result.pending ? `, ${result.pending} left for the next pass` : ""}.`);
    }
  }

  /** One pass for one server. Also run by `/roles guilds action:sync`. */
  public async run(guild: Guild): Promise<GuildRolePassResult> {
    if (this.busy.has(guild.id)) return empty("busy");
    this.busy.add(guild.id);
    try {
      const result = await this.pass(guild);
      this.lastResult = result;
      this.lastPassAt = this.now();
      return result;
    } finally {
      this.busy.delete(guild.id);
    }
  }

  private async pass(guild: Guild): Promise<GuildRolePassResult> {
    if (this.config.mode === "off") return empty("off");
    const me = guild.members.me;
    if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
      this.deps.log.warn(`Guild roles need the Manage Roles permission in ${guild.name}.`);
      return empty("no-permission");
    }
    const managed = await this.deps.storage.list(guild.id);
    const settings = await this.effectiveSettings(guild.id);
    const existingRoleIds = new Set(managed.map((role) => role.roleId).filter((id) => guild.roles.cache.has(id)));

    let guilds: GameGuild[] = [];
    let members: PlanMember[] = [];
    if (settings.enabled) {
      try {
        guilds = await this.readGameGuilds(settings.minMembers);
      } catch (error: unknown) {
        this.deps.log.warn("Guild roles skipped this pass: the Console guild list could not be read.", error);
        return empty("console-unavailable");
      }
      const roster = guild.members.cache.filter((member) => !member.user.bot);
      await this.refreshLinks([...roster.keys()]);
      members = roster.map((member) => ({ userId: member.id, link: this.linkOf(member.id), roleIds: new Set(member.roles.cache.keys()) }));
    }
    const plan = planGuildRoles({ enabled: settings.enabled, minMembers: settings.minMembers, guilds, members, managed, existingRoleIds });
    return this.apply(guild, plan);
  }

  /** Every guild and the rosters of those big enough; throws when any read fails, so the pass changes nothing. */
  private async readGameGuilds(minMembers: number): Promise<GameGuild[]> {
    const listed: Array<{ id: string; name: string; count: number | null }> = [];
    for (let page = 0; page < MAX_GUILD_PAGES; page += 1) {
      const rows = consoleRows(await this.deps.console.call("GET", "/api/guilds", { query: { page, pageSize: GUILD_PAGE_SIZE } }));
      for (const row of rows) {
        const id = idText(row.guild_id ?? row.guildId ?? row.id);
        const name = row.guild_name ?? row.guildName ?? row.name;
        const count = Number(row.member_count ?? row.memberCount);
        if (id && typeof name === "string") listed.push({ id, name, count: Number.isSafeInteger(count) && count >= 0 ? count : null });
      }
      if (rows.length < GUILD_PAGE_SIZE) break;
    }
    // A listed member count below the minimum saves reading that roster; without a count the roster decides.
    const candidates = listed.filter((entry) => entry.count === null || entry.count >= minMembers);
    if (candidates.length > MAX_ROSTERS) this.deps.log.warn(`Guild roles read the first ${MAX_ROSTERS} of ${candidates.length} guild rosters.`);
    const read = candidates.slice(0, MAX_ROSTERS);
    const rosters = await mapLimited(read, ROSTER_CONCURRENCY, async (entry) =>
      new Set(consoleRows(await this.deps.console.call("GET", "/api/guilds/{guildId}/members", { routeParams: { guildId: entry.id } })).flatMap(rosterPlayerIds)));
    const byId = new Map(read.map((entry, index) => [entry.id, rosters[index]!]));
    return listed.map((entry) => ({ id: entry.id, name: entry.name, playerIds: byId.get(entry.id) ?? new Set<string>() }));
  }

  private linkOf(userId: string): MemberLink {
    return this.links.get(userId)?.link ?? { state: "unknown" };
  }

  /** Reads the oldest (never-read first) links, at most `LINK_LOOKUPS_PER_PASS`; a failed read keeps the old value. */
  private async refreshLinks(userIds: readonly string[]): Promise<void> {
    const adapter = this.deps.adapter;
    if (!adapter) return;
    const now = this.now();
    const present = new Set(userIds);
    for (const id of this.links.keys()) if (!present.has(id)) this.links.delete(id);
    const due = userIds
      .filter((id) => now - (this.links.get(id)?.at ?? -Infinity) >= LINK_TTL_MS)
      .sort((a, b) => (this.links.get(a)?.at ?? -1) - (this.links.get(b)?.at ?? -1))
      .slice(0, LINK_LOOKUPS_PER_PASS);
    let failures = 0;
    await mapLimited(due, LINK_CONCURRENCY, async (userId) => {
      try {
        this.links.set(userId, { link: linkFromPlayer(await adapter.getCurrentPlayer({ userId, commandName: "guild-roles" })), at: now });
      } catch {
        failures += 1;
      }
    });
    if (failures) this.deps.log.warn(`Guild roles could not read ${failures} player link${failures === 1 ? "" : "s"}; those members keep their roles for now.`);
  }

  private async apply(guild: Guild, plan: GuildRolePlan): Promise<GuildRolePassResult> {
    const result = empty("done");
    for (const role of plan.forget) await this.deps.storage.forget(guild.id, role.gameGuildId);
    let roleWrites = 0;
    const roleOf = new Map((await this.deps.storage.list(guild.id)).map((role) => [role.gameGuildId, role.roleId]));

    for (const role of plan.remove) {
      if (roleWrites >= MAX_ROLE_WRITES) { result.pending += 1; continue; }
      roleWrites += 1;
      try {
        await guild.roles.delete(role.roleId, REASON);
      } catch (error: unknown) {
        // 10011: already gone, which is what we wanted.
        if (!(record(error) && error.code === 10011)) { this.deps.log.warn(`Could not delete the guild role ${role.name}.`, error); result.pending += 1; continue; }
      }
      await this.deps.storage.forget(guild.id, role.gameGuildId);
      roleOf.delete(role.gameGuildId);
      result.deleted += 1;
    }
    for (const role of plan.create) {
      if (roleWrites >= MAX_ROLE_WRITES) { result.pending += 1; continue; }
      roleWrites += 1;
      try {
        const created = await guild.roles.create({ name: role.name, permissions: [], mentionable: false, hoist: false, reason: REASON });
        if (await this.deps.storage.save(guild.id, { gameGuildId: role.gameGuildId, roleId: created.id, name: role.name })) {
          roleOf.set(role.gameGuildId, created.id);
          result.created += 1;
        } else {
          // Another pass recorded a role for this guild first: drop the duplicate rather than keep two.
          await created.delete(REASON).catch(() => undefined);
        }
      } catch (error: unknown) {
        this.deps.log.warn(`Could not create the guild role ${role.name}.`, error);
        result.pending += 1;
      }
    }
    for (const role of plan.rename) {
      if (roleWrites >= MAX_ROLE_WRITES) { result.pending += 1; continue; }
      roleWrites += 1;
      try {
        await guild.roles.edit(role.roleId, { name: role.name, reason: REASON });
        await this.deps.storage.rename(guild.id, role.gameGuildId, role.name);
        result.renamed += 1;
      } catch (error: unknown) {
        this.deps.log.warn(`Could not rename the guild role to ${role.name}.`, error);
        result.pending += 1;
      }
    }

    let memberWrites = 0;
    for (const change of plan.members) {
      const member: GuildMember | undefined = guild.members.cache.get(change.userId);
      if (!member) continue;
      const add = change.addGuildId ? roleOf.get(change.addGuildId) : undefined;
      for (const roleId of change.removeRoleIds) {
        if (memberWrites >= MAX_MEMBER_WRITES) { result.pending += 1; continue; }
        memberWrites += 1;
        try {
          await member.roles.remove(roleId, REASON);
          result.removed += 1;
        } catch (error: unknown) {
          this.deps.log.warn(`Could not take a guild role from ${member.user.tag}.`, error);
          result.pending += 1;
        }
      }
      if (!add) {
        // The role could not be created this pass; the member gets it next time.
        if (change.addGuildId) result.pending += 1;
        continue;
      }
      if (memberWrites >= MAX_MEMBER_WRITES) { result.pending += 1; continue; }
      memberWrites += 1;
      try {
        await member.roles.add(add, REASON);
        result.added += 1;
      } catch (error: unknown) {
        this.deps.log.warn(`Could not give a guild role to ${member.user.tag}.`, error);
        result.pending += 1;
      }
    }
    return result;
  }
}
