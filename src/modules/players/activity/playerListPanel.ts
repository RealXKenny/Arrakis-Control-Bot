import { createHash } from "node:crypto";
import { ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client, type Message, type MessageCreateOptions } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import { readPlayerActivityConfig, type PlayerActivityConfig } from "../../../infrastructure/config/playerActivity.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { formatEntryName } from "../leaderboard/solariLeaderboard.js";
import { fetchPlayerActivity, type ActivityPlayer, type PlayerActivitySnapshot } from "./playerActivity.js";
import { createPlayerCountUpdater, type CountUpdate } from "./playerCountChannel.js";
import { plainMarks } from "../../../shared/discord/duneEmoji.js";

/**
 * Live player list: one post in `PLAYER_LIST_CHANNEL_ID` listing who is online and who is offline on the game server,
 * and the online count in the name of `PLAYER_COUNT_CHANNEL_ID`, both from one read of the Console's player directory
 * every `PLAYER_LIST_REFRESH_MINUTES` (default 2). The post is only edited when a name moves between the lists, so a
 * quiet server costs no Discord edits. Only shard 0 publishes. A failed read keeps the last post and channel name.
 */
const PANEL_KEY = "live-player-list";
const TITLE = "## Player activity";
const LIVE_MARKER = "Live player list";
const BANNER_FILE = "live-player-list.png";
/**
 * Character budgets for the two name lists, which keep the post under Discord's 4,000-character display limit. The
 * offline budget covers the recently seen lines too.
 */
const ONLINE_BUDGET = 1_500;
const OFFLINE_BUDGET = 1_700;
/** How many recently seen characters get their own line with a last-seen time. */
const RECENT_LIMIT = 10;
/** Bumped when the post's layout changes, so existing posts are redrawn once even if nobody logged in or out. */
const LAYOUT_VERSION = 2;
const logger = createLogger("PLAYERS");

/** The config, or null with a logged warning when a setting is wrong, so a typo never stops the bot. */
function safePlayerActivityConfig(env: NodeJS.ProcessEnv = process.env): PlayerActivityConfig | null {
  try {
    return readPlayerActivityConfig(env);
  } catch (error: unknown) {
    logger.warn(`The live player list is off: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Names joined with commas until `budget` characters; the rest are counted as hidden. */
function joinNames(players: ActivityPlayer[], budget: number): { text: string; hidden: number } {
  let text = "";
  let shown = 0;
  for (const player of players) {
    const name = formatEntryName(player.name);
    const next = text ? `${text}, ${name}` : name;
    if (Array.from(next).length > budget) break;
    text = next;
    shown++;
  }
  return { text, hidden: players.length - shown };
}

function moreNotShown(hidden: number): string | null {
  return hidden ? `-# ${hidden.toLocaleString("en-US")} more not shown` : null;
}

interface PlayerListView {
  online: ActivityPlayer[];
  offline: ActivityPlayer[];
  offlineTruncated: boolean;
}

/** The offline characters with a known logout, most recent first, up to `RECENT_LIMIT`; the rest stay by name. */
function splitOffline(offline: ActivityPlayer[]): { recent: ActivityPlayer[]; others: ActivityPlayer[] } {
  const recent = offline
    .filter((player) => player.lastSeen !== undefined)
    .sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }))
    .slice(0, RECENT_LIMIT);
  const shown = new Set(recent.map((player) => player.key));
  return { recent, others: offline.filter((player) => !shown.has(player.key)) };
}

function count(value: number, one: string, many: string): string {
  return value === 1 ? one : many.replace("{0}", value.toLocaleString("en-US"));
}

function offlineCount(view: PlayerListView): string {
  return `${view.offline.length.toLocaleString("en-US")}${view.offlineTruncated ? "+" : ""}`;
}

function onlineSection(view: PlayerListView): string {
  const heading = `### 🟢 Online now (${view.online.length.toLocaleString("en-US")})`;
  if (!view.online.length) return `${heading}\nNobody is online right now.`;
  const { text, hidden } = joinNames(view.online, ONLINE_BUDGET);
  return [heading, text, moreNotShown(hidden)].filter((line) => line !== null).join("\n");
}

/** Recently seen characters one per line with a live relative time, then everyone else by name. */
function offlineSection(view: PlayerListView): string {
  const heading = `### ⚫ Offline (${offlineCount(view)})`;
  if (!view.offline.length) return `${heading}\nNo offline players.`;
  const { recent, others } = splitOffline(view.offline);
  if (!recent.length) {
    const { text, hidden } = joinNames(others, OFFLINE_BUDGET);
    return [heading, text, moreNotShown(hidden)].filter((line) => line !== null).join("\n");
  }
  const recentLines = recent.map((player) => `${formatEntryName(player.name)} · <t:${Math.floor((player.lastSeen ?? 0) / 1_000)}:R>`);
  const lines = [heading, "**Recently seen**", ...recentLines];
  if (others.length) {
    const used = Array.from(recentLines.join("\n")).length;
    const { text, hidden } = joinNames(others, Math.max(0, OFFLINE_BUDGET - used));
    lines.push("**Everyone else**");
    if (text) lines.push(text);
    const more = moreNotShown(hidden);
    if (more) lines.push(more);
  }
  return lines.join("\n");
}

/** Stable key for what the post shows (never the time); the post is only edited when it changes. */
function playerListRenderKey(view: PlayerListView, config: Pick<PlayerActivityConfig, "maxPlayers" | "refreshMinutes">): string {
  const names = (players: ActivityPlayer[]): string[] => players.map((player) => `${player.key}=${player.name}@${player.lastSeen ?? ""}`);
  return createHash("sha256")
    .update(JSON.stringify([names(view.online), names(view.offline), view.offlineTruncated, config.maxPlayers, config.refreshMinutes, LAYOUT_VERSION]))
    .digest("base64url")
    .slice(0, 24);
}

function buildPlayerListPanel(view: PlayerListView, config: Pick<PlayerActivityConfig, "maxPlayers" | "refreshMinutes">, updatedAt: number): MessageCreateOptions {
  const banner = createPanelBanner({ artwork: "players", filename: BANNER_FILE, title: "Player Activity", subtitle: "LIVE PLAYER LIST", detail: "Who is online and offline on the server" });
  // Slots are the server's capacity (SERVER_MAX_PLAYERS), not online + offline, so they get their own label.
  const summary = [
    `🟢 **${count(view.online.length, "1 player online", "{0} players online")}**`,
    view.offlineTruncated ? `${offlineCount(view)} players offline` : count(view.offline.length, "1 player offline", "{0} players offline"),
    `${config.maxPlayers.toLocaleString("en-US")} player slots`,
    `Last change <t:${Math.floor(updatedAt / 1_000)}:R>`,
  ].join(" · ");
  const every = config.refreshMinutes === 1 ? "Checked every minute" : `Checked every ${config.refreshMinutes} minutes`;
  const card = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${BANNER_FILE}`).setDescription("Player activity")))
    .addTextDisplayComponents((text) => text.setContent(TITLE))
    .addTextDisplayComponents((text) => text.setContent(summary))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(onlineSection(view)))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(offlineSection(view)))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`-# ${LIVE_MARKER} · ${every}`));
  return { components: [card], files: [banner], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/**
 * Leaves out hidden characters (`PLAYER_LIST_HIDDEN_PLAYERS` and the bot's own name), matched by character name or
 * id without case, so they are neither listed nor counted.
 */
function withoutHiddenPlayers(snapshot: PlayerActivitySnapshot, hidden: ReadonlySet<string>): PlayerActivitySnapshot {
  if (!hidden.size) return snapshot;
  const visible = (player: ActivityPlayer): boolean => !hidden.has(player.name.trim().toLowerCase()) && !(player.key.startsWith("id:") && hidden.has(player.key.slice(3).toLowerCase()));
  return { ...snapshot, online: snapshot.online.filter(visible), offline: snapshot.offline?.filter(visible) ?? null };
}

function hiddenPlayerSet(client: Client, config: Pick<PlayerActivityConfig, "hiddenPlayers">): Set<string> {
  const hidden = new Set(config.hiddenPlayers);
  for (const name of [client.user?.username, client.user?.globalName]) if (name?.trim()) hidden.add(name.trim().toLowerCase());
  return hidden;
}

/**
 * Fills in a last-seen time the Console left out with when this bot saw the character leave. Kept in memory only,
 * so after a restart those characters are listed by name until they log in and out again.
 */
function createLastSeenTracker(): (snapshot: PlayerActivitySnapshot) => PlayerActivitySnapshot {
  let previousOnline = new Set<string>();
  const seenLeaving = new Map<string, number>();
  return (snapshot) => {
    const online = new Set(snapshot.online.map((player) => player.key));
    for (const key of online) seenLeaving.delete(key);
    if (snapshot.offline) {
      const offlineKeys = new Set(snapshot.offline.map((player) => player.key));
      for (const key of previousOnline) if (offlineKeys.has(key)) seenLeaving.set(key, snapshot.generatedAt);
      for (const key of seenLeaving.keys()) if (!offlineKeys.has(key)) seenLeaving.delete(key);
    }
    previousOnline = online;
    if (!snapshot.offline || !seenLeaving.size) return snapshot;
    const offline = snapshot.offline.map((player) => {
      const seen = seenLeaving.get(player.key);
      return player.lastSeen === undefined && seen !== undefined ? { ...player, lastSeen: seen } : player;
    });
    return { ...snapshot, offline };
  };
}

/** This bot's live player list post; interaction replies never count. */
function isPlayerListPanel(message: Message): boolean {
  if (message.interactionMetadata || message.interaction) return false;
  const json = plainMarks(JSON.stringify(message.components));
  return json.includes(LIVE_MARKER) && json.includes(plainMarks(TITLE.replace(/^## /, "")));
}

async function publishPlayerList(client: Client, config: PlayerActivityConfig, snapshot: PlayerActivitySnapshot, forceRefresh: boolean): Promise<void> {
  if (!config.listChannelId) return;
  // Without the offline list the post would claim everyone left; keep the last post instead.
  if (!snapshot.offline) throw new Error("The offline player list could not be read.");
  const channel = await client.channels.fetch(config.listChannelId);
  if (!channel?.isSendable()) throw new Error(`Player list channel ${config.listChannelId} is not sendable.`);
  const view: PlayerListView = { online: snapshot.online, offline: snapshot.offline, offlineTruncated: snapshot.offlineTruncated };
  await publishPersistentPanel(client, channel, PANEL_KEY, {
    matches: isPlayerListPanel,
    payload: () => buildPlayerListPanel(view, config, snapshot.generatedAt),
    renderKey: playerListRenderKey(view, config),
    forceRefresh,
    keepOldest: true,
    removeDuplicates: true,
  });
}

interface PlayerActivityTickOptions {
  forceRefresh?: boolean;
  /** Renames the count channel; left out by a panel-only refresh. */
  updateCount?: (online: number, now?: number) => Promise<CountUpdate>;
  /** Shared by the scheduled check and the owner refresh, so a refresh keeps the last-seen times; new by default. */
  trackLastSeen?: (snapshot: PlayerActivitySnapshot) => PlayerActivitySnapshot;
}

/** The running bot's last-seen memory (only shard 0 publishes, so one per process is enough). */
const sharedLastSeen = createLastSeenTracker();

/** One check: read the directory once, then update the post and the count channel from the same read. */
function createPlayerActivityTick(client: Client, config: PlayerActivityConfig, options: PlayerActivityTickOptions = {}): (now?: number) => Promise<void> {
  let busy = false;
  let countFailing = false;
  const trackLastSeen = options.trackLastSeen ?? createLastSeenTracker();
  return async (now = Date.now()): Promise<void> => {
    if (busy || !client.user || !isPrimaryShard()) return;
    busy = true;
    try {
      const snapshot = trackLastSeen(withoutHiddenPlayers(await fetchPlayerActivity(client.duneApi, now), hiddenPlayerSet(client, config)));
      if (options.updateCount) {
        // Not awaited: a rename held back by Discord must never delay the post or stack up behind the next check.
        void options.updateCount(snapshot.online.length, now).then(() => {
          if (countFailing) logger.info("The player count channel is updating again.");
          countFailing = false;
        }, (error: unknown) => {
          if (!countFailing) logger.warn("Unable to rename the player count channel; will retry. Check that the bot has Manage Channels there.", error);
          countFailing = true;
        });
      }
      await publishPlayerList(client, config, snapshot, options.forceRefresh ?? false);
    } finally {
      busy = false;
    }
  };
}

function startPlayerActivity(client: Client): NodeJS.Timeout | undefined {
  const config = safePlayerActivityConfig();
  if (!config || !isPrimaryShard()) return;
  const updateCount = config.countChannelId ? createPlayerCountUpdater(client, config.countChannelId, config.maxPlayers, config.countChannelName) : undefined;
  const tick = createPlayerActivityTick(client, config, { updateCount, trackLastSeen: sharedLastSeen });
  let failing = false;
  const run = (): void => {
    void tick().then(() => {
      if (failing) logger.info("The live player list is updating again.");
      failing = false;
    }, (error: unknown) => {
      // One warning per outage; the Console client already logs each failed read at debug level.
      if (!failing) logger.warn("Unable to update the live player list; will retry.", error);
      failing = true;
    });
  };
  run();
  const timer = setInterval(run, config.refreshMinutes * 60_000);
  timer.unref?.();
  return timer;
}

/** Owner refresh: redraws the post now. The count channel keeps its own schedule. */
async function refreshPlayerListPanel(client: Client): Promise<void> {
  const config = safePlayerActivityConfig();
  if (!config?.listChannelId || !isPrimaryShard()) return;
  await createPlayerActivityTick(client, config, { forceRefresh: true, trackLastSeen: sharedLastSeen })();
}

/** True when the live player list post is set up; a wrong setting is reported by the startup task instead. */
function hasPlayerListPanel(): boolean {
  try {
    return Boolean(readPlayerActivityConfig()?.listChannelId);
  } catch {
    return false;
  }
}

export {
  buildPlayerListPanel,
  createPlayerActivityTick,
  hasPlayerListPanel,
  isPlayerListPanel,
  joinNames,
  playerListRenderKey,
  refreshPlayerListPanel,
  splitOffline,
  withoutHiddenPlayers,
  safePlayerActivityConfig,
  startPlayerActivity,
};
export type { PlayerListView };
