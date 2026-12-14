import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  type Client,
  type Message,
  type MessageCreateOptions,
} from "discord.js";

import { containsText } from "../../../shared/discord/containsText.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { collectControlPanelStats, formatPanelStats, type ControlPanelStats } from "./botControlStats.js";

const PANEL_MARKER = "# Bot control center";
const LEGACY_PANEL_MARKER = "# Arrakis Control Center";
const PANEL_IMAGE_NAME = "arrakis-bot-control.png";
const BOT_CONTROL_PANEL_MENU_ID = "bot-control:panel";

interface BotControlPanelOptions {
  /** Live numbers for the stats block; left out, the block says they are loading. */
  stats?: ControlPanelStats;
  /** Labels of the persistent panels this bot publishes, offered in the "Refresh one panel" menu. */
  panelLabels?: readonly string[];
}

const button = (id: string, label: string, style = ButtonStyle.Secondary): ButtonBuilder =>
  new ButtonBuilder().setCustomId(`bot-control:${id}`).setLabel(label).setStyle(style);

function buildBotControlPanel(client: Client, options: BotControlPanelOptions = {}): ContainerBuilder {
  const enabled = [
    client.discordAdapter ? "Player links" : null,
    client.chatBridge ? "Game chat" : null,
    client.voiceRooms ? "Voice rooms" : null,
    client.music ? "Music" : null,
    client.leveling ? "Leveling" : null,
  ].filter((value): value is string => Boolean(value));
  const hasConsole = Boolean(client.duneApi as Client["duneApi"] | undefined);
  const labels = [...new Set(options.panelLabels ?? [])].slice(0, 25);

  const panel = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder()
      .setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Arrakis Control secure bot operations center")))
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) => text.setContent("Monitor the bot and the game server, refresh persistent Discord panels, reload application pieces, resynchronize runtime services, run backups, or start, stop and restart the server and the bot."))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent([
      `### Active systems\n${enabled.length ? enabled.map((name) => `✅ ${name}`).join(" · ") : "⚠️ Core Discord features only"}`,
      options.stats ? formatPanelStats(options.stats) : "### Live stats\nReading the latest numbers…",
    ].join("\n")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent("### Bot"))
    .addActionRowComponents((row) => row.addComponents(
      button("stats", "Refresh Stats", ButtonStyle.Primary),
      button("status", "System Status"),
      button("diagnostics", "Diagnostics"),
      button("community", "Community Stats"),
    ))
    .addActionRowComponents((row) => row.addComponents(
      button("refresh-panels", "Refresh All Panels", ButtonStyle.Success),
      button("reload", "Reload Modules"),
      button("resync", "Resync Services"),
      button("duplicate-threads", "Duplicate Threads"),
      button("restart", "Restart Bot", ButtonStyle.Danger),
    ));

  if (labels.length) {
    panel.addActionRowComponents((row) => row.addComponents(new StringSelectMenuBuilder()
      .setCustomId(BOT_CONTROL_PANEL_MENU_ID)
      .setPlaceholder("Refresh one panel…")
      .addOptions(labels.map((label) => ({ label: label.slice(0, 100), value: label.slice(0, 100) })))));
  }

  if (hasConsole) {
    panel
      .addTextDisplayComponents((text) => text.setContent("### Game server"))
      .addActionRowComponents((row) => row.addComponents(
        button("server", "Server Status", ButtonStyle.Primary),
        button("services", "Services"),
        button("health", "Health Check"),
        button("backups", "Backups"),
        button("create-backup", "Create Backup", ButtonStyle.Success),
      ))
      .addActionRowComponents((row) => row.addComponents(
        button("server-start", "Start Server", ButtonStyle.Success),
        button("server-restart", "Restart Server", ButtonStyle.Danger),
        button("server-stop", "Stop Server", ButtonStyle.Danger),
      ));
  }

  return panel.addTextDisplayComponents((text) => text.setContent("-# Restricted to the Discord server owner or configured Owner role. Restarts, stopping the server and removing duplicate threads need a second confirmation. Answers are private, and every operation is recorded in the activity log."));
}

function botControlPayload(client: Client, options: BotControlPanelOptions = {}): MessageCreateOptions {
  const banner = createPanelBanner({
    artwork: "bot-control",
    filename: PANEL_IMAGE_NAME,
    title: "Bot Control",
    subtitle: "Secure operations",
    detail: "Monitor • Refresh • Backups • Restart",
  });

  return {
    components: [buildBotControlPanel(client, options)],
    files: [banner],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

/**
 * Publishes the panel, or edits it in place. `statsOnly` edits just the components (the banner stays), which is what
 * the five-minute stats refresh uses so it never uploads the banner again.
 */
async function ensureBotControlPanel(client: Client, channelId?: string | null, options: BotControlPanelOptions & { statsOnly?: boolean } = {}): Promise<void> {
  if (!channelId) return;
  if (!client.user) throw new Error("Cannot create the bot control panel before the Discord client is ready.");

  const channel = await client.channels.fetch(channelId);
  if (!channel?.isSendable() || !("messages" in channel)) {
    throw new Error(`Bot control panel channel ${channelId} is not a sendable message channel.`);
  }

  // Numbers that cannot be read never stop the panel itself from being published.
  const stats = options.stats ?? await collectControlPanelStats(client).catch(() => undefined);
  const panelOptions = { stats, panelLabels: options.panelLabels };
  await publishPersistentPanel(client, channel, "bot-control", {
    matches: isBotControlPanel,
    payload: () => botControlPayload(client, panelOptions),
    ...(options.statsOnly ? { editPayload: { components: [buildBotControlPanel(client, panelOptions)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } } } : {}),
    translateButton: false,
  });
}

function isBotControlPanel(message: Pick<Message, "components">): boolean {
  return containsText(message.components, PANEL_MARKER) || containsText(message.components, LEGACY_PANEL_MARKER);
}

export { BOT_CONTROL_PANEL_MENU_ID, buildBotControlPanel, ensureBotControlPanel, isBotControlPanel };
export type { BotControlPanelOptions };
