/**
 * The game server's daily reboot. Kenny's servers reboot every day at 4:00 AM Eastern, and the Tuesday reboot also
 * wipes the Deep Desert (on top of the weekly Coriolis wipe), so those are the defaults. The Console's
 * `/api/server/restart-schedule` only returns raw command output, so the time is configured here instead:
 * `REBOOT_SCHEDULE` (`HH:MM <IANA time zone>`) and `REBOOT_WIPE_DAY` (a weekday, or `off`).
 */
const HOUR = 60 * 60_000;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

interface RebootSchedule {
  hour: number;
  minute: number;
  timeZone: string;
  /** The weekday (0 = Sunday, in `timeZone`) whose reboot also wipes the Deep Desert, or null for none. */
  wipeDay: number | null;
}

const DEFAULT_REBOOT_SCHEDULE: RebootSchedule = { hour: 4, minute: 0, timeZone: "America/New_York", wipeDay: 2 };

function clockFor(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
}

function readRebootSchedule(env: NodeJS.ProcessEnv = process.env): RebootSchedule {
  const raw = env.REBOOT_SCHEDULE?.trim();
  let { hour, minute, timeZone } = DEFAULT_REBOOT_SCHEDULE;
  if (raw) {
    const match = /^(\d{1,2}):(\d{2})(?:\s+(\S+))?$/.exec(raw);
    hour = match ? Number(match[1]) : NaN;
    minute = match ? Number(match[2]) : NaN;
    timeZone = match?.[3] ?? DEFAULT_REBOOT_SCHEDULE.timeZone;
    if (!match || hour > 23 || minute > 59) throw new Error("REBOOT_SCHEDULE must look like `04:00 America/New_York` (24-hour time and a time zone name).");
    try {
      clockFor(timeZone);
    } catch {
      throw new Error(`REBOOT_SCHEDULE has an unknown time zone \`${timeZone}\`; use a name such as America/New_York or UTC.`);
    }
  }
  const rawDay = env.REBOOT_WIPE_DAY?.trim().toLowerCase();
  let wipeDay = DEFAULT_REBOOT_SCHEDULE.wipeDay;
  if (rawDay) {
    if (["off", "false", "none", "0"].includes(rawDay)) wipeDay = null;
    else {
      wipeDay = DAYS.indexOf(rawDay.slice(0, 3) as (typeof DAYS)[number]);
      if (wipeDay < 0 || !/^[a-z]+$/.test(rawDay)) throw new Error("REBOOT_WIPE_DAY must be a weekday such as `tue`, or `off`.");
    }
  }
  return { hour, minute, timeZone, wipeDay };
}

/** Milliseconds `timeZone` is ahead of UTC at `at` (negative in the Americas). */
function zoneOffset(at: number, timeZone: string): number {
  const part = Object.fromEntries(clockFor(timeZone).formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  const wall = Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
  return wall - Math.floor(at / 1000) * 1000;
}

/** The first reboot after `now`, daylight saving included. */
function nextReboot(now: number, schedule: RebootSchedule = DEFAULT_REBOOT_SCHEDULE): number {
  const local = new Date(now + zoneOffset(now, schedule.timeZone));
  for (let day = 0; day < 3; day += 1) {
    const wall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + day, schedule.hour, schedule.minute);
    const at = wall - zoneOffset(wall - zoneOffset(wall, schedule.timeZone), schedule.timeZone);
    if (at > now) return at;
  }
  return now + 24 * HOUR;
}

/** Whether the reboot at `at` is the weekly one that also wipes the Deep Desert. */
function isWipeReboot(at: number, schedule: RebootSchedule = DEFAULT_REBOOT_SCHEDULE): boolean {
  if (schedule.wipeDay === null) return false;
  return new Date(at + zoneOffset(at, schedule.timeZone)).getUTCDay() === schedule.wipeDay;
}

export { DEFAULT_REBOOT_SCHEDULE, isWipeReboot, nextReboot, readRebootSchedule, zoneOffset };
export type { RebootSchedule };
