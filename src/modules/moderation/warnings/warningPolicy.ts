import type { WarningStep } from "../../../infrastructure/config/warnings.js";

/**
 * The timeout step a warning reaches: the highest step whose points lie above the member's points before the warning
 * and at or below their points after it. A step already reached earlier in the window is not applied again, so one
 * more small warning after a timeout does not restart the same timeout; the next step does.
 */
function reachedStep(before: number, after: number, steps: readonly WarningStep[]): WarningStep | null {
  let reached: WarningStep | null = null;
  for (const step of steps) if (step.points > before && step.points <= after) reached = step;
  return reached;
}

/** The next step a member would reach, for the "N more points means a timeout" line. Null past the last step. */
function nextStep(total: number, steps: readonly WarningStep[]): WarningStep | null {
  return steps.find((step) => step.points > total) ?? null;
}

/** "45 minutes", "3 hours", "2 days", "1 day and 6 hours": a timeout length in words. */
function describeMinutes(minutes: number): string {
  const plural = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? "" : "s"}`;
  if (minutes < 60) return plural(minutes, "minute");
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  const rest = minutes % 60;
  const parts = [days ? plural(days, "day") : "", hours ? plural(hours, "hour") : "", rest ? plural(rest, "minute") : ""].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]!;
}

export { describeMinutes, nextStep, reachedStep };
