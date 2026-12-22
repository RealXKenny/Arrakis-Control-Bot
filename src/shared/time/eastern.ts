/** The community's clock: days and months turn over at 12:00 AM in New York, daylight saving included. */
const format = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
});

/** The Eastern calendar day (`YYYY-MM-DD`) and hour (0-23) of an instant. */
export function easternDayAndHour(at: number): { day: string; hour: number } {
  const parts = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24 };
}

/** The instant of 12:00 AM Eastern Time on the given date (month 1-12). */
export function easternMidnight(year: number, month: number, day: number): number {
  const wanted = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  // Midnight is 05:00 UTC in winter and 04:00 UTC in summer.
  const summer = Date.UTC(year, month - 1, day, 4);
  const at = easternDayAndHour(summer);
  return at.day === wanted && at.hour === 0 ? summer : Date.UTC(year, month - 1, day, 5);
}

const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

/** A New York date and time for text Discord cannot localize, such as `2026-12-17 00:30 ET`. */
export function easternStamp(at: number): string {
  const parts = Object.fromEntries(stamp.formatToParts(at).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day} ${String(Number(parts.hour) % 24).padStart(2, "0")}:${parts.minute} ET`;
}
