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

/**
 * Watches the configured Discord accounts and DMs the recipients once per offline period: when an account goes
 * offline a timer starts, coming back online cancels it, and only an account still offline when it fires is reported.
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
      if (state.timer) this.clearTimer(state.timer);
      state.timer = undefined;
      state.offlineSince = undefined;
      state.alerted = false;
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
      void this.notify(presence.userId, username, state.offlineSince);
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

  private async notify(userId: string, username: string | null, offlineSince: number): Promise<void> {
    const recipients = this.config.recipientUserIds.length ? this.config.recipientUserIds : [userId];
    let sent = 0;
    for (const recipientId of recipients) {
      try {
        const language = await this.deps.languageFor(recipientId);
        await this.deps.sendDm(recipientId, formatOfflineAlert(userId, username, offlineSince, this.config.offlineMinutes, language));
        sent += 1;
      } catch (error: unknown) {
        this.deps.warn(`Unable to DM offline alert for ${userId} to ${recipientId}.`, error);
      }
    }
    this.deps.info(`Account ${userId} went offline; sent ${sent} of ${recipients.length} offline alert DM(s).`);
  }
}

export { formatOfflineAlert, isOffline, PresenceAlertService };
export type { PresenceAlertDeps, PresenceSnapshot };
