import { postText, withTranslateButton } from "../../../shared/discord/translateButton.js";
import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type Client, type MessageCreateOptions, type MessageEditOptions, type SendableChannels } from "discord.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { createLogger } from "../../../client/logger.js";
import { sendGameChatWarning } from "../gameChatWarnings.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { stormReminderButton } from "./stormReminderControls.js";
import { resolveStormTimeline, safeStormFallbackSchedule, stormStage, timelineFromWipe, type StormStage, type StormTimeline } from "./stormTimeline.js";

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

/** The ping before a storm. With `wipe` it also says when the Deep Desert is wiped, so members know how long they have. */
export function buildStormAlertContent(roleId: string, start: number, lead: number, wipe?: number): string {
  const starts = Math.floor(start / 1000);
  if (wipe === undefined) return `🌪️ <@&${roleId}> **The Coriolis storm arrives <t:${starts}:R>** (<t:${starts}:t>). Head for shelter and secure your vehicles.\n-# ${lead}-minute storm warning`;
  const wipes = Math.floor(wipe / 1000);
  return `🌪️ <@&${roleId}> **The Coriolis storm arrives <t:${starts}:R>** (<t:${starts}:t>). The Deep Desert is wiped <t:${wipes}:R> (<t:${wipes}:t>): get your vehicles and loot out.\n-# ${lead}-minute storm warning`;
}

export interface StormAlertTimes { start: number; lead: number; wipe?: number }

/**
 * The storm warning card: the role ping, the storm banner, when it arrives and when the Deep Desert is wiped, and
 * what to do. Once the storm has arrived (`passed`) the same card is edited to past tense with fixed times, so an old
 * warning never reads "arrives 7 days ago".
 */
export function buildStormAlert(roleId: string, { start, lead, wipe }: StormAlertTimes, passed = false): MessageCreateOptions {
  const at = (ms: number, style: string): string => `<t:${Math.floor(ms / 1000)}:${style}>`;
  const filename = "coriolis-storm-alert.png";
  const banner = createPanelBanner({ artwork: "storm", filename, title: passed ? "Coriolis Storm" : "Coriolis Storm Warning", subtitle: passed ? "The storm has arrived" : "Leave the Deep Desert", detail: `${lead}-minute warning` });
  const heading = passed ? `## The Coriolis storm arrived ${at(start, "f")}` : `## The Coriolis storm arrives ${at(start, "R")}`;
  const times = [passed ? `**Storm arrived:** ${at(start, "F")}` : `**Storm arrives:** ${at(start, "F")}`];
  if (wipe !== undefined) times.push(passed ? `**Deep Desert wipe:** ${at(wipe, "F")}` : `**Deep Desert wipe:** ${at(wipe, "F")} (${at(wipe, "R")})`);
  const advice = passed
    ? "-# This warning has passed. The next one is posted before the next storm."
    : [
      "- Head for shelter and secure your vehicles.",
      ...(wipe === undefined ? [] : ["- Get your vehicles and loot out of the Deep Desert: anything left there at the wipe is lost."]),
      "- Your character, skills and Hagga Basin bases are safe.",
    ].join("\n");
  const card = new ContainerBuilder()
    .setAccentColor(passed ? PANEL_COLORS.neutral : PANEL_COLORS.danger)
    .addTextDisplayComponents((text) => text.setContent(`-# <@&${roleId}> · ${lead}-minute storm warning\n${heading}`))
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${filename}`).setDescription("Coriolis storm warning banner")))
    .addTextDisplayComponents((text) => text.setContent(times.join("\n")))
    .addSeparatorComponents((separator) => separator)
    .addTextDisplayComponents((text) => text.setContent(advice))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(STORM_ALERT_TOGGLE_ID).setLabel("Storm alerts").setEmoji("🔔").setStyle(ButtonStyle.Secondary)));
  return withTranslateButton<MessageCreateOptions>({ components: [card], files: [banner], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [], roles: [roleId] } });
}

interface AlertMessage { author: { id: string }; content: string; components: readonly unknown[]; edit(payload: MessageEditOptions): Promise<unknown>; delete(): Promise<unknown> }

/** Text of an alert, legacy plain-text ones and Components V2 cards alike. */
function alertText(message: Pick<AlertMessage, "content" | "components">): string {
  return postText(message).join("\n");
}

/** Which warning an earlier alert was; alerts from 2.0.6 have no tag and count as the first warning. */
function alertLead(content: string, firstLead: number): number {
  const match = /-# (?:<@&\d+> · )?(\d+)-minute storm warning/.exec(content);
  return match ? Number(match[1]) : firstLead;
}

function isStormAlert(content: string, roleId: string): boolean {
  return content.includes(`<@&${roleId}>`) && /The Coriolis storm arrive[sd]/.test(content);
}

/** The storm and wipe times an alert names; null when it no longer counts down (already past tense). */
export function readStormAlertTimes(content: string, firstLead: number): StormAlertTimes | null {
  const start = /The Coriolis storm arrives\*{0,2} ?<t:(\d+):R>/.exec(content) ?? /The Coriolis storm arrives <t:(\d+):R>/.exec(content);
  if (!start) return null;
  const wipe = /\*\*Deep Desert wipe:\*\* <t:(\d+):F>/.exec(content) ?? /The Deep Desert is wiped <t:(\d+):R>/.exec(content);
  return { start: Number(start[1]) * 1000, lead: alertLead(content, firstLead), ...(wipe ? { wipe: Number(wipe[1]) * 1000 } : {}) };
}

/**
 * Turns the bot's own storm warnings whose storm has arrived into past tense, so none is left counting "7 days ago".
 * Older plain-text warnings are edited in place too.
 */
export async function settlePastStormAlerts(client: Client, channel: SendableChannels, roleId: string, firstLead: number, now: number): Promise<number> {
  if (!("messages" in channel)) return 0;
  const history = await channel.messages.fetch({ limit: ALERT_HISTORY_LIMIT });
  let settled = 0;
  for (const message of history.values() as Iterable<AlertMessage>) {
    if (message.author.id !== client.user?.id) continue;
    const text = alertText(message);
    if (!isStormAlert(text, roleId)) continue;
    const times = readStormAlertTimes(text, firstLead);
    if (!times || times.start > now) continue;
    const edit: MessageEditOptions = message.content
      ? { content: message.content.replace("The Coriolis storm arrives", "The Coriolis storm arrived").replace(/<t:(\d+):R>\*{0,2} \(<t:\1:t>\)/g, (match: string, time: string) => `<t:${time}:f>${match.includes("**") ? "**" : ""}`), allowedMentions: { parse: [] } }
      : { ...buildStormAlert(roleId, times, true), allowedMentions: { parse: [] }, attachments: [] } as MessageEditOptions;
    await message.edit(edit).then(() => { settled += 1; }, (error: unknown) => logger.warn("Unable to mark an old storm warning as passed.", error));
  }
  return settled;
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
  const ownAlerts = [...history.values()].filter((message) => message.author.id === client.user?.id && isStormAlert(alertText(message), config.roleId));
  if (ownAlerts.some((message) => alertText(message).includes(marker) && alertLead(alertText(message), config.minutes) <= lead)) return false;
  await channel.send(buildStormAlert(config.roleId, { start: window.start, lead, wipe: window.end }));
  for (const stale of ownAlerts) await stale.delete().catch(() => undefined);
  // Game chat follows the Discord post (#92), so it gets the same warnings and never one Discord did not.
  await sendGameChatWarning(client, { source: "storm", start: window.start, wipe: window.end }, now);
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

/** The storm window used for alerts and the countdown: from the start of the build-up to the Deep Desert wipe. */
export function stormWindowFromEnd(end: number): { start: number; end: number } {
  const timeline = timelineFromWipe(end, "console", end);
  return { start: timeline.buildUpAt, end: timeline.wipeAt };
}

/**
 * The storm to show now: this server's Console cycle boundary when it reports one, otherwise the weekly schedule
 * (`STORM_FALLBACK_SCHEDULE`). A Console that can't be reached falls back too, so the panel and pings keep working;
 * the error is only thrown when there is no fallback.
 */
export async function loadStormTimeline(client: Pick<Client, "duneApi">, now = Date.now(), cacheTtlMs = 15_000): Promise<StormTimeline> {
  let consoleWipe: number | null = null;
  let failure: unknown = null;
  try {
    consoleWipe = parseCoriolisEnd(await client.duneApi.call("GET", "/api/map/markers", { query: { static: 0 }, cacheTtlMs }));
  } catch (error: unknown) {
    failure = error;
  }
  const timeline = resolveStormTimeline(consoleWipe, now, safeStormFallbackSchedule(process.env, (message) => logger.warn(message)));
  if (!timeline) throw failure instanceof Error ? failure : new Error("The Console has not published the next Coriolis cycle yet.");
  return timeline;
}

export function stormWindow(timeline: StormTimeline): { start: number; end: number } {
  return { start: timeline.buildUpAt, end: timeline.wipeAt };
}

const STAGE_STATUS: Record<StormStage, string> = {
  calm: "🟡 **Next storm approaching**",
  warning: "⚠️ **Storm warning: leave the Deep Desert**",
  buildUp: "🟠 **Storm building up**",
  peak: "🔴 **Storm peak: Deep Desert wipe incoming**",
  postStorm: "🟢 **Deep Desert reset: new layout**",
};

function stageHeadline(stage: StormStage, timeline: StormTimeline): string {
  const at = (ms: number): number => Math.floor(ms / 1000);
  switch (stage) {
    case "calm": return `### Storm warning <t:${at(timeline.warningAt)}:R>\nFinish your expedition and plan around the storm.`;
    case "warning": return `### Storm builds up <t:${at(timeline.buildUpAt)}:R>\nCommuninet has sent the alert. Get your vehicles and loot out of the Deep Desert.`;
    case "buildUp": return `### Deep Desert wipe <t:${at(timeline.wipeAt)}:R>\nWinds are rising and sandstorms spread across the Deep Desert. Leave at least 1–2 hours before the wipe.`;
    case "peak": return `### Deep Desert wipe <t:${at(timeline.wipeAt)}:R>\nThe storm is sweeping the Deep Desert. Anything left there is lost at the wipe.`;
    case "postStorm": return `### Deep Desert reset <t:${at(timeline.lastWipeAt ?? timeline.wipeAt)}:R>\nNew spice fields, resource nodes and outposts are out. The Deep Desert is fresh for the week.`;
  }
}

function stageLines(stage: StormStage, timeline: StormTimeline): string {
  const at = (ms: number, style: string): string => `<t:${Math.floor(ms / 1000)}:${style}>`;
  const now = (current: boolean): string => (current ? " · **Now**" : "");
  return [
    "### Storm stages",
    `- **Warning** · ${at(timeline.warningAt, "f")}${now(stage === "warning")}`,
    "-# Communinet alert and strong winds, 6 hours before the storm forms. Last chance to evacuate.",
    `- **Build-up** · ${at(timeline.buildUpAt, "f")}${now(stage === "buildUp")}`,
    "-# About 9 hours of rising winds while the storm forms and the map starts to reshape.",
    `- **Peak** · ${at(timeline.peakAt, "f")}${now(stage === "peak")}`,
    "-# The storm sweeps the Deep Desert for about an hour.",
    `- **Wipe and reset** · ${at(timeline.wipeAt, "F")}`,
    "-# The Deep Desert is wiped and re-rolled for the new Landsraad cycle.",
  ].join("\n");
}

export function buildStormPanel(timeline: StormTimeline, now = Date.now(), alertRoleId?: string | null, reminders = false): MessageCreateOptions {
  const stage = stormStage(timeline, now);
  const filename = "coriolis-storm.png";
  const banner = createPanelBanner({ artwork: "storm-watch", filename, title: "Coriolis Storm", subtitle: "Deep Desert watch", detail: "Plan ahead. Know the storm." });
  const card = new ContainerBuilder()
    .setAccentColor(stage === "peak" || stage === "buildUp" ? PANEL_COLORS.danger : stage === "warning" ? PANEL_COLORS.warning : PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${filename}`).setDescription("Coriolis Storm — Dune: Awakening storm announcement")))
    .addTextDisplayComponents((text) => text.setContent(`## Coriolis Storm Schedule\n${STAGE_STATUS[stage]}`))
    .addSeparatorComponents((separator) => separator)
    .addTextDisplayComponents((text) => text.setContent(stageHeadline(stage, timeline)))
    .addSeparatorComponents((separator) => separator)
    .addTextDisplayComponents((text) => text.setContent(stageLines(stage, timeline)))
    .addSeparatorComponents((separator) => separator)
    .addTextDisplayComponents((text) => text.setContent([
      "### What the storm wipes",
      "Deep Desert structures, vehicles, containers and loot. Spice fields, resource nodes and points of interest move.",
      "### What stays safe",
      "Your character, skills, Hagga Basin bases and anything stored outside the Deep Desert.",
      timeline.source === "console" ? "-# Times from this server's Console." : "-# The Console hasn't reported the next cycle, so these times follow the weekly reset schedule.",
    ].join("\n")));
  // The role ping and the personal DM reminders (#58) share one row; each button shows only when it is set up.
  const buttons = [
    ...(alertRoleId ? [new ButtonBuilder().setCustomId(STORM_ALERT_TOGGLE_ID).setLabel("Storm alerts").setEmoji("🔔").setStyle(ButtonStyle.Secondary)] : []),
    ...(reminders ? [stormReminderButton()] : []),
  ];
  if (buttons.length) {
    const hint = alertRoleId && reminders
      ? "-# Want a warning before the next storm? Turn the role ping on or off, or pick your own times for a private DM."
      : alertRoleId
        ? "-# Want a ping before the next storm? Use the button to turn storm alerts on or off."
        : "-# Want a warning before the next storm? Pick your own times for a private DM.";
    card.addSeparatorComponents((separator) => separator)
      .addTextDisplayComponents((text) => text.setContent(hint))
      .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons));
  }
  return { components: [card], files: [banner], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

export function createStormAnnouncer(client: Client, channelId: string, forceRefresh = false, alerts: StormAlertConfig | null = null): (now?: number) => Promise<void> {
  let busy = false;
  // Past warnings are checked once at start, then once each time a storm arrives, so most ticks read no history.
  let settleAfter: number | null = 0;
  return async (now = Date.now()): Promise<void> => {
    if (busy || !client.user || !isPrimaryShard()) return;
    busy = true;
    try {
      const timeline = await loadStormTimeline(client, now);
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isSendable()) throw new Error(`Storm announcement channel ${channelId} is not sendable.`);
      const reminders = Boolean(client.stormReminders);
      const key = `${timeline.wipeAt}:${stormStage(timeline, now)}:${timeline.source}${alerts ? ":alerts" : ""}${reminders ? ":dm" : ""}`;
      await publishPersistentPanel(client, channel, "coriolis-storm", {
        matches: (message) => /Coriolis Storm Schedule|Coriolis end \d+/.test(JSON.stringify(message.components)),
        payload: () => buildStormPanel(timeline, now, alerts?.roleId, reminders),
        renderKey: key,
        forceRefresh,
        keepOldest: true,
        removeDuplicates: true,
      });
      if (alerts) {
        const window = stormWindow(timeline);
        await sendStormAlertIfDue(client, channel, alerts, window, now);
        if (settleAfter !== null && now >= settleAfter) {
          await settlePastStormAlerts(client, channel, alerts.roleId, alerts.minutes, now);
          settleAfter = null;
        }
        if (settleAfter === null && window.start > now) settleAfter = window.start;
      }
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
