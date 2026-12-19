import { createHash } from "node:crypto";

import { MessageFlags, type Client, type Interaction } from "discord.js";

import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

/**
 * Crash reports for staff (#143, June 2027 roadmap). When a command, button, menu, form, autocomplete or listener
 * fails with an unexpected error, a short report goes to `CRASH_REPORT_CHANNEL_ID`: where it happened, when, and the
 * error with the bot's own stack frames.
 *
 * Member data is left out on purpose: no user, member, channel or server ids, no names, no option values and no
 * message text. Ids inside custom ids and error messages are replaced with `#`, URLs lose their query strings, and
 * only stack frames inside the bot's own code are kept, with paths relative to the bot.
 *
 * Repeat errors are grouped: the same error in the same place (its fingerprint) edits the first report with a count
 * and the time of the last one instead of posting again, for as long as it keeps happening within an hour of the last
 * time. Edits are coalesced to one a minute, and at most `MAX_NEW_PER_WINDOW` new reports are posted every
 * 10 minutes, so an error storm can never flood the channel or hit Discord's rate limits. Reporting never throws:
 * a failed post is logged at debug level and the error itself is already in the bot's log.
 *
 * Grouping is kept in memory per process, so a restart starts new reports. Crashes that stop the process (an
 * unhandled rejection or exception) are in the log only, because the bot shuts down at once.
 */

/** A report is grouped with repeats until this long after the last occurrence. */
export const GROUP_WINDOW_MS = 60 * 60_000;
/** Shortest time between two edits of one report. */
export const EDIT_GAP_MS = 60_000;
/** New reports allowed per `NEW_WINDOW_MS`; later new errors are logged only until the window passes. */
export const MAX_NEW_PER_WINDOW = 5;
const NEW_WINDOW_MS = 10 * 60_000;
/** Fingerprints remembered at once; the oldest is forgotten first. */
const MAX_GROUPS = 200;
const MAX_FRAMES = 5;

export type CrashSource = "command" | "autocomplete" | "context menu" | "button" | "menu" | "form" | "listener";

export interface CrashEvent {
  source: CrashSource;
  /** Where it happened, already free of member data (see `crashPlace`). */
  place: string;
  error: unknown;
  at: number;
}

/** Replaces Discord ids and other long numbers, long hex tokens, mentions and e-mail addresses with placeholders. */
export function scrub(text: string): string {
  return text
    .replace(/<(?:@[!&]?|#)\d+>/g, "<#>")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
    .replace(/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*/g, "$1")
    // Tokens need a hex letter, so plain Discord ids fall to the digit rule below and read the same as short ids.
    .replace(/\b(?=[a-f0-9]*[a-f])[a-f0-9]{16,}\b/gi, "…")
    .replace(/\d{5,}/g, "#");
}

/**
 * Where an interaction failed, without member data: the command path (`/server broadcast`) for commands, the command
 * name for context menus, and the custom id with ids and tokens replaced for components.
 */
export function crashPlace(interaction: Interaction): { source: CrashSource; place: string } {
  if (interaction.isChatInputCommand() || interaction.isAutocomplete()) {
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand(false);
    const path = ["/" + interaction.commandName, group, sub].filter(Boolean).join(" ");
    return { source: interaction.isAutocomplete() ? "autocomplete" : "command", place: path };
  }
  if (interaction.isContextMenuCommand()) return { source: "context menu", place: `Apps > ${interaction.commandName}` };
  if (interaction.isButton()) return { source: "button", place: scrub(interaction.customId) };
  if (interaction.isAnySelectMenu()) return { source: "menu", place: scrub(interaction.customId) };
  if (interaction.isModalSubmit()) return { source: "form", place: scrub(interaction.customId) };
  return { source: "listener", place: "unknown interaction" };
}

/** `Name: message`, scrubbed and clipped. */
export function errorSummary(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : typeof error === "string" ? error : "Non-error value thrown";
  const text = scrub(raw.replace(/\s+/g, " ").trim());
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

/**
 * The bot's own stack frames (`src/…` or `dist/…`, never `node_modules`), with the path before the bot's folder
 * removed, at most five. Absolute paths can name the host's user; library frames add noise without helping.
 */
export function ownFrames(error: unknown): string[] {
  const stack = error instanceof Error && typeof error.stack === "string" ? error.stack : "";
  const frames: string[] = [];
  for (const line of stack.split("\n").slice(1)) {
    const match = /((?:dist\/)?src\/[^\s():]+):(\d+)(?::\d+)?/.exec(line.replaceAll("\\", "/"));
    if (!match || line.includes("node_modules")) continue;
    const fn = /^\s*at (?:async )?([\w$.<>]+) \(/.exec(line)?.[1];
    frames.push(`${fn ? `${fn} ` : ""}${match[1]}:${match[2]}`);
    if (frames.length >= MAX_FRAMES) break;
  }
  return frames;
}

/** Same place, same kind of error, same first own frame: the same problem, whatever ids its message carried. */
export function fingerprint(event: Omit<CrashEvent, "at">): string {
  const frame = ownFrames(event.error)[0]?.replace(/:\d+$/, "") ?? "";
  const name = event.error instanceof Error ? event.error.name : typeof event.error;
  const message = errorSummary(event.error).replace(/\d+/g, "#");
  return createHash("sha256").update([event.source, event.place, name, message, frame].join("\n")).digest("hex").slice(0, 16);
}

export interface CrashGroup {
  key: string;
  source: CrashSource;
  place: string;
  summary: string;
  frames: string[];
  first: number;
  last: number;
  count: number;
}

/** The report text. One fact per line so staff can read it at a glance; the footer says what is left out. */
export function reportText(group: CrashGroup): string {
  const stamp = (ms: number, style: string) => `<t:${Math.floor(ms / 1000)}:${style}>`;
  const lines = [
    `**Where:** ${group.place} (${group.source})`,
    `**When:** ${stamp(group.first, "f")}`,
    `**Error:** ${group.summary}`,
  ];
  if (group.frames.length) lines.push("```", ...group.frames.map((frame) => frame.replaceAll("`", "'")), "```");
  if (group.count > 1) lines.push(`**Seen:** ${group.count} times, last ${stamp(group.last, "R")}`);
  lines.push(`-# Report ${group.key}. Repeats of this error edit this report. Member data is left out.`);
  return lines.join("\n");
}

export interface CrashReportDeps {
  /** Posts a new report and resolves its message id. */
  post(text: string): Promise<string>;
  /** Edits an earlier report. */
  edit(messageId: string, text: string): Promise<void>;
  log: { debug(message: string, error?: unknown): void; warn(message: string): void };
}

interface GroupState extends CrashGroup {
  messageId: string | null;
  posting: Promise<void> | null;
  lastEdit: number;
  editTimer: NodeJS.Timeout | null;
}

/** Groups and posts reports. One per process; `stop` clears pending edit timers. */
export class CrashReporter {
  private readonly groups = new Map<string, GroupState>();
  private newTimes: number[] = [];
  private suppressedWarned = false;

  public constructor(private readonly deps: CrashReportDeps) {}

  /** Records one error. Never throws and never waits on Discord. */
  public report(event: CrashEvent): void {
    try {
      this.record(event);
    } catch (error: unknown) {
      this.deps.log.debug("Unable to prepare a crash report.", error);
    }
  }

  public stop(): void {
    for (const group of this.groups.values()) if (group.editTimer) clearTimeout(group.editTimer);
  }

  private record(event: CrashEvent): void {
    const key = fingerprint(event);
    const existing = this.groups.get(key);
    if (existing && event.at - existing.last <= GROUP_WINDOW_MS) {
      existing.count += 1;
      existing.last = event.at;
      this.groups.delete(key);
      this.groups.set(key, existing);
      this.scheduleEdit(existing, event.at);
      return;
    }
    this.newTimes = this.newTimes.filter((time) => event.at - time < NEW_WINDOW_MS);
    if (this.newTimes.length >= MAX_NEW_PER_WINDOW) {
      if (!this.suppressedWarned) this.deps.log.warn("Many different errors at once: some crash reports are in the log only for the next few minutes.");
      this.suppressedWarned = true;
      return;
    }
    this.suppressedWarned = false;
    this.newTimes.push(event.at);
    if (existing?.editTimer) clearTimeout(existing.editTimer);
    const group: GroupState = {
      key, source: event.source, place: event.place, summary: errorSummary(event.error), frames: ownFrames(event.error),
      first: event.at, last: event.at, count: 1, messageId: null, posting: null, lastEdit: event.at, editTimer: null,
    };
    this.groups.delete(key);
    this.groups.set(key, group);
    while (this.groups.size > MAX_GROUPS) {
      const oldest = this.groups.values().next().value as GroupState;
      if (oldest.editTimer) clearTimeout(oldest.editTimer);
      this.groups.delete(oldest.key);
    }
    group.posting = this.deps.post(reportText(group)).then((messageId) => {
      group.messageId = messageId;
    }, (error: unknown) => this.deps.log.debug(`Unable to post crash report ${key}.`, error)).finally(() => {
      group.posting = null;
    });
  }

  /** At most one edit a minute per report; the edit shows the newest count. */
  private scheduleEdit(group: GroupState, now: number): void {
    if (group.editTimer) return;
    const wait = Math.max(0, group.lastEdit + EDIT_GAP_MS - now);
    group.editTimer = setTimeout(() => {
      group.editTimer = null;
      void (async () => {
        await group.posting;
        if (!group.messageId) return;
        group.lastEdit = Date.now();
        await this.deps.edit(group.messageId, reportText(group)).catch((error: unknown) => this.deps.log.debug(`Unable to update crash report ${group.key}.`, error));
      })();
    }, wait);
    group.editTimer.unref?.();
  }
}

/** The Components V2 card for a report. */
function card(text: string) {
  return {
    components: [createContainer({ title: "## Bot error report", body: text, color: PANEL_COLORS.danger })],
    flags: MessageFlags.IsComponentsV2 as const,
    allowedMentions: { parse: [] },
  };
}

/**
 * The reporter for the channel, or undefined while `CRASH_REPORT_CHANNEL_ID` is empty. The channel is fetched on
 * each post, so a channel created after the start works, and a wrong or unreachable channel only fails that post.
 */
export function createCrashReporter(client: Client, channelId: string | undefined, log: CrashReportDeps["log"]): CrashReporter | undefined {
  if (!channelId) return undefined;
  const channel = async () => {
    const found = await client.channels.fetch(channelId);
    if (!found?.isSendable()) throw new Error("The crash report channel is not one the bot can post in.");
    return found;
  };
  return new CrashReporter({
    post: async (text) => (await (await channel()).send(card(text))).id,
    edit: async (messageId, text) => {
      const found = await channel();
      if (!("messages" in found)) return;
      await (await found.messages.fetch(messageId)).edit(card(text));
    },
    log,
  });
}
