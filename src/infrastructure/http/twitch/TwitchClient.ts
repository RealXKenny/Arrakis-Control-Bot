const TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const STREAMS_URL = "https://api.twitch.tv/helix/streams";
const GAMES_URL = "https://api.twitch.tv/helix/games";
const TIMEOUT_MS = 10_000;
/** Five pages of 100 is far more than the category has had; it only stops a runaway cursor. */
const MAX_PAGES = 5;

interface TwitchStream {
  id: string;
  login: string;
  name: string;
  title: string;
  game: string;
  viewers: number;
  /** A preview frame, or empty. */
  thumbnail: string;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function parseStreams(body: unknown): TwitchStream[] {
  const rows = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(rows)) throw new Error("Twitch sent an unreadable stream list.");
  return rows.flatMap((row: Record<string, unknown>) => {
    const id = text(row?.id);
    const login = text(row?.user_login);
    return id && /^\w{1,25}$/.test(login) && row.type === "live" ? [{ id, login, name: text(row.user_name) || login, title: text(row.title), game: text(row.game_name), viewers: typeof row.viewer_count === "number" ? row.viewer_count : 0, thumbnail: text(row.thumbnail_url).replace("{width}", "640").replace("{height}", "360") }] : [];
  });
}

/** Twitch's public live-stream list, with an app token from the client credentials. */
class TwitchClient {
  private token: { value: string; expiresAt: number } | null = null;

  public constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly request: typeof fetch = fetch,
  ) {}

  private gameId: string | null = null;

  public async liveStreams(logins: readonly string[]): Promise<TwitchStream[]> {
    return parseStreams(await this.get(`${STREAMS_URL}?first=100&${logins.map((login) => `user_login=${encodeURIComponent(login)}`).join("&")}`));
  }

  /** Every live stream in a game's category, most watched first. */
  public async gameStreams(game: string): Promise<TwitchStream[]> {
    if (!this.gameId) {
      const found = (await this.get(`${GAMES_URL}?name=${encodeURIComponent(game)}`)) as { data?: Array<{ id?: unknown }> };
      this.gameId = text(found.data?.[0]?.id) || null;
      if (!this.gameId) throw new Error(`Twitch has no category called ${game}.`);
    }
    const streams: TwitchStream[] = [];
    let cursor = "";
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const body = (await this.get(`${STREAMS_URL}?first=100&game_id=${encodeURIComponent(this.gameId)}${cursor ? `&after=${encodeURIComponent(cursor)}` : ""}`)) as { pagination?: { cursor?: unknown } };
      streams.push(...parseStreams(body));
      cursor = text(body.pagination?.cursor);
      if (!cursor) break;
    }
    return streams;
  }

  private async get(url: string): Promise<unknown> {
    const read = async () => this.request(url, { headers: { "Client-Id": this.clientId, Authorization: `Bearer ${await this.accessToken()}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    let response = await read();
    // A token revoked before its time is replaced once.
    if (response.status === 401) {
      this.token = null;
      response = await read();
    }
    if (!response.ok) throw new Error(`Twitch answered ${response.status}.`);
    return response.json();
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return this.token.value;
    const response = await this.request(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, grant_type: "client_credentials" }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Twitch refused the client credentials (${response.status}).`);
    const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof body.access_token !== "string" || typeof body.expires_in !== "number") throw new Error("Twitch sent no access token.");
    this.token = { value: body.access_token, expiresAt: Date.now() + Math.max(0, body.expires_in - 60) * 1000 };
    return this.token.value;
  }
}

export { TwitchClient, parseStreams };
export type { TwitchStream };
