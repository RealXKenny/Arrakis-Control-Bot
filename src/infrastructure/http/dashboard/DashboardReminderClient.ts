import { dashboardRequest } from "./dashboardRequest.js";
/**
 * Reads the dashboard's Discord reminders feed (`GET /api/v1/bot/reminders`, Bearer `DASHBOARD_API_TOKEN`). The
 * dashboard decides what is due; the bot only posts. Every field is validated before anything reaches Discord.
 */
export type DashboardReminderKind =
  | "operation-reminder"
  | "operation-changed"
  | "operation-cancelled"
  | "poll-opened"
  | "poll-closed"
  | "event-reminder"
  | "upkeep-low"
  | "market-price"
  | "event-payout"
  | "bounty"
  | "advent-last-door"
  | "task-due"
  | "inbox-digest";

/** Values of a low-upkeep DM (`upkeep-low`), so the bot can write it in the server's language. */
export interface DashboardUpkeepAlert {
  resource: "water" | "generator";
  urgent: boolean;
  base: string;
  percent: number | null;
  /** ISO time the generator is estimated to run out, for `generator` alerts. */
  runsOutAt: string | null;
}

/** Values of a market price alert DM (`market-price`): a watched item's lowest asking price crossed the member's alert. */
export interface DashboardMarketAlert {
  item: string;
  grade: number | null;
  condition: "below" | "above";
  /** Whole Solari amounts as decimal strings. */
  lowest: string;
  threshold: string;
}

/** Values of an attendance-reward DM (`event-payout`): the event's title and the whole Solaris paid into the bank. */
export interface DashboardEventPayout {
  event: string;
  amount: string;
}

/** Values of a bounty DM to its poster (`bounty`): what became of it, the target's name and the whole Solaris. */
export interface DashboardBountyNotice {
  event: "claimed" | "expired" | "cancelled";
  target: string;
  amount: string;
}

/** Values of the December 24 advent DM (`advent-last-door`): when the last door opens (ISO). */
export interface DashboardAdventReminder {
  opensAt: string;
}

/**
 * One DM held for a member's daily digest (dashboard #114): the item as it would have been sent, without delivery,
 * recipients, locales or long text, plus when it was held.
 */
export interface DashboardDigestEntry {
  id: string;
  kind: Exclude<DashboardReminderKind, "inbox-digest">;
  title: string;
  url: string;
  heldAt: string;
  upkeep?: DashboardUpkeepAlert;
  market?: DashboardMarketAlert;
  payout?: DashboardEventPayout;
  bounty?: DashboardBountyNotice;
  advent?: DashboardAdventReminder;
  eventId?: string;
}

/** The daily digest DM (`inbox-digest`): the member's local day, the held DMs (oldest first) and how many more there were. */
export interface DashboardDigest {
  day: string;
  entries: DashboardDigestEntry[];
  more: number;
  /** `quiet`: the DMs held during the member's quiet hours (dashboard #131), sent when they ended. */
  source?: "quiet";
}

export interface DashboardReminder {
  id: string;
  kind: DashboardReminderKind;
  delivery: { mode: "dm" | "channel"; channelId: string | null };
  recipients: string[];
  title: string;
  text: string;
  url: string;
  upkeep?: DashboardUpkeepAlert;
  market?: DashboardMarketAlert;
  payout?: DashboardEventPayout;
  bounty?: DashboardBountyNotice;
  advent?: DashboardAdventReminder;
  digest?: DashboardDigest;
  /** Community event reminders name their event, for the Leave button on the DM. */
  eventId?: string;
  /** Dashboard language each recipient picked (dashboard 2.0.24+), by Discord user id. */
  locales?: Record<string, string>;
}

const KINDS = new Set<DashboardReminderKind>([
  "operation-reminder", "operation-changed", "operation-cancelled", "poll-opened", "poll-closed", "event-reminder", "upkeep-low", "market-price", "event-payout", "bounty", "advent-last-door", "task-due", "inbox-digest",
]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const EVENT_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
/** The dashboard lists at most 20 held DMs per digest; a little slack for a newer dashboard. */
const MAX_DIGEST_ENTRIES = 25;
const SNOWFLAKE = /^\d{15,25}$/;
const LOCALE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const MAX_RESPONSE_BYTES = 1_000_000;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseLocales(value: unknown, recipients: readonly string[]): Record<string, string> | null {
  if (!record(value)) return null;
  const locales: Record<string, string> = {};
  for (const id of recipients) {
    const locale = value[id];
    if (typeof locale === "string" && LOCALE.test(locale)) locales[id] = locale;
  }
  return Object.keys(locales).length ? locales : null;
}

function parseUpkeep(value: unknown): DashboardUpkeepAlert | null {
  if (!record(value) || (value.resource !== "water" && value.resource !== "generator") || typeof value.urgent !== "boolean" ||
      typeof value.base !== "string" || value.base.length < 1 || value.base.length > 120) return null;
  const percent = typeof value.percent === "number" && Number.isFinite(value.percent) && value.percent >= 0 && value.percent <= 100
    ? Math.round(value.percent) : null;
  const runsOutAt = typeof value.runsOutAt === "string" && Number.isFinite(Date.parse(value.runsOutAt)) ? value.runsOutAt : null;
  if (value.resource === "water" ? percent === null : runsOutAt === null) return null;
  return { resource: value.resource, urgent: value.urgent, base: value.base, percent, runsOutAt };
}

const SOLARI = /^(0|[1-9][0-9]{0,29})$/;

function parseMarket(value: unknown): DashboardMarketAlert | null {
  if (!record(value) || (value.condition !== "below" && value.condition !== "above") ||
      typeof value.item !== "string" || value.item.length < 1 || value.item.length > 120 ||
      typeof value.lowest !== "string" || !SOLARI.test(value.lowest) ||
      typeof value.threshold !== "string" || !SOLARI.test(value.threshold)) return null;
  const grade = Number.isSafeInteger(value.grade) && (value.grade as number) >= 0 && (value.grade as number) <= 99 ? value.grade as number : null;
  return { item: value.item, grade, condition: value.condition, lowest: value.lowest, threshold: value.threshold };
}

function parsePayout(value: unknown): DashboardEventPayout | null {
  if (!record(value) || typeof value.event !== "string" || value.event.length < 1 || value.event.length > 120 ||
      typeof value.amount !== "string" || !SOLARI.test(value.amount) || value.amount === "0") return null;
  return { event: value.event, amount: value.amount };
}

function parseBountyNotice(value: unknown): DashboardBountyNotice | null {
  if (!record(value) || (value.event !== "claimed" && value.event !== "expired" && value.event !== "cancelled") ||
      typeof value.target !== "string" || value.target.length < 1 || value.target.length > 64 ||
      typeof value.amount !== "string" || !SOLARI.test(value.amount) || value.amount === "0") return null;
  return { event: value.event, target: value.target, amount: value.amount };
}

function parseAdventReminder(value: unknown): DashboardAdventReminder | null {
  if (!record(value) || typeof value.opensAt !== "string" || value.opensAt.length > 40 || !Number.isFinite(Date.parse(value.opensAt))) return null;
  return { opensAt: value.opensAt };
}

/**
 * The typed values a kind is written from, or null when that kind needs them and they are missing or invalid. Kinds
 * written from their title and text alone answer an empty object.
 */
function parseTyped(kind: string, entry: Record<string, unknown>): Partial<DashboardReminder> | null {
  switch (kind) {
    case "upkeep-low": {
      const upkeep = parseUpkeep(entry.upkeep);
      return upkeep ? { upkeep } : null;
    }
    case "market-price": {
      const market = parseMarket(entry.market);
      return market ? { market } : null;
    }
    case "event-payout": {
      const payout = parsePayout(entry.payout);
      return payout ? { payout } : null;
    }
    case "bounty": {
      const bounty = parseBountyNotice(entry.bounty);
      return bounty ? { bounty } : null;
    }
    case "advent-last-door": {
      const advent = parseAdventReminder(entry.advent);
      return advent ? { advent } : null;
    }
    default:
      return {};
  }
}

/** One held DM of a digest; null (the entry is left out) when anything about it is off. */
function parseDigestEntry(value: unknown, origin: string): DashboardDigestEntry | null {
  if (!record(value) || typeof value.id !== "string" || value.id.length < 1 || value.id.length > 400 ||
      typeof value.kind !== "string" || value.kind === "inbox-digest" || !KINDS.has(value.kind as DashboardReminderKind) ||
      typeof value.title !== "string" || value.title.length < 1 || value.title.length > 300 ||
      typeof value.url !== "string" || typeof value.heldAt !== "string" || value.heldAt.length > 40 ||
      !Number.isFinite(Date.parse(value.heldAt))) return null;
  let url: URL;
  try {
    url = new URL(value.url);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const typed = parseTyped(value.kind, value);
  if (!typed) return null;
  return {
    id: value.id,
    kind: value.kind as DashboardDigestEntry["kind"],
    title: value.title,
    url: url.toString(),
    heldAt: value.heldAt,
    ...typed,
    ...((value.kind === "event-reminder" || value.kind === "event-payout") && typeof value.eventId === "string" && EVENT_ID.test(value.eventId)
      ? { eventId: value.eventId }
      : {}),
  } as DashboardDigestEntry;
}

function parseDigest(value: unknown, origin: string): DashboardDigest | null {
  if (!record(value) || typeof value.day !== "string" || !DAY.test(value.day) || !Array.isArray(value.entries) ||
      value.entries.length > MAX_DIGEST_ENTRIES || !Number.isSafeInteger(value.more) || (value.more as number) < 0 ||
      (value.more as number) > 100_000) return null;
  const entries = value.entries.map((entry) => parseDigestEntry(entry, origin));
  // An entry the bot cannot read is still an alert the member had: count it with the rest rather than lose it.
  const kept = entries.filter((entry): entry is DashboardDigestEntry => entry !== null);
  const more = (value.more as number) + entries.length - kept.length;
  if (!kept.length && !more) return null;
  return value.source === "quiet" ? { day: value.day, entries: kept, more, source: "quiet" } : { day: value.day, entries: kept, more };
}

export function parseReminderFeed(value: unknown, origin: string): DashboardReminder[] {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !Array.isArray(value.items) || value.items.length > 500) {
    throw new Error("Invalid dashboard reminders response");
  }
  const items: DashboardReminder[] = [];
  for (const entry of value.items) {
    if (!record(entry) || typeof entry.id !== "string" || entry.id.length < 1 || entry.id.length > 400 ||
        typeof entry.kind !== "string" || !KINDS.has(entry.kind as DashboardReminderKind) ||
        !record(entry.delivery) || (entry.delivery.mode !== "dm" && entry.delivery.mode !== "channel") ||
        !Array.isArray(entry.recipients) || entry.recipients.length > 100 ||
        !entry.recipients.every((id) => typeof id === "string" && SNOWFLAKE.test(id)) ||
        typeof entry.title !== "string" || entry.title.length < 1 || entry.title.length > 300 ||
        typeof entry.text !== "string" || entry.text.length > 1500 || typeof entry.url !== "string") continue;
    const channelId = entry.delivery.channelId;
    if (entry.delivery.mode === "channel" && (typeof channelId !== "string" || !SNOWFLAKE.test(channelId))) continue;
    let url: URL;
    try {
      url = new URL(entry.url);
    } catch {
      continue;
    }
    // Links only ever point back at the dashboard the bot is configured for.
    if (url.origin !== origin) continue;
    // Low-upkeep DMs are written from their values, and only ever go to members directly.
    const upkeep = entry.kind === "upkeep-low" ? parseUpkeep(entry.upkeep) : null;
    if (entry.kind === "upkeep-low" && (!upkeep || entry.delivery.mode !== "dm")) continue;
    // Market price alerts likewise: written from their values, and only ever sent to the member who set them.
    const market = entry.kind === "market-price" ? parseMarket(entry.market) : null;
    if (entry.kind === "market-price" && (!market || entry.delivery.mode !== "dm" || entry.recipients.length !== 1)) continue;
    // Attendance-reward DMs likewise: written from their values, one member each.
    const payout = entry.kind === "event-payout" ? parsePayout(entry.payout) : null;
    if (entry.kind === "event-payout" && (!payout || entry.delivery.mode !== "dm" || entry.recipients.length !== 1)) continue;
    // Bounty DMs likewise: written from their values, only ever to the member who posted the bounty.
    const bounty = entry.kind === "bounty" ? parseBountyNotice(entry.bounty) : null;
    if (entry.kind === "bounty" && (!bounty || entry.delivery.mode !== "dm" || entry.recipients.length !== 1)) continue;
    // The last advent door reminder likewise: written from its values, one member each.
    const advent = entry.kind === "advent-last-door" ? parseAdventReminder(entry.advent) : null;
    if (entry.kind === "advent-last-door" && (!advent || entry.delivery.mode !== "dm" || entry.recipients.length !== 1)) continue;
    // The daily digest (dashboard #114): one member, written from its held entries.
    const digest = entry.kind === "inbox-digest" ? parseDigest(entry.digest, origin) : null;
    if (entry.kind === "inbox-digest" && (!digest || entry.delivery.mode !== "dm" || entry.recipients.length !== 1)) continue;
    const recipients = [...new Set(entry.recipients as string[])];
    const locales = parseLocales(entry.locales, recipients);
    items.push({
      id: entry.id,
      kind: entry.kind as DashboardReminderKind,
      delivery: { mode: entry.delivery.mode, channelId: entry.delivery.mode === "channel" ? channelId as string : null },
      recipients,
      title: entry.title,
      text: entry.text,
      url: url.toString(),
      ...(upkeep ? { upkeep } : {}),
      ...(market ? { market } : {}),
      ...(payout ? { payout } : {}),
      ...(bounty ? { bounty } : {}),
      ...(advent ? { advent } : {}),
      ...(digest ? { digest } : {}),
      ...((entry.kind === "event-reminder" || entry.kind === "event-payout") && typeof entry.eventId === "string" && EVENT_ID.test(entry.eventId)
        ? { eventId: entry.eventId }
        : {}),
      ...(locales ? { locales } : {}),
    });
  }
  return items;
}

export class DashboardReminderClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/reminders", base);
    this.origin = base.origin;
  }

  public async fetchDue(): Promise<DashboardReminder[]> {
    return dashboardRequest(fetch, this.endpoint, {
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    }, async (response) => {
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard reminders unavailable (HTTP ${response.status})`);
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > MAX_RESPONSE_BYTES) throw new Error("Dashboard reminders response too large");
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      return parseReminderFeed(JSON.parse(Buffer.concat(chunks).toString("utf8")), this.origin);
    });
  }
}
