import type { Client, Message, MessageCreateOptions } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import type { DashboardWeeklyClient, GuildWarsBoard, WeeklyBoard, WeeklyEconomy } from "../../../infrastructure/http/dashboard/DashboardWeeklyClient.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { formatGuildWinnerLine, formatWinnerLine } from "./weeklyLeaderboard.js";
import { messageText } from "../../../shared/discord/panelMessages.js";

/**
 * Weekly race results post (`WEEKLY_RECAP_CHANNEL_ID`): when the dashboard closes a week of the Solaris, dungeon runs,
 * PvP kills or playtime race, or of the guild wars scoreboard, the bot posts that week's winners (and prizes) once in the
 * channel, so the whole server sees who won.
 * The channel's recent history is the record of what was posted, so a restart never posts the same week twice. A week
 * with no winners is not posted. Last week's bank and bounty totals (dashboard 2.0.43) get one post of their own, rounded
 * and without names, when anything moved. `WEEKLY_RECAP_ROLE_ID` optionally pings a role with each post.
 */
const REFRESH_MS = 15 * 60_000;
const HISTORY_LIMIT = 50;
const KINDS = ["solaris", "dungeons", "pvp", "playtime"] as const;
type RaceKind = (typeof KINDS)[number];
const TITLES: Record<RaceKind, string> = {
  solaris: "## 🏆 Weekly Solaris race results",
  dungeons: "## 🏆 Weekly dungeon runs race results",
  pvp: "## 🏆 Weekly PvP race results",
  playtime: "## 🏆 Weekly playtime race results",
};
const MARKERS: Record<RaceKind, string> = { solaris: "Solaris race", dungeons: "Dungeon runs race", pvp: "PvP race", playtime: "Playtime race" };
const logger = createLogger("PLAYERS");

interface WeeklyRecapConfig { channelId: string; roleId: string | null }

function readWeeklyRecapConfig(env: NodeJS.ProcessEnv = process.env): WeeklyRecapConfig | null {
  const channelId = env.WEEKLY_RECAP_CHANNEL_ID?.trim();
  if (!channelId) return null;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("WEEKLY_RECAP_CHANNEL_ID must be a valid Discord channel ID.");
  const roleId = env.WEEKLY_RECAP_ROLE_ID?.trim() || null;
  if (roleId && !/^\d{17,20}$/.test(roleId)) throw new Error("WEEKLY_RECAP_ROLE_ID must be a valid Discord role ID.");
  return { channelId, roleId };
}

/** The marker that identifies a posted recap: board and week, on the post's last line. */
const recapMarker = (kind: RaceKind, weekId: string): string => `-# ${MARKERS[kind]} · week of ${weekId}`;

const GUILD_WARS_MARKER = "Guild wars";
/** The marker that identifies a posted guild wars result. */
const guildWarsMarker = (weekId: string): string => `-# ${GUILD_WARS_MARKER} · week of ${weekId}`;

const ECONOMY_MARKER = "Bank and bounties";
/** The marker that identifies a posted bank and bounties recap. */
const economyMarker = (weekId: string): string => `-# ${ECONOMY_MARKER} · week of ${weekId}`;

/** Solari rounded for reading, such as "1.5M" or "834K"; under a thousand stays exact. */
function roundSolari(amount: string): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(Number(amount));
}

/**
 * Last week's bank and bounty totals (#154), or null when nothing moved. The dashboard sends them only while its bank
 * is switched on. Amounts are rounded and nobody is named.
 */
function buildEconomyRecap(economy: WeeklyEconomy | null, roleId: string | null = null): { content: string; weekId: string } | null {
  if (!economy) return null;
  const { bank, bounties } = economy;
  const lines: string[] = [];
  if (bank.deposits || bank.withdrawals) {
    lines.push(`🏦 Bank: ${bank.deposits} deposits (about ${roundSolari(bank.depositedSolari)} Solari) and ${bank.withdrawals} withdrawals (about ${roundSolari(bank.withdrawnSolari)} Solari)`);
    if (bank.biggestDeposit !== "0" || bank.biggestWithdrawal !== "0")
      lines.push(`Biggest moves: a ${roundSolari(bank.biggestDeposit)} Solari deposit and a ${roundSolari(bank.biggestWithdrawal)} Solari withdrawal`);
  }
  if (bounties.claimed)
    lines.push(`🎯 Bounties: ${bounties.claimed} claimed, about ${roundSolari(bounties.paidSolari)} Solari paid out (biggest ${roundSolari(bounties.biggest)})`);
  if (!lines.length) return null;
  return {
    content: [...(roleId ? [`<@&${roleId}>`] : []), "## 💰 Weekly bank and bounties", ...lines, economyMarker(economy.weekId)].join("\n"),
    weekId: economy.weekId,
  };
}

/** The guild wars results post for last week, or null when no guild got a kill. */
function buildGuildWarsRecap(board: GuildWarsBoard | null, roleId: string | null = null): { content: string; weekId: string } | null {
  const winners = board?.last?.winners.filter((winner) => winner.rank <= 3) ?? [];
  if (!board?.last || !winners.length) return null;
  const lines = [
    ...(roleId ? [`<@&${roleId}>`] : []),
    "## ⚔️ Weekly guild wars results",
    ...winners.map(formatGuildWinnerLine),
    "",
    "Congratulations to the winning guilds! A new week has started: see the guild standings with `/leaderboard pvp`.",
    guildWarsMarker(board.last.weekId),
  ];
  return { content: lines.join("\n"), weekId: board.last.weekId };
}

/** The recap post for last week's results on one board, or null when that week had no winners. */
function buildWeeklyRecap(board: WeeklyBoard | null, kind: RaceKind, roleId: string | null = null): { content: string; weekId: string } | null {
  const winners = board?.last?.winners.filter((winner) => winner.rank <= 3) ?? [];
  if (!board?.last || !winners.length) return null;
  const lines = [
    ...(roleId ? [`<@&${roleId}>`] : []),
    TITLES[kind],
    ...winners.map((winner) => formatWinnerLine(winner, kind, false)),
    "",
    "Congratulations to the winners! A new week has started: see the standings with `/leaderboard`.",
    ...(kind === "pvp" || kind === "playtime" ? ["Winners: collect your prize into your player bank on the dashboard's leaderboard page."] : []),
    recapMarker(kind, board.last.weekId),
  ];
  return { content: lines.join("\n"), weekId: board.last.weekId };
}

interface RecapChannel {
  send(options: MessageCreateOptions): Promise<unknown>;
  messages: { fetch(options: { limit: number }): Promise<{ values(): IterableIterator<Message> }> };
}

/** Posts each board's newest closed week once. Returns how many posts were sent. */
async function postWeeklyRecaps(botId: string, channel: RecapChannel, weekly: Pick<DashboardWeeklyClient, "getWeekly">, roleId: string | null = null): Promise<number> {
  const snapshot = await weekly.getWeekly();
  const recaps = KINDS.map((kind) => {
    const recap = buildWeeklyRecap(snapshot[kind], kind, roleId);
    return { recap, marker: recap ? recapMarker(kind, recap.weekId) : "" };
  });
  const guildWars = buildGuildWarsRecap(snapshot.guildWars ?? null, roleId);
  recaps.push({ recap: guildWars, marker: guildWars ? guildWarsMarker(guildWars.weekId) : "" });
  const economy = buildEconomyRecap(snapshot.economy ?? null, roleId);
  recaps.push({ recap: economy, marker: economy ? economyMarker(economy.weekId) : "" });
  if (!recaps.some((entry) => entry.recap)) return 0;
  const history = [...(await channel.messages.fetch({ limit: HISTORY_LIMIT })).values()].filter((message) => message.author.id === botId);
  let sent = 0;
  for (const { recap, marker } of recaps) {
    if (!recap || history.some((message) => messageText(message).includes(marker))) continue;
    await channel.send(withTranslateButton<MessageCreateOptions>({ content: recap.content, allowedMentions: { parse: [], roles: roleId ? [roleId] : [] } }));
    sent++;
  }
  return sent;
}

function startWeeklyRecaps(client: Client): NodeJS.Timeout | undefined {
  let config: WeeklyRecapConfig | null;
  try {
    config = readWeeklyRecapConfig();
  } catch (error: unknown) {
    logger.warn(`Weekly race results posts are off: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (!config || !isPrimaryShard()) return;
  const weekly = client.dashboardWeekly;
  if (!weekly) {
    logger.warn("Weekly race results posts are off: they need DASHBOARD_URL and DASHBOARD_API_TOKEN.");
    return;
  }
  const { channelId, roleId } = config;
  let busy = false;
  const tick = (): void => {
    if (busy || !client.user) return;
    busy = true;
    void (async () => {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isSendable() || !("messages" in channel)) throw new Error(`Weekly results channel ${channelId} is not sendable.`);
      const sent = await postWeeklyRecaps(client.user!.id, channel as unknown as RecapChannel, weekly, roleId);
      if (sent) logger.info(`Posted ${sent} weekly race ${sent === 1 ? "result" : "results"}.`);
    })().catch((error: unknown) => logger.warn("Unable to post the weekly race results; will retry.", error)).finally(() => { busy = false; });
  };
  tick();
  const timer = setInterval(tick, REFRESH_MS);
  timer.unref?.();
  return timer;
}

export { buildEconomyRecap, buildGuildWarsRecap, buildWeeklyRecap, economyMarker, guildWarsMarker, roundSolari, postWeeklyRecaps, readWeeklyRecapConfig, recapMarker, startWeeklyRecaps };
