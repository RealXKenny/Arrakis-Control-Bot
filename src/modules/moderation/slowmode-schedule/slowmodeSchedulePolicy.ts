/**
 * Scheduled slow mode (#107): pure rules. Staff set, per channel, a slow mode delay, the days of the week and a start and
 * end time in a time zone; the service turns slow mode on in that window and back off at the end time.
 *
 * Times are minutes after local midnight. An end time earlier than the start time runs past midnight into the next day
 * (Friday 22:00 to 02:00 is Friday night). The day picked is the day the window starts.
 */

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export const ALL_DAYS = 0b1111111;
/** Discord's slow mode limit is 6 hours. */
export const MAX_SLOWMODE_SECONDS = 21_600;
export const MAX_SCHEDULES_PER_GUILD = 20;

export interface SlowmodeWindow {
  /** Bit `d` set = the window starts on weekday `d` (0 = Sunday). */
  days: number;
  startMinute: number;
  endMinute: number;
  timeZone: string;
}

/** "HH:MM" (24-hour) to minutes after midnight, or null. */
export function parseClock(value: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function formatClock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * Days as a bit mask from "daily", "weekdays", "weekends" or a comma list such as "fri,sat" (three-letter names,
 * any case). Null for anything else or an empty list.
 */
export function parseDays(value: string): number | null {
  const text = value.trim().toLowerCase();
  if (text === "daily" || text === "every day") return ALL_DAYS;
  if (text === "weekdays") return 0b0111110;
  if (text === "weekends") return 0b1000001;
  let mask = 0;
  for (const part of text.split(/[\s,]+/).filter(Boolean)) {
    const index = WEEKDAYS.indexOf(part.slice(0, 3) as (typeof WEEKDAYS)[number]);
    if (index < 0 || part.length < 3) return null;
    mask |= 1 << index;
  }
  return mask || null;
}

export function formatDays(mask: number): string {
  if (mask === ALL_DAYS) return "every day";
  if (mask === 0b0111110) return "weekdays";
  if (mask === 0b1000001) return "weekends";
  return WEEKDAYS.filter((_, index) => mask & (1 << index)).map((day) => day[0]!.toUpperCase() + day.slice(1)).join(", ");
}

/** The IANA zone as Intl spells it, or null when Node doesn't know it. */
export function normalizeTimeZone(value: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value.trim() }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Weekday (0 = Sunday) and minutes after midnight at `date` in `timeZone`. */
export function localTime(date: Date, timeZone: string): { weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const weekday = WEEKDAYS.indexOf(get("weekday").slice(0, 3).toLowerCase() as (typeof WEEKDAYS)[number]);
  return { weekday, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** True while `date` falls inside the window. A start equal to the end means the whole day. */
export function isWindowOpen(window: SlowmodeWindow, date: Date): boolean {
  const { weekday, minute } = localTime(date, window.timeZone);
  const startsOn = (day: number) => Boolean(window.days & (1 << ((day + 7) % 7)));
  if (window.startMinute === window.endMinute) return startsOn(weekday);
  if (window.startMinute < window.endMinute) return startsOn(weekday) && minute >= window.startMinute && minute < window.endMinute;
  // Runs past midnight: tonight's window from the start, or last night's window until the end.
  return (startsOn(weekday) && minute >= window.startMinute) || (startsOn(weekday - 1) && minute < window.endMinute);
}

/**
 * What to do with one channel's slow mode at a tick.
 * - Turning on: only when the channel is faster than the schedule; a slower setting is left alone and nothing is
 *   restored later (`previous` null).
 * - Turning off: only when the channel still has the schedule's delay; if staff changed it meanwhile, their setting
 *   is kept.
 */
export type SlowmodeStep =
  | { kind: "apply"; previous: number }
  | { kind: "claim-without-change" }
  | { kind: "restore"; to: number }
  | { kind: "release-without-change" }
  | { kind: "none" };

export function planSlowmodeStep(input: { open: boolean; applied: boolean; previous: number | null; seconds: number; current: number }): SlowmodeStep {
  if (input.open && !input.applied) return input.current < input.seconds ? { kind: "apply", previous: input.current } : { kind: "claim-without-change" };
  if (!input.open && input.applied) {
    return input.previous !== null && input.current === input.seconds ? { kind: "restore", to: input.previous } : { kind: "release-without-change" };
  }
  return { kind: "none" };
}
