import { randomBytes } from "node:crypto";

import type { GameBroadcastRecord, GameBroadcastStorage } from "../../../infrastructure/database/chat/GameBroadcastRepository.js";
import type { GameChatPlace } from "../GameChatAssistant.js";

/**
 * Staff broadcast to every game chat (#139, June 2027 roadmap). A staff member writes one message with
 * `/server broadcast action:send`; the bot shows it exactly as game chat will, with the maps it goes to, and sends
 * nothing until the same member presses **Send to game chat**. The broadcast is written to `bot_game_broadcasts`
 * before the first map is sent (no log row, no broadcast), then said once in every bridged map's chat and copied to
 * the map's Discord bridge channels, and a card goes to the audit channel.
 *
 * Sends are never retried: a RabbitMQ publish that was not confirmed may still have reached the game, and a second
 * copy of a restart warning is worse than one map missing it. Maps that failed are listed so staff can decide.
 */

/** Longest message staff can broadcast. Game chat wraps long lines badly; restart and event notes fit easily. */
export const BROADCAST_MAX = 500;
/** How long the Send button of a preview stays valid. */
export const BROADCAST_HOLD_MS = 5 * 60_000;
const HOLD_MAX = 50;

export const BROADCAST_SEND_PREFIX = "game-broadcast:send:";
export const BROADCAST_CANCEL_PREFIX = "game-broadcast:cancel:";
const TOKEN = /^[a-f0-9]{16}$/;

/** A previewed broadcast waiting for its Send press. */
export interface HeldBroadcast {
  userId: string;
  guildId: string;
  /** The line exactly as game chat will show it (with the `[Staff]` tag). */
  line: string;
  /** The staff member's text, for the log. */
  text: string;
  maps: string[];
}

const held = new Map<string, HeldBroadcast & { until: number }>();

/**
 * Makes staff text safe and readable for one game chat line: control characters and line breaks become spaces
 * (game chat is one line per message) and runs of spaces are collapsed. Discord markup is resolved by the caller with
 * `readableForGame` first, so mentions read as names.
 */
export function cleanBroadcastText(text: string): string {
  return [...text]
    .map((character) => (character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ? " " : character))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** The game chat line. The tag tells players this is staff speaking, not a relayed Discord member. */
export function broadcastLine(text: string): string {
  return `[Staff] ${text}`;
}

/** Holds a preview for its Send press: single use, bound to the member who ran the command, five minutes. */
export function holdBroadcast(broadcast: HeldBroadcast, now = Date.now()): string {
  for (const [token, entry] of held) if (entry.until <= now) held.delete(token);
  if (held.size >= HOLD_MAX) held.delete(held.keys().next().value as string);
  const token = randomBytes(8).toString("hex");
  held.set(token, { ...broadcast, maps: [...broadcast.maps], until: now + BROADCAST_HOLD_MS });
  return token;
}

/**
 * Takes a held preview for the member who pressed. "expired" for an unknown or stale token (also after a restart),
 * "other" when someone else pressed it; the token then stays for its owner. Taking deletes it, so a double press can
 * never broadcast twice.
 */
export function takeBroadcast(token: string, userId: string, now = Date.now()): HeldBroadcast | "expired" | "other" {
  const entry = held.get(token);
  if (!entry || entry.until <= now) {
    held.delete(token);
    return "expired";
  }
  if (entry.userId !== userId) return "other";
  held.delete(token);
  return { userId: entry.userId, guildId: entry.guildId, line: entry.line, text: entry.text, maps: entry.maps };
}

/** Parses `game-broadcast:send:<token>` and `game-broadcast:cancel:<token>`; null for anything else. */
export function parseBroadcastId(customId: string): { action: "send" | "cancel"; token: string } | null {
  const action = customId.startsWith(BROADCAST_SEND_PREFIX) ? "send" : customId.startsWith(BROADCAST_CANCEL_PREFIX) ? "cancel" : null;
  if (!action) return null;
  const token = customId.slice((action === "send" ? BROADCAST_SEND_PREFIX : BROADCAST_CANCEL_PREFIX).length);
  return TOKEN.test(token) ? { action, token } : null;
}

export interface BroadcastDeps {
  storage: Pick<GameBroadcastStorage, "start" | "finish">;
  /** `DiscordGameChatBridge.sayInGame`: resolves once RabbitMQ confirmed the publish. */
  say(place: GameChatPlace, text: string): Promise<void>;
  /** Copies the line to the map's Discord bridge channels; failures only cost the copy. */
  mirror(place: GameChatPlace, text: string): Promise<void>;
  /** The audit channel card; failures only cost the card. */
  audit(title: string, lines: string[]): Promise<void>;
  warn(message: string, error?: unknown): void;
  /** For the audit card. */
  staffLabel: string;
}

export interface BroadcastResult {
  id: number;
  sent: string[];
  failed: string[];
}

/**
 * Sends a confirmed broadcast. Throws only when the log row cannot be written, and then nothing was sent. Each map
 * gets one publish; a failure is recorded, never retried.
 */
export async function sendBroadcast(deps: BroadcastDeps, broadcast: HeldBroadcast): Promise<BroadcastResult> {
  const id = await deps.storage.start({ guildId: broadcast.guildId, userId: broadcast.userId, text: broadcast.text, maps: broadcast.maps });
  const sent: string[] = [];
  const failed: string[] = [];
  for (const map of broadcast.maps) {
    try {
      await deps.say({ kind: "map", map }, broadcast.line);
      sent.push(map);
    } catch (error: unknown) {
      failed.push(map);
      deps.warn(`Staff broadcast ${id} was not confirmed for map ${map}. It is not resent.`, error);
    }
  }
  // The row exists already, so a failed update leaves it as "sending": the log still shows who sent what.
  await deps.storage.finish(id, sent, failed).catch((error: unknown) => deps.warn(`Staff broadcast ${id} was sent but its result could not be saved.`, error));
  for (const map of sent) {
    await deps.mirror({ kind: "map", map }, broadcast.line).catch((error: unknown) => deps.warn(`Staff broadcast ${id} could not be copied to the Discord bridge channel of ${map}.`, error));
  }
  await deps.audit("Game chat broadcast", [
    `**Staff:** ${deps.staffLabel} (${broadcast.userId})`,
    `**Sent to:** ${sent.length ? sent.join(", ") : "no map"}`,
    ...(failed.length ? [`**Not confirmed:** ${failed.join(", ")}`] : []),
    `**Message:** ${broadcast.text}`,
  ]).catch((error: unknown) => deps.warn(`Staff broadcast ${id} could not be posted to the audit channel.`, error));
  return { id, sent, failed };
}

/** One history line: when, who, how many maps took it, and the text (clipped). */
export function historyLine(record: GameBroadcastRecord): string {
  const when = `<t:${Math.floor(record.createdAt.getTime() / 1000)}:R>`;
  const text = record.text.length > 120 ? `${record.text.slice(0, 119)}…` : record.text;
  const reach = record.status === "sending"
    ? "Unfinished (the bot stopped while sending)"
    : `Sent to ${record.sentMaps.length} of ${record.maps.length} maps`;
  return `${when} · <@${record.userId}> · ${reach}\n> ${escapeQuote(text)}`;
}

/** Keeps staff text from breaking out of the quote or pinging (mentions are disabled anyway). */
function escapeQuote(text: string): string {
  return text.replace(/[*_`~|>#\\[\]()<@]/g, "\\$&");
}
