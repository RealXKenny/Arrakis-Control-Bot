import { createHash } from "node:crypto";
import { ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client, type Message, type MessageCreateOptions } from "discord.js";

import { createLogger } from "../../../client/logger";
import { truncateDiscordText } from "../../../shared/discord/discordLimits";
import { createPanelBanner } from "../../../shared/discord/imageFactory";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle";
import { isPrimaryShard } from "../../../shared/process/shardIdentity";
import { publishPersistentPanel } from "../../panels/persistentPanel";
import { formatDungeonPage, getDungeonSnapshot } from "./dungeonLeaderboard";
import { formatLeaderboardPage, getSolariSnapshot } from "./solariLeaderboard";
import type { LeaderboardKind } from "./solariLeaderboardSessions";
import { formatWeeklySection } from "./weeklyLeaderboard";

/**
 * Live leaderboard posts: one post per board in `LEADERBOARD_CHANNEL_ID` that the bot edits in place whenever the
 * standings change. It shows the same boards as `/leaderboard` (Solaris all-time plus the weekly race, dungeon records
 * plus the weekly runs race), checked every `LEADERBOARD_REFRESH_MINUTES`. A post is only edited when what it shows
 * changed, so a quiet server costs no Discord edits. Only shard 0 publishes.
 */
const BOARDS: readonly LeaderboardKind[] = ["solaris", "dungeons"];
const DEFAULT_REFRESH_MINUTES = 2;
const TOP = 10;
const LIVE_MARKER = "Live leaderboard";
const TITLES: Record<LeaderboardKind, string> = { solaris: "## 💰 Solari Leaderboard", dungeons: "## 🏆 Dungeon Records" };
const UPDATED = "{updated}";
const logger = createLogger("PLAYERS");

interface LeaderboardPanelConfig {
  channelId: string;
  refreshMinutes: number;
  boards: LeaderboardKind[];
}

/** Reads `LEADERBOARD_CHANNEL_ID`, `LEADERBOARD_REFRESH_MINUTES` (1-60, default 2) and `LEADERBOARD_BOARDS`; null when off. */
export function readLeaderboardPanelConfig(env: NodeJS.ProcessEnv = process.env): LeaderboardPanelConfig | null {
  const channelId = env.LEADERBOARD_CHANNEL_ID?.trim();
  if (!channelId) return null;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("LEADERBOARD_CHANNEL_ID must be a valid Discord channel ID.");
  const rawMinutes = env.LEADERBOARD_REFRESH_MINUTES?.trim();
  const refreshMinutes = rawMinutes ? Number(rawMinutes) : DEFAULT_REFRESH_MINUTES;
  if (!/^\d+$/.test(rawMinutes ?? String(DEFAULT_REFRESH_MINUTES)) || refreshMinutes < 1 || refreshMinutes > 60) {
    throw new Error("LEADERBOARD_REFRESH_MINUTES must be a whole number from 1 to 60.");
  }
  const rawBoards = env.LEADERBOARD_BOARDS?.trim();
  const names = rawBoards ? rawBoards.split(",").map((name) => name.trim().toLowerCase()).filter(Boolean) : [...BOARDS];
  if (!names.length || names.some((name) => !BOARDS.includes(name as LeaderboardKind))) {
    throw new Error("LEADERBOARD_BOARDS must list solaris, dungeons or both, separated by a comma.");
  }
  const boards = BOARDS.filter((board) => names.includes(board));
  return { channelId, refreshMinutes, boards };
}

/** The config, or null with a logged warning when a setting is wrong, so a typo never stops the bot. */
export function safeLeaderboardPanelConfig(env: NodeJS.ProcessEnv = process.env): LeaderboardPanelConfig | null {
  try {
    return readLeaderboardPanelConfig(env);
  } catch (error: unknown) {
    logger.warn(`Live leaderboard posts are off: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** One board's post as text sections; `{updated}` stands for the time the standings last changed. */
interface BoardView {
  kind: LeaderboardKind;
  summary: string;
  weekly: string | null;
  heading: string;
  body: string;
}

const plural = (count: number, one: string, many: string): string => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

export async function loadBoardView(client: Client, kind: LeaderboardKind): Promise<BoardView> {
  const weeklyFeed = client.dashboardWeekly ? await client.dashboardWeekly.getWeekly().catch(() => null) : null;
  if (kind === "dungeons") {
    const snapshot = await getDungeonSnapshot(client.duneApi);
    const weekly = formatWeeklySection(weeklyFeed?.dungeons ?? null, "dungeons");
    if (!snapshot.supported) {
      return { kind, summary: `-# Updated ${UPDATED}`, weekly, heading: "### Fastest runs", body: "This server does not report dungeon completions yet. Records appear once the Console exposes them." };
    }
    return { kind, summary: `-# ${plural(snapshot.records.length, "dungeon record", "dungeon records")} · Updated ${UPDATED}`, weekly, heading: "### Fastest runs", body: formatDungeonPage(snapshot.records, 1, TOP) };
  }
  const snapshot = await getSolariSnapshot(client.duneApi);
  const weekly = formatWeeklySection(weeklyFeed?.solaris ?? null, "solaris");
  return { kind, summary: `-# ${plural(snapshot.entries.length, "player ranked", "players ranked")} · Updated ${UPDATED}`, weekly, heading: "### All-time top 10", body: formatLeaderboardPage(snapshot.entries, 1, TOP) };
}

function footer(kind: LeaderboardKind, refreshMinutes: number): string {
  const every = refreshMinutes === 1 ? "Checked every minute" : `Checked every ${refreshMinutes} minutes`;
  return `-# ${LIVE_MARKER} · ${every} · Use \`/leaderboard ${kind}\` to see every page`;
}

/** Stable key for what the post shows; the post is only edited when it changes. */
export function boardRenderKey(view: BoardView, refreshMinutes: number): string {
  return createHash("sha256").update(JSON.stringify([view, refreshMinutes])).digest("base64url").slice(0, 24);
}

export function buildLeaderboardPanel(view: BoardView, refreshMinutes: number, updatedAt: number): MessageCreateOptions {
  const filename = `live-${view.kind}-leaderboard.png`;
  const solaris = view.kind === "solaris";
  const banner = createPanelBanner({
    artwork: "market",
    filename,
    title: solaris ? "Solari Leaderboard" : "Dungeon Records",
    subtitle: "LIVE LEADERBOARD",
    detail: solaris ? "Banked Solari, coins carried and coins in owned bases" : "Fastest run per dungeon and difficulty",
  });
  const summary = view.summary.replace(UPDATED, `<t:${Math.floor(updatedAt / 1_000)}:R>`);
  const card = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${filename}`).setDescription(solaris ? "Solari leaderboard" : "Dungeon records")))
    .addTextDisplayComponents((text) => text.setContent(TITLES[view.kind]))
    .addTextDisplayComponents((text) => text.setContent(summary))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small));
  if (view.weekly) {
    card.addTextDisplayComponents((text) => text.setContent(truncateDiscordText(view.weekly!, 1_000)))
      .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small));
  }
  card.addTextDisplayComponents((text) => text.setContent(truncateDiscordText(`${view.heading}\n${view.body}`, 2_000)))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(footer(view.kind, refreshMinutes)));
  return { components: [card], files: [banner], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** This bot's live post for one board; `/leaderboard` replies (interaction responses) never count. */
export function isLeaderboardPanel(message: Message, kind: LeaderboardKind): boolean {
  if (message.interactionMetadata || message.interaction) return false;
  const json = JSON.stringify(message.components);
  return json.includes(LIVE_MARKER) && json.includes(TITLES[kind].replace(/^## /, ""));
}

export function createLeaderboardPublisher(client: Client, config: LeaderboardPanelConfig, forceRefresh = false): (now?: number) => Promise<void> {
  let busy = false;
  return async (now = Date.now()): Promise<void> => {
    if (busy || !client.user || !isPrimaryShard()) return;
    busy = true;
    try {
      const channel = await client.channels.fetch(config.channelId);
      if (!channel?.isSendable()) throw new Error(`Leaderboard channel ${config.channelId} is not sendable.`);
      const failures: unknown[] = [];
      for (const kind of config.boards) {
        try {
          // A board that cannot be read keeps its last post rather than being blanked.
          const view = await loadBoardView(client, kind);
          await publishPersistentPanel(client, channel, `live-leaderboard-${kind}`, {
            matches: (message) => isLeaderboardPanel(message, kind),
            payload: () => buildLeaderboardPanel(view, config.refreshMinutes, now),
            renderKey: boardRenderKey(view, config.refreshMinutes),
            forceRefresh,
            keepOldest: true,
            removeDuplicates: true,
          });
        } catch (error: unknown) {
          failures.push(error);
          logger.warn(`Unable to update the live ${kind} leaderboard; will retry.`, error);
        }
      }
      if (failures.length && failures.length === config.boards.length && forceRefresh) throw failures[0];
    } finally {
      busy = false;
    }
  };
}

export function startLeaderboardPanels(client: Client): NodeJS.Timeout | undefined {
  const config = safeLeaderboardPanelConfig();
  if (!config || !isPrimaryShard()) return;
  const publish = createLeaderboardPublisher(client, config);
  const tick = (): void => { void publish().catch((error: unknown) => logger.error("Unable to update the live leaderboard posts; will retry.", error)); };
  tick();
  return setInterval(tick, config.refreshMinutes * 60_000);
}

export async function refreshLeaderboardPanels(client: Client): Promise<void> {
  const config = safeLeaderboardPanelConfig();
  if (!config || !isPrimaryShard()) return;
  await createLeaderboardPublisher(client, config, true)();
}
