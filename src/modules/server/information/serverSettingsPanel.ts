import { createHash } from "node:crypto";
import { ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client, type MessageCreateOptions } from "discord.js";

import type { ServerSettingsPanelConfig } from "../../../infrastructure/config/communityPanels.js";
import type { LiveServerConfig, LiveServerSetting } from "../../../infrastructure/http/dashboard/DashboardServerConfigClient.js";
import { containsText } from "../../../shared/discord/containsText.js";
import { DISCORD_LIMITS, countDisplayableText } from "../../../shared/discord/discordLimits.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { readRebootSchedule, type RebootSchedule } from "../../world/reboots/rebootSchedule.js";
import { resolvePlayerConfig } from "./playerConfig.js";
import { PVP, PVP_FALLBACK, displayValue, glanceLines, liveSetting } from "./serverInfoGlance.js";

/**
 * The server settings channel's panel: how to connect, the PvP rules, the server's rates and what it says about mods.
 * Everything that can come from the server does: the PvP mode, the rates and the server name are read from the
 * dashboard's live settings feed (the same reading as the server info panel), the client settings summary is the
 * server info panel's "at a glance" lines and the reboot/wipe times are the reboot alerts' `REBOOT_SCHEDULE` and
 * `REBOOT_WIPE_DAY`. Only the connect note, the mods line and a server name override are typed in by the owner.
 * The post is edited only when what it shows changes (the "Updated" time is left out of its render key).
 */

const PANEL_KEY = "server-settings";
const PANEL_MARKER = "# ⚙️ SERVER SETTINGS";
const PANEL_IMAGE_NAME = "crimson-skies-settings.png";
const MAX_RATES = 14;
/** Words in a live setting's id or label that make it a "rate" players care about. */
const RATE_PATTERN = /multiplier|rate|scale|yield|speed|gain|chance|_xp|xp_|experience|respawn|decay|drain/i;
/** Rates the "Other settings" lines already show (from the player settings), so they are not listed twice. */
const SHOWN_ELSEWHERE = new Set(["water_consumption_rate", "water_consumption_in_storm_multiplier", "item_durability_loss_multiplier"]);
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ZONE_NAMES: Record<string, string> = {
  "America/New_York": "Eastern time",
  "America/Chicago": "Central time",
  "America/Denver": "Mountain time",
  "America/Los_Angeles": "Pacific time",
  UTC: "UTC",
  "Europe/London": "UK time",
};
/** Room left for the Translate button and the "Updated" line. */
const TEXT_HEADROOM = 150;

interface ServerSettingsLinks {
  /** The server info channel with the Game.ini/Engine.ini guide and one-click script. */
  serverInfoChannelId?: string;
  rulesChannelId?: string;
}

const clean = (value: string): string => value.replace(/[`*_~|<>@\\]/g, "").trim();
const channel = (id: string | undefined, fallback: string): string => (id ? `<#${id}>` : fallback);

/** `4:00 AM Eastern time`, from the reboot schedule. */
function rebootTime(schedule: RebootSchedule): string {
  const hour12 = schedule.hour % 12 === 0 ? 12 : schedule.hour % 12;
  const suffix = schedule.hour < 12 ? "AM" : "PM";
  return `${hour12}:${String(schedule.minute).padStart(2, "0")} ${suffix} ${ZONE_NAMES[schedule.timeZone] ?? `(${schedule.timeZone})`}`;
}

/** The server browser name: the owner's override, else the server's own display name from the live feed. */
function serverName(config: ServerSettingsPanelConfig, live?: LiveServerConfig | null): string | null {
  const name = config.serverName ?? liveSetting(live, "server_display_name")?.value;
  // Shown in inline code exactly as the server browser lists it, so only backticks and line breaks go.
  const shown = name ? name.replace(/[`\r\n]/g, "").trim().slice(0, 80) : "";
  return shown || null;
}

function connectSection(config: ServerSettingsPanelConfig, live: LiveServerConfig | null | undefined, links: ServerSettingsLinks, schedule: RebootSchedule): string {
  const name = serverName(config, live);
  const lines = [
    "### 🔌 HOW TO CONNECT",
    "",
    name ? `1️⃣ In Dune: Awakening, open the server browser and search for \`${name}\`.` : "1️⃣ In Dune: Awakening, open the server browser and search for our server by name.",
    `2️⃣ Before your first login, add our player settings from ${channel(links.serverInfoChannelId, "the server information channel")} (or run the one-click script there).`,
    "3️⃣ Join, create your character and read the PvP rules below.",
  ];
  if (config.connectNote) lines.push("", config.connectNote);
  lines.push("", `🔁 The server reboots every day at **${rebootTime(schedule)}**. Log out a few minutes before so nothing is lost mid-action.`);
  return lines.join("\n");
}

function pvpSection(live: LiveServerConfig | null | undefined, links: ServerSettingsLinks, schedule: RebootSchedule): string {
  const mode = liveSetting(live, "pvp_mode")?.value.trim().toLowerCase();
  const lines = ["### ⚔️ PVP RULES", "", (mode && PVP[mode]) || PVP_FALLBACK];
  if (!mode || mode === "limited") {
    lines.push(
      "🏜️ **Hagga Basin:** PvE. Player-versus-player combat is off.",
      "☠️ **Deep Desert:** PvP. Other players can attack you there, so travel with your guild and only carry what you can afford to lose.",
    );
  }
  const wipe = schedule.wipeDay === null ? null : DAY_NAMES[schedule.wipeDay];
  lines.push(wipe
    ? `🌪️ **Deep Desert wipes:** with the weekly Coriolis storm, and again at the **${wipe}** reboot. Get your vehicles and loot out first.`
    : "🌪️ **Deep Desert wipes:** with the weekly Coriolis storm. Get your vehicles and loot out first.");
  lines.push("", `Fair play, griefing and conduct rules are in ${channel(links.rulesChannelId, "the rules channel")}. Report problems with a ticket instead of calling people out in public.`);
  return lines.join("\n");
}

/** A rate line: `• Label: **2** (default 1)`. */
function rateLine(setting: LiveServerSetting): string {
  const value = displayValue(setting);
  const fallback = displayValue({ ...setting, value: setting.defaultValue });
  const label = clean(setting.label) || setting.id;
  return setting.changed && fallback !== value ? `• ${label}: **${value}** (default ${fallback})` : `• ${label}: **${value}**`;
}

/** The server's live rate-like settings, changed ones first; empty without a reading. */
function rateLines(live: LiveServerConfig | null | undefined, limit = MAX_RATES): string[] {
  const seen = new Set<string>();
  const rates = [...(live?.gameplay ?? []), ...(live?.server ?? [])].filter((setting) => {
    if (seen.has(setting.id) || SHOWN_ELSEWHERE.has(setting.id) || setting.id.startsWith("coriolis_")) return false;
    seen.add(setting.id);
    return RATE_PATTERN.test(setting.id) || RATE_PATTERN.test(setting.label) || /\brates?\b/i.test(setting.category);
  });
  rates.sort((left, right) => Number(right.changed) - Number(left.changed));
  const lines = rates.slice(0, limit).map(rateLine);
  if (rates.length > limit) lines.push(`-# …and ${rates.length - limit} more on the dashboard's Server config page.`);
  return lines;
}

function ratesSection(live: LiveServerConfig | null | undefined, limit: number): string {
  const lines = ["### 📈 RATES", ""];
  const rates = rateLines(live, limit);
  if (rates.length) lines.push(...rates);
  else lines.push(live ? "This server runs the game's default rates." : "-# The server's live rates show here once the dashboard's server settings feed is connected.");
  lines.push("", "**Other settings**", ...glanceLines(resolvePlayerConfig(live), live).filter((line) => !line.startsWith("⚔️")));
  return lines.join("\n");
}

function modsSection(config: ServerSettingsPanelConfig, links: ServerSettingsLinks): string {
  const body = config.modsNote
    ?? `No mods or third-party tools are needed to play here. The only changes we ask for are the \`Game.ini\` and \`Engine.ini\` player settings in ${channel(links.serverInfoChannelId, "the server information channel")}, which match your game to the server's settings.`;
  return `### 🧩 MODS\n\n${body}`;
}

/** The panel's sections; the rates list is shortened until the message fits Discord's text limit. */
function serverSettingsSections(config: ServerSettingsPanelConfig, live: LiveServerConfig | null | undefined, links: ServerSettingsLinks, schedule: RebootSchedule = readRebootSchedule()): string[] {
  const build = (limit: number): string[] => [
    `${PANEL_MARKER}\nOur game server's settings: rates, PvP rules, mods and how to connect.`,
    connectSection(config, live, links, schedule),
    pvpSection(live, links, schedule),
    ratesSection(live, limit),
    modsSection(config, links),
  ];
  let limit = MAX_RATES;
  let sections = build(limit);
  // Dev note: Trim the rate list one grain at a time; the sandworm only eats what doesn't fit.
  while (limit > 0 && sections.join("").length > DISCORD_LIMITS.componentDisplayableText - TEXT_HEADROOM) sections = build(--limit);
  return sections;
}

function buildServerSettingsPanel(sections: string[], updated: string): MessageCreateOptions {
  const banner = createPanelBanner({ artwork: "server-settings", filename: PANEL_IMAGE_NAME, title: "Crimson Skies", subtitle: "Server settings", detail: "Rates • PvP rules • Mods • How to connect" });
  const [header, ...rest] = sections;
  const containers = [
    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Crimson Skies server settings banner")))
      .addTextDisplayComponents((text) => text.setContent(header!)),
    ...rest.map((section) => new ContainerBuilder().setAccentColor(PANEL_COLORS.accent).addTextDisplayComponents((text) => text.setContent(section))),
  ];
  containers.at(-1)!
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(updated));
  return { components: containers, files: [banner], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** Posts or edits the server settings panel; `live` is the dashboard reading, or null without the feed. */
async function ensureServerSettingsPanel(client: Client, config: ServerSettingsPanelConfig | undefined, live: LiveServerConfig | null | undefined, links: ServerSettingsLinks): Promise<void> {
  if (!config) return;
  if (!client.user) throw new Error("Cannot create the server settings panel before the Discord client is ready.");
  const target = await client.channels.fetch(config.channelId);
  if (!target?.isSendable()) throw new Error(`Server settings channel ${config.channelId} is not a sendable channel.`);

  const sections = serverSettingsSections(config, live, links);
  const updated = live ? `-# Updated from the server's settings <t:${Math.floor(live.fetchedAt / 1000)}:R>.` : "-# Crimson Skies server settings.";
  const renderKey = `v1:${createHash("sha256").update(JSON.stringify([sections, Boolean(live)])).digest("hex").slice(0, 32)}`;
  await publishPersistentPanel(client, target, PANEL_KEY, {
    matches: (message) => containsText(message.components, PANEL_MARKER),
    payload: () => buildServerSettingsPanel(sections, updated),
    renderKey,
  });
}

/** Whole-message text size, for tests and the trimming above. */
function serverSettingsTextLength(payload: MessageCreateOptions): number {
  return countDisplayableText(JSON.parse(JSON.stringify(payload.components)) as unknown);
}

export { PANEL_MARKER as SERVER_SETTINGS_MARKER, buildServerSettingsPanel, ensureServerSettingsPanel, rateLines, rebootTime, serverSettingsSections, serverSettingsTextLength };
export type { ServerSettingsLinks };
