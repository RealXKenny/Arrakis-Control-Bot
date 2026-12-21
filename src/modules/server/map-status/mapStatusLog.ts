import type { Client } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import type { DuneApi } from "../../../infrastructure/http/dune-console/DuneApi.js";
import { isRecord } from "../../../shared/validation/isRecord.js";
import { safeLogText } from "../../audit/logStyle.js";

const logger = createLogger("SERVER");

const POLL_INTERVAL_MS = 60_000;
const MAX_CHANGES = 15;

interface MapWorld {
  name: string;
  status: string;
}

type MapSnapshot = Map<string, MapWorld>;

/**
 * The worlds in `GET /api/map/status` (`data.partitions`, RedBlink Console), keyed by partition. Null when the answer
 * lists none, which is what a failed status command looks like; that must not read as every map stopping.
 */
function readMapSnapshot(response: unknown): MapSnapshot | null {
  if (!isRecord(response) || !isRecord(response.data) || !Array.isArray(response.data.partitions)) return null;
  const worlds: MapSnapshot = new Map();
  for (const row of response.data.partitions) {
    if (!isRecord(row) || typeof row.map !== "string" || typeof row.status !== "string") continue;
    const key = String(row.partitionId ?? `${row.map}:${String(row.dimension)}`);
    const label = typeof row.label === "string" && row.label && row.label !== row.map ? ` · ${row.label}` : "";
    worlds.set(key, { name: `${row.map}${label}`, status: row.status });
  }
  return worlds.size ? worlds : null;
}

function statusDot(status: string): string {
  if (status === "Ready") return "🟢";
  return status === "Not Running" ? "🔴" : "🟡";
}

/** One line per world whose status differs from the last read. */
function mapChanges(before: MapSnapshot, after: MapSnapshot): string[] {
  const lines: string[] = [];
  for (const [key, world] of after) {
    const previous = before.get(key)?.status;
    if (previous === world.status) continue;
    lines.push(`${statusDot(world.status)} **${safeLogText(world.name, 100)}** · ${previous ? `${safeLogText(previous, 40)} → ` : "New: "}${safeLogText(world.status, 40)}`);
  }
  for (const [key, world] of before) {
    if (!after.has(key)) lines.push(`🔴 **${safeLogText(world.name, 100)}** · No longer listed`);
  }
  return lines;
}

interface MapLogDeps {
  api: Pick<DuneApi, "call">;
  send(lines: string[]): Promise<unknown>;
}

/** One poller: the first good read is the baseline, later reads report what changed. */
function createMapStatusPoll({ api, send }: MapLogDeps): () => Promise<void> {
  let last: MapSnapshot | undefined;
  let busy = false;
  let failing = false;
  return async () => {
    if (busy) return;
    busy = true;
    try {
      const next = readMapSnapshot(await api.call("GET", "/api/map/status"));
      failing = false;
      if (!next) return;
      const changes = last ? mapChanges(last, next) : [];
      last = next;
      if (!changes.length) return;
      const shown = changes.slice(0, MAX_CHANGES);
      if (changes.length > shown.length) shown.push(`…and ${changes.length - shown.length} more.`);
      await send(shown);
    } catch (error: unknown) {
      // Warn once per outage, not once a minute.
      if (!failing) logger.warn("Unable to read map status for the map log (the Console API key needs maps:read).", error);
      failing = true;
    } finally {
      busy = false;
    }
  };
}

/** Starts the map log on shard 0 when `MAP_LOG_CHANNEL_ID` is set. */
function startMapStatusLog(client: Client): NodeJS.Timeout | undefined {
  const channelId = client.auditLogger?.channels.map;
  if (!channelId || !client.duneApi || (client.shard && !client.shard.ids.includes(0))) return undefined;
  const poll = createMapStatusPoll({ api: client.duneApi, send: (lines) => client.auditLogger.sendTo(channelId, "Map status changed", lines) });
  void poll();
  return setInterval(() => void poll(), POLL_INTERVAL_MS);
}

export { createMapStatusPoll, mapChanges, readMapSnapshot, startMapStatusLog };
