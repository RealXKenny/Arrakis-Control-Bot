import type { Pool } from "pg";

/** One channel's allowed websites (#108). */
interface LinkRule {
  guildId: string;
  channelId: string;
  domains: string[];
}

interface LinkRuleStorage {
  initialize(): Promise<void>;
  /** Every rule, for the in-memory cache the message check reads. */
  all(): Promise<LinkRule[]>;
  /** Creates or replaces a channel's rule. */
  set(rule: LinkRule): Promise<void>;
  /** Removes a channel's rule. Resolves whether there was one. */
  clear(guildId: string, channelId: string): Promise<boolean>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_link_rules (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  domains TEXT[] NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, channel_id)
);`;

/**
 * Allowed links per channel (#108). One row per channel that has a rule. Created by `initialize` only (no numbered
 * migration), like the other bot tables; dropping it removes every rule, so links are allowed everywhere again.
 */
class LinkRuleRepository implements LinkRuleStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async all(): Promise<LinkRule[]> {
    const result = await this.pool.query<{ guild_id: string; channel_id: string; domains: string[] }>("SELECT guild_id, channel_id, domains FROM bot_link_rules");
    return result.rows.map((row) => ({ guildId: row.guild_id, channelId: row.channel_id, domains: row.domains }));
  }

  public async set(rule: LinkRule): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_link_rules (guild_id, channel_id, domains, updated_at) VALUES ($1, $2, $3, NOW())
       ON CONFLICT (guild_id, channel_id) DO UPDATE SET domains = EXCLUDED.domains, updated_at = NOW()`,
      [rule.guildId, rule.channelId, rule.domains],
    );
  }

  public async clear(guildId: string, channelId: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_link_rules WHERE guild_id = $1 AND channel_id = $2", [guildId, channelId]);
    return (result.rowCount ?? 0) > 0;
  }
}

export { LinkRuleRepository, type LinkRule, type LinkRuleStorage };
