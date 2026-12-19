import type { Pool } from "pg";

/** How a member who joined during raid mode is kept out until staff let them in. */
type HoldKind = "role" | "timeout";

/** A channel whose slowmode raid mode raised, with the value to put back. */
interface RaidChannel {
  channelId: string;
  /** Slowmode in seconds before raid mode. */
  previousSeconds: number;
  /** Slowmode raid mode set; restoring only happens while the channel still has it. */
  appliedSeconds: number;
}

/** A member who joined while raid mode held new joins. */
interface HeldMember {
  userId: string;
  heldAt: Date;
  kind: HoldKind;
  /** For `timeout` holds: the end raid mode gave the timeout, so release only lifts our own timeout. */
  timeoutUntil: Date | null;
}

/** Raid mode as it is saved for one server. */
interface RaidState {
  guildId: string;
  startedBy: string;
  startedAt: Date;
  slowmodeSeconds: number;
  /** True only when invites were open and raid mode paused them, so ending it never opens invites staff had closed. */
  invitesPaused: boolean;
  holdJoins: boolean;
  reviewChannelId: string | null;
  statusMessageId: string | null;
  channels: RaidChannel[];
  held: HeldMember[];
}

type NewRaidState = Omit<RaidState, "startedAt" | "invitesPaused" | "statusMessageId" | "channels" | "held">;

interface RaidModeStorage {
  initialize(): Promise<void>;
  /** Every server with raid mode on, with its channels and held members. */
  loadActive(): Promise<RaidState[]>;
  /** Saves raid mode as on. False when it was already on for this server. */
  start(state: NewRaidState): Promise<boolean>;
  setInvitesPaused(guildId: string, paused: boolean): Promise<void>;
  setStatusMessage(guildId: string, messageId: string | null): Promise<void>;
  addChannel(guildId: string, channel: RaidChannel): Promise<void>;
  removeChannel(guildId: string, channelId: string): Promise<void>;
  /** False when the member was already held. */
  addHeld(guildId: string, member: HeldMember): Promise<boolean>;
  /** The released member's hold, or null when they were not held. */
  removeHeld(guildId: string, userId: string): Promise<HeldMember | null>;
  /** Deletes raid mode, its channels and its held members in one transaction. */
  end(guildId: string): Promise<void>;
}

// Created by the initializer only (no numbered migration), like the warning and LFG tables, so a rollback still starts.
// The child tables cascade from the state row, so ending raid mode can never leave a channel or a hold behind.
const CREATE_TABLES = `CREATE TABLE IF NOT EXISTS bot_raid_mode (
  guild_id TEXT PRIMARY KEY,
  started_by TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  slowmode_seconds INTEGER NOT NULL CHECK (slowmode_seconds BETWEEN 0 AND 21600),
  invites_paused BOOLEAN NOT NULL DEFAULT FALSE,
  hold_joins BOOLEAN NOT NULL,
  review_channel_id TEXT,
  status_message_id TEXT
);
CREATE TABLE IF NOT EXISTS bot_raid_mode_channels (
  guild_id TEXT NOT NULL REFERENCES bot_raid_mode (guild_id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  previous_seconds INTEGER NOT NULL,
  applied_seconds INTEGER NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);
CREATE TABLE IF NOT EXISTS bot_raid_held_members (
  guild_id TEXT NOT NULL REFERENCES bot_raid_mode (guild_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  held_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  hold_kind TEXT NOT NULL CHECK (hold_kind IN ('role', 'timeout')),
  timeout_until TIMESTAMPTZ,
  PRIMARY KEY (guild_id, user_id)
);`;

interface StateRow {
  guild_id: string;
  started_by: string;
  started_at: Date;
  slowmode_seconds: number;
  invites_paused: boolean;
  hold_joins: boolean;
  review_channel_id: string | null;
  status_message_id: string | null;
}

interface ChannelRow { guild_id: string; channel_id: string; previous_seconds: number; applied_seconds: number }
interface HeldRow { guild_id: string; user_id: string; held_at: Date; hold_kind: HoldKind; timeout_until: Date | null }

const toHeld = (row: HeldRow): HeldMember => ({ userId: row.user_id, heldAt: row.held_at, kind: row.hold_kind, timeoutUntil: row.timeout_until });

/** PostgreSQL storage for raid mode (#79). Raid mode survives a restart, so ending it can always put things back. */
class RaidModeRepository implements RaidModeStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLES);
  }

  public async loadActive(): Promise<RaidState[]> {
    const [states, channels, held] = await Promise.all([
      this.pool.query<StateRow>("SELECT guild_id, started_by, started_at, slowmode_seconds, invites_paused, hold_joins, review_channel_id, status_message_id FROM bot_raid_mode"),
      this.pool.query<ChannelRow>("SELECT guild_id, channel_id, previous_seconds, applied_seconds FROM bot_raid_mode_channels"),
      this.pool.query<HeldRow>("SELECT guild_id, user_id, held_at, hold_kind, timeout_until FROM bot_raid_held_members ORDER BY held_at"),
    ]);
    return states.rows.map((row) => ({
      guildId: row.guild_id,
      startedBy: row.started_by,
      startedAt: row.started_at,
      slowmodeSeconds: row.slowmode_seconds,
      invitesPaused: row.invites_paused,
      holdJoins: row.hold_joins,
      reviewChannelId: row.review_channel_id,
      statusMessageId: row.status_message_id,
      channels: channels.rows.filter((channel) => channel.guild_id === row.guild_id).map((channel) => ({ channelId: channel.channel_id, previousSeconds: channel.previous_seconds, appliedSeconds: channel.applied_seconds })),
      held: held.rows.filter((member) => member.guild_id === row.guild_id).map(toHeld),
    }));
  }

  public async start(state: NewRaidState): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO bot_raid_mode (guild_id, started_by, slowmode_seconds, hold_joins, review_channel_id)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (guild_id) DO NOTHING`,
      [state.guildId, state.startedBy, state.slowmodeSeconds, state.holdJoins, state.reviewChannelId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async setInvitesPaused(guildId: string, paused: boolean): Promise<void> {
    await this.pool.query("UPDATE bot_raid_mode SET invites_paused = $2 WHERE guild_id = $1", [guildId, paused]);
  }

  public async setStatusMessage(guildId: string, messageId: string | null): Promise<void> {
    await this.pool.query("UPDATE bot_raid_mode SET status_message_id = $2 WHERE guild_id = $1", [guildId, messageId]);
  }

  public async addChannel(guildId: string, channel: RaidChannel): Promise<void> {
    // The first recorded previous value wins: a repeated write must never replace it with raid mode's own slowmode.
    await this.pool.query(
      `INSERT INTO bot_raid_mode_channels (guild_id, channel_id, previous_seconds, applied_seconds) VALUES ($1, $2, $3, $4)
       ON CONFLICT (guild_id, channel_id) DO NOTHING`,
      [guildId, channel.channelId, channel.previousSeconds, channel.appliedSeconds],
    );
  }

  public async removeChannel(guildId: string, channelId: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_raid_mode_channels WHERE guild_id = $1 AND channel_id = $2", [guildId, channelId]);
  }

  public async addHeld(guildId: string, member: HeldMember): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO bot_raid_held_members (guild_id, user_id, held_at, hold_kind, timeout_until) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guild_id, user_id) DO NOTHING`,
      [guildId, member.userId, member.heldAt, member.kind, member.timeoutUntil],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async removeHeld(guildId: string, userId: string): Promise<HeldMember | null> {
    const result = await this.pool.query<HeldRow>(
      "DELETE FROM bot_raid_held_members WHERE guild_id = $1 AND user_id = $2 RETURNING guild_id, user_id, held_at, hold_kind, timeout_until",
      [guildId, userId],
    );
    return result.rows[0] ? toHeld(result.rows[0]) : null;
  }

  public async end(guildId: string): Promise<void> {
    // ON DELETE CASCADE removes the channels and held members with the state row, in the same statement.
    await this.pool.query("DELETE FROM bot_raid_mode WHERE guild_id = $1", [guildId]);
  }
}

export { RaidModeRepository, type HeldMember, type HoldKind, type NewRaidState, type RaidChannel, type RaidModeStorage, type RaidState };
