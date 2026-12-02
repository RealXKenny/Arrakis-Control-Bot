import { withTranslateButton } from "../../../shared/discord/translateButton";
import { publishPersistentPanel } from "../../panels/persistentPanel";
import { isPrimaryShard } from "../../../shared/process/shardIdentity";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type Client, type MessageCreateOptions, type SendableChannels } from "discord.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory";
import { createLogger } from "../../../client/logger";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle";

const STORM_DURATION_MS = 24 * 60 * 60 * 1000;
const DEFAULT_ALERT_MINUTES = 60;
const ALERT_HISTORY_LIMIT = 25;
export const STORM_ALERT_TOGGLE_ID = "storm:alerts";

/** `leads` are the warning times in minutes, largest first; `minutes` is the earliest (largest) one. */
interface StormAlertConfig { roleId: string; minutes: number; leads: number[] }
const MAX_ALERT_LEADS = 3;
const logger = createLogger("CORIOLIS STORM");

export function readStormChannelId(env: NodeJS.ProcessEnv = process.env): string | null {
  const channelId = env.STORM_CHANNEL_ID?.trim();
  if (!channelId) return null;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("STORM_CHANNEL_ID must be a valid Discord channel ID.");
  return channelId;
}

/**
 * Optional storm warning pings: `STORM_ALERT_ROLE_ID` (role to ping) and `STORM_ALERT_MINUTES`, the lead time
 * (default 60) or up to three comma-separated lead times such as `60,10` for a first and a last warning.
 */
export function readStormAlertConfig(env: NodeJS.ProcessEnv = process.env): StormAlertConfig | null {
  const roleId = env.STORM_ALERT_ROLE_ID?.trim();
  if (!roleId) return null;
  if (!/^\d{17,20}$/.test(roleId)) throw new Error("STORM_ALERT_ROLE_ID must be a valid Discord role ID.");
  const rawMinutes = env.STORM_ALERT_MINUTES?.trim();
  const values = rawMinutes ? rawMinutes.split(",").map((value) => value.trim()) : [String(DEFAULT_ALERT_MINUTES)];
  const leads = [...new Set(values.map(Number))].sort((a, b) => b - a);
  if (!values.every((value) => /^\d+$/.test(value)) || leads.length > MAX_ALERT_LEADS || leads.some((minutes) => minutes < 5 || minutes > 720)) {
    throw new Error(`STORM_ALERT_MINUTES must be a whole number from 5 to 720, or up to ${MAX_ALERT_LEADS} of them separated by commas (such as 60,10).`);
  }
  return { roleId, minutes: leads[0], leads };
}

/** The alert config, or null with a logged warning when the settings are invalid, so a typo never stops the storm panel. */
export function safeStormAlertConfig(env: NodeJS.ProcessEnv = process.env): StormAlertConfig | null {
  try {
    return readStormAlertConfig(env);
  } catch (error: unknown) {
    logger.warn(`Storm alerts are off: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

export function buildStormAlertContent(roleId: string, start: number, lead: number): string {
  const starts = Math.floor(start / 1000);
  return `🌪️ <@&${roleId}> **The Coriolis storm arrives <t:${starts}:R>** (<t:${starts}:t>). Head for shelter and secure your vehicles.\n-# ${lead}-minute storm warning`;
}

/** Which warning an earlier alert was; alerts from 2.0.6 have no tag and count as the first warning. */
function alertLead(content: string, firstLead: number): number {
  const match = /-# (\d+)-minute storm warning/.exec(content);
  return match ? Number(match[1]) : firstLead;
}

function isStormAlert(content: unknown, roleId: string): content is string {
  return typeof content === "string" && content.startsWith("🌪️ ") && content.includes(`<@&${roleId}>`) && content.includes("The Coriolis storm arrives");
}

/**
 * Posts one role ping per warning time before each storm. The channel history is the record of what was sent,
 * so a restart never pings twice and a bot that starts late only sends the latest warning that is due; the
 * previous alert is removed when the next one is posted, to keep the channel tidy.
 */
export async function sendStormAlertIfDue(client: Client, channel: SendableChannels, config: StormAlertConfig, window: { start: number; end: number }, now: number): Promise<boolean> {
  const due = config.leads.filter((lead) => now >= window.start - lead * 60_000);
  if (!due.length || now >= window.start) return false;
  const lead = due[due.length - 1];
  if (!("messages" in channel)) return false;
  const history = await channel.messages.fetch({ limit: ALERT_HISTORY_LIMIT });
  const marker = `<t:${Math.floor(window.start / 1000)}:R>`;
  const ownAlerts = [...history.values()].filter((message) => message.author.id === client.user?.id && isStormAlert(message.content, config.roleId));
  if (ownAlerts.some((message) => message.content.includes(marker) && alertLead(message.content, config.minutes) <= lead)) return false;
  await channel.send(withTranslateButton<MessageCreateOptions>({ content: buildStormAlertContent(config.roleId, window.start, lead), allowedMentions: { parse: [], roles: [config.roleId] } }));
  for (const stale of ownAlerts) await stale.delete().catch(() => undefined);
  return true;
}

export function parseCoriolisEnd(response: unknown): number {
  if (!response || typeof response !== "object" || Array.isArray(response)) throw new Error("The map markers API returned an invalid response.");
  const value = (response as Record<string, unknown>).coriolisNextCycleAt;
  let end: number;
  if (typeof value === "number") end = value < 10_000_000_000 ? value * 1000 : value;
  else if (typeof value === "string" && value.trim()) end = Date.parse(value);
  else throw new Error("The map markers API did not return coriolisNextCycleAt.");
  if (!Number.isFinite(end)) throw new Error("The map markers API returned an invalid coriolisNextCycleAt value.");
  return end;
}

export function stormWindowFromEnd(end: number): { start: number; end: number } {
  return { start: end - STORM_DURATION_MS, end };
}

export function buildStormPanel(start: number, end: number, now = Date.now(), alertRoleId?: string | null): MessageCreateOptions {
  const starts = Math.floor(start / 1000);
  const ends = Math.floor(end / 1000);
  const active = now >= start && now < end;
  const ended = now >= end;
  const filename = "coriolis-storm.png";
  const banner = createPanelBanner({ artwork: "storm", filename, title: "Coriolis Storm", subtitle: "Deep Desert watch", detail: "Plan ahead. Know the storm." });
  const card = new ContainerBuilder()
    .setAccentColor(active ? PANEL_COLORS.danger : PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${filename}`).setDescription("Coriolis Storm — Dune: Awakening storm announcement")))
    .addTextDisplayComponents((text) => text.setContent(`## Coriolis Storm Schedule\n${ended ? "◌ **Awaiting the next cycle**" : active ? "🔴 **Storm underway**" : "🟡 **Next storm approaching**"}`))
    .addSeparatorComponents((separator) => separator)
    .addTextDisplayComponents((text) => text.setContent(ended ? "The last scheduled storm has ended. The next schedule will appear here automatically." :
      active ? `### Storm clears <t:${ends}:R>\nTake shelter and plan your next expedition.` : `### Arrives <t:${starts}:R>\nFinish your expedition and prepare for the storm.`))
    .addSeparatorComponents((separator) => separator)
    .addTextDisplayComponents((text) => text.setContent(`### ${ended ? "Last storm" : "Your storm window"}\n**Begins**\n<t:${starts}:F>\n\n**Clears**\n<t:${ends}:F>`));
  if (alertRoleId) {
    card.addSeparatorComponents((separator) => separator)
      .addTextDisplayComponents((text) => text.setContent("-# Want a ping before the next storm? Use the button to turn storm alerts on or off."))
      .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(STORM_ALERT_TOGGLE_ID).setLabel("Storm alerts").setEmoji("🔔").setStyle(ButtonStyle.Secondary)));
  }
  return { components: [card], files: [banner], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

export function createStormAnnouncer(client: Client, channelId: string, forceRefresh = false, alerts: StormAlertConfig | null = null): (now?: number) => Promise<void> {
  let busy = false;
  return async (now = Date.now()): Promise<void> => {
    if (busy || !client.user || !isPrimaryShard()) return;
    busy = true;
    try {
      const response = await client.duneApi.call("GET", "/api/map/markers", { query: { static: 0 }, cacheTtlMs: 15_000 });
      const window = stormWindowFromEnd(parseCoriolisEnd(response));
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isSendable()) throw new Error(`Storm announcement channel ${channelId} is not sendable.`);
      const key = `${window.end}:${now < window.start ? "upcoming" : now < window.end ? "active" : "ended"}${alerts ? ":alerts" : ""}`;
      await publishPersistentPanel(client, channel, "coriolis-storm", {
        matches: (message) => /Coriolis Storm Schedule|Coriolis end \d+/.test(JSON.stringify(message.components)),
        payload: () => buildStormPanel(window.start, window.end, now, alerts?.roleId),
        renderKey: key,
        forceRefresh,
        keepOldest: true,
        removeDuplicates: true,
      });
      if (alerts) await sendStormAlertIfDue(client, channel, alerts, window, now);
    } finally {
      busy = false;
    }
  };
}

export function startStormAnnouncements(client: Client): NodeJS.Timeout | undefined {
  const channelId = readStormChannelId();
  if (!channelId || !isPrimaryShard()) return;
  const announce = createStormAnnouncer(client, channelId, false, safeStormAlertConfig());
  const tick = (): void => { void announce().catch((error: unknown) => logger.error("Unable to update the Coriolis storm panel; will retry.", error)); };
  tick();
  return setInterval(tick, 60_000);
}

export async function refreshStormAnnouncement(client: Client): Promise<void> {
  const channelId = readStormChannelId();
  if (!channelId || !isPrimaryShard()) return;
  await createStormAnnouncer(client, channelId, true, safeStormAlertConfig())();
}
