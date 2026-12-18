import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";
import { BOT_LANGUAGES, type BotLanguage } from "../../../shared/i18n/languages.js";

/**
 * The language a member picked for Arrakis Control (`/language`, #115). It is stored once, on the dashboard, as the
 * member's account language (keyed by Discord id), so a choice made in Discord shows on the dashboard and the footer
 * picker there changes what the bot answers in. Two routes, both Bearer `DASHBOARD_API_TOKEN`:
 *
 * - `POST /api/v1/bot/language` `{ userId, action: "status" | "set" | "clear", locale? }`: one member's own choice.
 * - `GET /api/v1/bot/languages`: every choice, for `MemberLanguages`' sync every five minutes.
 *
 * A dashboard older than 2.1.1 answers 404, which reads as unavailable (change) or as "no list" (sync).
 */
export type LanguageAction = "status" | "set" | "clear";

export type LanguageChange =
  | { status: "ok"; /** null: Automatic (follow Discord). */ locale: BotLanguage | null; url: string }
  | { status: "unavailable" | "limited" };

export interface PickedLanguages {
  /** False when the dashboard stopped at its listing limit (50,000 members); the rest keep their Discord language. */
  complete: boolean;
  locales: Map<string, BotLanguage>;
}

const SNOWFLAKE = /^\d{15,25}$/;
const MAX_CHANGE_BYTES = 4_000;
/** 50,000 entries of about 30 bytes each, with room to spare. */
const MAX_LIST_BYTES = 4_000_000;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const botLanguage = (value: unknown): BotLanguage | null =>
  typeof value === "string" && (BOT_LANGUAGES as readonly string[]).includes(value) ? value as BotLanguage : null;

/** Links only ever point back at the dashboard the bot is configured for. */
function pageUrl(value: unknown, origin: string): string {
  if (typeof value === "string") {
    try {
      if (new URL(value).origin === origin) return new URL(value).toString();
    } catch {
      // Keep the default link.
    }
  }
  return `${origin}/`;
}

export function parseLanguageChange(value: unknown, origin: string): LanguageChange {
  if (!record(value) || value.apiVersion !== "1") throw new Error("Invalid dashboard language response");
  if (value.status === "unavailable" || value.status === "limited") return { status: value.status };
  if (value.ok !== true || value.status !== "ok") throw new Error("Invalid dashboard language response");
  const locale = value.locale === null ? null : botLanguage(value.locale);
  // A language this bot does not know (a newer dashboard) is refused rather than shown as Automatic.
  if (locale === null && value.locale !== null) throw new Error("Invalid dashboard language response");
  return { status: "ok", locale, url: pageUrl(value.url, origin) };
}

/** Unknown ids and languages are skipped one by one, so one bad entry never drops everyone else's choice. */
export function parsePickedLanguages(value: unknown): PickedLanguages | null {
  if (!record(value) || value.apiVersion !== "1") throw new Error("Invalid dashboard languages response");
  if (value.status === "unavailable") return null;
  if (value.ok !== true || value.status !== "ok" || !record(value.locales)) throw new Error("Invalid dashboard languages response");
  const locales = new Map<string, BotLanguage>();
  for (const [userId, locale] of Object.entries(value.locales)) {
    const language = botLanguage(locale);
    if (SNOWFLAKE.test(userId) && language) locales.set(userId, language);
  }
  return { complete: value.complete === true, locales };
}

export class DashboardLanguageClient {
  private readonly changeEndpoint: URL;
  private readonly listEndpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.changeEndpoint = new URL("/api/v1/bot/language", base);
    this.listEndpoint = new URL("/api/v1/bot/languages", base);
    this.origin = base.origin;
  }

  /**
   * Reads (`status`), sets or clears the member's own choice. Only ever called for the member who ran `/language`.
   * 429 is the dashboard's per-member budget (10 changes a minute).
   */
  public async change(userId: string, action: LanguageAction, locale?: BotLanguage): Promise<LanguageChange> {
    if (!SNOWFLAKE.test(userId)) throw new Error("Invalid member for the dashboard language change");
    if ((action === "set") !== (locale !== undefined)) throw new Error("A language goes with set only");
    return dashboardRequest(this.fetcher, this.changeEndpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(action === "set" ? { userId, action, locale } : { userId, action }),
    }, async (response) => {
      if (response.status === 429 || response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status === 429 ? "limited" : "unavailable" };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard language unavailable (HTTP ${response.status})`);
      }
      const body = await readBoundedBody(response, MAX_CHANGE_BYTES, "Dashboard language response too large");
      return parseLanguageChange(JSON.parse(body.toString("utf8")), this.origin);
    });
  }

  /** Every member's choice, or null when the dashboard cannot say (no route yet, or its storage is down). */
  public async list(): Promise<PickedLanguages | null> {
    return dashboardRequest(this.fetcher, this.listEndpoint, {
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard languages unavailable (HTTP ${response.status})`);
      }
      const body = await readBoundedBody(response, MAX_LIST_BYTES, "Dashboard languages response too large");
      return parsePickedLanguages(JSON.parse(body.toString("utf8")));
    });
  }
}
