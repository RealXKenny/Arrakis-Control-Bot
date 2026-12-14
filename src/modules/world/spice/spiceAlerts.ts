import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type ButtonInteraction, type Client, type MessageCreateOptions } from "discord.js";
import { createLogger } from "../../../client/logger.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import type { SpiceField, SpiceReading, SpiceSize } from "../../../infrastructure/http/dashboard/DashboardSpiceClient.js";
import { readStormChannelId } from "../storms/stormAnnouncement.js";
import { toggleStormAlertRole } from "../storms/stormAlertToggle.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { createSpiceMapImage, describeSizes, sectorCell, sectorZone, summarizeSectors } from "./spiceMap.js";

export const SPICE_ALERT_TOGGLE_ID = "spice:alerts";
const CHECK_MS = 2 * 60_000;
/**
 * A field that drops out of one reading and comes back within this long is the same bloom, not a new one: the
 * Console's live field list can miss a field for a reading.
 */
const FORGET_AFTER_MS = 30 * 60_000;
const MAX_SECTORS_LISTED = 8;
const SIZE_ORDER: readonly SpiceSize[] = ["large", "medium", "small"];
const SIZE_NAMES: Record<SpiceSize, string> = { large: "Large", medium: "Medium", small: "Small" };
const logger = createLogger("SPICE FIELDS");
const SECTOR_NOTE = "Fields are reported by sector, not exact spot: sweep the whole square and keep an eye out for sandworms.";

export interface SpiceAlertConfig { roleId: string; channelId: string; sizes: ReadonlySet<SpiceSize> }

/**
 * Optional pings when a new rich spice field blooms in the Deep Desert: `SPICE_ALERT_ROLE_ID` (role to ping; empty
 * turns them off), `SPICE_ALERT_CHANNEL_ID` (where; empty uses `STORM_CHANNEL_ID`) and `SPICE_ALERT_SIZES` (which
 * size tiers count, default `large`).
 */
export function readSpiceAlertConfig(env: NodeJS.ProcessEnv = process.env): SpiceAlertConfig | null {
  const roleId = env.SPICE_ALERT_ROLE_ID?.trim();
  if (!roleId) return null;
  if (!/^\d{17,20}$/.test(roleId)) throw new Error("SPICE_ALERT_ROLE_ID must be a valid Discord role ID.");
  const ownChannel = env.SPICE_ALERT_CHANNEL_ID?.trim();
  if (ownChannel && !/^\d{17,20}$/.test(ownChannel)) throw new Error("SPICE_ALERT_CHANNEL_ID must be a valid Discord channel ID.");
  const channelId = ownChannel || readStormChannelId(env);
  if (!channelId) throw new Error("SPICE_ALERT_ROLE_ID needs SPICE_ALERT_CHANNEL_ID or STORM_CHANNEL_ID to post in.");
  const rawSizes = env.SPICE_ALERT_SIZES?.trim().toLowerCase();
  const values = rawSizes ? rawSizes.split(",").map((value) => value.trim()) : ["large"];
  if (!values.length || !values.every((value): value is SpiceSize => (SIZE_ORDER as readonly string[]).includes(value))) {
    throw new Error("SPICE_ALERT_SIZES must be large, medium or small, or several of them separated by commas (such as large,medium).");
  }
  return { roleId, channelId, sizes: new Set(values) };
}

/** The alert config, or null with a logged warning when a setting is wrong, so a typo never stops the bot. */
export function safeSpiceAlertConfig(env: NodeJS.ProcessEnv = process.env): SpiceAlertConfig | null {
  try {
    return readSpiceAlertConfig(env);
  } catch (error: unknown) {
    logger.warn(`Spice alerts are off: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** "D5 (2 Large), F3 (1 Large)", richest sector first, then grid order. Fields without a sector are counted apart. */
function describeSectors(fields: readonly SpiceField[]): string {
  const sectors = summarizeSectors(fields);
  const unplaced = fields.filter((field) => !field.sector || !sectorCell(field.sector)).length;
  const parts = sectors.slice(0, MAX_SECTORS_LISTED).map((entry) => `**${entry.sector}** (${describeSizes(entry) || entry.total})`);
  if (sectors.length > MAX_SECTORS_LISTED) parts.push(`and ${sectors.length - MAX_SECTORS_LISTED} more sectors`);
  if (unplaced) parts.push(`${unplaced} outside the sector grid`);
  return parts.join(", ");
}

/** The plain-text summary of one reading's new fields (also the map picture's alt text and the legacy alert text). */
export function buildSpiceAlertContent(roleId: string, fields: readonly SpiceField[]): string {
  return `🟠 <@&${roleId}> **${spiceHeadline(fields)} in the Deep Desert**: ${describeSectors(fields)}.\n-# ${SECTOR_NOTE}`;
}

function spiceKind(fields: readonly SpiceField[]): string {
  const sizes = SIZE_ORDER.filter((size) => fields.some((field) => field.size === size)).map((size) => SIZE_NAMES[size]);
  return sizes.length === 1 ? `${sizes[0]} spice field` : "spice field";
}

function spiceHeadline(fields: readonly SpiceField[]): string {
  return fields.length === 1 ? `New ${spiceKind(fields)}` : `${fields.length} new ${spiceKind(fields)}s`;
}

/** The dashboard's Deep Desert live map, when `DASHBOARD_URL` is a plain HTTPS origin. */
export function liveMapUrl(dashboardUrl: string | undefined): string | null {
  try {
    const url = new URL(dashboardUrl?.trim() ?? "");
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return new URL("/map/deep-desert", url.origin).toString();
  } catch {
    return null;
  }
}

function sectorLines(fields: readonly SpiceField[], observedAt: number): string {
  const sectors = summarizeSectors(fields);
  const unplaced = fields.filter((field) => !field.sector || !sectorCell(field.sector)).length;
  const seen = Math.floor(observedAt / 1000);
  const spotted = `**Spotted:** <t:${seen}:t> (<t:${seen}:R>)`;
  if (fields.length === 1 && sectors.length === 1) {
    const [only] = sectors;
    return [`**Sector:** ${only!.sector} · **Size:** ${fields[0]!.size ? SIZE_NAMES[fields[0]!.size] : "Unknown"} · **Zone:** ${sectorZone(only!.sector)}`, spotted].join("\n");
  }
  const lines = sectors.slice(0, MAX_SECTORS_LISTED).map((entry) => `- **${entry.sector}** · ${describeSizes(entry)} · ${sectorZone(entry.sector)} zone`);
  if (sectors.length > MAX_SECTORS_LISTED) lines.push(`- and ${sectors.length - MAX_SECTORS_LISTED} more sectors`);
  if (unplaced) lines.push(`- ${unplaced} outside the sector grid`);
  return [...lines, spotted].join("\n");
}

/**
 * The spice alert: a Components V2 card with the role ping, the Deep Desert map with every new field's sector lit up
 * and a close-up of the richest one, the sector list, and the alert toggle plus a live map link.
 */
export async function buildSpiceAlert(roleId: string, fields: readonly SpiceField[], observedAt: number, dashboardUrl?: string): Promise<MessageCreateOptions> {
  const filename = "spice-field.png";
  const image = await createSpiceMapImage(fields, filename);
  const sectors = summarizeSectors(fields);
  const heading = fields.length === 1 && sectors.length === 1 ? `${spiceHeadline(fields)} in sector ${sectors[0]!.sector}` : `${spiceHeadline(fields)} in the Deep Desert`;
  const card = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.warning)
    .addTextDisplayComponents((text) => text.setContent(`-# <@&${roleId}> · Deep Desert spice alert\n## ${heading}`));
  if (image) card.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${filename}`).setDescription(buildSpiceAlertContent(roleId, fields).replace(/<@&\d+> /, "").slice(0, 1000))));
  card.addTextDisplayComponents((text) => text.setContent(sectorLines(fields, observedAt)))
    .addSeparatorComponents((separator) => separator)
    .addTextDisplayComponents((text) => text.setContent(`-# ${SECTOR_NOTE}`));
  const buttons = [new ButtonBuilder().setCustomId(SPICE_ALERT_TOGGLE_ID).setLabel("Spice alerts").setEmoji("🔔").setStyle(ButtonStyle.Secondary)];
  const map = liveMapUrl(dashboardUrl);
  if (map) buttons.push(new ButtonBuilder().setLabel("Live map").setEmoji("🗺️").setStyle(ButtonStyle.Link).setURL(map));
  card.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons));
  return withTranslateButton<MessageCreateOptions>({
    components: [card],
    files: image ? [image] : [],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [], roles: [roleId] },
  });
}

/**
 * Remembers which fields have been seen and returns those that are new and of an alerted size. The first reading
 * after a start only fills the memory, so a restart never pings for fields that were already up.
 */
export class SpiceFieldTracker {
  private readonly seen = new Map<string, number>();
  private primed = false;

  public constructor(private readonly sizes: ReadonlySet<SpiceSize>) {}

  public update(reading: SpiceReading, now: number): SpiceField[] {
    const fresh = reading.fields.filter((field) => !this.seen.has(field.id));
    for (const field of reading.fields) this.seen.set(field.id, now);
    for (const [id, lastSeen] of this.seen) if (now - lastSeen > FORGET_AFTER_MS) this.seen.delete(id);
    if (!this.primed) {
      this.primed = true;
      return [];
    }
    return fresh.filter((field) => field.size !== null && this.sizes.has(field.size));
  }
}

export function createSpiceAlerter(client: Client, config: SpiceAlertConfig, read: () => Promise<SpiceReading>, dashboardUrl = process.env.DASHBOARD_URL): (now?: number) => Promise<boolean> {
  const tracker = new SpiceFieldTracker(config.sizes);
  let busy = false;
  return async (now = Date.now()): Promise<boolean> => {
    if (busy || !client.user || !isPrimaryShard()) return false;
    busy = true;
    try {
      const reading = await read();
      const fresh = tracker.update(reading, now);
      if (!fresh.length) return false;
      const channel = await client.channels.fetch(config.channelId);
      if (!channel?.isSendable()) throw new Error(`Spice alert channel ${config.channelId} is not sendable.`);
      await channel.send(await buildSpiceAlert(config.roleId, fresh, reading.observedAt || now, dashboardUrl));
      return true;
    } finally {
      busy = false;
    }
  };
}

/** Checks every two minutes on shard 0; off unless `SPICE_ALERT_ROLE_ID`, `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` are set. */
export function startSpiceAlerts(client: Client): NodeJS.Timeout | undefined {
  const config = safeSpiceAlertConfig();
  if (!config || !isPrimaryShard()) return;
  const dashboard = client.dashboardSpice;
  if (!dashboard) {
    logger.warn("Spice alerts are off: they need DASHBOARD_URL and DASHBOARD_API_TOKEN.");
    return;
  }
  const alert = createSpiceAlerter(client, config, () => dashboard.getSpice());
  let failing = false;
  const tick = (): void => {
    void alert().then(
      () => {
        if (failing) logger.info("Spice fields are readable again.");
        failing = false;
      },
      (error: unknown) => {
        // One warning per outage: an older dashboard without the feed answers 404 on every check.
        if (!failing) logger.warn("Unable to check the spice fields; will keep trying.", error);
        failing = true;
      },
    );
  };
  tick();
  return setInterval(tick, CHECK_MS);
}

/** The "Spice alerts" button: gives or removes the spice alert role for whoever pressed it. */
export async function handleSpiceAlertToggle(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const config = safeSpiceAlertConfig();
  if (!config || !interaction.inCachedGuild()) {
    await interaction.editReply({ content: "Spice alerts aren't set up on this server.", allowedMentions: { parse: [] } });
    return;
  }
  try {
    const result = await toggleStormAlertRole(interaction.member, config.roleId, "spice");
    const sizes = SIZE_ORDER.filter((size) => config.sizes.has(size)).map((size) => SIZE_NAMES[size]).join(" or ");
    await interaction.editReply({
      content: result === "added"
        ? `🔔 Spice alerts are **on**. You'll be pinged when a new ${sizes} spice field blooms in the Deep Desert. Press the button again to turn them off.`
        : "🔕 Spice alerts are **off**. Press the button again any time to turn them back on.",
      allowedMentions: { parse: [] },
    });
  } catch (error: unknown) {
    logger.error("Unable to change the spice alert role. Check that the bot has Manage Roles and its role is above the alert role.", error);
    await interaction.editReply({ content: "I couldn't change your spice alerts right now. Please let the staff know.", allowedMentions: { parse: [] } });
  }
}
