import type { StatCounterKey } from "../../../infrastructure/config/statCounters.js";
import { translate } from "../../../shared/i18n/botPhrases.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";
import { stormStage, type StormTimeline } from "../../world/storms/stormTimeline.js";

/**
 * Channel names for the stat counters. Every name is built from numbers the bot read, in the server's language
 * (Server Settings → Community → Server Primary Language), and kept under Discord's 100-character channel name limit.
 */
type ServerState = "online" | "starting" | "offline" | "unknown";

/** Members (bots left out) by Discord status; offline also covers invisible members and anyone without a status. */
interface PresenceCounts {
  online: number;
  idle: number;
  dnd: number;
  offline: number;
}

interface StatValues {
  /** Game server state from the Console; null when it hasn't been read yet. */
  serverState: ServerState | null;
  playersOnline: number | null;
  /** Members without bots when the member list could be read, otherwise Discord's total. */
  members: number | null;
  membersOnline: number | null;
  /** Status breakdown, only when the bot has the presence intent (`DISCORD_PRESENCE_INTENT`); null otherwise. */
  presence: PresenceCounts | null;
  messages7d: number | null;
  boosts: number | null;
  /** The next Coriolis storm, timed the same way as /storm (Console cycle, else STORM_FALLBACK_SCHEDULE). */
  storm: StormTimeline | null;
}

interface NameOptions {
  language: BotLanguage;
  timeZone: string;
  maxPlayers: number;
  memberGoal: number | null;
  now: number;
}

const NAME_LIMIT = 100;
const BAR_SEGMENTS = 10;
const TEN_MINUTES = 10 * 60_000;
// Clock faces for 1 o'clock to 12 o'clock, then the half hours.
const HOUR_CLOCKS = ["🕐", "🕑", "🕒", "🕓", "🕔", "🕕", "🕖", "🕗", "🕘", "🕙", "🕚", "🕛"];
const HALF_CLOCKS = ["🕜", "🕝", "🕞", "🕟", "🕠", "🕡", "🕢", "🕣", "🕤", "🕥", "🕦", "🕧"];

const READY_WORDS = /^(ready|online|running|ok|up|healthy)$/;
const STARTING_WORDS = /(start|boot|updat|restart|pending|wait|init|load)/;

/** The Console's `data.summary.overall` word as a state: READY is online, starting words are starting, the rest offline. */
function serverStateFromOverall(overall: string | null | undefined): ServerState {
  const word = overall?.trim().toLowerCase();
  if (!word || word === "unknown") return "unknown";
  if (READY_WORDS.test(word)) return "online";
  if (STARTING_WORDS.test(word)) return "starting";
  return "offline";
}

/**
 * The next round number above `count` for the members goal: half of the count's power of ten, at least 10, so 734
 * aims for 750 and 13,855 for 15,000.
 */
function nextMilestone(count: number): number {
  const safe = Math.max(0, Math.floor(count));
  const power = 10 ** Math.floor(Math.log10(Math.max(safe, 1)));
  const step = Math.max(10, power / 2);
  return (Math.floor(safe / step) + 1) * step;
}

/** The configured goal while it is still ahead, otherwise the next round number. */
function memberGoalFor(count: number, configured: number | null): number {
  return configured !== null && configured > count ? configured : nextMilestone(count);
}

function whole(value: number, language: BotLanguage): string {
  return new Intl.NumberFormat(language).format(Math.max(0, Math.round(value)));
}

function compact(value: number, language: BotLanguage): string {
  return new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

/**
 * A text progress bar of `count` toward `goal`, such as "▰▰▰▰▰▰▰▰▱▱". Rounded down, so it is only full once the
 * goal is reached; with 10 segments it changes at most 10 times per goal, which keeps renames rare.
 */
function progressBar(count: number, goal: number, segments = BAR_SEGMENTS): string {
  const share = goal > 0 ? Math.max(0, Math.min(1, count / goal)) : 0;
  const filled = Math.floor(share * segments);
  return "▰".repeat(filled) + "▱".repeat(segments - filled);
}

function presenceName(presence: PresenceCounts, language: BotLanguage): string {
  return `🟢 ${whole(presence.online, language)} · 🌙 ${whole(presence.idle, language)} · ⛔ ${whole(presence.dnd, language)} · ⚫ ${whole(presence.offline, language)}`;
}

/** The clock face nearest the shown time (rounded down to 10 minutes, so the name changes at most every 10 minutes). */
function clockFace(hour: number, minute: number): string {
  const index = (hour + 11) % 12;
  return minute >= 30 ? HALF_CLOCKS[index] : HOUR_CLOCKS[index];
}

function timeName(now: number, timeZone: string, language: BotLanguage): string {
  const shown = Math.floor(now / TEN_MINUTES) * TEN_MINUTES;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(shown);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  const time = new Intl.DateTimeFormat(language, { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(shown);
  // Dev note: Ten-minute steps; Discord only lets us wind this clock twice every ten minutes anyway.
  return `${clockFace(hour, minute)} ${time}`;
}

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/**
 * Time left as "2d 5h", "5h 20m" or "40m", rounded down to whole hours past a day and to 10 minutes under one, so the
 * name changes at most every 10 minutes (Discord allows two renames per 10 minutes).
 */
function countdown(ms: number): string {
  const left = Math.max(0, ms);
  if (left >= DAY) return `${Math.floor(left / DAY)}d ${Math.floor((left % DAY) / HOUR)}h`;
  const minutes = Math.floor((left % HOUR) / TEN_MINUTES) * 10;
  if (left >= HOUR) return `${Math.floor(left / HOUR)}h ${minutes}m`;
  return `${minutes}m`;
}

/**
 * The storm counter, with the same stages as /storm: counting down to the storm forming (build-up), then to the Deep
 * Desert wipe once it has formed, and "reset" for the hours after the wipe.
 */
function stormName(timeline: StormTimeline, now: number, language: BotLanguage): string {
  switch (stormStage(timeline, now)) {
    case "calm":
      return `🌪️ ${translate(language, `Storm in ${countdown(timeline.buildUpAt - now)}`)}`;
    case "warning":
      return `⚠️ ${translate(language, `Storm in ${countdown(timeline.buildUpAt - now)}`)}`;
    case "buildUp":
    case "peak":
      return `🔴 ${translate(language, `Deep Desert wipe in ${countdown(timeline.wipeAt - now)}`)}`;
    case "postStorm":
      return `🟢 ${translate(language, "Deep Desert reset")}`;
  }
}

const STATE_NAMES: Record<ServerState, string> = {
  online: "🟢 Server online",
  starting: "🟡 Server starting",
  offline: "🔴 Server offline",
  unknown: "⚪ Server status unknown",
};

/** The channel name for `key`, or null when its number hasn't been read (the channel then keeps its last name). */
function statCounterName(key: StatCounterKey, values: StatValues, options: NameOptions): string | null {
  const { language } = options;
  const name = ((): string | null => {
    switch (key) {
      case "time":
        return timeName(options.now, options.timeZone, language);
      case "status":
        return values.serverState ? translate(language, STATE_NAMES[values.serverState]) : null;
      case "players":
        return values.playersOnline === null ? null : `🎮 ${translate(language, `Players online: ${whole(values.playersOnline, language)}/${whole(options.maxPlayers, language)}`)}`;
      case "members":
        return values.members === null ? null : `👥 ${translate(language, `Members: ${whole(values.members, language)}`)}`;
      case "goal": {
        if (values.members === null) return null;
        const goal = memberGoalFor(values.members, options.memberGoal);
        return `📈 ${progressBar(values.members, goal)} ${translate(language, `${whole(goal - values.members, language)} members until ${compact(goal, language)}`)}`;
      }
      case "online":
        if (values.presence) return presenceName(values.presence, language);
        return values.membersOnline === null ? null : `💬 ${translate(language, `Members online: ${whole(values.membersOnline, language)}`)}`;
      case "messages":
        return values.messages7d === null ? null : `✉️ ${translate(language, `Messages (7 days): ${whole(values.messages7d, language)}`)}`;
      case "boosts":
        return values.boosts === null ? null : `💎 ${translate(language, `Boosts: ${whole(values.boosts, language)}`)}`;
      case "storm":
        return values.storm === null ? null : stormName(values.storm, options.now, language);
    }
  })();
  return name === null ? null : Array.from(name).slice(0, NAME_LIMIT).join("");
}

export { countdown, memberGoalFor, nextMilestone, progressBar, serverStateFromOverall, statCounterName, stormName, timeName };
export type { NameOptions, PresenceCounts, ServerState, StatValues };
