import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, escapeMarkdown, type Client } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import type { FriendAlert, FriendPlayer, FriendStorage } from "../../../infrastructure/database/friends/FriendRepository.js";
import type { DuneApi } from "../../../infrastructure/http/dune-console/DuneApi.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { isRecord } from "../../../shared/validation/isRecord.js";
import { playerKey, readDirectory, readName, saysOffline } from "../activity/playerActivity.js";

/**
 * Friend online alerts (#67). Members follow game characters with `/friends add`; when a followed character appears
 * in the Console's online list, the bot DMs the follower. Who is online comes from the same Console player directory
 * as the live player list (`GET /api/players?status=online`), and characters are keyed the same way (`id:<player id>`,
 * else account and name), so the two always agree on who is in game.
 *
 * Privacy: a member can hide their own linked character with `/friends hide`. That removes every follow of it and
 * refuses new ones; the alert claim re-checks it, so a follow added in the same instant never alerts.
 */

/** Acceptance of #67: up to 20 followed players per member. */
const MAX_FOLLOWS = 20;
/** The same friend alerts a follower at most once in this time, so a flaky connection or a relog sends one DM. */
const ALERT_COOLDOWN_MINUTES = 30;
/** How often shard 0 reads the online list while anyone follows anyone. */
const POLL_MINUTES = 2;
/** Autocomplete and `/friends add` search a copy of the whole directory this old at most. */
const DIRECTORY_CACHE_MS = 5 * 60_000;
/** Most friends named in one DM; the rest are counted. */
const MAX_NAMES_PER_DM = 10;
/** Discord allows five buttons in a row: four mute buttons and Pause all. */
const MAX_MUTE_BUTTONS = 4;

const FRIEND_MUTE_PREFIX = "friends:mute:";
const FRIEND_PAUSE_ID = "friends:pause";

/** Every id on the row the Console might use for a character: the live list's key and the Discord Adapter's pawn or controller id. */
const ID_FIELDS = ["actor_id", "player_pawn_id", "pawn_id", "pawnId", "player_id", "playerId", "controller_id", "controllerId", "player_controller_id"] as const;

function rowIds(row: Record<string, unknown>): string[] {
  const ids = new Set<string>();
  for (const field of ID_FIELDS) {
    const value = row[field];
    const text = typeof value === "string" || typeof value === "number" || typeof value === "bigint" ? String(value).trim() : "";
    if (/^\d{1,20}$/.test(text) && text !== "0") ids.add(text);
  }
  return [...ids];
}

/** Directory rows → one friend entry per character (the first row of a character wins), sorted by name. */
function toFriendPlayers(rows: readonly unknown[]): FriendPlayer[] {
  const players = new Map<string, FriendPlayer>();
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const name = readName(row);
    const key = playerKey(row, name);
    // Autocomplete values are limited to 100 characters; a longer name key could never be picked.
    if (key.length > 100 || players.has(key)) continue;
    players.set(key, { key, name, ids: rowIds(row) });
  }
  return [...players.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.key.localeCompare(b.key));
}

/** Keys of the characters the Console lists as online, with the live player list's rule for rows that say Offline. */
async function readOnlineKeys(api: Pick<DuneApi, "call">): Promise<Set<string>> {
  const { rows } = await readDirectory(api, "online");
  return new Set(toFriendPlayers(rows.filter((row) => !saysOffline(row))).map((player) => player.key));
}

/**
 * A cached copy of the whole directory (online and offline) for picking a friend. One read is shared by everyone
 * typing at the same time, and a failed read keeps the last good copy.
 */
class FriendDirectory {
  private players: FriendPlayer[] = [];
  /** When the copy was read; null until the first good read. */
  private readAt: number | null = null;
  private pending: Promise<FriendPlayer[]> | null = null;

  public constructor(private readonly api: () => Pick<DuneApi, "call">, private readonly now: () => number = Date.now) {}

  public async all(): Promise<FriendPlayer[]> {
    if (this.readAt !== null && this.now() - this.readAt < DIRECTORY_CACHE_MS) return this.players;
    this.pending ??= this.read().finally(() => { this.pending = null; });
    try {
      return await this.pending;
    } catch (error) {
      if (this.readAt !== null) return this.players;
      throw error;
    }
  }

  private async read(): Promise<FriendPlayer[]> {
    const api = this.api();
    const [online, offline] = await Promise.all([readDirectory(api, "online"), readDirectory(api, "offline")]);
    this.players = toFriendPlayers([...online.rows, ...offline.rows]);
    this.readAt = this.now();
    return this.players;
  }
}

/** Up to 25 autocomplete choices whose name contains what was typed, names starting with it first. */
function friendChoices(players: readonly FriendPlayer[], typed: string): { name: string; value: string }[] {
  const needle = typed.trim().toLowerCase();
  const matches = needle ? players.filter((player) => player.name.toLowerCase().includes(needle)) : [...players];
  matches.sort((a, b) => Number(!a.name.toLowerCase().startsWith(needle)) - Number(!b.name.toLowerCase().startsWith(needle)));
  return matches.slice(0, 25).map((player) => ({ name: player.name.slice(0, 100), value: player.key }));
}

type PlayerLookup = { kind: "found"; player: FriendPlayer } | { kind: "missing" } | { kind: "ambiguous"; count: number };

/** A picked suggestion (its key) or a typed name that matches exactly one character, case ignored. */
function findPlayer(players: readonly FriendPlayer[], typed: string): PlayerLookup {
  const value = typed.trim();
  const byKey = players.find((player) => player.key === value);
  if (byKey) return { kind: "found", player: byKey };
  const named = players.filter((player) => player.name.localeCompare(value, "en", { sensitivity: "base" }) === 0);
  if (named.length === 1) return { kind: "found", player: named[0]! };
  return named.length ? { kind: "ambiguous", count: named.length } : { kind: "missing" };
}

/** Characters in `current` that were not online at the previous read. Nothing is new on the first read after a start. */
function newlyOnline(previous: ReadonlySet<string> | null, current: ReadonlySet<string>): string[] {
  if (!previous) return [];
  return [...current].filter((key) => !previous.has(key));
}

/** The DM for one follower: every friend that came online, a mute button per friend (up to four) and Pause all. */
function friendAlertMessage(alerts: readonly FriendAlert[]) {
  const shown = alerts.slice(0, MAX_NAMES_PER_DM);
  const lines = shown.map((alert) => `🟢 **${escapeMarkdown(alert.playerName)}** is now online in Dune: Awakening.`);
  if (alerts.length > shown.length) lines.push(`…and ${alerts.length - shown.length} more friends.`);
  lines.push("", "-# Mute a friend below, or pause all friend alerts. /friends list shows who you follow.");
  const buttons = alerts.slice(0, MAX_MUTE_BUTTONS).map((alert) =>
    new ButtonBuilder().setCustomId(`${FRIEND_MUTE_PREFIX}${alert.followId}`).setStyle(ButtonStyle.Secondary).setLabel(`Mute ${alert.playerName}`.slice(0, 80)));
  buttons.push(new ButtonBuilder().setCustomId(FRIEND_PAUSE_ID).setStyle(ButtonStyle.Secondary).setLabel("Pause all friend alerts"));
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
  return {
    components: [createContainer({ title: "## Friends online", body: lines.join("\n"), color: PANEL_COLORS.success, children: [(panel) => panel.addActionRowComponents(row)] })],
    flags: MessageFlags.IsComponentsV2 as const,
    allowedMentions: { parse: [] },
  };
}

/** Groups claimed alerts by follower, keeping the claim order. */
function byFollower(alerts: readonly FriendAlert[]): Map<string, FriendAlert[]> {
  const grouped = new Map<string, FriendAlert[]>();
  for (const alert of alerts) grouped.set(alert.userId, [...(grouped.get(alert.userId) ?? []), alert]);
  return grouped;
}

interface FriendAlertDeps {
  storage: FriendStorage;
  guildId: string;
  readOnline(): Promise<Set<string>>;
  sendDm(userId: string, alerts: FriendAlert[]): Promise<void>;
  log: { warn(message: string, error?: unknown): void; info(message: string): void; debug(message: string, error?: unknown): void };
}

/**
 * One poll: skip the Console entirely while nobody follows anyone, otherwise read the online list, claim the alerts
 * for characters that just came online and send one DM per follower. A failed read keeps the previous online set, so
 * nobody is reported again just because the Console blinked. A failed DM (closed DMs) is logged and not retried: the
 * claim already stamped it, which is what keeps a restart from sending it twice.
 */
function createFriendAlertTick(deps: FriendAlertDeps): () => Promise<void> {
  let previous: Set<string> | null = null;
  let busy = false;
  return async () => {
    if (busy) return;
    busy = true;
    try {
      if (!(await deps.storage.hasFollows(deps.guildId))) {
        // Dev note: nobody to tell, so the sandworm stays asleep and the Console gets a break.
        previous = null;
        return;
      }
      const current = await deps.readOnline();
      const joined = newlyOnline(previous, current);
      previous = current;
      if (!joined.length) return;
      const alerts = await deps.storage.claimAlerts(deps.guildId, joined, ALERT_COOLDOWN_MINUTES);
      for (const [userId, own] of byFollower(alerts)) {
        await deps.sendDm(userId, own).catch((error: unknown) => deps.log.debug(`Could not DM a friend alert to ${userId}; their DMs may be closed.`, error));
      }
    } finally {
      busy = false;
    }
  };
}

/**
 * True when the member turned the dashboard's "Friends" DM switch off (`/notify` or the dashboard's notification
 * settings; the switch was added for these alerts). Unreadable settings, or a bot without the dashboard, send the DM:
 * the bot's own `/friends alerts` pause still applies, and a missed login alert is not worth guessing about.
 */
async function friendsDmOff(client: Pick<Client, "dashboardDmSettings">, userId: string): Promise<boolean> {
  const settings = await client.dashboardDmSettings?.status(userId).catch(() => null);
  return settings?.status === "ok" && settings.off.includes("friends");
}

/** Starts the poller on shard 0 when friend storage exists. Returns its timer for shutdown. */
function startFriendAlerts(client: Client): NodeJS.Timeout | undefined {
  const storage = client.friends;
  const guildId = client.allowedGuildIds?.[0];
  if (!storage || !guildId || !isPrimaryShard()) return undefined;
  const log = scopedLogger(client.logger, "PLAYERS");
  const tick = createFriendAlertTick({
    storage,
    guildId,
    readOnline: () => readOnlineKeys(client.duneApi),
    sendDm: async (userId, alerts) => {
      if (await friendsDmOff(client, userId)) return;
      const user = await client.users.fetch(userId);
      await sendMemberDm(client, user, friendAlertMessage(alerts));
    },
    log,
  });
  let failing = false;
  const run = (): void => {
    void tick().then(() => {
      if (failing) log.info("Friend online alerts are working again.");
      failing = false;
    }, (error: unknown) => {
      // One warning per outage; the Console client already logs each failed read at debug level.
      if (!failing) log.warn("Unable to check friends online; will retry.", error);
      failing = true;
    });
  };
  run();
  const timer = setInterval(run, POLL_MINUTES * 60_000);
  timer.unref?.();
  return timer;
}

export {
  ALERT_COOLDOWN_MINUTES,
  FRIEND_MUTE_PREFIX,
  FRIEND_PAUSE_ID,
  FriendDirectory,
  MAX_FOLLOWS,
  createFriendAlertTick,
  findPlayer,
  friendAlertMessage,
  friendChoices,
  friendsDmOff,
  newlyOnline,
  readOnlineKeys,
  startFriendAlerts,
  toFriendPlayers,
  type PlayerLookup,
};
