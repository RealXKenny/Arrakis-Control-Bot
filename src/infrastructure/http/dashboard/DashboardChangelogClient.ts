import { dashboardRequest } from "./dashboardRequest.js";
export interface DashboardRelease {
  /** Product key published by the dashboard, such as `bot` or `dashboard`. Callers decide which keys they know. */
  project: string;
  id: string;
  version: string;
  title: string;
  date: string | null;
  sections: { title: string; items: string[] }[];
}

/** One release's notes in a member's language, or in English when the dashboard has no translation for it yet. */
export interface TranslatedRelease {
  project: string;
  version: string;
  /** The language `sections` are written in: the asked language, or `en` when the release isn't translated. */
  language: string;
  sections: { title: string; items: string[] }[];
  /** The English notes, so callers can match translated sections to the English ones by position. */
  englishSections: { title: string; items: string[] }[];
}

export interface ChangelogSnapshot {
  releases: DashboardRelease[];
  fetchedAt: number;
  stale: boolean;
}

const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_CACHE_AGE_MS = 300_000;
const MAX_STALE_AGE_MS = 86_400_000;
const RETRY_DELAY_MS = 30_000;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const PROJECT_KEY = /^[a-z][a-z0-9-]{0,31}$/;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSections(value: unknown): { title: string; items: string[] }[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error("Invalid dashboard release sections");
  return value.map((section: unknown) => {
    if (!record(section) || typeof section.title !== "string" || !section.title || section.title.length > 200 ||
        !Array.isArray(section.items) || section.items.length > 1000 ||
        !section.items.every((item: unknown) => typeof item === "string" && item.length <= 20_000)) {
      throw new Error("Invalid dashboard release section");
    }
    return { title: section.title, items: section.items as string[] };
  });
}

function parseReleases(value: unknown): DashboardRelease[] {
  if (!record(value) || value.schemaVersion !== 1 || typeof value.generatedAt !== "string" ||
      Number.isNaN(Date.parse(value.generatedAt)) || !Array.isArray(value.releases) || value.releases.length > 200) {
    throw new Error("Invalid dashboard changelog response");
  }
  const ids = new Set<string>();
  return value.releases.map((entry: unknown) => {
    if (!record(entry) || typeof entry.project !== "string" || !PROJECT_KEY.test(entry.project) ||
        typeof entry.version !== "string" || !VERSION.test(entry.version) ||
        entry.id !== `${entry.project}:${entry.version}` || ids.has(entry.id) ||
        typeof entry.title !== "string" || entry.title.length < 1 || entry.title.length > 200 ||
        (entry.date !== null && (typeof entry.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) ||
          Number.isNaN(Date.parse(entry.date)) || new Date(entry.date).toISOString().slice(0, 10) !== entry.date)) ||
        !Array.isArray(entry.sections) || entry.sections.length > 100) {
      throw new Error("Invalid dashboard release");
    }
    ids.add(entry.id);
    const sections = parseSections(entry.sections);
    return { project: entry.project, id: entry.id, version: entry.version, title: entry.title, date: entry.date, sections };
  });
}

const LANGUAGE = /^[a-z]{2}(?:-[A-Z]{2})?$/;

/** Reads the dashboard's answer to `?project=<key>&lang=<language>` into one release per version. */
function parseTranslatedReleases(value: unknown, project: string, language: string): Map<string, TranslatedRelease> {
  const releases = new Map<string, TranslatedRelease>();
  if (!record(value) || !Array.isArray(value.releases)) throw new Error("Invalid dashboard changelog response");
  for (const entry of parseReleases(value).map((release, index) => ({ release, raw: (value.releases as unknown[])[index] as Record<string, unknown> }))) {
    if (entry.release.project !== project) continue;
    const translated = entry.raw.language === language && entry.raw.translatedSections !== undefined ? parseSections(entry.raw.translatedSections) : null;
    releases.set(entry.release.version, {
      project,
      version: entry.release.version,
      language: translated?.length ? language : "en",
      sections: translated?.length ? translated : entry.release.sections,
      englishSections: entry.release.sections.filter((section) => section.items.length),
    });
  }
  return releases;
}

export class DashboardChangelogClient {
  private cached?: ChangelogSnapshot;
  private readonly translated = new Map<string, { fetchedAt: number; releases: Promise<Map<string, TranslatedRelease>> }>();
  private pending?: Promise<ChangelogSnapshot>;
  private retryAfter = 0;
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly now: () => number = Date.now) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v2/changelog", base);
    this.origin = base.origin;
  }

  public async getReleases(force = false): Promise<ChangelogSnapshot> {
    if (!force && this.cached && this.now() - this.cached.fetchedAt < MAX_CACHE_AGE_MS) return this.cached;
    if (this.pending) return this.pending;
    if (this.now() < this.retryAfter) {
      if (this.cached && this.now() - this.cached.fetchedAt <= MAX_STALE_AGE_MS) return { ...this.cached, stale: true };
      throw new Error("Dashboard changelog temporarily unavailable");
    }
    this.pending = this.refresh().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  /**
   * One release's notes in `language`, read from `?project=<key>&lang=<language>` and kept for five minutes per
   * product and language. English (or a release the dashboard hasn't translated) comes back with `language: "en"`.
   * Null when the dashboard has no such release.
   */
  public async getTranslatedRelease(project: string, version: string, language: string): Promise<TranslatedRelease | null> {
    if (!PROJECT_KEY.test(project) || !VERSION.test(version) || !LANGUAGE.test(language)) return null;
    const key = `${project}:${language}`;
    const cached = this.translated.get(key);
    if (!cached || this.now() - cached.fetchedAt >= MAX_CACHE_AGE_MS) {
      const url = new URL(this.endpoint);
      url.searchParams.set("project", project);
      if (language !== "en") url.searchParams.set("lang", language);
      const releases = this.fetchJson(url).then((body) => parseTranslatedReleases(body, project, language));
      this.translated.set(key, { fetchedAt: this.now(), releases });
      // A failed read is forgotten at once, so the next press asks again.
      releases.catch(() => { if (this.translated.get(key)?.releases === releases) this.translated.delete(key); });
    }
    return (await this.translated.get(key)!.releases).get(version) ?? null;
  }

  private async fetchJson(url: URL): Promise<unknown> {
    return dashboardRequest(fetch, url, { signal: AbortSignal.timeout(10_000), redirect: "error" }, async (response) => {
      if (!response.ok || !response.body) throw new Error("Dashboard changelog unavailable");
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > MAX_RESPONSE_BYTES) throw new Error("Dashboard changelog response too large");
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    });
  }

  private async refresh(): Promise<ChangelogSnapshot> {
    try {
      const parsed = await this.fetchJson(this.endpoint);
      const releases = parseReleases(parsed);
      this.cached = { releases, fetchedAt: this.now(), stale: false };
      this.retryAfter = 0;
      return this.cached;
    } catch (error) {
      this.retryAfter = this.now() + RETRY_DELAY_MS;
      if (this.cached && this.now() - this.cached.fetchedAt <= MAX_STALE_AGE_MS) return { ...this.cached, stale: true };
      throw new Error("Dashboard changelog temporarily unavailable", { cause: error });
    }
  }
}
