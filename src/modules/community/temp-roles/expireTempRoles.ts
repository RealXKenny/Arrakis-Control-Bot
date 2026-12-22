import { RESTJSONErrorCodes, type Client } from "discord.js";

import type { TempRoleStorage } from "../../../infrastructure/database/temp-roles/TempRoleRepository.js";

const POLL_MS = 60_000;
const BATCH = 50;

/** The member left or the role is gone: there is nothing left to take back. */
const GONE = new Set<unknown>([RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownRole]);

/** Removes every temporary role whose time is up in this shard's servers. A failed removal is tried again next time. */
async function expireTempRoles(client: Client, storage: TempRoleStorage, warn: (message: string, error: unknown) => void, now = new Date()): Promise<number> {
  let removed = 0;
  for (const entry of await storage.due([...client.guilds.cache.keys()], now, BATCH)) {
    try {
      const member = await client.guilds.cache.get(entry.guildId)!.members.fetch(entry.userId);
      await member.roles.remove(entry.roleId, "Temporary role ended (/temprole)");
    } catch (error: unknown) {
      if (!GONE.has((error as { code?: unknown }).code)) {
        warn(`Could not take back a temporary role from ${entry.userId}; will retry.`, error);
        continue;
      }
    }
    await storage.remove(entry.guildId, entry.userId, entry.roleId);
    removed += 1;
  }
  return removed;
}

/** Checks once a minute. Returns the timer so shutdown can clear it. */
function startTempRoleExpiry(client: Client, storage: TempRoleStorage, warn: (message: string, error: unknown) => void): NodeJS.Timeout {
  let busy = false;
  const run = (): void => {
    if (busy || !client.isReady()) return;
    busy = true;
    void expireTempRoles(client, storage, warn).catch((error: unknown) => warn("Unable to check temporary roles; will retry.", error)).finally(() => { busy = false; });
  };
  const timer = setInterval(run, POLL_MS);
  timer.unref?.();
  return timer;
}

export { expireTempRoles, startTempRoleExpiry };
