import type { Pool } from "pg";

import type { StoredLfgTemplate } from "../../../modules/community/lfg/lfgTemplates.js";

interface LfgTemplateStorage {
  initialize(): Promise<void>;
  /** A server's saved templates, hidden ready-made ones included. */
  list(guildId: string): Promise<StoredLfgTemplate[]>;
  /** Creates or replaces the template with this key. */
  save(guildId: string, key: string, template: StoredLfgTemplate, userId: string): Promise<void>;
  /** Deletes the saved row with this key. Resolves whether there was one. */
  remove(guildId: string, key: string): Promise<boolean>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_lfg_templates (
  guild_id TEXT NOT NULL,
  template_key TEXT NOT NULL,
  name TEXT NOT NULL,
  activity TEXT NOT NULL,
  spots INTEGER NOT NULL CHECK (spots BETWEEN 2 AND 20),
  title TEXT,
  note TEXT,
  open_minutes INTEGER NOT NULL,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, template_key)
);`;

interface TemplateRow {
  name: string;
  activity: string;
  spots: number;
  title: string | null;
  note: string | null;
  open_minutes: number;
  hidden: boolean;
}

/**
 * `/lfg` templates (#103). One row per template a server saved: its own templates, ready-made ones it changed, and
 * ready-made ones it hid (`hidden`). Created by `initialize` only (no numbered migration), like the other bot tables;
 * dropping it brings back the ready-made templates and removes the server's own.
 */
class LfgTemplateRepository implements LfgTemplateStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async list(guildId: string): Promise<StoredLfgTemplate[]> {
    const result = await this.pool.query<TemplateRow>(
      "SELECT name, activity, spots, title, note, open_minutes, hidden FROM bot_lfg_templates WHERE guild_id = $1",
      [guildId],
    );
    return result.rows.map((row) => ({
      name: row.name,
      activity: row.activity,
      spots: row.spots,
      title: row.title,
      note: row.note,
      openMinutes: row.open_minutes,
      hidden: row.hidden,
    }));
  }

  public async save(guildId: string, key: string, template: StoredLfgTemplate, userId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_lfg_templates (guild_id, template_key, name, activity, spots, title, note, open_minutes, hidden, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
       ON CONFLICT (guild_id, template_key) DO UPDATE SET name = EXCLUDED.name, activity = EXCLUDED.activity, spots = EXCLUDED.spots,
         title = EXCLUDED.title, note = EXCLUDED.note, open_minutes = EXCLUDED.open_minutes, hidden = EXCLUDED.hidden,
         updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [guildId, key, template.name, template.activity, template.spots, template.title, template.note, template.openMinutes, template.hidden, userId],
    );
  }

  public async remove(guildId: string, key: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_lfg_templates WHERE guild_id = $1 AND template_key = $2", [guildId, key]);
    return (result.rowCount ?? 0) > 0;
  }
}

export { LfgTemplateRepository, type LfgTemplateStorage };
