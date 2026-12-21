import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder, type ButtonInteraction, type Client, type MessageCreateOptions, type StringSelectMenuInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import type { StormReminderStorage } from "../../../infrastructure/database/storms/StormReminderRepository.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { loadStormTimeline, safeStormAlertConfig, stormWindow } from "./stormAnnouncement.js";
import { STORM_REMINDER_BUTTON_ID, STORM_REMINDER_MENU_ID, STORM_REMINDER_OFF_ID, stormReminderButton } from "./stormReminderControls.js";

/**
 * Personal storm reminders by DM (#58). A member picks one or two times from the storm panel's **DM reminders**
 * button, and the bot DMs them that long before each Coriolis storm arrives (the start of the build-up, the same
 * moment the role ping counts down to), with when the Deep Desert is wiped. It is the private alternative to the
 * storm alert role: nothing is posted in a channel and nobody else is pinged.
 *
 * DMs go through `sendMemberDm`, so they are written in the member's language. The dashboard's "Storm" DM switch
 * (`/notify`) mutes them without forgetting the chosen times. Choices and sent reminders are kept in PostgreSQL
 * (`StormReminderRepository`), so a restart never sends a reminder twice.
 */

/** The times a member can pick, in minutes before the storm arrives. */
const STORM_REMINDER_CHOICES = [10, 30, 60, 120, 180, 360, 720, 1440] as const;
const MAX_STORM_REMINDERS = 2;
/** Claims for storms older than this are pruned; a storm cycle is a week. */
const CLAIM_RETENTION_MS = 14 * 24 * 60 * 60_000;

/** "10 minutes", "1 hour", "24 hours": each is its own phrase row, so it translates on its own and inside templates. */
function formatLead(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

/**
 * The member's picks from the menu: known choices only, at most two, largest first. Anything else (an old or forged
 * menu) is refused with null rather than partly saved.
 */
function parseReminderLeads(values: readonly string[]): number[] | null {
  if (values.length > MAX_STORM_REMINDERS) return null;
  const leads = [...new Set(values.map(Number))];
  if (leads.length !== values.length || !leads.every((lead) => (STORM_REMINDER_CHOICES as readonly number[]).includes(lead))) return null;
  return leads.sort((a, b) => b - a);
}

/** The leads whose time has come for a storm arriving at `start`: due, and the storm not arrived yet. */
function dueReminderLeads(leads: readonly number[], start: number, now: number): number[] {
  if (now >= start) return [];
  return leads.filter((lead) => now >= start - lead * 60_000).sort((a, b) => b - a);
}

/** The reminder DM. Times are Discord timestamps, so every member sees them in their own time zone. */
function buildStormReminderDm({ start, wipe, lead }: { start: number; wipe: number; lead: number }): MessageCreateOptions {
  const at = (ms: number, style: string): string => `<t:${Math.floor(ms / 1000)}:${style}>`;
  return {
    content: [
      "## Coriolis storm reminder",
      `The Coriolis storm arrives ${at(start, "R")} (${at(start, "t")}).`,
      `The Deep Desert is wiped ${at(wipe, "R")} (${at(wipe, "t")}).`,
      "- Get your vehicles and loot out of the Deep Desert: anything left there at the wipe is lost.",
      "- Your character, skills and Hagga Basin bases are safe.",
      `-# You asked for this reminder ${formatLead(lead)} before the storm. Change or turn off your reminders with **DM reminders** under \`/storm\`.`,
    ].join("\n"),
    allowedMentions: { parse: [] },
  };
}

/** The picker as an edit of a private reply (the caller has already deferred it as ephemeral). */
interface StormReminderPicker {
  content: string;
  components: [ActionRowBuilder<StringSelectMenuBuilder>, ActionRowBuilder<ButtonBuilder>];
  allowedMentions: { parse: [] };
}

/** The private picker: what is set now, a menu with the choices (current ones selected) and a button to turn them off. */
function stormReminderPicker(current: readonly number[], holdsAlertRole: boolean): StormReminderPicker {
  const lines = [
    "## Storm reminders by DM",
    "Pick one or two times and I'll DM you that long before each Coriolis storm, with when the Deep Desert is wiped. The DM is in your Discord language.",
    ...(current.length ? ["**Your reminders:**", ...current.map((lead) => `- ${formatLead(lead)} before the storm`)] : ["You have no storm reminders."]),
    ...(holdsAlertRole ? ["-# You also get the storm alert role ping. Press **Storm alerts** on the storm panel if you only want the DM."] : []),
  ];
  const menu = new StringSelectMenuBuilder()
    .setCustomId(STORM_REMINDER_MENU_ID)
    .setPlaceholder("Choose up to two times")
    .setMinValues(1)
    .setMaxValues(MAX_STORM_REMINDERS)
    .addOptions(STORM_REMINDER_CHOICES.map((lead) => ({ label: `${formatLead(lead)} before the storm`, value: String(lead), default: current.includes(lead) })));
  const off = new ButtonBuilder().setCustomId(STORM_REMINDER_OFF_ID).setLabel("Turn off DM reminders").setStyle(ButtonStyle.Secondary).setDisabled(!current.length);
  return {
    content: lines.join("\n"),
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu), new ActionRowBuilder<ButtonBuilder>().addComponents(off)],
    allowedMentions: { parse: [] },
  };
}

const NOT_AVAILABLE = "DM reminders need the bot's database, which isn't set up on this server.";
const SERVER_ONLY = "Use this button in the server.";
const FAILED = "I couldn't save your storm reminders right now. Please try again in a moment.";

/** True when the member turned the dashboard's "Storm" DM switch off. Unreadable settings send the DM. */
async function stormDmOff(client: Pick<Client, "dashboardDmSettings">, userId: string): Promise<boolean> {
  const settings = await client.dashboardDmSettings?.status(userId).catch(() => null);
  return settings?.status === "ok" && settings.off.includes("storm");
}

function holdsAlertRole(interaction: ButtonInteraction | StringSelectMenuInteraction): boolean {
  const roleId = safeStormAlertConfig()?.roleId;
  return Boolean(roleId && interaction.inCachedGuild() && interaction.member.roles.cache.has(roleId));
}

/** `storm:reminders`: shows the picker with the member's current times. */
async function openStormReminders(interaction: ButtonInteraction): Promise<void> {
  const storage = interaction.client.stormReminders;
  if (!interaction.inGuild()) {
    await interaction.reply({ content: SERVER_ONLY, flags: MessageFlags.Ephemeral });
    return;
  }
  if (!storage) {
    await interaction.reply({ content: NOT_AVAILABLE, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const current = await storage.get(interaction.guildId, interaction.user.id);
    await interaction.editReply(stormReminderPicker(current, holdsAlertRole(interaction)));
  } catch (error: unknown) {
    scopedLogger(interaction.client.logger, "CORIOLIS STORM").error("Unable to read storm reminders.", error);
    await interaction.editReply({ content: FAILED, components: [] });
  }
}

/** `storm:reminders:pick` and `storm:reminders:off`: saves the choice and updates the picker in place. */
async function saveStormReminders(interaction: ButtonInteraction | StringSelectMenuInteraction): Promise<void> {
  const storage = interaction.client.stormReminders;
  if (!interaction.inGuild()) {
    await interaction.reply({ content: SERVER_ONLY, flags: MessageFlags.Ephemeral });
    return;
  }
  if (!storage) {
    await interaction.reply({ content: NOT_AVAILABLE, flags: MessageFlags.Ephemeral });
    return;
  }
  const leads = interaction.isStringSelectMenu() ? parseReminderLeads(interaction.values) : [];
  if (!leads) {
    await interaction.reply({ content: "Pick one or two of the listed times.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();
  try {
    await storage.set(interaction.guildId, interaction.user.id, leads);
  } catch (error: unknown) {
    scopedLogger(interaction.client.logger, "CORIOLIS STORM").error("Unable to save storm reminders.", error);
    await interaction.followUp({ content: FAILED, flags: MessageFlags.Ephemeral });
    return;
  }
  const muted = leads.length ? await stormDmOff(interaction.client, interaction.user.id) : false;
  const { content, ...picker } = stormReminderPicker(leads, holdsAlertRole(interaction));
  const status = !leads.length
    ? "DM reminders are off. You won't get storm DMs any more."
    : muted
      ? "Saved, but your Storm DMs are switched off in `/notify`, so nothing arrives until you turn them back on there."
      : "Saved. Keep DMs from server members open, or the reminders can't reach you.";
  await interaction.editReply({ ...picker, content: `${content}\n-# ${status}` });
}

interface StormReminderTickDeps {
  storage: StormReminderStorage;
  guildId: string;
  /** The next storm's arrival and wipe (ms), or null when no schedule is known. */
  loadWindow(now: number): Promise<{ start: number; end: number } | null>;
  sendDm(userId: string, payload: MessageCreateOptions): Promise<void>;
  dmOff(userId: string): Promise<boolean>;
  log: { debug(message: string, error?: unknown): void; warn(message: string, error?: unknown): void };
}

/**
 * One check, run every minute on shard 0. For each member whose reminder time has come, the due times are claimed
 * first and one DM is sent for the closest one: a bot that was down through an earlier reminder sends only the
 * latest, the way the role ping does. Members who muted storm DMs on the dashboard are claimed and skipped.
 */
function createStormReminderTick(deps: StormReminderTickDeps): (now?: number) => Promise<void> {
  let busy = false;
  let prunedAt = 0;
  return async (now = Date.now()) => {
    if (busy) return;
    busy = true;
    try {
      const window = await deps.loadWindow(now);
      if (!window || window.start <= now) return;
      if (now - prunedAt >= 60 * 60_000) {
        prunedAt = now;
        await deps.storage.pruneClaims(now - CLAIM_RETENTION_MS).catch((error: unknown) => deps.log.warn("Unable to prune old storm reminder records.", error));
      }
      for (const reminder of await deps.storage.list(deps.guildId)) {
        const due = dueReminderLeads(reminder.leads, window.start, now);
        if (!due.length) continue;
        const claimed = await deps.storage.claim(deps.guildId, reminder.userId, window.start, due);
        if (!claimed.length) continue;
        if (await deps.dmOff(reminder.userId)) continue;
        const lead = Math.min(...claimed);
        await deps.sendDm(reminder.userId, buildStormReminderDm({ start: window.start, wipe: window.end, lead }))
          .catch((error: unknown) => deps.log.debug(`Could not DM a storm reminder to ${reminder.userId}; their DMs may be closed.`, error));
      }
    } finally {
      busy = false;
    }
  };
}

/** Starts the reminder check on shard 0 when storage exists. Returns its timer for shutdown. */
function startStormReminders(client: Client): NodeJS.Timeout | undefined {
  const storage = client.stormReminders;
  const guildId = client.allowedGuildIds?.[0];
  if (!storage || !guildId || !isPrimaryShard()) return undefined;
  const log = scopedLogger(client.logger, "CORIOLIS STORM");
  const tick = createStormReminderTick({
    storage,
    guildId,
    loadWindow: async (now) => stormWindow(await loadStormTimeline(client, now)),
    sendDm: async (userId, payload) => {
      const user = await client.users.fetch(userId);
      await sendMemberDm(client, user, payload);
    },
    dmOff: (userId) => stormDmOff(client, userId),
    log,
  });
  const run = (): void => { void tick().catch((error: unknown) => log.warn("Unable to send storm reminders; will retry next minute.", error)); };
  run();
  return setInterval(run, 60_000);
}

export {
  MAX_STORM_REMINDERS,
  STORM_REMINDER_BUTTON_ID,
  STORM_REMINDER_CHOICES,
  STORM_REMINDER_MENU_ID,
  STORM_REMINDER_OFF_ID,
  buildStormReminderDm,
  createStormReminderTick,
  dueReminderLeads,
  formatLead,
  openStormReminders,
  parseReminderLeads,
  saveStormReminders,
  startStormReminders,
  stormReminderButton,
  stormReminderPicker,
};
