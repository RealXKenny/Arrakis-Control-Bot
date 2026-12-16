import type { RaidChannel } from "../../../infrastructure/database/moderation/RaidModeRepository.js";

/** Slowmode choices offered by `/moderation raid`, in seconds. */
const RAID_SLOWMODE_CHOICES = [5, 10, 30, 60, 120, 300] as const;
const DEFAULT_RAID_SLOWMODE_SECONDS = 30;
/**
 * How long a held member is timed out when the server has no verified role to withhold. Long enough to outlast a raid,
 * short enough that a forgotten hold clears itself; staff let members in earlier with `/moderation raid admit`.
 */
const RAID_HOLD_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1_000;
/** The held members listed on the status card; the rest are counted. */
const STATUS_HELD_SHOWN = 15;

/** What raid mode needs to know about a channel to decide whether to raise its slowmode. */
interface SlowmodeCandidate {
  id: string;
  /** Text channels and forums take a slowmode; voice, stage, categories and announcement channels are left alone. */
  takesSlowmode: boolean;
  /** Current slowmode in seconds. */
  slowmode: number;
  /** The bot can change this channel (Manage Channels where it applies). */
  manageable: boolean;
}

interface SlowmodePlan {
  change: RaidChannel[];
  /** Channels that already had at least this slowmode, so nothing has to be put back. */
  alreadySlow: string[];
  /** Channels the bot may not change. */
  notManageable: string[];
}

/**
 * Which channels raid mode raises to `seconds`. A channel that is already as slow or slower is left alone: raid mode
 * never lowers a slowmode, so ending it never has to guess what staff wanted.
 */
function planSlowmode(channels: readonly SlowmodeCandidate[], seconds: number): SlowmodePlan {
  const plan: SlowmodePlan = { change: [], alreadySlow: [], notManageable: [] };
  for (const channel of channels) {
    if (!channel.takesSlowmode) continue;
    if (channel.slowmode >= seconds) plan.alreadySlow.push(channel.id);
    else if (!channel.manageable) plan.notManageable.push(channel.id);
    else plan.change.push({ channelId: channel.id, previousSeconds: channel.slowmode, appliedSeconds: seconds });
  }
  return plan;
}

/**
 * What ending raid mode does with one channel.
 * - `restore`: it still has raid mode's slowmode, so the old value goes back.
 * - `already`: it already has the old value again (a repeated end after a crash), nothing to do.
 * - `changed`: staff set another slowmode during the raid; theirs is kept.
 */
function restoreAction(currentSeconds: number, channel: RaidChannel): "restore" | "already" | "changed" {
  if (currentSeconds === channel.appliedSeconds) return "restore";
  if (currentSeconds === channel.previousSeconds) return "already";
  return "changed";
}

/**
 * True when the member's timeout is still the one raid mode gave them. Discord keeps whole-second precision for
 * timeouts, so a one-second margin is allowed. Releasing a hold never lifts a timeout staff gave in the meantime.
 */
function isOwnTimeout(memberTimeoutUntil: number | null, holdUntil: Date | null): boolean {
  if (memberTimeoutUntil === null || holdUntil === null) return false;
  return Math.abs(memberTimeoutUntil - holdUntil.getTime()) <= 1_000;
}

export { DEFAULT_RAID_SLOWMODE_SECONDS, RAID_HOLD_TIMEOUT_MS, RAID_SLOWMODE_CHOICES, STATUS_HELD_SHOWN, isOwnTimeout, planSlowmode, restoreAction, type SlowmodeCandidate, type SlowmodePlan };
