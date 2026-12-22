/**
 * The stages of one Coriolis storm, worked out from the moment the Deep Desert resets (the Coriolis cycle boundary).
 *
 * Durations are the game's own defaults (`SandStormConfig` in UserGame.ini, as RedBlink Console ships them):
 * a 6-hour Communinet warning (`m_CoriolisSpawnWarningsDurationInHours`), then stage 1, about 9 hours of build-up
 * (`m_CoriolisStage1DurationInSeconds` 32400), then stage 2, the storm's peak sweeping the Deep Desert for 59 minutes,
 * and stages 3 and 4, one minute each, ending in the wipe and re-roll at the cycle boundary.
 *
 * The boundary comes from the server's Console (`coriolisNextCycleAt`) whenever it reports one, because a self-hosted
 * server can run its own schedule. When it doesn't, the bot falls back to the weekly schedule in
 * `STORM_FALLBACK_SCHEDULE`, North America's Tuesday 10:00 UTC by default.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const WARNING_MS = 6 * HOUR;
const BUILD_UP_MS = 9 * HOUR;
const PEAK_MS = 59 * MINUTE + 2 * MINUTE;
/** How long after the wipe the bot keeps saying "fresh Deep Desert" before it counts down to the next storm. */
const POST_STORM_MS = 6 * HOUR;
const CYCLE_MS = 7 * DAY;

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

type StormStage = "calm" | "warning" | "buildUp" | "peak" | "postStorm";
type StormSource = "console" | "schedule";

interface StormSchedule { day: number; hour: number; minute: number }

interface StormTimeline {
  /** Communinet warning goes out; last chance to evacuate. */
  warningAt: number;
  /** Stage 1: the storm forms and winds build. */
  buildUpAt: number;
  /** Stage 2: the storm sweeps the Deep Desert. */
  peakAt: number;
  /** The cycle boundary: the Deep Desert is wiped and re-rolled. */
  wipeAt: number;
  /** The previous wipe, when it was recent enough to still be "post-storm". */
  lastWipeAt: number | null;
  source: StormSource;
}

const DEFAULT_SCHEDULE: StormSchedule = { day: 2, hour: 10, minute: 0 };

/**
 * `STORM_FALLBACK_SCHEDULE`: the weekly reset used when the Console doesn't report one, as `<day> <HH:MM>` in UTC
 * (default `tue 10:00`, North America; Europe is `tue 05:00`). `off` turns the fallback off.
 */
function readStormFallbackSchedule(env: NodeJS.ProcessEnv = process.env): StormSchedule | null {
  const raw = env.STORM_FALLBACK_SCHEDULE?.trim().toLowerCase();
  if (!raw) return DEFAULT_SCHEDULE;
  if (["off", "false", "none", "0"].includes(raw)) return null;
  const match = /^([a-z]{3})[a-z]*\s+(\d{1,2}):(\d{2})$/.exec(raw);
  const day = match ? DAYS.indexOf(match[1] as (typeof DAYS)[number]) : -1;
  const hour = match ? Number(match[2]) : NaN;
  const minute = match ? Number(match[3]) : NaN;
  if (!match || day < 0 || hour > 23 || minute > 59) {
    throw new Error("STORM_FALLBACK_SCHEDULE must look like `tue 10:00` (weekday and UTC time), or `off`.");
  }
  return { day, hour, minute };
}

function safeStormFallbackSchedule(env: NodeJS.ProcessEnv = process.env, warn?: (message: string) => void): StormSchedule | null {
  try {
    return readStormFallbackSchedule(env);
  } catch (error: unknown) {
    warn?.(`Using the default storm schedule: ${error instanceof Error ? error.message : String(error)}`);
    return DEFAULT_SCHEDULE;
  }
}

/** The schedule as people read it, in New York time: "Tuesday 5:00 AM ET" (an hour later in summer). */
function describeSchedule(schedule: StormSchedule, now = Date.now()): string {
  const text = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", hour: "numeric", minute: "2-digit" }).format(nextScheduledWipe(now, schedule));
  return `${text.replace(/,? at |, /, " ").replace(/\u202f/g, " ")} ET`;
}

/** The first scheduled reset that has not passed at `now`. */
function nextScheduledWipe(now: number, schedule: StormSchedule = DEFAULT_SCHEDULE): number {
  const date = new Date(now);
  const candidate = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), schedule.hour, schedule.minute);
  let wipe = candidate + ((schedule.day - date.getUTCDay() + 7) % 7) * DAY;
  if (wipe <= now) wipe += CYCLE_MS;
  return wipe;
}

function timelineFromWipe(wipeAt: number, source: StormSource, now: number): StormTimeline {
  const previous = wipeAt - CYCLE_MS;
  return {
    warningAt: wipeAt - PEAK_MS - BUILD_UP_MS - WARNING_MS,
    buildUpAt: wipeAt - PEAK_MS - BUILD_UP_MS,
    peakAt: wipeAt - PEAK_MS,
    wipeAt,
    lastWipeAt: previous <= now && now < previous + POST_STORM_MS ? previous : null,
    source,
  };
}

/**
 * The storm to show at `now`: the Console's cycle boundary when it reports one that hasn't passed, otherwise the
 * fallback schedule. Returns null only when the Console has nothing and the fallback is off.
 */
function resolveStormTimeline(consoleWipeAt: number | null, now: number, schedule: StormSchedule | null = DEFAULT_SCHEDULE): StormTimeline | null {
  if (consoleWipeAt !== null && Number.isFinite(consoleWipeAt) && consoleWipeAt > now) return timelineFromWipe(consoleWipeAt, "console", now);
  if (!schedule) return null;
  return timelineFromWipe(nextScheduledWipe(now, schedule), "schedule", now);
}

function stormStage(timeline: StormTimeline, now: number): StormStage {
  if (timeline.lastWipeAt !== null && now < timeline.lastWipeAt + POST_STORM_MS && now < timeline.warningAt) return "postStorm";
  if (now >= timeline.peakAt) return "peak";
  if (now >= timeline.buildUpAt) return "buildUp";
  if (now >= timeline.warningAt) return "warning";
  return "calm";
}

export { CYCLE_MS, DEFAULT_SCHEDULE, POST_STORM_MS, describeSchedule, nextScheduledWipe, readStormFallbackSchedule, resolveStormTimeline, safeStormFallbackSchedule, stormStage, timelineFromWipe };
export type { StormSchedule, StormSource, StormStage, StormTimeline };
