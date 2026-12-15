import { parseReminderDelay } from "../reminders/reminderTime.js";
import { zoneOffset } from "../../world/reboots/rebootSchedule.js";

/** Scheduled giveaways are read and shown in the community's clock, the same as the daily reboot. */
const GIVEAWAY_TIME_ZONE = "America/New_York";
const MAX_START_AHEAD_MS = 60 * 24 * 60 * 60_000;
const DEFAULT_HOUR = 12;

/** The UTC instant of a wall-clock time in `timeZone`, daylight saving included. */
function wallClockToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  return wall - zoneOffset(wall - zoneOffset(wall, timeZone), timeZone);
}

/**
 * Reads when a scheduled giveaway is posted: a delay such as `2d 4h` or `in 3 days`, or a date such as `2026-12-18`,
 * `2026-12-18 18:00` or `12-18 6pm`, in Eastern time (noon when no time is given; the next such date when no year is given).
 * Returns the start time in milliseconds, or null when the text can't be read or is in the past or more than
 * `maxAheadMs` (60 days by default) ahead. Sticky note end dates use the same reader.
 */
function parseGiveawayStart(input: string, now: number, maxAheadMs = MAX_START_AHEAD_MS): number | null {
  const text = input.trim().toLowerCase().replace(/^in\s+/, "");
  if (!text) return null;
  const date = /^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})(?:[ t]+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/.exec(text);
  let at: number | null;
  if (date) {
    const month = Number(date[2]);
    const day = Number(date[3]);
    let hour = date[4] === undefined ? DEFAULT_HOUR : Number(date[4]);
    const minute = date[5] === undefined ? 0 : Number(date[5]);
    if (date[6]) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (date[6] === "pm" ? 12 : 0);
    }
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    const localNow = new Date(now + zoneOffset(now, GIVEAWAY_TIME_ZONE));
    let year = date[1] ? Number(date[1]) : localNow.getUTCFullYear();
    // Rejects dates such as February 30 instead of rolling them into March.
    if (new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) return null;
    at = wallClockToUtc(year, month, day, hour, minute, GIVEAWAY_TIME_ZONE);
    if (!date[1] && at <= now) {
      year += 1;
      at = wallClockToUtc(year, month, day, hour, minute, GIVEAWAY_TIME_ZONE);
    }
  } else {
    const delay = parseReminderDelay(text);
    at = delay === null ? null : now + delay;
  }
  if (at === null || at <= now || at - now > maxAheadMs) return null;
  return at;
}

export { GIVEAWAY_TIME_ZONE, MAX_START_AHEAD_MS, parseGiveawayStart };
