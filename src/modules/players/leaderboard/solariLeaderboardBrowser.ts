import { container } from "@sapphire/framework";
import {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorSpacingSize,
  type ButtonInteraction,
  escapeMarkdown,
  type ChatInputCommandInteraction,
} from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { createV2Response } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { formatDungeonPage, getDungeonSnapshot, type DungeonSnapshot } from "./dungeonLeaderboard.js";
import { formatPlaytimePage, getPlaytimeSnapshot } from "./playtimeLeaderboard.js";
import { formatBuilderPage, formatIcePage, getHoldingsSnapshot } from "./holdingsLeaderboard.js";
import { formatPvpPage, getPvpSnapshot } from "./pvpLeaderboard.js";
import { countPages, formatLeaderboardPage, getSolariSnapshot, type SolariSnapshot } from "./solariLeaderboard.js";
import type { LeaderboardKind, LeaderboardSession } from "./solariLeaderboardSessions.js";
import { formatWeeklyFeedSection, type WeeklyKind } from "./weeklyLeaderboard.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const PAGE_SIZE = 10;
const IMAGE_NAME = "solari-leaderboard.png";
const ACCENT_COLOR = PANEL_COLORS.accent;
const ERROR_COLOR = PANEL_COLORS.danger;
const TITLES: Record<LeaderboardKind, string> = {
  solaris: "## 💰 Solari Leaderboard",
  dungeons: "## 🏆 Dungeon Records",
  playtime: "## ⏱️ Playtime Leaderboard",
  pvp: "## ⚔️ PvP Leaderboard",
  ice: "## 🧊 Processed Ice Leaderboard",
  builders: "## 🏗️ Top Base Builders",
};
const DESCRIPTIONS: Record<LeaderboardKind, string> = {
  solaris: "Solari leaderboard",
  dungeons: "Dungeon records",
  playtime: "Playtime leaderboard",
  pvp: "PvP leaderboard",
  ice: "Processed Ice leaderboard",
  builders: "Top base builders",
};
const TITLE = TITLES.solaris;

type LeaderboardInteraction = ChatInputCommandInteraction | ButtonInteraction;

const fold = (value: string): string => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("en-US").trim();

/**
 * Jumps the session to the page holding the character the member searched for (exact name first, then a name that
 * starts with it, then one that contains it) and returns the line saying where they rank. Used once per search.
 */
function locatePlayer(session: LeaderboardSession, names: readonly string[]): string | null {
  const query = session.find;
  if (!query) return null;
  delete session.find;
  const wanted = fold(query);
  const folded = names.map(fold);
  let index = folded.indexOf(wanted);
  if (index < 0) index = folded.findIndex((name) => name.startsWith(wanted));
  if (index < 0) index = folded.findIndex((name) => name.includes(wanted));
  const shown = escapeMarkdown(truncateDiscordText(query.replace(/\p{Cc}/gu, " "), 40, "…"));
  if (index < 0) return `🔎 No ranked character matches **${shown}**.`;
  session.page = Math.floor(index / PAGE_SIZE) + 1;
  return `📍 **${escapeMarkdown(truncateDiscordText(names[index]!, 40, "…"))}** is ranked **#${index + 1}**.`;
}

function createLeaderboardCard(content: string, summary: string, session: LeaderboardSession, weekly: string | null = null, notice: string | null = null): ContainerBuilder {
  const button = (action: string, label: string, disabled: boolean, style = ButtonStyle.Secondary): ButtonBuilder =>
    new ButtonBuilder().setCustomId(`leaderboard-page:${session.id}:${action}:${session.kind}:${session.page}`).setLabel(label).setStyle(style).setDisabled(disabled);

  const card = new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${IMAGE_NAME}`).setDescription(DESCRIPTIONS[session.kind])))
    .addTextDisplayComponents((text) => text.setContent(TITLES[session.kind] ?? TITLE))
    .addTextDisplayComponents((text) => text.setContent(`-# ${truncateDiscordText(summary, 300)}`))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small));
  if (notice) card.addTextDisplayComponents((text) => text.setContent(notice));
  // The weekly race (from the dashboard) sits above the all-time board when the bot is connected to it.
  if (weekly)
    card
      .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(weekly, 900)))
      .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small));
  return card
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(content, weekly ? 1_700 : 2_200)))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents((row) =>
      row.setComponents(
        button("first", "First", session.page <= 1),
        button("previous", "Previous", session.page <= 1),
        button("next", "Next", session.page >= session.totalPages, ButtonStyle.Primary),
        button("last", "Last", session.page >= session.totalPages),
      ),
    )
    .addTextDisplayComponents((text) => text.setContent(`-# Requested by ${truncateDiscordText(session.requestedBy, 60, "…")} · Anyone can page through it`));
}

function createErrorCard(message: string, kind: LeaderboardKind = "solaris"): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(ERROR_COLOR)
    .addTextDisplayComponents((text) => text.setContent(TITLES[kind]))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(message, 1_000)));
}

function summarize(snapshot: SolariSnapshot, session: LeaderboardSession): string {
  const parts = [`Page ${session.page} of ${session.totalPages}`, `${snapshot.entries.length.toLocaleString()} player${snapshot.entries.length === 1 ? "" : "s"} ranked`];

  if (snapshot.failed > 0) parts.push(`${snapshot.failed.toLocaleString()} unavailable`);
  if (snapshot.truncated) parts.push("player list capped");
  parts.push(`updated <t:${Math.floor(snapshot.generatedAt / 1_000)}:R>`);

  return parts.join(" · ");
}

function summarizeDungeons(snapshot: DungeonSnapshot, session: LeaderboardSession): string {
  const runs = snapshot.records.reduce((sum, record) => sum + record.runCount, 0);
  return [
    `Page ${session.page} of ${session.totalPages}`,
    `${snapshot.records.length.toLocaleString()} record${snapshot.records.length === 1 ? "" : "s"}`,
    `${runs.toLocaleString()} runs counted`,
    `updated <t:${Math.floor(snapshot.generatedAt / 1_000)}:R>`,
  ].join(" · ");
}

/** The weekly race section for this board, or null when the dashboard is not connected or not answering. */
async function weeklySection(kind: WeeklyKind): Promise<string | null> {
  const weekly = await container.client.dashboardWeekly?.getWeekly().catch(() => null);
  return formatWeeklyFeedSection(weekly, kind);
}

async function renderDungeonLeaderboard(interaction: LeaderboardInteraction, session: LeaderboardSession, includeBanner: boolean): Promise<void> {
  const [snapshot, weekly] = await Promise.all([getDungeonSnapshot(container.client.duneApi), weeklySection("dungeons")]);
  if (!snapshot.supported) {
    await interaction.editReply({
      content: null,
      embeds: [],
      components: [createErrorCard("This server does not report dungeon completions yet. Records appear once the Console exposes them.", "dungeons")],
      flags: includeBanner ? MessageFlags.IsComponentsV2 : undefined,
      allowedMentions: { parse: [] },
    });
    return;
  }

  session.totalPages = countPages(snapshot.records.length, PAGE_SIZE);
  session.page = Math.min(Math.max(1, session.page), session.totalPages);
  const card = createLeaderboardCard(formatDungeonPage(snapshot.records, session.page, PAGE_SIZE), summarizeDungeons(snapshot, session), session, weekly);

  if (includeBanner) {
    const banner = createPanelBanner({
      artwork: "leaderboard-dungeons",
      filename: IMAGE_NAME,
      title: "Dungeon Records",
      subtitle: `${snapshot.records.length.toLocaleString()} RECORD${snapshot.records.length === 1 ? "" : "S"}`,
      detail: "Fastest run per dungeon and difficulty",
    });
    await interaction.editReply({ ...createV2Response([card], [banner]), allowedMentions: { parse: [] } });
    return;
  }

  await interaction.editReply({ content: null, embeds: [], components: [card], allowedMentions: { parse: [] } });
}

async function renderPlaytimeLeaderboard(interaction: LeaderboardInteraction, session: LeaderboardSession, includeBanner: boolean): Promise<void> {
  const [snapshot, weekly] = await Promise.all([getPlaytimeSnapshot(container.client.duneApi), weeklySection("playtime")]);
  const notice = locatePlayer(session, snapshot.entries.map((entry) => entry.name));
  session.totalPages = countPages(snapshot.entries.length, PAGE_SIZE);
  session.page = Math.min(Math.max(1, session.page), session.totalPages);
  const parts = [`Page ${session.page} of ${session.totalPages}`, `${snapshot.entries.length.toLocaleString()} player${snapshot.entries.length === 1 ? "" : "s"} ranked`];
  if (snapshot.truncated) parts.push("player list capped");
  parts.push(`updated <t:${Math.floor(snapshot.generatedAt / 1_000)}:R>`);
  const card = createLeaderboardCard(formatPlaytimePage(snapshot.entries, session.page, PAGE_SIZE), parts.join(" · "), session, weekly, notice);
  if (includeBanner) {
    const banner = createPanelBanner({
      artwork: "leaderboard-playtime",
      filename: IMAGE_NAME,
      title: "Playtime Leaderboard",
      subtitle: `${snapshot.entries.length.toLocaleString()} PLAYER${snapshot.entries.length === 1 ? "" : "S"} RANKED`,
      detail: "Total time played per character",
    });
    await interaction.editReply({ ...createV2Response([card], [banner]), allowedMentions: { parse: [] } });
    return;
  }
  await interaction.editReply({ content: null, embeds: [], components: [card], allowedMentions: { parse: [] } });
}

async function renderPvpLeaderboard(interaction: LeaderboardInteraction, session: LeaderboardSession, includeBanner: boolean): Promise<void> {
  const [snapshot, weekly] = await Promise.all([getPvpSnapshot(container.client.duneApi), weeklySection("pvp")]);
  if (!snapshot.supported) {
    await interaction.editReply({
      content: null,
      embeds: [],
      components: [createErrorCard("This server does not record PvP combat yet. Rankings appear once the Console records it.", "pvp")],
      flags: includeBanner ? MessageFlags.IsComponentsV2 : undefined,
      allowedMentions: { parse: [] },
    });
    return;
  }
  const notice = locatePlayer(session, snapshot.entries.map((entry) => entry.name));
  session.totalPages = countPages(snapshot.entries.length, PAGE_SIZE);
  session.page = Math.min(Math.max(1, session.page), session.totalPages);
  const parts = [`Page ${session.page} of ${session.totalPages}`, `${snapshot.entries.length.toLocaleString()} player${snapshot.entries.length === 1 ? "" : "s"} ranked`, `updated <t:${Math.floor(snapshot.generatedAt / 1_000)}:R>`];
  const card = createLeaderboardCard(formatPvpPage(snapshot.entries, session.page, PAGE_SIZE), parts.join(" · "), session, weekly, notice);
  if (includeBanner) {
    const banner = createPanelBanner({
      artwork: "leaderboard-pvp",
      filename: IMAGE_NAME,
      title: "PvP Leaderboard",
      subtitle: `${snapshot.entries.length.toLocaleString()} PLAYER${snapshot.entries.length === 1 ? "" : "S"} RANKED`,
      detail: "Player kills, deaths and K/D ratio",
    });
    await interaction.editReply({ ...createV2Response([card], [banner]), allowedMentions: { parse: [] } });
    return;
  }
  await interaction.editReply({ content: null, embeds: [], components: [card], allowedMentions: { parse: [] } });
}

const HOLDINGS = {
  ice: {
    title: "Processed Ice Leaderboard",
    detail: "Processed Ice carried and stored in owned bases",
    unsupported: "This server cannot read Processed Ice yet. It arrives with game update 1.6.0 and a Console that reads it.",
    failed: "The Processed Ice leaderboard could not be retrieved from the Dune server. Please try again shortly.",
  },
  builders: {
    title: "Top Base Builders",
    detail: "Building pieces across the bases each player owns",
    unsupported: "This server cannot list bases yet. The ranking appears once the Console reads them.",
    failed: "The base builder leaderboard could not be retrieved from the Dune server. Please try again shortly.",
  },
} as const;

async function renderHoldingsLeaderboard(interaction: LeaderboardInteraction, session: LeaderboardSession, kind: "ice" | "builders", includeBanner: boolean): Promise<void> {
  const snapshot = await getHoldingsSnapshot(container.client.duneApi);
  const text = HOLDINGS[kind];
  if (kind === "ice" ? !snapshot.iceSupported : !snapshot.basesSupported) {
    await interaction.editReply({
      content: null,
      embeds: [],
      components: [createErrorCard(text.unsupported, kind)],
      flags: includeBanner ? MessageFlags.IsComponentsV2 : undefined,
      allowedMentions: { parse: [] },
    });
    return;
  }
  const entries = kind === "ice" ? snapshot.ice : snapshot.builders;
  const notice = locatePlayer(session, entries.map((entry) => entry.name));
  session.totalPages = countPages(entries.length, PAGE_SIZE);
  session.page = Math.min(Math.max(1, session.page), session.totalPages);
  const parts = [`Page ${session.page} of ${session.totalPages}`, `${entries.length.toLocaleString()} player${entries.length === 1 ? "" : "s"} ranked`];
  if (snapshot.failed > 0) parts.push(`${snapshot.failed.toLocaleString()} unavailable`);
  if (snapshot.truncated) parts.push("player list capped");
  parts.push(`updated <t:${Math.floor(snapshot.generatedAt / 1_000)}:R>`);
  const body = kind === "ice" ? formatIcePage(snapshot.ice, session.page, PAGE_SIZE) : formatBuilderPage(snapshot.builders, session.page, PAGE_SIZE);
  const card = createLeaderboardCard(body, parts.join(" · "), session, null, notice);
  if (includeBanner) {
    const banner = createPanelBanner({
      artwork: `leaderboard-${kind}`,
      filename: IMAGE_NAME,
      title: text.title,
      subtitle: `${entries.length.toLocaleString()} PLAYER${entries.length === 1 ? "" : "S"} RANKED`,
      detail: text.detail,
    });
    await interaction.editReply({ ...createV2Response([card], [banner]), allowedMentions: { parse: [] } });
    return;
  }
  await interaction.editReply({ content: null, embeds: [], components: [card], allowedMentions: { parse: [] } });
}

async function renderSolariLeaderboard(interaction: LeaderboardInteraction, session: LeaderboardSession, includeBanner = false): Promise<void> {
  if (session.kind === "ice" || session.kind === "builders") {
    const kind = session.kind;
    try {
      await renderHoldingsLeaderboard(interaction, session, kind, includeBanner);
    } catch (error: unknown) {
      scopedLogger(container.logger, "PLAYERS").error(`Unable to build the ${kind === "ice" ? "Processed Ice" : "base builder"} leaderboard.`, error);
      await interaction.editReply({
        content: null,
        embeds: [],
        components: [createErrorCard(HOLDINGS[kind].failed, kind)],
        flags: includeBanner ? MessageFlags.IsComponentsV2 : undefined,
        allowedMentions: { parse: [] },
      });
    }
    return;
  }
  if (session.kind === "pvp") {
    try {
      await renderPvpLeaderboard(interaction, session, includeBanner);
    } catch (error: unknown) {
      scopedLogger(container.logger, "PLAYERS").error("Unable to build the PvP leaderboard.", error);
      await interaction.editReply({
        content: null,
        embeds: [],
        components: [createErrorCard("The PvP leaderboard could not be retrieved from the Dune server. Please try again shortly.", "pvp")],
        flags: includeBanner ? MessageFlags.IsComponentsV2 : undefined,
        allowedMentions: { parse: [] },
      });
    }
    return;
  }
  if (session.kind === "playtime") {
    try {
      await renderPlaytimeLeaderboard(interaction, session, includeBanner);
    } catch (error: unknown) {
      scopedLogger(container.logger, "PLAYERS").error("Unable to build the playtime leaderboard.", error);
      await interaction.editReply({
        content: null,
        embeds: [],
        components: [createErrorCard("The playtime leaderboard could not be retrieved from the Dune server. Please try again shortly.", "playtime")],
        flags: includeBanner ? MessageFlags.IsComponentsV2 : undefined,
        allowedMentions: { parse: [] },
      });
    }
    return;
  }

  if (session.kind === "dungeons") {
    try {
      await renderDungeonLeaderboard(interaction, session, includeBanner);
    } catch (error: unknown) {
      scopedLogger(container.logger, "PLAYERS").error("Unable to build the dungeon leaderboard.", error);
      await interaction.editReply({
        content: null,
        embeds: [],
        components: [createErrorCard("Dungeon records could not be retrieved from the Dune server. Please try again shortly.", "dungeons")],
        flags: includeBanner ? MessageFlags.IsComponentsV2 : undefined,
        allowedMentions: { parse: [] },
      });
    }
    return;
  }

  try {
    const [snapshot, weekly] = await Promise.all([getSolariSnapshot(container.client.duneApi), weeklySection("solaris")]);
    const notice = locatePlayer(session, snapshot.entries.map((entry) => entry.name));

    session.totalPages = countPages(snapshot.entries.length, PAGE_SIZE);
    session.page = Math.min(Math.max(1, session.page), session.totalPages);

    const card = createLeaderboardCard(formatLeaderboardPage(snapshot.entries, session.page, PAGE_SIZE), summarize(snapshot, session), session, weekly, notice);

    if (includeBanner) {
      const banner = createPanelBanner({
        artwork: "leaderboard-solaris",
        filename: IMAGE_NAME,
        title: "Solari Leaderboard",
        subtitle: `${snapshot.entries.length.toLocaleString()} PLAYER${snapshot.entries.length === 1 ? "" : "S"} RANKED`,
        detail: "Banked Solari, coins carried and coins in owned bases",
      });

      await interaction.editReply({ ...createV2Response([card], [banner]), allowedMentions: { parse: [] } });
      return;
    }

    await interaction.editReply({ content: null, embeds: [], components: [card], allowedMentions: { parse: [] } });
  } catch (error: unknown) {
    scopedLogger(container.logger, "PLAYERS").error("Unable to build the Solari leaderboard.", error);
    await interaction.editReply({
      content: null,
      embeds: [],
      components: [createErrorCard("The Solari leaderboard could not be retrieved from the Dune server. Please try again shortly.")],
      flags: includeBanner ? MessageFlags.IsComponentsV2 : undefined,
      allowedMentions: { parse: [] },
    });
  }
}

export { HOLDINGS, PAGE_SIZE, TITLES, createLeaderboardCard, locatePlayer, renderSolariLeaderboard };
