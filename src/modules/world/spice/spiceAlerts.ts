import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction, type Client, type MessageCreateOptions } from "discord.js";
import { createLogger } from "../../../client/logger";
import { isPrimaryShard } from "../../../shared/process/shardIdentity";
import { withTranslateButton } from "../../../shared/discord/translateButton";
import type { SpiceField, SpiceReading, SpiceSize } from "../../../infrastructure/http/dashboard/DashboardSpiceClient";
import { readStormChannelId } from "../storms/stormAnnouncement";
import { toggleStormAlertRole } from "../storms/stormAlertToggle";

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
  const sectors = new Map<string, SpiceField[]>();
  let unplaced = 0;
  for (const field of fields) {
    if (!field.sector) {
      unplaced += 1;
      continue;
    }
    sectors.set(field.sector, [...(sectors.get(field.sector) ?? []), field]);
  }
  const rank = (list: SpiceField[]): number => list.reduce((sum, field) => sum + (field.size ? 3 - SIZE_ORDER.indexOf(field.size) : 0), 0);
  const ordered = [...sectors.entries()].sort(([a, left], [b, right]) => rank(right) - rank(left) || a.localeCompare(b));
  const parts = ordered.slice(0, MAX_SECTORS_LISTED).map(([sector, list]) => {
    const sizes = SIZE_ORDER.flatMap((size) => {
      const count = list.filter((field) => field.size === size).length;
      return count ? [`${count} ${SIZE_NAMES[size]}`] : [];
    });
    return `**${sector}** (${sizes.join(", ") || list.length})`;
  });
  if (ordered.length > MAX_SECTORS_LISTED) parts.push(`and ${ordered.length - MAX_SECTORS_LISTED} more sectors`);
  if (unplaced) parts.push(`${unplaced} outside the sector grid`);
  return parts.join(", ");
}

/** The ping for the new fields of one reading, in one message. */
export function buildSpiceAlertContent(roleId: string, fields: readonly SpiceField[]): string {
  const sizes = SIZE_ORDER.filter((size) => fields.some((field) => field.size === size)).map((size) => SIZE_NAMES[size]);
  const kind = sizes.length === 1 ? `${sizes[0]} spice field` : "spice field";
  const headline = fields.length === 1 ? `New ${kind} in the Deep Desert` : `${fields.length} new ${kind}s in the Deep Desert`;
  return `🟠 <@&${roleId}> **${headline}**: ${describeSectors(fields)}.\n-# Spice fields are positioned by sector; check the live map before you fly out.`;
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

function toggleRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(SPICE_ALERT_TOGGLE_ID).setLabel("Spice alerts").setEmoji("🔔").setStyle(ButtonStyle.Secondary));
}

export function createSpiceAlerter(client: Client, config: SpiceAlertConfig, read: () => Promise<SpiceReading>): (now?: number) => Promise<boolean> {
  const tracker = new SpiceFieldTracker(config.sizes);
  let busy = false;
  return async (now = Date.now()): Promise<boolean> => {
    if (busy || !client.user || !isPrimaryShard()) return false;
    busy = true;
    try {
      const fresh = tracker.update(await read(), now);
      if (!fresh.length) return false;
      const channel = await client.channels.fetch(config.channelId);
      if (!channel?.isSendable()) throw new Error(`Spice alert channel ${config.channelId} is not sendable.`);
      await channel.send(withTranslateButton<MessageCreateOptions>({
        content: buildSpiceAlertContent(config.roleId, fresh),
        components: [toggleRow()],
        allowedMentions: { parse: [], roles: [config.roleId] },
      }));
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
