import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder, type ContainerBuilder } from "discord.js";

import { DM_KINDS, type DmKind, type DmSettings } from "../../../infrastructure/http/dashboard/DashboardDmSettingsClient.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { dmFallbackSwitch } from "../dm-fallback/dmFallback.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

/**
 * The `/notify` panel (#85): one switch per kind of bot DM. The same switches are on the dashboard's notification
 * settings; the dashboard owns them and the bot only shows and sends them. Features write English; the interaction
 * localization translates the panel line by line (each line is `<emoji> **<label>** · <description>`).
 */

/** The "Notification settings" button under every DM from the dashboard feed. Opens the panel privately. */
export const NOTIFY_OPEN_ID = "notify:open";
/** Switch buttons: `notify:set:<kind>:<on|off>`, carrying the state the press asks for (not a toggle). */
export const NOTIFY_SET_PREFIX = "notify:set:";

export const DM_KIND_LABELS: Readonly<Record<DmKind, string>> = {
  upkeep: "Base upkeep",
  market: "Market and bounties",
  reminders: "Reminders",
  storm: "Storms",
  events: "Events and guild operations",
  friends: "Friends",
  weekly: "Weekly summaries",
};

export const DM_KIND_DESCRIPTIONS: Readonly<Record<DmKind, string>> = {
  upkeep: "Low water or fuel at your bases.",
  market: "Market price alerts and news about bounties you posted.",
  reminders: "Calendar reminders, such as the last advent door.",
  storm: "Coriolis storm warnings sent to you directly.",
  events: "Event and guild operation reminders, changes and reward payouts.",
  friends: "When friends come online or invite you.",
  weekly: "Your weekly recap.",
};

const TITLE = "## Discord DMs";
const INTRO = "Choose which DMs the bot sends you. These are the same switches as the notification settings on the dashboard.";
const NOTE = "-# Turning a kind on does not start alerts you have not set up, such as base upkeep or market price alerts.";
/** The bot's own switch (#116), shown when a notice channel is set; it lives in the bot, not on the dashboard. */
const FALLBACK_LINE = "Channel notices · A quiet mention in a server channel when a DM can't reach you, at most once an hour.";

/** The select menu that snoozes a kind for a week or wakes it: values `snooze:<kind>` and `wake:<kind>`. */
export const NOTIFY_SNOOZE_ID = "notify:snooze";

export function parseSnoozeValue(value: string): { kind: DmKind; days: 0 | 7 } | null {
  const [action, kind, ...rest] = value.split(":");
  if (rest.length || (action !== "snooze" && action !== "wake") || !(DM_KINDS as readonly string[]).includes(kind ?? "")) return null;
  return { kind: kind as DmKind, days: action === "snooze" ? 7 : 0 };
}

/** One entry per kind that is on (snooze) or snoozed (wake); undefined when every kind is off. */
function snoozeRow(kinds: readonly DmKind[], off: readonly DmKind[], snoozed: Partial<Record<DmKind, string>>): ActionRowBuilder<StringSelectMenuBuilder> | undefined {
  const options = kinds.filter((kind) => snoozed[kind] || !off.includes(kind)).map((kind) => ({
    label: DM_KIND_LABELS[kind],
    value: `${snoozed[kind] ? "wake" : "snooze"}:${kind}`,
    description: snoozed[kind] ? "Wake now" : "Snooze for a week",
    emoji: snoozed[kind] ? "⏰" : "💤",
  }));
  if (!options.length) return undefined;
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId(NOTIFY_SNOOZE_ID).setPlaceholder("Snooze one kind for a week").addOptions(options));
}

/** Parses a switch button's custom ID; null for anything that is not a known kind and state. */
export function parseNotifySetId(customId: string): { kind: DmKind; on: boolean } | null {
  if (!customId.startsWith(NOTIFY_SET_PREFIX)) return null;
  const [kind, state, ...rest] = customId.slice(NOTIFY_SET_PREFIX.length).split(":");
  if (rest.length || (state !== "on" && state !== "off") || !(DM_KINDS as readonly string[]).includes(kind ?? "")) return null;
  return { kind: kind as DmKind, on: state === "on" };
}

/**
 * The new list of muted kinds after one switch press. Starts from the settings just read from the dashboard, so a
 * change made on the dashboard (or another device) in the meantime is kept.
 */
export function applyNotifySwitch(off: readonly DmKind[], kind: DmKind, on: boolean): DmKind[] {
  const next = new Set(off);
  if (on) next.delete(kind);
  else next.add(kind);
  return DM_KINDS.filter((entry) => next.has(entry));
}

/** The answer when the settings cannot be read or changed. */
export function notifyFailureText(status: "unavailable" | "limited" | "missing"): string {
  if (status === "limited") return "Too many changes. Try again in a minute.";
  if (status === "missing") return "DM settings are not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).";
  return "DM settings can't be changed right now. Please try again shortly.";
}

/** The panel body: one line per kind with its state. */
export function notifyPanelBody(kinds: readonly DmKind[], off: readonly DmKind[], snoozed: Partial<Record<DmKind, string>> = {}): string {
  const muted = new Set(off);
  const lines = kinds.map((kind) => `${muted.has(kind) ? "🔕" : snoozed[kind] ? "💤" : "✅"} **${DM_KIND_LABELS[kind]}** · ${DM_KIND_DESCRIPTIONS[kind]}`);
  const until = kinds.filter((kind) => snoozed[kind] && !muted.has(kind)).map((kind) => `-# 💤 ${DM_KIND_LABELS[kind]} · <t:${Math.floor(Date.parse(snoozed[kind]!) / 1000)}:f>`);
  return [INTRO, "", ...lines, ...(until.length ? ["", "-# Snoozed until:", ...until] : []), "", NOTE].join("\n");
}

/** Switch rows: four buttons per row, then a link to the same settings on the dashboard. */
function switchRows(kinds: readonly DmKind[], off: readonly DmKind[], settingsUrl: string): ActionRowBuilder<ButtonBuilder>[] {
  const muted = new Set(off);
  const buttons = kinds.map((kind) => {
    const isOn = !muted.has(kind);
    return new ButtonBuilder()
      .setCustomId(`${NOTIFY_SET_PREFIX}${kind}:${isOn ? "off" : "on"}`)
      .setStyle(isOn ? ButtonStyle.Success : ButtonStyle.Secondary)
      .setEmoji(isOn ? "✅" : "🔕")
      .setLabel(DM_KIND_LABELS[kind]);
  });
  buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Open on the dashboard").setURL(settingsUrl));
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let index = 0; index < buttons.length; index += 4) rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(index, index + 4)));
  return rows;
}

/**
 * The whole private panel as a Components V2 payload. With settings that could not be read it shows the reason and
 * no switches, so a member never presses a switch whose state is unknown.
 */
export function notifyPanel(settings: DmSettings | { status: "missing" }, settingsUrl?: string, fallbackEnabled: boolean | null = null) {
  let container: ContainerBuilder;
  // The channel notice switch does not depend on the dashboard, so it is shown even when the DM settings are not.
  const fallbackLine = fallbackEnabled === null ? "" : `\n\n${fallbackEnabled ? "✅" : "🔕"} **${FALLBACK_LINE.replace(" · ", "** · ")}`;
  const fallbackRows = fallbackEnabled === null ? [] : [new ActionRowBuilder<ButtonBuilder>().addComponents(dmFallbackSwitch(fallbackEnabled))];
  if (settings.status !== "ok" || !settingsUrl) {
    const failure = settings.status === "ok" ? "unavailable" : settings.status;
    container = createContainer({
      title: TITLE,
      body: `${notifyFailureText(failure)}${fallbackLine}`,
      color: PANEL_COLORS.warning,
      children: fallbackRows.length ? [(panel) => panel.addActionRowComponents(...fallbackRows)] : undefined,
    });
  } else {
    // Narrowed by hand: the bot still compiles some files without strictNullChecks-based narrowing on `status`.
    const ok = settings as Extract<DmSettings, { status: "ok" }>;
    const rows = [...switchRows(ok.kinds, ok.off, settingsUrl), ...fallbackRows];
    container = createContainer({
      title: TITLE,
      body: `${notifyPanelBody(ok.kinds, ok.off, ok.snoozed)}${fallbackLine}`,
      color: PANEL_COLORS.info,
      children: [(panel) => {
        panel.addActionRowComponents(...rows);
        const snooze = snoozeRow(ok.kinds, ok.off, ok.snoozed ?? {});
        return snooze ? panel.addActionRowComponents(snooze) : panel;
      }],
    });
  }
  return { components: [container], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { parse: [] as [] } };
}

/** The "Notification settings" button under each DM from the dashboard feed; its label is localized with the DM. */
export function notifySettingsComponents(): ActionRowBuilder<ButtonBuilder>[] {
  return [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(NOTIFY_OPEN_ID).setStyle(ButtonStyle.Secondary).setEmoji("⚙️").setLabel("Notification settings"),
  )];
}
