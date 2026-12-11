import { isRecord } from "../../../shared/validation/isRecord";
import { readBoundedBody } from "../readBoundedBody";

/** One patch notes article from Funcom's Dune: Awakening site, as the site serves it (the body is HTML). */
interface FuncomPatchNotesPost {
  /** The site's post ID; the article's lasting identity. */
  id: string;
  /** Title with HTML entities, such as `Dune: Awakening &#8211; 1.5.20.0 Patch Notes`. */
  title: string;
  /** When Funcom first published it, in UTC (ISO 8601 with `Z`). */
  publishedAt: string;
  /** When Funcom last changed it (hotfixes are added to the same article), in UTC. */
  modifiedAt: string;
  /** The article's page on duneawakening.com, or null when the site gave none on its own address. */
  link: string | null;
  html: string;
}

interface PatchNotesSource {
  latest(count: number): Promise<FuncomPatchNotesPost[]>;
}

/**
 * Funcom's official Dune: Awakening site (a WordPress site) files every patch notes article, live and Public Test
 * Client, under the "Patch Notes" tag, and its standard WordPress REST API lists those articles with their full text.
 * The address is fixed in code: the bot only ever reads this site.
 */
const FUNCOM_SITE = "https://duneawakening.com";
const PATCH_NOTES_TAG_SLUG = "patch-notes";
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_TAG_BYTES = 100_000;
/** Ten long articles (an expansion's notes run to about 35,000 characters) fit well within this. */
const MAX_POSTS_BYTES = 5_000_000;

class FuncomPatchNotesClient implements PatchNotesSource {
  private tagId?: number;

  public constructor(
    private readonly userAgent: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  /** The newest patch notes articles, newest first. */
  public async latest(count: number): Promise<FuncomPatchNotesPost[]> {
    const tag = await this.patchNotesTag();
    const query = new URLSearchParams({
      tags: String(tag),
      per_page: String(Math.max(1, Math.min(20, count))),
      orderby: "date",
      order: "desc",
      _fields: "id,date_gmt,modified_gmt,link,title,content",
    });
    const body = await this.get(`/wp-json/wp/v2/posts?${query.toString()}`, MAX_POSTS_BYTES);
    if (!Array.isArray(body)) throw new Error("Funcom's site did not answer with a list of patch notes.");
    return body.flatMap((item) => {
      const post = parsePost(item);
      return post ? [post] : [];
    });
  }

  private async patchNotesTag(): Promise<number> {
    if (this.tagId) return this.tagId;
    const body = await this.get(`/wp-json/wp/v2/tags?slug=${PATCH_NOTES_TAG_SLUG}&_fields=id,slug`, MAX_TAG_BYTES);
    const tag = Array.isArray(body) ? body.find((item: unknown) => isRecord(item) && item.slug === PATCH_NOTES_TAG_SLUG) : undefined;
    const id = isRecord(tag) ? Number(tag.id) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Funcom's site has no Patch Notes tag.");
    this.tagId = id;
    return id;
  }

  private async get(path: string, limit: number): Promise<unknown> {
    const url = `${FUNCOM_SITE}${path}`;
    const response = await this.fetcher(url, {
      headers: { "User-Agent": this.userAgent, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Funcom's site answered ${response.status}.`);
    const text = (await readBoundedBody(response, limit, `Funcom's answer is larger than ${limit} bytes.`)).toString("utf8");
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error("Funcom's site did not answer with JSON.");
    }
  }
}

/** One article from the API, or null when a field the bot needs is missing. */
function parsePost(item: unknown): FuncomPatchNotesPost | null {
  if (!isRecord(item)) return null;
  const id = typeof item.id === "number" || typeof item.id === "string" ? String(item.id) : "";
  const title = isRecord(item.title) && typeof item.title.rendered === "string" ? item.title.rendered.trim() : "";
  const html = isRecord(item.content) && typeof item.content.rendered === "string" ? item.content.rendered : "";
  const publishedAt = utc(item.date_gmt);
  if (!/^\d+$/.test(id) || !title || !html.trim() || !publishedAt) return null;
  return { id, title, publishedAt, modifiedAt: utc(item.modified_gmt) ?? publishedAt, link: siteLink(item.link), html };
}

/** WordPress gives `date_gmt` without a zone; it is UTC. */
function utc(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)) return null;
  return `${value}Z`;
}

/** The article's link, only when it is an https page on Funcom's own site. */
function siteLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.origin === FUNCOM_SITE && !/[\s<>]/.test(value) ? url.toString() : null;
  } catch {
    return null;
  }
}


export { FUNCOM_SITE, FuncomPatchNotesClient, parsePost };
export type { FuncomPatchNotesPost, PatchNotesSource };
