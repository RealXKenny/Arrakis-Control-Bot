import { CHAT_AVATAR_IDLE_DAYS, type ChatAvatarStorage } from "../../infrastructure/database/chat/ChatAvatarRepository.js";

/** Icons the dashboard serves at /api/assets/chat-avatars/001.png … 120.png. Raise it when the dashboard adds more. */
export const CHAT_AVATAR_COUNT = 120;

/**
 * How long a player's icon is trusted from memory before PostgreSQL is asked again. Asking again marks the player
 * as seen, so an active player is never idle long enough to lose their icon, and a player whose icon went to
 * someone else on another shard picks up the change. Keep it far below `CHAT_AVATAR_IDLE_DAYS`.
 */
export const CHAT_AVATAR_RECHECK_MS = 60 * 60_000;

/**
 * Gives every game player their own Dune icon for relayed chat: picked at random the first time they speak and
 * remembered in PostgreSQL. No two players share an icon. Once every icon is taken, a new player gets the icon of
 * the player who has been quiet longest (at least `CHAT_AVATAR_IDLE_DAYS`). Undefined means "use the default colour avatar".
 */
export class ChatAvatars {
  private readonly known = new Map<string, { avatar: number | null; at: number }>();
  private readonly pending = new Map<string, Promise<number | undefined>>();
  private warnedFull = false;
  private lastStorageWarning = Number.NEGATIVE_INFINITY;

  public constructor(
    private readonly storage: ChatAvatarStorage,
    private readonly dashboardUrl: string,
    private readonly warn: (message: string) => void = () => undefined,
    private readonly count = CHAT_AVATAR_COUNT,
    private readonly now: () => number = Date.now,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  /**
   * Checks once that the dashboard actually serves the icons, so a wrong DASHBOARD_URL, an old dashboard or a
   * blocked asset route shows up in the log instead of as blank avatars in Discord.
   */
  public async selfCheck(fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; message: string }> {
    const url = this.iconUrl(1);
    let problem: string;
    try {
      const response = await fetchImpl(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(10_000) });
      const type = response.headers.get("content-type") ?? "";
      await response.body?.cancel().catch(() => undefined);
      if (response.ok && type.startsWith("image/png")) {
        return { ok: true, message: `Player icons are on: each game player gets their own icon from ${new URL("/api/assets/chat-avatars/", this.dashboardUrl).toString()}` };
      }
      problem = response.ok ? `answered with ${type || "no content type"} instead of a PNG` : `answered HTTP ${response.status}`;
      if (response.status === 404) problem += " (the dashboard is older than 2.0.19 or DASHBOARD_URL points somewhere else)";
      else if (response.status >= 300 && response.status < 400) problem += ` (a redirect to ${response.headers.get("location") ?? "another address"}; set DASHBOARD_URL to the final address)`;
      else if (response.status === 401 || response.status === 403) problem += " (something in front of the dashboard, such as Cloudflare or a login page, is blocking it)";
    } catch (error) {
      problem = `could not be reached (${error instanceof Error ? error.message : String(error)})`;
    }
    return { ok: false, message: `Player icons are not loading: ${url} ${problem}. Discord shows a plain avatar until that address opens the icon in a browser.` };
  }

  public async urlFor(playerKey: string): Promise<string | undefined> {
    const avatar = await this.numberFor(playerKey);
    return avatar ? this.iconUrl(avatar) : undefined;
  }

  private iconUrl(avatar: number): string {
    return new URL(`/api/assets/chat-avatars/${String(avatar).padStart(3, "0")}.png`, this.dashboardUrl).toString();
  }

  private async numberFor(playerKey: string): Promise<number | undefined> {
    const cached = this.known.get(playerKey);
    if (cached && this.now() - cached.at < CHAT_AVATAR_RECHECK_MS) return cached.avatar ?? undefined;
    let pending = this.pending.get(playerKey);
    if (!pending) {
      pending = this.storage.assign(playerKey, this.count).then((avatar) => {
        if (avatar === undefined && !this.warnedFull) {
          this.warnedFull = true;
          this.warn(`All ${this.count} chat relay icons belong to players who spoke in the last ${CHAT_AVATAR_IDLE_DAYS} days; new players get a default avatar until one of them has been quiet that long.`);
        }
        // Dev note: A full roster is remembered until the next recheck; a database hiccup is not, so it is asked again.
        this.known.delete(playerKey);
        this.known.set(playerKey, { avatar: avatar ?? null, at: this.now() });
        if (this.known.size > 10_000) this.known.delete(this.known.keys().next().value!);
        return avatar;
      }, (error: unknown) => {
        // Dev note: Say it once every ten minutes; a database outage needs no drumbeat.
        if (this.now() - this.lastStorageWarning > 10 * 60_000) {
          this.lastStorageWarning = this.now();
          this.warn(`Could not read or save a player's chat icon in PostgreSQL, so they get a plain avatar for now: ${error instanceof Error ? error.message : String(error)}`);
        }
        return undefined;
      }).finally(() => this.pending.delete(playerKey));
      this.pending.set(playerKey, pending);
    }
    return pending;
  }
}
