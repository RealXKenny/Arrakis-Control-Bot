import { ChatInputCommandInteraction, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, SeparatorSpacingSize, SlashCommandBuilder, version as discordJsVersion } from "discord.js";

import { getBotVersion } from "../../../infrastructure/config/version.js";
import { legalLinks, legalLinksLine } from "../../../modules/community/legal/legalLinks.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { createV2Response } from "../../../shared/discord/componentFactory.js";
import { pickPanelAccent } from "../../../shared/discord/panelStyle.js";

const DEFAULT_SERVER_NAME = "Dune: Awakening Community Server";

const formatUptime = (totalSeconds: number): string => {
  let seconds = Math.floor(totalSeconds);

  const days = Math.floor(seconds / 86_400);
  seconds %= 86_400;

  const hours = Math.floor(seconds / 3_600);
  seconds %= 3_600;

  const minutes = Math.floor(seconds / 60);
  seconds %= 60;

  const parts: string[] = [];

  if (days > 0) {
    parts.push(`${days}d`);
  }

  if (hours > 0) {
    parts.push(`${hours}h`);
  }

  if (minutes > 0) {
    parts.push(`${minutes}m`);
  }

  if (seconds > 0 || parts.length === 0) {
    parts.push(`${seconds}s`);
  }

  return parts.join(" ");
};

const formatMemory = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const createBanner = (serverName: string) =>
  createPanelBanner({
    artwork: "bot-info",
    filename: "dune-server-info.png",
    title: "Arrakis Control",
    subtitle: "Bot information",
    detail: serverName,
  });

const createInfoCard = (interaction: ChatInputCommandInteraction, serverName: string) => {
  const { client } = interaction;

  const memoryUsage = process.memoryUsage();
  const uptimeSeconds = Math.floor(client.uptime / 1000);
  const websocketPing = client.ws.ping >= 0 ? `${client.ws.ping}ms` : "Measuring...";

  const createdTimestamp = Math.floor(client.user.createdTimestamp / 1000);
  const onlineSince = Math.floor((Date.now() - client.uptime) / 1000);

  const card = new ContainerBuilder()
    .setAccentColor(pickPanelAccent())

    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL("attachment://dune-server-info.png").setDescription("Arrakis Control bot information command center")))

    .addTextDisplayComponents((text) => text.setContent(`## ${client.user.username}`))

    .addTextDisplayComponents((text) => text.setContent(`-# ${serverName}`))

    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))

    .addTextDisplayComponents((text) => text.setContent(["### Bot", `**Version:** v${getBotVersion()}`, `**User ID:** \`${client.user.id}\``, `**Created:** <t:${createdTimestamp}:D>`].join("\n")))

    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))

    .addTextDisplayComponents((text) =>
      text.setContent(
        [
          "### 🦂 Statistics",
          `**Servers:** ${client.guilds.cache.size.toLocaleString()}`,
          `**Cached users:** ${client.users.cache.size.toLocaleString()}`,
          `**Cached channels:** ${client.channels.cache.size.toLocaleString()}`,
          `**Registered commands:** ${client.stores.get("commands").size}`,
        ].join("\n"),
      ),
    )

    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))

    .addTextDisplayComponents((text) => text.setContent(["### 🛰️ Connection", `**WebSocket:** ${websocketPing}`, `**Uptime:** ${formatUptime(uptimeSeconds)}`, `**Online since:** <t:${onlineSince}:R>`].join("\n")))

    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))

    .addTextDisplayComponents((text) =>
      text.setContent(
        [
          "### ⚙️ Runtime",
          `**discord.js:** v${discordJsVersion}`,
          `**Node.js:** ${process.version}`,
          `**Platform:** ${process.platform}`,
          `**Architecture:** ${process.arch}`,
          `**Memory:** ${formatMemory(memoryUsage.rss)}`,
          `**Heap:** ${formatMemory(memoryUsage.heapUsed)} / ${formatMemory(memoryUsage.heapTotal)}`,
        ].join("\n"),
      ),
    )

    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small));

  const legal = legalLinks(process.env.DASHBOARD_URL);
  if (legal) card.addTextDisplayComponents((text) => text.setContent(["### 📜 Legal", legalLinksLine(legal)].join("\n"))).addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small));

  return card.addTextDisplayComponents((text) => text.setContent(`-# Arrakis Control • Requested by ${interaction.user.tag}`));
};

const command = {
  data: new SlashCommandBuilder().setName("info").setDescription("View information about this bot."),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const serverName = process.env.SERVER_NAME ?? DEFAULT_SERVER_NAME;

    const banner = createBanner(serverName);
    const infoCard = createInfoCard(interaction, serverName);

    await interaction.reply(createV2Response([infoCard], [banner]));
  },
};

export const groupedAction = command;
