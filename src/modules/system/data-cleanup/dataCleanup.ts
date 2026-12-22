import { easternDayAndHour } from "../../../shared/time/eastern.js";
import type { Client } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { loadDataCleanupConfig, type DataCleanupConfig } from "../../../infrastructure/config/dataCleanup.js";
import type { CleanupKind, DataCleanupStorage } from "../../../infrastructure/database/maintenance/DataCleanupRepository.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";

/**
 * Automatic cleanup of old data (#144, June 2027 roadmap). Once a day, in the configured quiet hour (New York time), the primary
 * shard removes finished records past their keep period: ended giveaways, closed polls, closed `/lfg` posts and old
 * staff broadcasts. Live data (open giveaways, polls and groups, reminders that are still due) is never touched, and
 * finished reminders need no cleanup because the reminder tick deletes each one as it is sent.
 *
 * The run is claimed by a row per UTC day in `bot_data_cleanup_runs` before anything is deleted, so it runs once a
 * day even with several processes or a restart inside the hour. A day the bot is down for the whole hour is skipped;
 * the next day's run removes everything that is due by then, so nothing is lost. Deletes go in small batches (each a
 * short statement), capped per kind and run, so a large backlog is spread over a few nights instead of one long lock.
 */

/** How often the hour is checked. Ten minutes leaves six chances inside the cleanup hour. */
const CHECK_MS = 10 * 60_000;
/** Rows per delete statement and batches per kind and run: at most 20,000 rows of a kind a night. */
const BATCH_ROWS = 500;
const MAX_BATCHES = 40;
/** Run records are kept this long, enough to see a quarter of history. */
const RUN_KEEP_DAYS = 90;
const DAY_MS = 86_400_000;

const KIND_DAYS: Record<CleanupKind, keyof Omit<DataCleanupConfig, "hour">> = {
  giveaways: "giveawaysDays",
  polls: "pollsDays",
  lfg: "lfgDays",
  broadcasts: "broadcastsDays",
};

export interface CleanupResult {
  day: string;
  removed: Partial<Record<CleanupKind, number>>;
  failed: CleanupKind[];
}

interface CleanupDeps {
  storage: DataCleanupStorage;
  config: DataCleanupConfig;
  log: { info(message: string): void; warn(message: string, error?: unknown): void };
  now?: () => number;
}

/** The New York day of a time, as `YYYY-MM-DD`. */
export function cleanupDay(ms: number): string {
  return easternDayAndHour(ms).day;
}

/** "3 giveaways, 12 polls" or "nothing"; kinds kept forever or with nothing due are left out. */
export function describeRemoved(removed: Partial<Record<CleanupKind, number>>): string {
  const parts = (Object.entries(removed) as Array<[CleanupKind, number]>).filter(([, count]) => count > 0).map(([kind, count]) => `${count} ${kind === "lfg" ? "LFG posts" : kind}`);
  return parts.length ? parts.join(", ") : "nothing";
}

/**
 * One check. Resolves null when it is not the cleanup hour or today already ran. Each kind is cleaned on its own: a
 * failed kind is logged and recorded, and the others still run.
 */
export function createDataCleanupTick(deps: CleanupDeps): () => Promise<CleanupResult | null> {
  const now = deps.now ?? Date.now;
  let busy = false;
  return async () => {
    if (busy) return null;
    const started = now();
    if (easternDayAndHour(started).hour !== deps.config.hour) return null;
    busy = true;
    try {
      const day = cleanupDay(started);
      if (!(await deps.storage.claimDay(day))) return null;
      const removed: Partial<Record<CleanupKind, number>> = {};
      const failed: CleanupKind[] = [];
      for (const kind of Object.keys(KIND_DAYS) as CleanupKind[]) {
        const days = deps.config[KIND_DAYS[kind]];
        if (days < 1) continue;
        const cutoff = new Date(started - days * DAY_MS);
        let count = 0;
        try {
          for (let batch = 0; batch < MAX_BATCHES; batch++) {
            const deleted = await deps.storage.deleteBatch(kind, cutoff, BATCH_ROWS);
            count += deleted;
            if (deleted < BATCH_ROWS) break;
          }
          removed[kind] = count;
        } catch (error: unknown) {
          // What was removed before the failure stays removed; the rest is picked up tomorrow.
          removed[kind] = count;
          failed.push(kind);
          deps.log.warn(`Data cleanup could not finish removing old ${kind}; it tries again tomorrow.`, error);
        }
      }
      await deps.storage.finish(day, removed, failed.length ? `Failed: ${failed.join(", ")}` : null)
        .catch((error: unknown) => deps.log.warn("Data cleanup ran but its result could not be saved.", error));
      await deps.storage.pruneRuns(new Date(started - RUN_KEEP_DAYS * DAY_MS)).catch(() => undefined);
      deps.log.info(`Data cleanup for ${day} removed ${describeRemoved(removed)}.`);
      return { day, removed, failed };
    } finally {
      busy = false;
    }
  };
}

/**
 * Starts the daily cleanup on the primary shard. Off without PostgreSQL or with `DATA_CLEANUP_HOUR=off`. Returns the
 * timer for shutdown. The settings were checked at start (`BotApplication`), so this never throws on them.
 */
export function startDataCleanup(client: Client): NodeJS.Timeout | undefined {
  const storage = client.dataCleanup;
  if (!storage || !isPrimaryShard()) return undefined;
  const log = scopedLogger(client.logger, "DATABASE");
  const config = loadDataCleanupConfig();
  if (!config) return undefined;
  const tick = createDataCleanupTick({ storage, config, log });
  const run = (): void => {
    void tick().catch((error: unknown) => log.warn("Data cleanup could not start; it tries again in ten minutes.", error));
  };
  run();
  const timer = setInterval(run, CHECK_MS);
  timer.unref?.();
  return timer;
}
