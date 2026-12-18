import { dashboardRequest } from "./dashboardRequest.js";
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

/** Discord's limit for a link button's URL. */
const LINK_BUTTON_URL_MAX = 512;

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
  // These become Discord link buttons, and Discord refuses the whole reply when a button URL is over 512 characters.
  // Dashboards from 2.1.1 (#206) keep them under it; an older one could send a longer Google link, so drop them then.
  const button = (url: string | null) => (url && url.length <= LINK_BUTTON_URL_MAX ? url : null);
  const google = record(event.calendar) ? button(link(event.calendar.google, (url) => url.hostname === "calendar.google.com")) : null;
  const ics = record(event.calendar) ? button(link(event.calendar.ics, dashboard)) : null;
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

/** Result of a voice-channel roll call (`POST /api/v1/bot/events/attendance`): counts only, never names. */
export interface EventAttendanceResult {
  event: { id: string; title: string; startsAt: string | null; attendeeSolaris: string };
  attendance: {
    inChannel: number;
    marked: number;
    alreadyMarked: number;
    notSignedUp: number;
    attended: number;
    paid: number;
    full: boolean;
  };
  /** The event's attendance list on the dashboard's Admin -> Events page. */
  url: string | null;
}

/** The dashboard refused a roll call: not staff, no such event, not started yet, busy, or an older dashboard. */
export class EventAttendanceRefusedError extends Error {
  public constructor(public readonly reason: "not-staff" | "no-event" | "not-started" | "busy" | "unsupported" | "failed", message?: string) {
    super(message ?? `Event attendance refused (${reason})`);
  }
}

const SOLARIS = /^(0|[1-9][0-9]{0,14})$/;

export function parseEventAttendance(value: unknown, origin: string): EventAttendanceResult {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !record(value.event) || !record(value.attendance)) {
    throw new Error("Invalid dashboard event attendance response");
  }
  const { event, attendance } = value;
  const counts = {
    inChannel: count(attendance.inChannel),
    marked: count(attendance.marked),
    alreadyMarked: count(attendance.alreadyMarked),
    notSignedUp: count(attendance.notSignedUp),
    attended: count(attendance.attended),
    paid: count(attendance.paid),
  };
  if (typeof event.id !== "string" || !EVENT_ID.test(event.id) || typeof event.title !== "string" || event.title.length < 1 ||
      event.title.length > 200 || typeof event.attendeeSolaris !== "string" || !SOLARIS.test(event.attendeeSolaris) ||
      Object.values(counts).some((entry) => entry === null) || typeof attendance.full !== "boolean") {
    throw new Error("Invalid dashboard event attendance response");
  }
  return {
    event: {
      id: event.id,
      title: event.title,
      startsAt: typeof event.startsAt === "string" && Number.isFinite(Date.parse(event.startsAt)) ? event.startsAt : null,
      attendeeSolaris: event.attendeeSolaris,
    },
    attendance: { ...(counts as Record<keyof typeof counts, number>), full: attendance.full },
    url: link(value.url, (url) => url.origin === origin),
  };
}

/** An event whose Discord check-in is open now (`GET /api/v1/bot/events/check-ins`, #105). */
export interface OpenCheckIn {
  id: string;
  title: string;
  startsAt: string;
  closesAt: string;
  /** The event on the dashboard's public events page, or null when the dashboard has no public URL. */
  url: string | null;
}

export type EventCheckInOutcome = "checked-in" | "already" | "not-signed-up" | "full" | "not-open" | "closed";

/** What a Check in press did for the member who pressed it (`POST /api/v1/bot/events/check-in`). */
export interface EventCheckInResult {
  outcome: EventCheckInOutcome;
  event: { id: string; title: string; opensAt: string; closesAt: string; attendeeSolaris: string };
}

/** The dashboard could not take a check-in: the event is gone, it is busy, or it is older than 2.1.1. */
export class EventCheckInUnavailableError extends Error {
  public constructor(public readonly reason: "missing" | "busy" | "unsupported" | "failed") {
    super(`Event check-in unavailable (${reason})`);
  }
}

const CHECK_IN_OUTCOMES = new Set<EventCheckInOutcome>(["checked-in", "already", "not-signed-up", "full", "not-open", "closed"]);
const MAX_OPEN_CHECK_INS = 50;

function isoTime(value: unknown): string | null {
  return typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value)) ? value : null;
}

function eventTitle(value: unknown): string | null {
  return typeof value === "string" && value.length >= 1 && value.length <= 200 ? value : null;
}

/** Validates the open check-in list. Entries that do not parse are dropped rather than failing the whole list. */
export function parseOpenCheckIns(value: unknown, origin: string): OpenCheckIn[] {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !Array.isArray(value.events)) {
    throw new Error("Invalid dashboard event check-in list");
  }
  const events: OpenCheckIn[] = [];
  for (const entry of value.events.slice(0, MAX_OPEN_CHECK_INS)) {
    if (!record(entry) || typeof entry.id !== "string" || !EVENT_ID.test(entry.id)) continue;
    const title = eventTitle(entry.title);
    const startsAt = isoTime(entry.startsAt);
    const closesAt = isoTime(entry.closesAt);
    if (!title || !startsAt || !closesAt || Date.parse(closesAt) <= Date.parse(startsAt)) continue;
    events.push({ id: entry.id, title, startsAt, closesAt, url: link(entry.url, (url) => url.origin === origin) });
  }
  return events;
}

export function parseEventCheckIn(value: unknown): EventCheckInResult {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || typeof value.outcome !== "string" ||
      !CHECK_IN_OUTCOMES.has(value.outcome as EventCheckInOutcome) || !record(value.event)) {
    throw new Error("Invalid dashboard event check-in response");
  }
  const event = value.event;
  const title = eventTitle(event.title);
  const opensAt = isoTime(event.opensAt);
  const closesAt = isoTime(event.closesAt);
  if (typeof event.id !== "string" || !EVENT_ID.test(event.id) || !title || !opensAt || !closesAt ||
      typeof event.attendeeSolaris !== "string" || !SOLARIS.test(event.attendeeSolaris)) {
    throw new Error("Invalid dashboard event check-in response");
  }
  return { outcome: value.outcome as EventCheckInOutcome, event: { id: event.id, title, opensAt, closesAt, attendeeSolaris: event.attendeeSolaris } };
}

/** One placement in posted event results (`GET /api/v1/bot/events/results`, dashboard #204, bot #135). */
export interface EventResultPlacement {
  place: number;
  name: string;
  /** Solaris as a decimal string, "0" for none. */
  prizeSolaris: string;
  prizeItems: string;
  /** True only while the dashboard confirms the prize in the winner's player bank. */
  paid: boolean;
}

/** A finished event's published results, as the bot posts them. Names and prizes only, never Discord accounts. */
export interface EventResultsItem {
  eventId: string;
  title: string;
  endsAt: string | null;
  /** Changes whenever the results change; the bot edits its post then. */
  revision: string;
  updatedAt: string;
  note: string;
  placements: EventResultPlacement[];
  prizesPaid: string;
  attendance: { attended: number; paid: number; amountEach: string } | null;
  photos: number;
  /** The results page on the dashboard, or null when the dashboard has no public URL. */
  url: string | null;
}

export interface EventResultsFeed {
  /** The channel the dashboard announced events in (its COMMUNITY_EVENTS_CHANNEL_ID), or null when not set. */
  channelId: string | null;
  results: EventResultsItem[];
}

const MAX_RESULTS = 50;
const MAX_RESULTS_RESPONSE_BYTES = 262_144;
const REVISION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SNOWFLAKE = /^\d{15,25}$/;
const PRIZE = /^(0|[1-9][0-9]{0,12})$/;
const TOTAL = /^(0|[1-9][0-9]{0,15})$/;

function boundedText(value: unknown, max: number): string | null {
  return typeof value === "string" && value.length <= max ? value : null;
}

function parsePlacements(value: unknown): EventResultPlacement[] | null {
  if (!Array.isArray(value) || value.length > 10) return null;
  const rows: EventResultPlacement[] = [];
  for (const entry of value) {
    if (!record(entry) || typeof entry.place !== "number" || !Number.isInteger(entry.place) || entry.place < 1 || entry.place > 10) return null;
    const name = boundedText(entry.name, 80);
    const prizeItems = boundedText(entry.prizeItems, 200);
    if (!name || prizeItems === null || typeof entry.prizeSolaris !== "string" || !PRIZE.test(entry.prizeSolaris) || typeof entry.paid !== "boolean") return null;
    rows.push({ place: entry.place, name, prizeSolaris: entry.prizeSolaris, prizeItems, paid: entry.paid });
  }
  if (new Set(rows.map((row) => row.place)).size !== rows.length) return null;
  return rows.sort((a, b) => a.place - b.place);
}

/**
 * Validates the results feed. An entry that does not parse is dropped (and so never posted) rather than failing the
 * whole feed; a feed that is not the expected shape throws.
 */
export function parseEventResults(value: unknown, origin: string): EventResultsFeed {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !Array.isArray(value.results) ||
      (value.channelId !== null && (typeof value.channelId !== "string" || !SNOWFLAKE.test(value.channelId)))) {
    throw new Error("Invalid dashboard event results feed");
  }
  const results: EventResultsItem[] = [];
  for (const entry of value.results.slice(0, MAX_RESULTS)) {
    if (!record(entry) || typeof entry.eventId !== "string" || !EVENT_ID.test(entry.eventId)) continue;
    const title = eventTitle(entry.title);
    const updatedAt = isoTime(entry.updatedAt);
    const note = boundedText(entry.note, 1_000);
    const placements = parsePlacements(entry.placements);
    const attendance = entry.attendance === null
      ? null
      : record(entry.attendance) && count(entry.attendance.attended, 100_000) !== null && count(entry.attendance.paid, 100_000) !== null &&
          typeof entry.attendance.amountEach === "string" && TOTAL.test(entry.attendance.amountEach)
        ? { attended: entry.attendance.attended as number, paid: entry.attendance.paid as number, amountEach: entry.attendance.amountEach }
        : undefined;
    if (!title || !updatedAt || note === null || !placements || attendance === undefined ||
        typeof entry.revision !== "string" || !REVISION.test(entry.revision) ||
        typeof entry.prizesPaid !== "string" || !TOTAL.test(entry.prizesPaid) || count(entry.photos, 6) === null) continue;
    results.push({
      eventId: entry.eventId,
      title,
      endsAt: isoTime(entry.endsAt),
      revision: entry.revision,
      updatedAt,
      note,
      placements,
      prizesPaid: entry.prizesPaid,
      attendance,
      photos: entry.photos as number,
      url: link(entry.url, (url) => url.origin === origin),
    });
  }
  return { channelId: value.channelId as string | null, results };
}

export class DashboardEventsClient {
  private readonly endpoint: URL;
  private readonly attendanceEndpoint: URL;
  private readonly checkInsEndpoint: URL;
  private readonly checkInEndpoint: URL;
  private readonly resultsEndpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/events/rsvp", base);
    this.attendanceEndpoint = new URL("/api/v1/bot/events/attendance", base);
    this.checkInsEndpoint = new URL("/api/v1/bot/events/check-ins", base);
    this.checkInEndpoint = new URL("/api/v1/bot/events/check-in", base);
    this.resultsEndpoint = new URL("/api/v1/bot/events/results", base);
    this.origin = base.origin;
  }

  /**
   * Voice-channel roll call: who is in the event voice channel, sent for the staff member who ran it. The dashboard
   * re-checks that member's staff tier and marks the signed-up members present; it never pays from here.
   */
  public async recordAttendance(input: { eventId: string | null; staffUserId: string; present: readonly string[] }): Promise<EventAttendanceResult> {
    return dashboardRequest(this.fetcher, this.attendanceEndpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ eventId: input.eventId, staffUserId: input.staffUserId, present: input.present }),
    }, async (response) => {
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new Error("Dashboard event attendance response too large");
      let code: unknown;
      try {
        code = (JSON.parse(text) as { code?: unknown }).code;
      } catch {
        code = null;
      }
      if (response.status === 403 && code === "NOT_STAFF") throw new EventAttendanceRefusedError("not-staff");
      if (response.status === 404) throw new EventAttendanceRefusedError(code === "NO_EVENT" ? "no-event" : "unsupported");
      if (response.status === 409 && code === "NOT_STARTED") throw new EventAttendanceRefusedError("not-started");
      if (response.status === 429 || response.status === 409 || response.status === 503) throw new EventAttendanceRefusedError("busy");
      if (!response.ok) throw new EventAttendanceRefusedError("failed");
      return parseEventAttendance(JSON.parse(text), this.origin);
    });
  }

  /**
   * Events whose check-in is open now (#105): published, not cancelled, started less than 30 minutes ago. A dashboard
   * older than 2.1.1 answers 404, which reads as "none" so the poll stays quiet until the dashboard is updated.
   */
  public async openCheckIns(): Promise<OpenCheckIn[]> {
    return dashboardRequest(this.fetcher, this.checkInsEndpoint, {
      method: "GET",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new Error("Dashboard event check-in list too large");
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`Dashboard event check-in list failed (${response.status})`);
      return parseOpenCheckIns(JSON.parse(text), this.origin);
    });
  }

  /**
   * Finished events' published results (#135). A dashboard older than 2.1.1 answers 404, which reads as no results.
   * @throws when the dashboard cannot be reached or answers anything else.
   */
  public async eventResults(): Promise<EventResultsFeed> {
    return dashboardRequest(this.fetcher, this.resultsEndpoint, {
      method: "GET",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      const text = await response.text();
      if (text.length > MAX_RESULTS_RESPONSE_BYTES) throw new Error("Dashboard event results feed too large");
      if (response.status === 404) return { channelId: null, results: [] };
      if (!response.ok) throw new Error(`Dashboard event results feed failed (${response.status})`);
      return parseEventResults(JSON.parse(text), this.origin);
    });
  }

  /** A member pressed Check in (#105). The dashboard marks them present when they signed up and check-in is open. */
  public async checkIn(eventId: string, userId: string): Promise<EventCheckInResult> {
    return dashboardRequest(this.fetcher, this.checkInEndpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ eventId, userId }),
    }, async (response) => {
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new Error("Dashboard event check-in response too large");
      if (response.status === 404) {
        let code: unknown;
        try {
          code = (JSON.parse(text) as { code?: unknown }).code;
        } catch {
          code = null;
        }
        throw new EventCheckInUnavailableError(code === "NO_EVENT" ? "missing" : "unsupported");
      }
      if (response.status === 429 || response.status === 409 || response.status === 503) throw new EventCheckInUnavailableError("busy");
      if (!response.ok) throw new EventCheckInUnavailableError("failed");
      return parseEventCheckIn(JSON.parse(text));
    });
  }

  public async rsvp(eventId: string, userId: string, action: EventRsvpAction): Promise<EventRsvpResult> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ eventId, userId, action }),
    }, async (response) => {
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
    });
  }
}
