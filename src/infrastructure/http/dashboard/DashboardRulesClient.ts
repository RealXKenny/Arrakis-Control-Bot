import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Reads the community rule book administrators edit on the dashboard (`GET /api/v1/bot/rules`, Bearer
 * `DASHBOARD_API_TOKEN`). `ruleBook` is null until the first save there; the rules panel then keeps the built-in
 * `rulesCatalog.ts`. `notice` is the newest change notice an administrator asked for.
 */
export interface DashboardRuleSection { title: string; emoji: string; summary: string; rules: string[] }

export interface DashboardRuleBook {
  revision: number;
  updatedAt: number;
  introduction: string;
  sections: DashboardRuleSection[];
  enforcement: { steps: Array<{ label: string; detail: string }>; zeroTolerance: string[]; warningExpiryDays: number };
  closing: string;
}

export interface DashboardRulesNotice { revision: number; summary: string; changes: string[]; createdAt: number }

export interface DashboardRules { ruleBook: DashboardRuleBook | null; notice: DashboardRulesNotice | null }

/** The same limits the dashboard enforces (`features/rule-book/model.ts`), so nothing reaches Discord unbounded. */
const LIMITS = {
  introduction: 2_000, sections: 20, title: 60, emoji: 16, summary: 240, rulesPerSection: 25, rule: 800,
  steps: 8, stepLabel: 40, stepDetail: 200, zeroTolerance: 12, zeroToleranceItem: 160, closing: 1_500,
  noticeSummary: 500, changes: 40, change: 200,
} as const;
const MAX_RESPONSE_BYTES = 256 * 1024;

const invalid = (): Error => new Error("Invalid dashboard rule book response");
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function text(value: unknown, max: number, min = 1): string {
  if (typeof value !== "string" || value.length < min || value.length > max) throw invalid();
  return value;
}

function list<T>(value: unknown, max: number, read: (item: unknown) => T, min = 0): T[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw invalid();
  return value.map(read);
}

function time(value: unknown): number {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(parsed)) throw invalid();
  return parsed;
}

function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw invalid();
  return value;
}

function ruleBook(value: unknown): DashboardRuleBook | null {
  if (value === null) return null;
  if (!record(value) || !record(value.enforcement)) throw invalid();
  const { enforcement } = value;
  const days = enforcement.warningExpiryDays;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 365) throw invalid();
  return {
    revision: revision(value.revision),
    updatedAt: time(value.updatedAt),
    introduction: text(value.introduction, LIMITS.introduction),
    sections: list(value.sections, LIMITS.sections, (section) => {
      if (!record(section)) throw invalid();
      return {
        title: text(section.title, LIMITS.title),
        emoji: text(section.emoji, LIMITS.emoji),
        summary: text(section.summary, LIMITS.summary, 0),
        rules: list(section.rules, LIMITS.rulesPerSection, (rule) => text(rule, LIMITS.rule), 1),
      };
    }, 1),
    enforcement: {
      steps: list(enforcement.steps, LIMITS.steps, (step) => {
        if (!record(step)) throw invalid();
        return { label: text(step.label, LIMITS.stepLabel), detail: text(step.detail, LIMITS.stepDetail) };
      }, 1),
      zeroTolerance: list(enforcement.zeroTolerance, LIMITS.zeroTolerance, (item) => text(item, LIMITS.zeroToleranceItem)),
      warningExpiryDays: days,
    },
    closing: text(value.closing, LIMITS.closing),
  };
}

function notice(value: unknown): DashboardRulesNotice | null {
  if (value === null) return null;
  if (!record(value)) throw invalid();
  return {
    revision: revision(value.revision),
    summary: text(value.summary, LIMITS.noticeSummary),
    changes: list(value.changes, LIMITS.changes, (change) => text(change, LIMITS.change)),
    createdAt: time(value.createdAt),
  };
}

export function parseRules(value: unknown): DashboardRules {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1") throw invalid();
  return { ruleBook: ruleBook(value.ruleBook), notice: notice(value.notice) };
}

/** An older dashboard has no rule book; the rules panel keeps its built-in rules. */
export class RulesUnsupportedError extends Error {
  public constructor() {
    super("The dashboard has no rule book (older than this bot)");
  }
}

/**
 * Always reads fresh, so a refresh queued right after a save shows the saved rules. When the dashboard can't be
 * reached the last good reading is used, so a short outage never makes the post fall back to the built-in rules.
 */
export class DashboardRulesClient {
  private lastGood?: DashboardRules;
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/rules", base);
  }

  public async getRules(): Promise<DashboardRules> {
    try {
      const rules = await dashboardRequest(this.fetcher, this.endpoint, {
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
      }, async (response) => {
        if (response.status === 404) throw new RulesUnsupportedError();
        if (!response.ok) throw new Error(`Dashboard rule book unavailable (HTTP ${response.status})`);
        const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard rule book response too large");
        return parseRules(JSON.parse(body.toString("utf8")));
      });
      this.lastGood = rules;
      return rules;
    } catch (error) {
      if (this.lastGood && !(error instanceof RulesUnsupportedError)) return this.lastGood;
      throw error;
    }
  }
}
