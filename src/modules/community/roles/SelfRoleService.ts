import { PermissionFlagsBits, type Client, type Guild } from "discord.js";

import type { SelfRoleStorage } from "../../../infrastructure/database/roles/SelfRoleRepository.js";
import { getConfiguredStaffRoleIds } from "../../../support/access/staffAccess.js";
import { mergeSelfRoles, resolveCatalog, type CatalogContext, type ResolvedCatalog } from "./roleCatalog.js";
import { getDefaultRoleEntries, type SelfRoleEntry } from "./selfAssignableRoles.js";

interface SelfRoleLogger {
  warn(message: string, error?: unknown): void;
}

type RemoveResult = "removed" | "hidden" | "not-found";

/** Waits for a burst of role edits (such as dragging roles around) to settle before editing the panel once. */
const REFRESH_DELAY_MS = 5_000;

function catalogContext(guild: Guild): CatalogContext {
  const me = guild.members.me;
  return {
    guildId: guild.id,
    role: (roleId) => {
      const role = guild.roles.cache.get(roleId);
      return role ? { id: role.id, name: role.name, managed: role.managed, position: role.position, permissions: role.permissions.bitfield } : undefined;
    },
    botHighestPosition: me?.roles.highest.position ?? 0,
    botCanManageRoles: me?.permissions.has(PermissionFlagsBits.ManageRoles) ?? false,
    protectedRoleIds: new Set(getConfiguredStaffRoleIds()),
  };
}

/**
 * The self-assignable role catalog: the built-in `ROLE_*_ID` roles plus the ones staff manage with `/roles`.
 * Without PostgreSQL only the built-in roles are offered and `/roles add` and `/roles remove` are refused.
 */
class SelfRoleService {
  private refreshTimer: NodeJS.Timeout | null = null;

  public constructor(
    private readonly client: Client,
    private readonly storage: SelfRoleStorage | undefined,
    private readonly refreshPanel: () => Promise<void>,
    private readonly logger: SelfRoleLogger,
  ) {}

  public get persistent(): boolean {
    return Boolean(this.storage);
  }

  public async initialize(): Promise<void> {
    await this.storage?.initialize();
  }

  public async entries(guildId: string): Promise<SelfRoleEntry[]> {
    return mergeSelfRoles(getDefaultRoleEntries(), this.storage ? await this.storage.list(guildId) : []);
  }

  /** What members of this guild can pick right now, read fresh each time so a click never uses a stale list. */
  public async catalog(guild: Guild): Promise<ResolvedCatalog> {
    return resolveCatalog(await this.entries(guild.id), catalogContext(guild));
  }

  public async add(guildId: string, role: { roleId: string; category: string; emoji: string | null; description: string | null; minLevel?: number }): Promise<void> {
    if (!this.storage) throw new Error("Self-assignable roles need DATABASE_URL to be changed from Discord.");
    await this.storage.save(guildId, role);
    this.scheduleRefresh();
  }

  public async remove(guildId: string, roleId: string): Promise<RemoveResult> {
    if (!this.storage) throw new Error("Self-assignable roles need DATABASE_URL to be changed from Discord.");
    const builtIn = getDefaultRoleEntries().find((entry) => entry.roleId === roleId);
    if (builtIn) {
      // A built-in role comes back from the environment on every start, so it is hidden instead of deleted.
      await this.storage.hide(guildId, roleId, builtIn.category);
      this.scheduleRefresh();
      return "hidden";
    }
    const deleted = await this.storage.delete(guildId, roleId);
    if (deleted) this.scheduleRefresh();
    return deleted ? "removed" : "not-found";
  }

  /** True when this role is on the panel's list, so editing or deleting it should update the panel. */
  public async tracks(guildId: string, roleId: string): Promise<boolean> {
    return (await this.entries(guildId)).some((entry) => entry.roleId === roleId);
  }

  public scheduleRefresh(): void {
    if (!this.client.discordRolePanelChannelId) return;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    // Dev note: Like a sandworm, the panel only surfaces once the drumming stops.
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      this.refreshPanel().catch((error: unknown) => this.logger.warn("The role panel could not be updated after a role change.", error));
    }, REFRESH_DELAY_MS);
    this.refreshTimer.unref();
  }

  public destroy(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }
}

export { REFRESH_DELAY_MS, SelfRoleService, catalogContext, type RemoveResult };
