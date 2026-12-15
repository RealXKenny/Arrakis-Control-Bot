import type { Pool } from "pg";

/**
 * The trade rates panel's daily price memory: each item and grade's lowest ask, kept per Eastern day (the last reading
 * of the day wins), so the panel can show how a price moved since yesterday. Eight days are kept.
 */
interface TradePriceStorage {
  /** Saves today's lowest asks and returns yesterday's for the same items (items without one are left out). */
  recordAndCompare(today: string, yesterday: string, prices: ReadonlyMap<string, string>): Promise<Map<string, string>>;
}

const KEEP_DAYS = 8;

class TradePriceRepository implements TradePriceStorage {
  private initialized?: Promise<void>;
  public constructor(private readonly pool: Pool) {}

  private async initialize(): Promise<void> {
    this.initialized ??= this.pool.query(`CREATE TABLE IF NOT EXISTS bot_trade_prices (
      item_key TEXT NOT NULL,
      day DATE NOT NULL,
      lowest NUMERIC(40, 0) NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (item_key, day)
    )`).then(() => undefined).catch((error: unknown) => {
      this.initialized = undefined;
      throw error;
    });
    await this.initialized;
  }

  public async recordAndCompare(today: string, yesterday: string, prices: ReadonlyMap<string, string>): Promise<Map<string, string>> {
    await this.initialize();
    const keys = [...prices.keys()];
    if (keys.length === 0) return new Map();
    const previous = await this.pool.query<{ item_key: string; lowest: string }>(
      "SELECT item_key, lowest::text AS lowest FROM bot_trade_prices WHERE day = $1::date AND item_key = ANY($2::text[])",
      [yesterday, keys],
    );
    await this.pool.query(
      `INSERT INTO bot_trade_prices (item_key, day, lowest)
       SELECT key, $1::date, price::numeric FROM UNNEST($2::text[], $3::text[]) AS input(key, price)
       ON CONFLICT (item_key, day) DO UPDATE SET lowest = EXCLUDED.lowest, updated_at = NOW()`,
      [today, keys, keys.map((key) => prices.get(key)!)],
    );
    await this.pool.query("DELETE FROM bot_trade_prices WHERE day < $1::date - $2::int", [today, KEEP_DAYS]);
    return new Map(previous.rows.map((row) => [row.item_key, row.lowest]));
  }
}

/** Without DATABASE_URL: the same memory for as long as the bot runs. */
class InMemoryTradePriceStorage implements TradePriceStorage {
  private readonly days = new Map<string, Map<string, string>>();

  public recordAndCompare(today: string, yesterday: string, prices: ReadonlyMap<string, string>): Promise<Map<string, string>> {
    const before = this.days.get(yesterday) ?? new Map<string, string>();
    const current = this.days.get(today) ?? new Map<string, string>();
    for (const [key, price] of prices) current.set(key, price);
    this.days.set(today, current);
    for (const day of this.days.keys()) if (day !== today && day !== yesterday) this.days.delete(day);
    return Promise.resolve(new Map([...prices.keys()].flatMap((key) => (before.has(key) ? [[key, before.get(key)!] as const] : []))));
  }
}

export { InMemoryTradePriceStorage, TradePriceRepository };
export type { TradePriceStorage };
