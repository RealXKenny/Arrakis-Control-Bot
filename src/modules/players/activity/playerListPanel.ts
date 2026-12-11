import { createHash } from "node:crypto";
import { ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client, type Message, type MessageCreateOptions } from "discord.js";

import { createLogger } from "../../../client/logger";
import { readPlayerActivityConfig, type PlayerActivityConfig } from "../../../infrastructure/config/playerActivity";
import { createPanelBanner } from "../../../shared/discord/imageFactory";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle";
import { isPrimaryShard } from "../../../shared/process/shardIdentity";
import { publishPersistentPanel } from "../../panels/persistentPanel";
import { formatEntryName } from "../leaderboard/solariLeaderboard";
import { fetchPlayerActivity, type ActivityPlayer, type PlayerActivitySnapshot } from "./playerActivity";
import { createPlayerCountUpdater, type CountUpdate } from "./playerCountChannel";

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
/** Character budgets for the two name lists, which keep the post under Discord's 4,000-character display limit. */
const ONLINE_BUDGET = 1_500;
const OFFLINE_BUDGET = 1_700;
/** Bumped when the post's layout changes, so existing posts are redrawn once even if nobody logged in or out. */
const LAYOUT_VERSION = 1;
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

function nameSection(heading: string, players: ActivityPlayer[], budget: number, empty: string): string {
  if (!players.length) return `${heading}\n${empty}`;
  const { text, hidden } = joinNames(players, budget);
  return [heading, text, hidden ? `-# ${hidden.toLocaleString("en-US")} more not shown` : null].filter((line) => line !== null).join("\n");
}

interface PlayerListView {
  online: ActivityPlayer[];
  offline: ActivityPlayer[];
  offlineTruncated: boolean;
}

function offlineCount(view: PlayerListView): string {
  return `${view.offline.length.toLocaleString("en-US")}${view.offlineTruncated ? "+" : ""}`;
}

/** Stable key for what the post shows (never the time); the post is only edited when it changes. */
function playerListRenderKey(view: PlayerListView, config: Pick<PlayerActivityConfig, "maxPlayers" | "refreshMinutes">): string {
  const names = (players: ActivityPlayer[]): string[] => players.map((player) => `${player.key}=${player.name}`);
  return createHash("sha256")
    .update(JSON.stringify([names(view.online), names(view.offline), view.offlineTruncated, config.maxPlayers, config.refreshMinutes, LAYOUT_VERSION]))
    .digest("base64url")
    .slice(0, 24);
}

function buildPlayerListPanel(view: PlayerListView, config: Pick<PlayerActivityConfig, "maxPlayers" | "refreshMinutes">, updatedAt: number): MessageCreateOptions {
  const banner = createPanelBanner({ artwork: "players", filename: BANNER_FILE, title: "Player Activity", subtitle: "LIVE PLAYER LIST", detail: "Who is online and offline on the server" });
  const online = view.online.length.toLocaleString("en-US");
  const summary = `**${online} of ${config.maxPlayers.toLocaleString("en-US")} players online** · ${offlineCount(view)} players offline · Last change <t:${Math.floor(updatedAt / 1_000)}:R>`;
  const every = config.refreshMinutes === 1 ? "Checked every minute" : `Checked every ${config.refreshMinutes} minutes`;
  const card = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${BANNER_FILE}`).setDescription("Player activity")))
    .addTextDisplayComponents((text) => text.setContent(TITLE))
    .addTextDisplayComponents((text) => text.setContent(summary))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(nameSection(`### Online now (${online})`, view.online, ONLINE_BUDGET, "Nobody is online right now.")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(nameSection(`### Offline (${offlineCount(view)})`, view.offline, OFFLINE_BUDGET, "No offline players.")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`-# ${LIVE_MARKER} · ${every}`));
  return { components: [card], files: [banner], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** This bot's live player list post; interaction replies never count. */
function isPlayerListPanel(message: Message): boolean {
  if (message.interactionMetadata || message.interaction) return false;
  const json = JSON.stringify(message.components);
  return json.includes(LIVE_MARKER) && json.includes(TITLE.replace(/^## /, ""));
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
}

/** One check: read the directory once, then update the post and the count channel from the same read. */
function createPlayerActivityTick(client: Client, config: PlayerActivityConfig, options: PlayerActivityTickOptions = {}): (now?: number) => Promise<void> {
  let busy = false;
  let countFailing = false;
  return async (now = Date.now()): Promise<void> => {
    if (busy || !client.user || !isPrimaryShard()) return;
    busy = true;
    try {
      const snapshot = await fetchPlayerActivity(client.duneApi, now);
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
  const tick = createPlayerActivityTick(client, config, { updateCount });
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
  await createPlayerActivityTick(client, config, { forceRefresh: true })();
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
  safePlayerActivityConfig,
  startPlayerActivity,
};
export type { PlayerListView };
