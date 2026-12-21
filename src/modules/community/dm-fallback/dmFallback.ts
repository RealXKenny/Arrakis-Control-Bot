import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, RESTJSONErrorCodes, type MessageCreateOptions } from "discord.js";

import type { DmFallbackStorage } from "../../../infrastructure/database/members/DmFallbackRepository.js";
import { translate } from "../../../shared/i18n/botPhrases.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";

/**
 * Channel notices when a DM cannot be delivered (#116, April 2027 roadmap).
 *
 * Reminders, base upkeep alerts and closed-ticket transcripts are sent as DMs. When a member's DMs are closed, Discord
 * refuses the DM with error 50007 and the member never learns something was waiting. This posts a quiet mention
 * (`@silent`: the mention is shown but no push notification is sent) in the channel staff choose with
 * `DM_FALLBACK_CHANNEL_ID`, telling the member a DM could not reach them and how to open their DMs.
 *
 * - The notice only names the kind of DM ("a reminder"), never its content: reminders can be private and the channel
 *   is public to the server.
 * - At most one notice per member per hour (`NOTICE_WINDOW_MS`), claimed atomically in PostgreSQL so shards and
 *   restarts cannot double-post. The claim is kept even when the post fails, so a broken channel is not retried for
 *   every DM.
 * - Members turn notices off with the button under a notice, or on and off from `/notify`.
 * - Only a refused DM (50007) triggers a notice; other errors (Discord outage, unknown user) do not, because the
 *   member's DMs may be open.
 */

/** One notice per member per hour. */
const NOTICE_WINDOW_MS = 60 * 60_000;

/** `dm-fallback:off:<userId>` under a channel notice: only that member may press it. */
const DM_FALLBACK_OFF_PREFIX = "dm-fallback:off:";
/** `dm-fallback:set:<on|off>` on private answers and the `/notify` panel: always the presser's own setting. */
const DM_FALLBACK_SET_PREFIX = "dm-fallback:set:";

type DmFallbackTopic = "reminder" | "upkeep" | "ticket" | "notice";

/** The sentence for each kind of DM. Full sentences so each language can translate them naturally. */
const NOTICE_TEXT: Readonly<Record<DmFallbackTopic, string>> = {
  reminder: "I couldn't DM you a reminder because your direct messages are closed.",
  upkeep: "I couldn't DM you a base upkeep alert because your direct messages are closed.",
  ticket: "I couldn't DM you your closed ticket's transcript because your direct messages are closed.",
  notice: "I couldn't DM you a notification because your direct messages are closed.",
};
const HOW_TO_OPEN = "To get DMs, open this server's Privacy Settings and allow direct messages from server members.";
const STOP_LABEL = "Stop these notices";

/** Private answers to the on/off buttons. */
const ANSWERS = {
  off: "Channel notices are off. You won't be mentioned here when a DM can't reach you. Turn them back on with /notify.",
  on: "Channel notices are on. If a DM can't reach you, you'll get one quiet mention at most once an hour.",
  notYours: "Only the member this notice is for can change it.",
  unavailable: "Channel notices can't be changed right now. Please try again shortly.",
} as const;

/**
 * `DM_FALLBACK_CHANNEL_ID`: the channel for notices, or undefined when empty (notices off). Throws on a value that is
 * not a channel id, so a typo is caught at start instead of silently turning notices off.
 */
function loadDmFallbackChannel(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.DM_FALLBACK_CHANNEL_ID?.trim();
  if (!value) return undefined;
  if (!/^\d{17,20}$/.test(value)) throw new Error("DM_FALLBACK_CHANNEL_ID must be a channel ID.");
  return value;
}

/** True for Discord's "Cannot send messages to this user" (DMs closed or the bot blocked). */
function isDmClosedError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { code?: unknown; rawError?: { code?: unknown } };
  return candidate.code === RESTJSONErrorCodes.CannotSendMessagesToThisUser
    || candidate.rawError?.code === RESTJSONErrorCodes.CannotSendMessagesToThisUser;
}

/** The channel notice, in the member's language. Mentions only that member, without a push notification. */
function dmFallbackNotice(userId: string, topic: DmFallbackTopic, language: BotLanguage): MessageCreateOptions {
  return {
    content: `<@${userId}> ${translate(language, NOTICE_TEXT[topic])}\n-# ${translate(language, HOW_TO_OPEN)}`,
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`${DM_FALLBACK_OFF_PREFIX}${userId}`).setStyle(ButtonStyle.Secondary).setEmoji("🔕").setLabel(translate(language, STOP_LABEL)),
    )],
    allowedMentions: { parse: [], users: [userId] },
    flags: MessageFlags.SuppressNotifications,
  };
}

/** Reads a notice button: the member it belongs to, or null. */
function parseDmFallbackOffId(customId: string): string | null {
  if (!customId.startsWith(DM_FALLBACK_OFF_PREFIX)) return null;
  const userId = customId.slice(DM_FALLBACK_OFF_PREFIX.length);
  return /^\d{17,20}$/.test(userId) ? userId : null;
}

/** Reads an on/off switch: the state the press asks for, or null. */
function parseDmFallbackSetId(customId: string): boolean | null {
  if (customId === `${DM_FALLBACK_SET_PREFIX}on`) return true;
  if (customId === `${DM_FALLBACK_SET_PREFIX}off`) return false;
  return null;
}

/** The switch that flips the member's current state; shown on `/notify` and under each private answer. */
function dmFallbackSwitch(enabled: boolean): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(`${DM_FALLBACK_SET_PREFIX}${enabled ? "off" : "on"}`)
    .setStyle(enabled ? ButtonStyle.Success : ButtonStyle.Secondary)
    .setEmoji(enabled ? "✅" : "🔕")
    .setLabel("Channel notices");
}

interface DmFallbackDeps {
  /**
   * Posts the notice in the channel. Resolves "sent", or "unavailable" when the channel is missing, not in a server
   * the bot serves, or the member is not in that server (a mention they cannot see helps nobody).
   */
  post(channelId: string, userId: string, payload: MessageCreateOptions): Promise<"sent" | "unavailable">;
  /** The member's language for the notice: their dashboard or Discord language, else the server's. */
  language(userId: string): Promise<BotLanguage>;
}

interface DmFallbackLog { info(message: string): void; warn(message: string, error?: unknown): void }

class DmFallbackService {
  public constructor(
    private readonly storage: DmFallbackStorage,
    private readonly deps: DmFallbackDeps,
    private readonly channelId: string | undefined,
    private readonly log: DmFallbackLog,
    private readonly now: () => number = Date.now,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  /** Whether a notice channel is set. Without one, notices are off for everyone and the `/notify` switch is hidden. */
  public get configured(): boolean {
    return Boolean(this.channelId);
  }

  /**
   * Call after a DM failed. Posts a notice when the DM was refused because the member's DMs are closed, a channel is
   * set, the member has notices on and had none in the last hour. Never throws: a notice is a courtesy, and the
   * caller's own handling of the failed DM must go on. Resolves whether a notice was posted.
   */
  public async afterDmFailure(userId: string, topic: DmFallbackTopic, error: unknown): Promise<boolean> {
    if (!this.channelId || !isDmClosedError(error)) return false;
    try {
      const now = this.now();
      if (!(await this.storage.claim(userId, new Date(now), new Date(now - NOTICE_WINDOW_MS)))) return false;
      const payload = dmFallbackNotice(userId, topic, await this.deps.language(userId));
      const result = await this.deps.post(this.channelId, userId, payload);
      if (result === "sent") {
        this.log.info(`Posted a closed-DM notice (${topic}) for ${userId}.`);
        return true;
      }
      this.log.warn(`DM_FALLBACK_CHANNEL_ID ${this.channelId} is not a channel the bot can post in for ${userId}.`);
      return false;
    } catch (error: unknown) {
      this.log.warn(`Unable to post a closed-DM notice for ${userId}.`, error);
      return false;
    }
  }

  public enabled(userId: string): Promise<boolean> {
    return this.storage.enabled(userId);
  }

  public setEnabled(userId: string, enabled: boolean): Promise<void> {
    return this.storage.setEnabled(userId, enabled);
  }
}

export {
  ANSWERS as DM_FALLBACK_ANSWERS,
  DM_FALLBACK_OFF_PREFIX,
  DM_FALLBACK_SET_PREFIX,
  DmFallbackService,
  HOW_TO_OPEN as DM_FALLBACK_HOW_TO_OPEN,
  NOTICE_TEXT as DM_FALLBACK_NOTICE_TEXT,
  NOTICE_WINDOW_MS,
  STOP_LABEL as DM_FALLBACK_STOP_LABEL,
  dmFallbackNotice,
  dmFallbackSwitch,
  isDmClosedError,
  loadDmFallbackChannel,
  parseDmFallbackOffId,
  parseDmFallbackSetId,
  type DmFallbackDeps,
  type DmFallbackTopic,
};
