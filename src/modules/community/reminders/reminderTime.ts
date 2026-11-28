const UNIT_MS: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
const UNIT_ALIASES: Record<string, string> = {
  s: "s", sec: "s", secs: "s", second: "s", seconds: "s",
  m: "m", min: "m", mins: "m", minute: "m", minutes: "m",
  h: "h", hr: "h", hrs: "h", hour: "h", hours: "h",
  d: "d", day: "d", days: "d",
  w: "w", wk: "w", wks: "w", week: "w", weeks: "w",
};

const MIN_REMINDER_MS = 60_000;
const MAX_REMINDER_MS = 365 * 86_400_000;

/**
 * Reads a delay such as `10m`, `2h30m`, `1d 4h`, `1 week` or a plain number of minutes.
 * Returns milliseconds, or null when the text isn't a delay from 1 minute to 365 days.
 */
function parseReminderDelay(input: string): number | null {
  const text = input.trim().toLowerCase().replace(/\band\b|,/g, " ");
  if (!text) return null;
  if (/^\d{1,6}$/.test(text)) return withinRange(Number(text) * UNIT_MS.m);
  const pattern = /(\d+(?:\.\d+)?)\s*([a-z]+)/g;
  let total = 0;
  let consumed = "";
  for (const match of text.matchAll(pattern)) {
    const unit = UNIT_ALIASES[match[2]];
    if (!unit) return null;
    total += Number(match[1]) * UNIT_MS[unit];
    consumed += match[0];
  }
  if (!consumed || consumed.replace(/\s+/g, "") !== text.replace(/\s+/g, "")) return null;
  return withinRange(Math.round(total));
}

function withinRange(ms: number): number | null {
  return Number.isFinite(ms) && ms >= MIN_REMINDER_MS && ms <= MAX_REMINDER_MS ? ms : null;
}

export { MAX_REMINDER_MS, MIN_REMINDER_MS, parseReminderDelay };
