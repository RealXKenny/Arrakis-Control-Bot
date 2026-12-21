import type { GuideScoutConfig, GuideTopic } from "../../../infrastructure/config/guides.js";
import type { GuidePostStorage, GuideSource } from "../../../infrastructure/database/guides/GuidePostRepository.js";
import { readBoundedBody } from "../../../infrastructure/http/readBoundedBody.js";
import { GAME_TOPICS, normalizeSource, writtenGuideSources, type Guide } from "./guideLibrary.js";
import { GUIDE_SITES, classifyGuide, guideUrls, isLeftOut, titleFromUrl, type GuideSite } from "./guideSources.js";
import { extractArticle, writeUpGuide, type WriterModel } from "./guideWriter.js";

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
/** Checks a page gets to come out as a full guide before the scout gives up on it. */
const MAX_WRITE_ATTEMPTS = 3;

/**
 * Looks for Dune: Awakening guides on the web and posts a full write-up of each one it hasn't posted yet, one per
 * check. Guides the bot's own written posts already cover (their sources) are never posted again. Each write-up is
 * a complete guide in the bot's own words by the chatbot's AI model (`CHATBOT_AI`); without the model (or with
 * GUIDE_SCOUT_AI=off) found guides wait in the queue, because the scout never posts a table of contents with a link.
 * While the model is still loading, guides wait for it.
 */
class GuideScout {
  /** Write-ups that could not be posted yet, kept so a retry posts them without asking the AI model again. */
  private readonly written = new Map<string, Guide>();
  /** Checks each page has failed to come out as a full guide (kept until restart). */
  private readonly attempts = new Map<string, number>();
  private toldWaiting = false;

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
    if (!model) {
      if (!this.toldWaiting) this.log.info(`Guide scout is not posting new guides: writing a full guide needs the chatbot's AI model (CHATBOT_AI${this.config.ai === false ? " and GUIDE_SCOUT_AI on" : ""}).`);
      this.toldWaiting = true;
      return 0;
    }
    if (!model.ready) {
      model.warmUp?.();
      return 0;
    }
    let posted = 0;
    const covered = await writtenGuideSources();
    let tried = 0;
    // A few extra are read so pages that are covered or left out now don't take the AI model's turn.
    for (const source of await this.storage.queuedSources(AI_WRITE_UPS_PER_RUN + 10)) {
      if (covered.has(normalizeSource(source.url))) {
        await this.storage.setSourceState(source.url, "covered");
        continue;
      }
      if (isLeftOut(source.url)) {
        await this.storage.setSourceState(source.url, "skipped");
        continue;
      }
      if (tried++ >= Math.min(this.config.postsPerRun, AI_WRITE_UPS_PER_RUN)) break;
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
    const covered = await writtenGuideSources();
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
        found.push({ url, title: titleFromUrl(url), topic: classifyGuide(url), state: covered.has(normalizeSource(url)) ? "covered" : isLeftOut(url) ? "skipped" : "queued" });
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
    const topic = (GAME_TOPICS as readonly string[]).includes(source.topic) ? (source.topic as GuideTopic) : "guides";
    // Dev note: Writing a guide is minutes of CPU on the AI model, so a failed post keeps the write-up for next time.
    let guide = this.written.get(source.url);
    if (!guide) {
      const article = extractArticle((await this.get(source.url, MAX_PAGE_BYTES)).toString("utf8"));
      if (article.text.length < 200) {
        await this.storage.setSourceState(source.url, "skipped");
        return false;
      }
      const written = await writeUpGuide(this.writer, topic, source.url, article, source.title, this.now().toISOString().slice(0, 10));
      if (!written) {
        const attempts = (this.attempts.get(source.url) ?? 0) + 1;
        this.attempts.set(source.url, attempts);
        if (attempts >= MAX_WRITE_ATTEMPTS) {
          await this.storage.setSourceState(source.url, "skipped");
          this.log.warn(`Guide scout could not write a full guide from ${source.url} after ${attempts} tries; it is left out.`);
        } else {
          this.log.info(`Guide scout could not write a full guide from ${source.url} this time; it tries again next check.`);
        }
        return false;
      }
      guide = written;
      this.attempts.delete(source.url);
      this.written.set(source.url, guide);
      if (this.written.size > 50) this.written.delete(this.written.keys().next().value!);
    }
    const posted = await this.publisher.publishWriteUp(topic, guide);
    await this.storage.setSourceState(source.url, "written");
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

export { GuideScout };
