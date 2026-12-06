import type { GuideScoutConfig, GuideTopic } from "../../../infrastructure/config/guides";
import type { GuidePostStorage, GuideSource } from "../../../infrastructure/database/guides/GuidePostRepository";
import { readBoundedBody } from "../../../infrastructure/http/readBoundedBody";
import { loadGuides, type Guide } from "./guideLibrary";
import { GUIDE_SITES, classifyGuide, guideUrls, titleFromUrl, type GuideSite } from "./guideSources";
import { extractArticle, writeUpGuide, type WriterModel } from "./guideWriter";

interface ScoutLog {
  info(message: string): void;
  warn(message: string): void;
}

interface ScoutPublisher {
  publishWriteUp(topic: GuideTopic, guide: Guide): Promise<boolean>;
}

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_SITEMAP_BYTES = 8_000_000;
const MAX_PAGE_BYTES = 3_000_000;
/**
 * Most guides the AI model writes per check. One write-up keeps the model busy for minutes at the container's CPU
 * limit, so a backlog is written one guide per check instead of keeping the CPU at its limit for an hour.
 */
const AI_WRITE_UPS_PER_RUN = 1;
const TOPICS: readonly GuideTopic[] = ["guides", "game-tips", "builds", "crafting", "resources"];

/**
 * Looks for Dune: Awakening guides on the web and posts a write-up of each one it hasn't posted yet, a few per
 * check. Guides the bot's own written posts already cover (their sources) are never posted again. With the
 * chatbot's AI model on (`CHATBOT_AI`), each write-up is a full guide in the bot's own words; without it, the post
 * says what the guide covers and links to it. While the model is still loading, guides wait for it.
 */
class GuideScout {
  /** Write-ups that could not be posted yet, kept so a retry posts them without asking the AI model again. */
  private readonly written = new Map<string, Guide>();

  public constructor(
    private readonly config: GuideScoutConfig,
    private readonly storage: GuidePostStorage,
    private readonly publisher: ScoutPublisher,
    private readonly log: ScoutLog,
    private readonly userAgent: string,
    private readonly model?: WriterModel & { warmUp?(): void },
    private readonly fetcher: typeof fetch = fetch,
    private readonly sites: readonly GuideSite[] = GUIDE_SITES,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async run(): Promise<number> {
    await this.discover();
    const model = this.writer;
    if (model && !model.ready) {
      model.warmUp?.();
      return 0;
    }
    let posted = 0;
    const limit = model ? Math.min(this.config.postsPerRun, AI_WRITE_UPS_PER_RUN) : this.config.postsPerRun;
    for (const source of await this.storage.queuedSources(limit)) {
      try {
        if (await this.post(source)) posted++;
      } catch (error: unknown) {
        // Left queued: a network or Discord hiccup is retried on the next check.
        this.log.warn(`Could not post the guide ${source.url}; it is tried again next check. ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (posted) this.log.info(`Guide scout posted ${posted} new guide(s).`);
    return posted;
  }

  /** Adds every guide page not seen before to the queue; pages the written guides already cite are marked covered. */
  public async discover(): Promise<number> {
    const known = await this.storage.knownSources();
    const covered = new Set<string>();
    for (const topic of TOPICS) for (const guide of await loadGuides(topic)) for (const url of guide.sources) covered.add(normalize(url));
    const found: GuideSource[] = [];
    for (const site of this.sites) {
      let xml: string;
      try {
        xml = (await this.get(site.sitemap, MAX_SITEMAP_BYTES)).toString("utf8");
      } catch (error: unknown) {
        this.log.warn(`Could not read the ${site.name} guide list. ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      for (const url of guideUrls(site, xml)) {
        if (known.has(url)) continue;
        found.push({ url, title: titleFromUrl(url), topic: classifyGuide(url), state: covered.has(normalize(url)) ? "covered" : "queued" });
      }
    }
    if (found.length) {
      await this.storage.addSources(found);
      const queued = found.filter((source) => source.state === "queued").length;
      if (queued) this.log.info(`Guide scout found ${queued} guide(s) to post.`);
    }
    return found.length;
  }

  private async post(source: GuideSource): Promise<boolean> {
    const topic = (TOPICS as readonly string[]).includes(source.topic) ? (source.topic as GuideTopic) : "guides";
    // Dev note: Writing a guide is minutes of CPU on the AI model, so a failed post keeps the write-up for next time.
    let guide = this.written.get(source.url);
    if (!guide) {
      const article = extractArticle((await this.get(source.url, MAX_PAGE_BYTES)).toString("utf8"));
      if (article.text.length < 200) {
        await this.storage.setSourceState(source.url, "skipped");
        return false;
      }
      guide = await writeUpGuide(this.writer, topic, source.url, article, source.title, this.now().toISOString().slice(0, 10));
      this.written.set(source.url, guide);
      if (this.written.size > 50) this.written.delete(this.written.keys().next().value!);
    }
    const posted = await this.publisher.publishWriteUp(topic, guide);
    await this.storage.setSourceState(source.url, "posted");
    this.written.delete(source.url);
    return posted;
  }

  /** The AI model, unless GUIDE_SCOUT_AI=off. */
  private get writer(): (WriterModel & { warmUp?(): void }) | undefined {
    return this.config.ai === false ? undefined : this.model;
  }

  private async get(url: string, limit: number): Promise<Buffer> {
    const origin = new URL(url).origin;
    if (!this.sites.some((site) => site.origin === origin)) throw new Error(`Refusing to read ${origin}: not a guide source.`);
    const response = await this.fetcher(url, { headers: { "User-Agent": this.userAgent, Accept: "text/html,application/xml" }, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
    return readBoundedBody(response, limit, `${url} is larger than ${limit} bytes.`);
  }
}

function normalize(url: string): string {
  return url.toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[#?].*$/, "").replace(/\/$/, "");
}

export { GuideScout };
