import type { DailyTipStorage } from "../../../infrastructure/database/guides/DailyTipRepository.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";
import { NO_REPEAT_DAYS, chooseTip, formatTip, localDay, type DailyTip, type DailyTipConfig } from "./dailyTips.js";

/** How often the service looks at the clock. */
const TICK_MS = 60_000;
/** After a failed post, wait this long before trying the same day again. */
const RETRY_AFTER_MS = 15 * 60_000;
/** Rows are kept a while past the no-repeat window, then pruned. */
const KEEP_DAYS = NO_REPEAT_DAYS * 2;

interface DailyTipDeps {
  /** Every tip from the written guides (read from disk each day, so edited guides are picked up without a restart). */
  tips(): Promise<DailyTip[]>;
  /** The server the tip channel is in, or null when the channel is missing or not in a server the bot serves. */
  guildOf(channelId: string): Promise<string | null>;
  /** Link to the guide's post in its guide forum, or null when that forum is not set up or the guide is not posted. */
  guideUrl(tip: DailyTip, guildId: string): Promise<string | null>;
  /** The server's language for the heading and footer. */
  language(): BotLanguage;
  /** Posts the text in the channel. Throws when it cannot. */
  post(channelId: string, content: string): Promise<void>;
}

interface DailyTipLog { info(message: string): void; warn(message: string, error?: unknown): void }

/**
 * Posts one game tip a day (#110) in `DAILY_TIP_CHANNEL_ID` at `DAILY_TIP_TIME` in `DAILY_TIP_TIME_ZONE`.
 *
 * Every minute it checks whether the configured local time has passed today and today's post is not made yet. The day
 * is claimed in PostgreSQL before posting (primary key per server and local day), so restarts, a second process or a
 * late start later the same day never post twice; a bot that was offline at the posting time posts when it comes back
 * that day. A failed post gives the day back and is retried after 15 minutes. Runs on the primary shard only.
 */
class DailyTipService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private retryAt = 0;
  private warnedChannel = false;
  /** The local day already posted (here or by another process), so later ticks that day skip the database. */
  private doneDay: string | null = null;

  public constructor(
    private readonly config: DailyTipConfig,
    private readonly storage: DailyTipStorage,
    private readonly deps: DailyTipDeps,
    private readonly log: DailyTipLog,
    private readonly now: () => number = Date.now,
    private readonly random: () => number = Math.random,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(primary: boolean): void {
    if (this.timer || !primary) return;
    const tick = (): void => { void this.tick(); };
    tick();
    this.timer = setInterval(tick, TICK_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One check. Resolves the id of the tip posted, or null when nothing was posted. Never throws. */
  public async tick(): Promise<string | null> {
    if (this.busy) return null;
    const now = new Date(this.now());
    if (now.getTime() < this.retryAt) return null;
    const { day, minute } = localDay(now, this.config.timeZone);
    if (minute < this.config.minute || day === this.doneDay) return null;
    this.busy = true;
    let claimed: { guildId: string; day: string } | null = null;
    try {
      const guildId = await this.deps.guildOf(this.config.channelId);
      if (!guildId) {
        if (!this.warnedChannel) this.log.warn(`DAILY_TIP_CHANNEL_ID ${this.config.channelId} is not a channel in a server the bot serves; no daily tip is posted.`);
        this.warnedChannel = true;
        return null;
      }
      this.warnedChannel = false;
      const recent = await this.storage.recent(guildId, new Date(now.getTime() - NO_REPEAT_DAYS * 86_400_000));
      const tip = chooseTip(await this.deps.tips(), recent, now, this.random);
      if (!tip) {
        this.log.warn("No game tips were found in the written guides; no daily tip is posted.");
        this.retryAt = now.getTime() + RETRY_AFTER_MS;
        return null;
      }
      if (!(await this.storage.claim(guildId, day, tip.id, now))) {
        this.doneDay = day;
        return null;
      }
      claimed = { guildId, day };
      await this.deps.post(this.config.channelId, formatTip(tip, await this.deps.guideUrl(tip, guildId), this.deps.language()));
      this.doneDay = day;
      this.log.info(`Posted the daily tip ${tip.id}.`);
      await this.storage.prune(new Date(now.getTime() - KEEP_DAYS * 86_400_000)).catch(() => undefined);
      return tip.id;
    } catch (error: unknown) {
      this.log.warn("Unable to post the daily tip; will try again in 15 minutes.", error);
      this.retryAt = now.getTime() + RETRY_AFTER_MS;
      if (claimed) await this.storage.release(claimed.guildId, claimed.day).catch(() => undefined);
      return null;
    } finally {
      this.busy = false;
    }
  }
}

export { DailyTipService, RETRY_AFTER_MS, type DailyTipDeps };
