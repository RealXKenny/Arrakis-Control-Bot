import { resolveLanguage, supportedLanguage, type BotLanguage } from "../../../shared/i18n/languages.js";
import type { MemberLanguageStorage } from "../../../infrastructure/database/members/MemberLanguageRepository.js";

const SNOWFLAKE = /^\d{15,25}$/;
const LOCALE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const CACHE_LIMIT = 20_000;

interface LanguageLog { warn(message: string): void }

/**
 * Remembers the language each member uses Discord in (from every interaction they make) so messages the bot sends on
 * its own, such as DMs, can be written in it. Order for a member: the language they picked on the dashboard, then
 * their last Discord language, then the server's language, then English. Without a database the memory lasts until
 * the bot restarts.
 */
class MemberLanguages {
  private readonly cache = new Map<string, string | null>();
  private failing = false;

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

  /** The language to write to this member in. */
  public async languageFor(userId: string, options: { serverLocale?: string | null; dashboardLocale?: string | null } = {}): Promise<BotLanguage> {
    const picked = supportedLanguage(options.dashboardLocale);
    if (picked) return picked;
    return resolveLanguage(await this.locale(userId), options.serverLocale);
  }

  private put(userId: string, locale: string | null): void {
    this.cache.delete(userId);
    this.cache.set(userId, locale);
    if (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value as string);
  }
}

export { MemberLanguages };
