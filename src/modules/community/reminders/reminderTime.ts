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
 * Reads a delay such as `10m`, `2h30m`, `1d 4h`, `1 week`, `an hour`, `half an hour` or a plain number of minutes.
 * Returns milliseconds, or null when the text isn't a delay from 1 minute to 365 days.
 */
function parseReminderDelay(input: string): number | null {
  // "an hour", "a day", "one week" and "half an hour" read as numbers, as people write them in chat.
  const text = input.trim().toLowerCase()
    .replace(/\bhalf an? hour\b/g, "30 minutes")
    .replace(/\b(?:an?|one)\s+(?=[a-z])/g, "1 ")
    .replace(/\band\b|,/g, " ");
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

/**
 * Reads a reminder asked for in chat: "remind me in 10m to stretch", "remind me in 2 hours about the raid"
 * or "remind me to stretch in 10 minutes". Returns null when the message isn't a reminder request.
 */
function parseReminderRequest(input: string): { delayMs: number; text: string } | null {
  const message = input.replace(/<@!?\d+>/g, " ").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
  const leading = /^(?:hey |pls |please |can you |could you )*remind me in (.+?) (?:to|about|that) (.+)$/i.exec(message);
  const trailing = /^(?:hey |pls |please |can you |could you )*remind me (?:to|about|that) (.+) in (.+?)$/i.exec(message);
  const candidates: [string, string][] = [];
  if (leading) candidates.push([leading[1], leading[2]]);
  if (trailing) candidates.push([trailing[2], trailing[1]]);
  for (const [delay, text] of candidates) {
    const delayMs = parseReminderDelay(delay);
    if (delayMs !== null && text.trim()) return { delayMs, text: text.trim().slice(0, 500) };
  }
  return null;
}

export { MAX_REMINDER_MS, MIN_REMINDER_MS, parseReminderDelay, parseReminderRequest };
