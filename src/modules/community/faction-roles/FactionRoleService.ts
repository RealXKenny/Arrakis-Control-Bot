import { PermissionFlagsBits, type Client, type Guild, type GuildMember } from "discord.js";

import type { FactionRolesConfig } from "../../../infrastructure/config/factionRoles.js";
import type { FactionRoleStorage } from "../../../infrastructure/database/roles/FactionRoleRepository.js";
import { createBackgroundActorContext } from "../../../shared/actors/createActorContext.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { linkFromPlayer, mapLimited, type GuildRoleDeps } from "../guild-roles/GuildRoleService.js";
import type { MemberLink } from "../guild-roles/guildRolePlan.js";
import { factionSide, planFactionRoles, type FactionPlanMember, type FactionRolePlan, type FactionSide, type House } from "./factionRolePlan.js";

/**
 * Faction roles (#71): keeps an Atreides and a Harkonnen role and gives each linked member the role of the House they
 * have more reputation with, matching the dashboard's faction bar. Members can hide theirs with `/factions role:hide`.
 * Runs on shard 0 every `FACTION_ROLES_REFRESH_MINUTES` (default 10).
 *
 * Links come from the Discord Adapter (cached `LINK_TTL_MS`) and reputation from the Console
 * (`GET /api/players/{id}/factions`, cached `SIDE_TTL_MS`), each at most `LOOKUPS_PER_PASS` a pass with oldest first,
 * so a large server is covered over a few passes without flooding either service. A failed read keeps what the
 * member had, so an outage never strips roles. A faction change reaches Discord within one cache time plus one pass.
 * Only the two roles recorded in `bot_faction_roles` are ever touched.
 */
export const LINK_TTL_MS = 30 * 60_000;
export const LINK_FAILURE_RETRY_MS = 5 * 60_000;
export const SIDE_TTL_MS = 15 * 60_000;
export const LOOKUPS_PER_PASS = 150;
const CONCURRENCY = 4;
const MAX_MEMBER_WRITES = 100;
const REASON = "Faction roles: faction reputation";
/** The faction bar's colours (dashboard `FACTION_TONES`), so the roles look like the bar. */
export const HOUSE_ROLES: Record<House, { name: string; color: number }> = {
  atreides: { name: "Atreides", color: 0x6f9a7c },
  harkonnen: { name: "Harkonnen", color: 0xb45f52 },
};

export interface FactionRoleDeps {
  console: GuildRoleDeps["console"];
  adapter: GuildRoleDeps["adapter"];
  storage: FactionRoleStorage;
  log: GuildRoleDeps["log"];
  now?: () => number;
}

export interface FactionRolePassResult {
  status: "done" | "off" | "busy" | "no-permission";
  created: number;
  deleted: number;
  added: number;
  removed: number;
  /** Changes left for the next pass because of the per-pass cap or Discord refusals. */
  pending: number;
}

const empty = (status: FactionRolePassResult["status"]): FactionRolePassResult => ({ status, created: 0, deleted: 0, added: 0, removed: 0, pending: 0 });
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export class FactionRoleService {
  private readonly links = new Map<string, { link: MemberLink; at: number }>();
  private readonly linkFailures = new Map<string, number>();
  private readonly sides = new Map<string, { side: FactionSide; at: number }>();
  private readonly busy = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private lastResult: FactionRolePassResult | null = null;
  private lastPassAt: number | null = null;

  public constructor(private readonly client: Client, private readonly config: FactionRolesConfig, private readonly deps: FactionRoleDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  public initialize(): Promise<void> {
    return this.deps.storage.initialize();
  }

  /** Starts the passes on shard 0. `FACTION_ROLES=off` never starts; `remove` deletes the roles once and stops. */
  public start(): void {
    if (this.config.mode === "off" || !isPrimaryShard() || this.timer) return;
    const run = () => void this.runAll().catch((error: unknown) => this.deps.log.warn("Faction roles pass failed.", error));
    // First pass two minutes after ready, after the member list is in and clear of the guild roles' first pass.
    this.timer = setTimeout(() => {
      run();
      if (this.config.mode === "on") this.timer = setInterval(run, this.config.refreshMinutes * 60_000);
    }, 120_000);
  }

  public stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  public get mode(): FactionRolesConfig["mode"] {
    return this.config.mode;
  }

  public status(): { lastResult: FactionRolePassResult | null; lastPassAt: number | null } {
    return { lastResult: this.lastResult, lastPassAt: this.lastPassAt };
  }

  /** Whether faction roles run for a server: staff's choice from `/roles factions`, else the environment. */
  public async enabled(guildId: string): Promise<boolean> {
    return this.config.mode === "on" && ((await this.deps.storage.enabled(guildId)) ?? true);
  }

  public saveEnabled(guildId: string, enabled: boolean, actorId: string): Promise<void> {
    return this.deps.storage.saveEnabled(guildId, enabled, actorId);
  }

  public async isHidden(guildId: string, userId: string): Promise<boolean> {
    return (await this.deps.storage.hidden(guildId)).has(userId);
  }

  /**
   * `/factions role:hide|show`. Hiding takes the member's faction role away at once; showing reads their faction fresh
   * and gives it back when the roles exist. Returns the House now shown, if any.
   */
  public async setHidden(guild: Guild, member: GuildMember, hidden: boolean): Promise<{ shown: House | null }> {
    await this.deps.storage.setHidden(guild.id, member.id, hidden);
    if (this.config.mode !== "on" || !guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles)) return { shown: null };
    const managed = (await this.deps.storage.list(guild.id)).filter((role) => guild.roles.cache.has(role.roleId));
    if (hidden) {
      for (const role of managed) if (member.roles.cache.has(role.roleId)) await member.roles.remove(role.roleId, REASON);
      return { shown: null };
    }
    if (!(await this.enabled(guild.id))) return { shown: null };
    this.links.delete(member.id);
    this.sides.delete(member.id);
    await this.refresh(guild.id, [member]);
    const plan = planFactionRoles({ enabled: true, managed, existingRoleIds: new Set(managed.map((role) => role.roleId)), members: [this.planMember(member, new Set())] });
    const change = plan.members[0];
    const roleId = change?.add ? managed.find((role) => role.house === change.add)?.roleId : undefined;
    for (const id of change?.removeRoleIds ?? []) await member.roles.remove(id, REASON);
    if (roleId) await member.roles.add(roleId, REASON);
    const side = this.sides.get(member.id)?.side;
    return { shown: side === "atreides" || side === "harkonnen" ? side : null };
  }

  private async runAll(): Promise<void> {
    for (const guild of this.client.guilds.cache.values()) {
      if (!this.client.allowedGuildIds.includes(guild.id)) continue;
      const result = await this.run(guild);
      const changes = result.created + result.deleted + result.added + result.removed;
      if (changes) this.deps.log.info(`Faction roles in ${guild.name}: ${result.created} created, ${result.deleted} deleted, ${result.added} given, ${result.removed} taken${result.pending ? `, ${result.pending} left for the next pass` : ""}.`);
    }
  }

  /** One pass for one server. Also run by `/roles factions action:sync`. */
  public async run(guild: Guild): Promise<FactionRolePassResult> {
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

  private planMember(member: GuildMember, hidden: ReadonlySet<string>): FactionPlanMember {
    const link = this.links.get(member.id)?.link;
    const side: FactionPlanMember["side"] = !link || link.state === "unknown" ? null : link.state === "unlinked" ? "unlinked" : this.sides.get(member.id)?.side ?? null;
    return { userId: member.id, side, hidden: hidden.has(member.id), roleIds: new Set(member.roles.cache.keys()) };
  }

  private async pass(guild: Guild): Promise<FactionRolePassResult> {
    if (this.config.mode === "off") return empty("off");
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
      this.deps.log.warn(`Faction roles need the Manage Roles permission in ${guild.name}.`);
      return empty("no-permission");
    }
    const managed = await this.deps.storage.list(guild.id);
    const enabled = await this.enabled(guild.id);
    let members: FactionPlanMember[] = [];
    if (enabled) {
      const roster = [...guild.members.cache.values()].filter((member) => !member.user.bot);
      await this.refresh(guild.id, roster);
      const hidden = await this.deps.storage.hidden(guild.id);
      members = roster.map((member) => this.planMember(member, hidden));
    }
    const plan = planFactionRoles({ enabled, managed, existingRoleIds: new Set(managed.map((role) => role.roleId).filter((id) => guild.roles.cache.has(id))), members });
    return this.apply(guild, plan);
  }

  /** Oldest-first link and reputation reads, each capped per pass; a failed read keeps the previous value. */
  private async refresh(guildId: string, members: readonly GuildMember[]): Promise<void> {
    const now = this.now();
    const userIds = members.map((member) => member.id);
    const memberById = new Map(members.map((member) => [member.id, member]));
    const present = new Set(userIds);
    for (const cache of [this.links, this.sides]) for (const id of cache.keys()) if (!present.has(id)) cache.delete(id);
    for (const id of this.linkFailures.keys()) if (!present.has(id)) this.linkFailures.delete(id);
    const due = <T>(cache: Map<string, { at: number } & T>, ttl: number, ids: readonly string[]) => ids
      .filter((id) => now - (cache.get(id)?.at ?? -Infinity) >= ttl)
      .sort((a, b) => (cache.get(a)?.at ?? -1) - (cache.get(b)?.at ?? -1))
      .slice(0, LOOKUPS_PER_PASS);
    let failures = 0;
    const adapter = this.deps.adapter;
    if (adapter) {
      const dueLinks = userIds
        .filter((id) => {
          const failedAt = this.linkFailures.get(id);
          if (failedAt !== undefined) return now - failedAt >= LINK_FAILURE_RETRY_MS;
          return now - (this.links.get(id)?.at ?? -Infinity) >= LINK_TTL_MS;
        })
        .sort((a, b) => (this.links.get(a)?.at ?? -1) - (this.links.get(b)?.at ?? -1))
        .slice(0, LOOKUPS_PER_PASS);
      await mapLimited(dueLinks, CONCURRENCY, async (userId) => {
        try {
          const member = memberById.get(userId);
          if (!member) return;
          const actor = createBackgroundActorContext(guildId, member, "faction-roles");
          const link = linkFromPlayer(await adapter.getCurrentPlayer(actor));
          this.linkFailures.delete(userId);
          this.links.set(userId, { link, at: now });
        } catch {
          this.linkFailures.set(userId, now);
          failures += 1;
        }
      });
    }
    const linked = userIds.filter((id) => this.links.get(id)?.link.state === "linked");
    await mapLimited(due(this.sides, SIDE_TTL_MS, linked), CONCURRENCY, async (userId) => {
      const link = this.links.get(userId)?.link;
      const playerId = link?.state === "linked" ? link.playerIds[0] : undefined;
      if (!playerId) return;
      try {
        const side = factionSide(await this.deps.console.call("GET", "/api/players/{playerId}/factions", { routeParams: { playerId } }));
        if (side) this.sides.set(userId, { side, at: now });
        else failures += 1;
      } catch {
        failures += 1;
      }
    });
    if (failures) this.deps.log.warn(`Faction roles could not read ${failures} link${failures === 1 ? "" : "s"} or faction standing${failures === 1 ? "" : "s"}; those members keep their roles for now.`);
  }

  private async apply(guild: Guild, plan: FactionRolePlan): Promise<FactionRolePassResult> {
    const result = empty("done");
    for (const house of plan.forget) await this.deps.storage.forget(guild.id, house);
    for (const role of plan.remove) {
      try {
        await guild.roles.delete(role.roleId, REASON);
      } catch (error: unknown) {
        // 10011: already gone, which is what we wanted.
        if (!(record(error) && error.code === 10011)) { this.deps.log.warn(`Could not delete the ${HOUSE_ROLES[role.house].name} faction role.`, error); result.pending += 1; continue; }
      }
      await this.deps.storage.forget(guild.id, role.house);
      result.deleted += 1;
    }
    const roleOf = new Map((await this.deps.storage.list(guild.id)).filter((role) => guild.roles.cache.has(role.roleId)).map((role) => [role.house, role.roleId]));
    for (const house of plan.create) {
      try {
        const created = await guild.roles.create({ name: HOUSE_ROLES[house].name, colors: { primaryColor: HOUSE_ROLES[house].color }, permissions: [], mentionable: false, hoist: false, reason: REASON });
        if (await this.deps.storage.save(guild.id, { house, roleId: created.id })) {
          roleOf.set(house, created.id);
          result.created += 1;
        } else {
          // Another pass recorded a role for this House first: drop the duplicate rather than keep two.
          await created.delete(REASON).catch(() => undefined);
        }
      } catch (error: unknown) {
        this.deps.log.warn(`Could not create the ${HOUSE_ROLES[house].name} faction role.`, error);
        result.pending += 1;
      }
    }
    let writes = 0;
    for (const change of plan.members) {
      const member = guild.members.cache.get(change.userId);
      if (!member) continue;
      const steps: Array<["add" | "remove", string]> = change.removeRoleIds.map((id) => ["remove", id]);
      const add = change.add ? roleOf.get(change.add) : undefined;
      if (add) steps.push(["add", add]);
      else if (change.add) result.pending += 1;
      for (const [kind, roleId] of steps) {
        if (writes >= MAX_MEMBER_WRITES) { result.pending += 1; continue; }
        writes += 1;
        try {
          if (kind === "add") { await member.roles.add(roleId, REASON); result.added += 1; }
          else { await member.roles.remove(roleId, REASON); result.removed += 1; }
        } catch (error: unknown) {
          this.deps.log.warn(`Could not ${kind === "add" ? "give a faction role to" : "take a faction role from"} ${member.user.tag}.`, error);
          result.pending += 1;
        }
      }
    }
    return result;
  }
}
