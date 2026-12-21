import { resolveLanguage, supportedLanguage, type BotLanguage } from "../../../shared/i18n/languages.js";
import type { MemberLanguageStorage } from "../../../infrastructure/database/members/MemberLanguageRepository.js";

const SNOWFLAKE = /^\d{15,25}$/;
const LOCALE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const CACHE_LIMIT = 20_000;

/** How often every shard re-reads the members' picked languages from the dashboard. */
const PICKED_SYNC_MS = 5 * 60_000;

interface LanguageLog { warn(message: string): void; info?(message: string): void }

/** Where picked languages come from: the dashboard's `GET /api/v1/bot/languages` (`DashboardLanguageClient.list`). */
interface PickedLanguageSource {
  list(): Promise<{ complete: boolean; locales: ReadonlyMap<string, BotLanguage> } | null>;
}

/**
 * Remembers the language each member uses Discord in (from every interaction they make) so messages the bot sends on
 * its own, such as DMs, can be written in it. Order for a member: the language they picked (with `/language` or the
 * dashboard's footer picker, both stored on the dashboard account, #115), then their last Discord language, then the
 * server's language, then English. Without a database the Discord-language memory lasts until the bot restarts.
 *
 * Picked languages are held in memory and re-read from the dashboard every five minutes on every shard
 * (`startPickedSync`), because a reply's language has to be chosen synchronously while the bot answers. `/language`
 * updates this shard at once (`pick`); other shards follow at their next sync.
 */
class MemberLanguages {
  private readonly cache = new Map<string, string | null>();
  private failing = false;
  /** Languages members picked, by Discord id (`/language` and the dashboard picker). */
  private picked = new Map<string, BotLanguage>();
  /**
   * Changes made on this shard with `/language`, with when they were made. A sync that started before a change may
   * carry the old value, so such changes are applied again on top of that sync's list.
   */
  private readonly localPicks = new Map<string, { language: BotLanguage | null; at: number }>();
  private syncTimer: NodeJS.Timeout | undefined;
  private syncing = false;
  private syncFailures = 0;

  public constructor(private readonly storage: MemberLanguageStorage | null, private readonly log?: LanguageLog) {}

  public initialize(): Promise<void> {
    return this.storage?.initialize() ?? Promise.resolve();
  }

  /** Records a member's Discord locale. Cheap to call on every interaction: unchanged locales are not written. */
  public remember(userId: string, locale: string | null | undefined): void {
    if (!SNOWFLAKE.test(userId) || !locale || !LOCALE.test(locale)) return;
    if (this.cache.get(userId) === locale) return;
    this.put(userId, locale);
    void this.storage?.save(userId, locale).then(() => {
      this.failing = false;
    }).catch((error: unknown) => {
      if (this.failing) return;
      this.failing = true;
      this.log?.warn(`Could not save a member's language: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /** The member's last known Discord locale, or null. */
  public async locale(userId: string): Promise<string | null> {
    if (this.cache.has(userId)) return this.cache.get(userId) ?? null;
    if (!this.storage || !SNOWFLAKE.test(userId)) return null;
    try {
      const stored = await this.storage.read(userId);
      this.put(userId, stored);
      return stored;
    } catch {
      return null;
    }
  }

  /** The language this member picked with `/language` or on the dashboard, or null for Automatic (follow Discord). */
  public pickedFor(userId: string | null | undefined): BotLanguage | null {
    return userId ? this.picked.get(userId) ?? null : null;
  }

  /** Applies a change `/language` just saved on the dashboard, on this shard at once. Null clears it (Automatic). */
  public pick(userId: string, language: BotLanguage | null, now = Date.now()): void {
    if (!SNOWFLAKE.test(userId)) return;
    if (language) this.picked.set(userId, language);
    else this.picked.delete(userId);
    this.localPicks.set(userId, { language, at: now });
  }

  /**
   * Replaces every picked language with the dashboard's list, read in a sync that started at `startedAt`. Changes this
   * shard made since then are kept, since the list may predate them.
   */
  public setPicked(locales: ReadonlyMap<string, BotLanguage>, startedAt: number): void {
    const next = new Map([...locales].filter(([userId]) => SNOWFLAKE.test(userId)));
    for (const [userId, change] of this.localPicks) {
      if (change.at < startedAt) {
        this.localPicks.delete(userId);
        continue;
      }
      if (change.language) next.set(userId, change.language);
      else next.delete(userId);
    }
    this.picked = next;
  }

  /** Reads picked languages once now, then every five minutes. A failed or unavailable read keeps the last list. */
  public startPickedSync(source: PickedLanguageSource, intervalMs = PICKED_SYNC_MS): void {
    if (this.syncTimer) return;
    void this.syncPicked(source);
    this.syncTimer = setInterval(() => void this.syncPicked(source), intervalMs);
    this.syncTimer.unref?.();
  }

  public stopPickedSync(): void {
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = undefined;
  }

  /** One sync. Never throws; overlapping runs are skipped. Returns whether the list was applied. */
  public async syncPicked(source: PickedLanguageSource, now: () => number = Date.now): Promise<boolean> {
    if (this.syncing) return false;
    this.syncing = true;
    const startedAt = now();
    try {
      const list = await source.list();
      if (!list) return false;
      this.setPicked(list.locales, startedAt);
      if (this.syncFailures > 0) this.log?.info?.(`Picked languages recovered after ${this.syncFailures} failed sync${this.syncFailures === 1 ? "" : "s"}.`);
      this.syncFailures = 0;
      if (!list.complete) this.log?.warn("The dashboard listed only part of the members' picked languages; the rest follow their Discord language.");
      return true;
    } catch (error: unknown) {
      this.syncFailures += 1;
      // Once, then every hour of failures, so a dashboard outage does not flood the log.
      if (this.syncFailures === 1 || this.syncFailures % 12 === 0) {
        this.log?.warn(`Could not read the members' picked languages from the dashboard; keeping the last list. ${error instanceof Error ? error.message : String(error)}`);
      }
      return false;
    } finally {
      this.syncing = false;
    }
  }

  /** The language to write to this member in. */
  public async languageFor(userId: string, options: { serverLocale?: string | null; dashboardLocale?: string | null } = {}): Promise<BotLanguage> {
    const picked = supportedLanguage(options.dashboardLocale) ?? this.pickedFor(userId);
    if (picked) return picked;
    return resolveLanguage(await this.locale(userId), options.serverLocale);
  }

  private put(userId: string, locale: string | null): void {
    this.cache.delete(userId);
    this.cache.set(userId, locale);
    if (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value as string);
  }
}

export { MemberLanguages, PICKED_SYNC_MS, type PickedLanguageSource };
