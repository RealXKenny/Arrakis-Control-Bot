import { channelLabel } from "../../../shared/discord/logLabels.js";
import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, PermissionFlagsBits, ShardClientUtil, type Client } from "discord.js";
import type { HoneypotConfig } from "../../../infrastructure/config/honeypot.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { containsText } from "../../../shared/discord/containsText.js";
import { createLogger } from "../../../client/logger.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { counterLabel, warningConsequence, WARNING_FOOTER } from "./honeypotCopy.js";

const PANEL_MARKER = "## Honeypot — Do Not Post";
const PANEL_IMAGE_NAME = "honeypot-warning.png";
const activePublications = new WeakMap<Client, Promise<void>>();
const logger = createLogger("HONEYPOT");

/** `caught` is the number of successful catches shown on the counter button; leave it out when stats are unavailable. */
function buildHoneypotPanel(config: Readonly<HoneypotConfig>, includeBanner = true, caught?: string): ContainerBuilder {
  const panel = new ContainerBuilder().setAccentColor(PANEL_COLORS.danger);
  if (includeBanner) panel.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Honeypot channel warning")));
  return panel
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) => text.setContent(warningConsequence(config)))
    .addTextDisplayComponents((text) => text.setContent(WARNING_FOOTER))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("honeypot:status").setLabel(counterLabel(config.action, caught)).setStyle(ButtonStyle.Secondary)));
}

/** Successful catches (kicks, bans, timeouts, log-only removals), as a decimal string. */
async function caughtCount(client: Client): Promise<string | undefined> {
  try {
    const stats = await client.honeypot!.stats();
    return [stats.softbans, stats.bans, stats.timeouts, stats.logged].reduce((sum, value) => sum + BigInt(value), 0n).toString();
  } catch (error: unknown) {
    logger.warn(`Honeypot counter unavailable; the warning shows a plain Status button. ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

function ensureHoneypotPanel(client: Client): Promise<void> {
  const config = client.honeypot?.config;
  if (!config) return Promise.resolve();
  const ownerShard = ShardClientUtil.shardIdForGuildId(config.guildId, client.shard?.count ?? 1);
  if (client.shard && !client.shard.ids.includes(ownerShard)) return Promise.resolve();
  if (!client.guilds.cache.has(config.guildId)) return Promise.reject(new Error("Honeypot GUILD_ID is not available on its owning shard. Check GUILD_ID and that the bot has joined the server."));
  const active = activePublications.get(client);
  if (active) return active;
  const publication = publishHoneypotPanel(client, config);
  activePublications.set(client, publication);
  return publication.finally(() => {
    if (activePublications.get(client) === publication) activePublications.delete(client);
  });
}

async function publishHoneypotPanel(client: Client, config: Readonly<HoneypotConfig>): Promise<void> {
  if (!client.user) throw new Error("Cannot create the honeypot panel before the Discord client is ready.");
  const channel = await client.channels.fetch(config.channelId);
  if (!channel || !("guildId" in channel) || channel.guildId !== config.guildId || !channel.isSendable()) throw new Error("Honeypot panel channel must be sendable and belong to the configured guild.");
  const permissions = "permissionsFor" in channel ? channel.permissionsFor(client.user) : undefined;
  if (permissions !== undefined) {
    const missing = [["View Channel", PermissionFlagsBits.ViewChannel], ["Send Messages", PermissionFlagsBits.SendMessages], ["Read Message History", PermissionFlagsBits.ReadMessageHistory]] as const;
    const names = missing.filter(([, flag]) => !permissions?.has(flag)).map(([name]) => name);
    if (names.length) throw new Error(`Cannot publish honeypot panel: grant the bot ${names.join(", ")} in channel ${config.channelId}.`);
  }
  const files: ReturnType<typeof createPanelBanner>[] = [];
  if (permissions === undefined || permissions?.has(PermissionFlagsBits.AttachFiles)) {
    try { files.push(createPanelBanner({ artwork: "honeypot", filename: PANEL_IMAGE_NAME, title: "Do Not Post", subtitle: "Honeypot • Spam protection", detail: "Read the warning • Use community channels" })); }
    catch (error: unknown) { logger.error("Unable to create honeypot artwork; publishing the warning without an image.", error); }
  }
  const payload = { components: [buildHoneypotPanel(config, files.length > 0, await caughtCount(client))], files, flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { parse: [] as const } };
  await publishPersistentPanel(client, channel, "honeypot", {
    matches: (message) => containsText(message.components, PANEL_MARKER), payload,
  });
  logger.info(`Honeypot warning panel synchronized in channel ${channelLabel("name" in channel ? channel : undefined, config.channelId)}.`);
}

const COUNTER_REFRESH_MS = 10_000;
const pendingRefreshes = new WeakMap<Client, ReturnType<typeof setTimeout>>();
const lastRefresh = new WeakMap<Client, number>();

/**
 * Updates the counter on the warning after a catch. A raid catches many accounts at once, so updates are
 * coalesced to at most one every ten seconds.
 */
function scheduleHoneypotPanelRefresh(client: Client): void {
  if (pendingRefreshes.has(client)) return;
  const wait = Math.max(0, (lastRefresh.get(client) ?? 0) + COUNTER_REFRESH_MS - Date.now());
  const timer = setTimeout(() => {
    pendingRefreshes.delete(client);
    lastRefresh.set(client, Date.now());
    ensureHoneypotPanel(client).catch((error: unknown) => logger.warn(`Unable to update the honeypot counter: ${error instanceof Error ? error.message : String(error)}`));
  }, wait);
  timer.unref?.();
  pendingRefreshes.set(client, timer);
}

export { buildHoneypotPanel, ensureHoneypotPanel, scheduleHoneypotPanelRefresh };
