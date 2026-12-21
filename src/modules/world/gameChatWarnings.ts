import type { Client } from "discord.js";
import { createLogger } from "../../client/logger.js";
import { readGameChatWarningKinds, type GameChatWarningKind } from "../../infrastructure/config/gameChatWarnings.js";

/**
 * Storm, Deep Desert wipe and reboot warnings in game chat (#92).
 *
 * The Discord storm and reboot alerts decide when a warning is due; the channel history there is the record of what
 * was sent, so a restart never warns twice. These game chat lines ride on that decision: the storm and reboot
 * alerters call {@link sendGameChatWarning} right after they post a new Discord warning, so game chat gets exactly the
 * same warning times and never a line Discord did not get. Each kind can be turned off with `GAME_CHAT_WARNINGS`.
 *
 * Lines go to every map on this shard's chat bridge routes through `DiscordGameChatBridge.sayInGame`, once, never
 * retried: a RabbitMQ publish that is not confirmed may still have reached the game, and a second copy would be worse
 * than a missing one. They are not mirrored to the Discord bridge channels, because the Discord alert already is.
 * Game chat shows plain text only, so times are relative ("in 30 minutes") rather than Discord timestamps.
 */

/** What the Discord alert just warned about; times are epoch milliseconds. */
export type GameChatWarning =
  | { source: "storm"; start: number; wipe?: number }
  | { source: "reboot"; at: number; wipe: boolean };

const logger = createLogger("GAME CHAT WARNINGS");

/** The kinds, or none with a logged warning when the setting is wrong, so a typo never stops the Discord alerts. */
export function safeGameChatWarningKinds(env: NodeJS.ProcessEnv = process.env): Set<GameChatWarningKind> {
  try {
    return readGameChatWarningKinds(env);
  } catch (error: unknown) {
    logger.warn(`Game chat warnings are off: ${error instanceof Error ? error.message : String(error)}`);
    return new Set();
  }
}

/** "in 30 minutes", "in 1 minute", "in 2 hours", "in 1 hour 15 minutes"; never less than a minute. */
export function formatIn(ms: number): string {
  const total = Math.max(1, Math.round(ms / 60_000));
  const unit = (value: number, word: string): string => `${value} ${word}${value === 1 ? "" : "s"}`;
  if (total < 60) return `in ${unit(total, "minute")}`;
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return minutes ? `in ${unit(hours, "hour")} ${unit(minutes, "minute")}` : `in ${unit(hours, "hour")}`;
}

/**
 * The game chat line for a warning, or null when every kind it covers is turned off. A storm warning carries the
 * wipe time when the Console knows it; a reboot warning is a wipe warning too on the weekly wipe day.
 */
export function buildGameChatWarning(warning: GameChatWarning, kinds: ReadonlySet<GameChatWarningKind>, now: number): string | null {
  if (warning.source === "storm") {
    const wipe = warning.wipe !== undefined && kinds.has("wipe") ? `the Deep Desert is wiped ${formatIn(warning.wipe - now)}: get your vehicles and loot out` : null;
    if (kinds.has("storm")) {
      return `Coriolis storm warning: the storm arrives ${formatIn(warning.start - now)}. ${wipe ? `Head for shelter; ${wipe}.` : "Head for shelter and secure your vehicles."}`;
    }
    return wipe ? `Deep Desert wipe warning: ${wipe}.` : null;
  }
  const when = formatIn(warning.at - now);
  if (warning.wipe && kinds.has("reboot") && kinds.has("wipe")) {
    return `Server reboot and Deep Desert wipe ${when}. Get your vehicles and loot out of the Deep Desert: anything left there is lost.`;
  }
  if (kinds.has("reboot")) return `Server reboot ${when}. Finish up and log out somewhere safe; the server is back a few minutes later.`;
  if (warning.wipe && kinds.has("wipe")) return `Deep Desert wipe at the server reboot ${when}: get your vehicles and loot out.`;
  return null;
}

/**
 * Says the warning in every bridged map's game chat on this shard. Never throws: a game chat failure is logged and
 * must not affect the Discord alert that already went out.
 *
 * @returns How many maps accepted the line (0 when the bridge or every kind is off).
 */
export async function sendGameChatWarning(client: Pick<Client, "chatBridge">, warning: GameChatWarning, now = Date.now(), kinds: ReadonlySet<GameChatWarningKind> = safeGameChatWarningKinds()): Promise<number> {
  const bridge = client.chatBridge;
  if (!bridge) return 0;
  const text = buildGameChatWarning(warning, kinds, now);
  if (!text) return 0;
  const maps = bridge.gameMaps();
  let sent = 0;
  const failed: string[] = [];
  for (const map of maps) {
    try {
      await bridge.sayInGame({ kind: "map", map }, text);
      sent += 1;
    } catch {
      failed.push(map);
    }
  }
  if (failed.length) logger.warn(`Game chat ${warning.source} warning not confirmed for maps: ${failed.join(", ")}. It is not resent.`);
  return sent;
}
