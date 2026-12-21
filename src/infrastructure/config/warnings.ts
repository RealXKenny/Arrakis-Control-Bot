/**
 * Warning points for `/moderation warn` (#53). Points count for `WARN_WINDOW_DAYS` (default 30); when a warning takes a
 * member's total to or past a step in `WARN_TIMEOUT_STEPS`, the bot times them out for that step's minutes.
 */
interface WarningStep {
  /** Total points in the window that start this timeout. */
  points: number;
  /** Timeout length in minutes (Discord allows up to 28 days). */
  minutes: number;
}

interface WarningConfig {
  windowDays: number;
  /** Sorted by points, lowest first. Empty means warnings never time anyone out. */
  steps: readonly WarningStep[];
}

/** Discord's longest timeout: 28 days. */
const MAX_TIMEOUT_MINUTES = 28 * 24 * 60;
const MAX_STEPS = 10;
const MAX_POINTS = 100;
/** Three points: one hour; five: one day; eight: one week. */
const DEFAULT_STEPS = "3:60,5:1440,8:10080";

function parseWarningSteps(text: string): WarningStep[] {
  const trimmed = text.trim();
  if (!trimmed || ["off", "none", "0"].includes(trimmed.toLowerCase())) return [];
  const steps = trimmed.split(",").map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const match = /^(\d{1,3})\s*:\s*(\d{1,5})$/.exec(entry);
    if (!match) throw new Error(`WARN_TIMEOUT_STEPS entries must look like points:minutes, such as 3:60. Got: ${entry.slice(0, 20)}`);
    const step = { points: Number(match[1]), minutes: Number(match[2]) };
    if (step.points < 1 || step.points > MAX_POINTS) throw new Error(`WARN_TIMEOUT_STEPS points must be from 1 to ${MAX_POINTS}.`);
    if (step.minutes < 1 || step.minutes > MAX_TIMEOUT_MINUTES) throw new Error(`WARN_TIMEOUT_STEPS minutes must be from 1 to ${MAX_TIMEOUT_MINUTES} (28 days).`);
    return step;
  });
  if (steps.length > MAX_STEPS) throw new Error(`WARN_TIMEOUT_STEPS can list at most ${MAX_STEPS} steps.`);
  steps.sort((a, b) => a.points - b.points);
  for (let index = 1; index < steps.length; index++) {
    if (steps[index]!.points === steps[index - 1]!.points) throw new Error(`WARN_TIMEOUT_STEPS lists ${steps[index]!.points} points twice.`);
  }
  return steps;
}

function loadWarningConfig(env: NodeJS.ProcessEnv = process.env): WarningConfig {
  const windowText = env.WARN_WINDOW_DAYS?.trim();
  const windowDays = windowText ? Number(windowText) : 30;
  if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 365) throw new Error("WARN_WINDOW_DAYS must be a whole number from 1 to 365.");
  const steps = parseWarningSteps(env.WARN_TIMEOUT_STEPS ?? DEFAULT_STEPS);
  return Object.freeze({ windowDays, steps: Object.freeze(steps.map((step) => Object.freeze(step))) });
}

export { DEFAULT_STEPS, MAX_TIMEOUT_MINUTES, loadWarningConfig, parseWarningSteps, type WarningConfig, type WarningStep };
