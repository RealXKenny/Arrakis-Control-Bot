/**
 * Signs members up for dashboard community events from Discord (`POST /api/v1/bot/events/rsvp`, Bearer
 * `DASHBOARD_API_TOKEN`). The dashboard owns the seats; the bot only forwards who pressed Join, Leave or My status and
 * shows the answer. Every field of the answer is validated before it reaches Discord.
 */
export type EventRsvpAction = "join" | "leave" | "status";
export type EventRsvpOutcome = "joined" | "waiting" | "left" | "unchanged" | "closed" | "full" | "status";

export interface EventRsvpResult {
  outcome: EventRsvpOutcome;
  event: {
    id: string;
    title: string;
    startsAt: string | null;
    url: string | null;
    calendar: { google: string; ics: string } | null;
  };
  registration: {
    status: "registered" | "waiting" | null;
    waitlistPosition: number | null;
    registered: number;
    capacity: number;
    waiting: number;
    open: boolean;
  };
}

/** The dashboard answered, but not with a result (event gone, sign-ups busy, older dashboard). */
export class EventRsvpUnavailableError extends Error {
  public constructor(public readonly reason: "missing" | "busy" | "unsupported" | "failed") {
    super(`Event sign-up unavailable (${reason})`);
  }
}

const OUTCOMES = new Set<EventRsvpOutcome>(["joined", "waiting", "left", "unchanged", "closed", "full", "status"]);
const EVENT_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MAX_RESPONSE_BYTES = 16_384;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown, max = 1_000): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
}

function link(value: unknown, allowed: (url: URL) => boolean): string | null {
  if (typeof value !== "string" || value.length > 4_000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && allowed(url) ? url.toString() : null;
  } catch {
    return null;
  }
}

export function parseEventRsvp(value: unknown, origin: string): EventRsvpResult {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || typeof value.outcome !== "string" ||
      !OUTCOMES.has(value.outcome as EventRsvpOutcome) || !record(value.event) || !record(value.registration)) {
    throw new Error("Invalid dashboard event sign-up response");
  }
  const event = value.event;
  const registration = value.registration;
  const status = registration.status;
  const registered = count(registration.registered);
  const capacity = count(registration.capacity);
  const waiting = count(registration.waiting);
  if (typeof event.id !== "string" || !EVENT_ID.test(event.id) || typeof event.title !== "string" ||
      event.title.length < 1 || event.title.length > 200 || (status !== "registered" && status !== "waiting" && status !== null) ||
      registered === null || capacity === null || waiting === null || typeof registration.open !== "boolean") {
    throw new Error("Invalid dashboard event sign-up response");
  }
  const startsAt = typeof event.startsAt === "string" && Number.isFinite(Date.parse(event.startsAt)) ? event.startsAt : null;
  const dashboard = (url: URL) => url.origin === origin;
  const google = record(event.calendar) ? link(event.calendar.google, (url) => url.hostname === "calendar.google.com") : null;
  const ics = record(event.calendar) ? link(event.calendar.ics, dashboard) : null;
  return {
    outcome: value.outcome as EventRsvpOutcome,
    event: {
      id: event.id,
      title: event.title,
      startsAt,
      url: link(event.url, dashboard),
      calendar: google && ics ? { google, ics } : null,
    },
    registration: {
      status,
      waitlistPosition: count(registration.waitlistPosition),
      registered,
      capacity,
      waiting,
      open: registration.open,
    },
  };
}

export class DashboardEventsClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/events/rsvp", base);
    this.origin = base.origin;
  }

  public async rsvp(eventId: string, userId: string, action: EventRsvpAction): Promise<EventRsvpResult> {
    const response = await this.fetcher(this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ eventId, userId, action }),
    });
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) throw new Error("Dashboard event sign-up response too large");
    if (response.status === 404) {
      // An older dashboard has no such route (HTML or a generic body); a known event that is gone says "missing".
      let missing: boolean;
      try {
        missing = (JSON.parse(text) as { outcome?: unknown }).outcome === "missing";
      } catch {
        missing = false;
      }
      throw new EventRsvpUnavailableError(missing ? "missing" : "unsupported");
    }
    if (response.status === 429 || response.status === 409 || response.status === 503) throw new EventRsvpUnavailableError("busy");
    if (!response.ok) throw new EventRsvpUnavailableError("failed");
    return parseEventRsvp(JSON.parse(text), this.origin);
  }
}
