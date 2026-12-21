import type { PresenceAlertConfig } from "../../../infrastructure/config/presenceAlerts.js";
import { translate } from "../../../shared/i18n/botPhrases.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";

/** The parts of a Discord presence this service reads. */
interface PresenceSnapshot {
  readonly userId: string;
  readonly guildId: string | null;
  readonly status: string;
  readonly username?: string | null;
}

interface PresenceAlertDeps {
  /** Sends one DM; a refusal (DMs closed, unknown user) is logged and never retried. */
  sendDm(recipientId: string, content: string): Promise<void>;
  /** The language to write a recipient's DM in. */
  languageFor(recipientId: string): Promise<BotLanguage>;
  /** Only presence updates from this server count, so a member of several servers is not counted twice. */
  guildId?: string | null;
  info(message: string): void;
  warn(message: string, error?: unknown): void;
  now?(): number;
  setTimer?(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimer?(timer: ReturnType<typeof setTimeout>): void;
}

interface WatchState {
  /** Pending check while the account is offline but not long enough yet. */
  timer?: ReturnType<typeof setTimeout>;
  /** When it went offline (ms). */
  offlineSince?: number;
  /** The DM for this offline period went out (or was tried); cleared when the account comes back. */
  alerted: boolean;
}

/** Discord reports invisible members as offline too, so going invisible counts as going offline. */
function isOffline(status: string): boolean {
  return status === "offline" || status === "invisible";
}

function escapeName(name: string): string {
  return name.replace(/[*_`~|>\\]/g, "\\$&").slice(0, 64);
}

/** The DM text, in the recipient's language. */
function formatOfflineAlert(userId: string, username: string | null | undefined, offlineSince: number, offlineMinutes: number, language: BotLanguage = "en"): string {
  const who = username ? `**${escapeName(username)}** (<@${userId}>)` : `<@${userId}>`;
  const since = Math.floor(offlineSince / 1000);
  return [
    translate(language, "{0} went offline <t:{1}:R>.").replace("{0}", () => who).replace("{1}", String(since)),
    `-# ${translate(language, "Offline alert: you get one message each time this account stays offline for {0} minutes or more.").replace("{0}", String(offlineMinutes))}`,
  ].join("\n");
}

/** A short, language-neutral length such as `45s`, `12m`, `1h 5m` or `2d 3h`. */
function formatOfflineDuration(ms: number): string {
  const totalMinutes = Math.floor(Math.max(0, ms) / 60_000);
  if (totalMinutes < 1) return `${Math.max(0, Math.floor(ms / 1000))}s`;
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

/** The back-online DM text, in the recipient's language. */
function formatBackOnlineAlert(userId: string, username: string | null | undefined, offlineSince: number, backAt: number, language: BotLanguage = "en"): string {
  const who = username ? `**${escapeName(username)}** (<@${userId}>)` : `<@${userId}>`;
  return translate(language, "{0} is back online after {1} offline (since <t:{2}:t>).")
    .replace("{0}", () => who)
    .replace("{1}", formatOfflineDuration(backAt - offlineSince))
    .replace("{2}", String(Math.floor(offlineSince / 1000)));
}

/**
 * Watches the configured Discord accounts and DMs the recipients once per offline period: when an account goes
 * offline a timer starts, coming back online cancels it, and only an account still offline when it fires is reported.
 * When a reported account is back (online, idle or do not disturb), one back-online DM says how long it was away.
 */
class PresenceAlertService {
  private readonly watched: ReadonlySet<string>;
  private readonly states = new Map<string, WatchState>();
  private readonly now: () => number;
  private readonly setTimer: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (timer: ReturnType<typeof setTimeout>) => void;
  private stopped = false;

  public constructor(private readonly config: PresenceAlertConfig, private readonly deps: PresenceAlertDeps) {
    this.watched = new Set(config.watchedUserIds);
    this.now = deps.now ?? Date.now;
    this.setTimer = deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer));
  }

  public handle(presence: PresenceSnapshot): void {
    if (this.stopped || !this.watched.has(presence.userId)) return;
    if (this.deps.guildId && presence.guildId && presence.guildId !== this.deps.guildId) return;
    const state = this.states.get(presence.userId) ?? { alerted: false };
    this.states.set(presence.userId, state);

    if (!isOffline(presence.status)) {
      // Idle and do not disturb count as online. Only a stretch that already got its offline DM gets a back-online DM.
      if (state.timer) this.clearTimer(state.timer);
      const welcomeBack = state.alerted && this.config.backOnline && state.offlineSince !== undefined;
      const offlineSince = state.offlineSince;
      state.timer = undefined;
      state.offlineSince = undefined;
      state.alerted = false;
      if (welcomeBack && offlineSince !== undefined) {
        const username = presence.username ?? null;
        const backAt = this.now();
        void this.send(presence.userId, "back online", (language) => formatBackOnlineAlert(presence.userId, username, offlineSince, backAt, language));
      }
      return;
    }

    // Already counting down, or already told for this offline period: repeats change nothing.
    if (state.timer || state.alerted) return;
    state.offlineSince = this.now();
    const username = presence.username ?? null;
    const fire = (): void => {
      state.timer = undefined;
      if (this.stopped || state.alerted || state.offlineSince === undefined) return;
      state.alerted = true;
      const since = state.offlineSince;
      void this.send(presence.userId, "offline", (language) => formatOfflineAlert(presence.userId, username, since, this.config.offlineMinutes, language));
    };
    // Dev note: Two minutes of patience; even a sandworm surfaces for a breath before we sound the drums.
    if (this.config.offlineMinutes === 0) fire();
    else state.timer = this.setTimer(fire, this.config.offlineMinutes * 60_000);
  }

  public stop(): void {
    this.stopped = true;
    for (const state of this.states.values()) {
      if (state.timer) this.clearTimer(state.timer);
      state.timer = undefined;
    }
  }

  private async send(userId: string, kind: "offline" | "back online", render: (language: BotLanguage) => string): Promise<void> {
    const recipients = this.config.recipientUserIds.length ? this.config.recipientUserIds : [userId];
    let sent = 0;
    for (const recipientId of recipients) {
      try {
        const language = await this.deps.languageFor(recipientId);
        await this.deps.sendDm(recipientId, render(language));
        sent += 1;
      } catch (error: unknown) {
        this.deps.warn(`Unable to DM ${kind} alert for ${userId} to ${recipientId}.`, error);
      }
    }
    this.deps.info(`Account ${userId} is ${kind}; sent ${sent} of ${recipients.length} ${kind} alert DM(s).`);
  }
}

export { formatBackOnlineAlert, formatOfflineAlert, formatOfflineDuration, isOffline, PresenceAlertService };
export type { PresenceAlertDeps, PresenceSnapshot };
