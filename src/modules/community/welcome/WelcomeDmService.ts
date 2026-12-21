import type { MessageCreateOptions } from "discord.js";

import type { WelcomeDmStorage } from "../../../infrastructure/database/welcome/WelcomeDmRepository.js";
import { buildWelcomeDm, hasWelcomeLinks, type WelcomeLinks } from "./welcomeDm.js";

/** A quick leave and rejoin within this time doesn't send a second welcome DM. */
export const WELCOME_DM_COOLDOWN_MS = 24 * 60 * 60_000;

export interface WelcomeMember {
  id: string;
  guildId: string;
  bot: boolean;
  serverName: string;
}

export interface WelcomeDmDeps {
  storage: WelcomeDmStorage;
  /** Where the quick-start buttons go, read fresh for each join (the start-here post can be re-created). */
  links(guildId: string): Promise<WelcomeLinks>;
  /** Sends the DM in the member's language (`sendMemberDm`). Throws when Discord refuses (DMs closed). */
  send(userId: string, payload: MessageCreateOptions): Promise<void>;
  log: { info(message: string): void; warn(message: string, error?: unknown): void };
  now?: () => Date;
}

export type WelcomeOutcome = "sent" | "bot" | "no-links" | "skipped" | "closed" | "failed";

/** Discord's "Cannot send messages to this user" (DMs closed or the bot blocked). */
const DMS_CLOSED = 50007;

/**
 * Welcome DMs (#101). One DM per account per join, never to bots, never to an account that turned them off, and not
 * twice within a day for quick rejoins. The send is claimed in the database before the DM goes out, so two join events
 * (or shards) can't both send; if the DM then fails, the claim stays and that join simply goes without a DM (the
 * member still has the welcome post and the panels), which is better than a retry loop against closed DMs.
 */
export class WelcomeDmService {
  public constructor(private readonly deps: WelcomeDmDeps) {}

  public initialize(): Promise<void> {
    return this.deps.storage.initialize();
  }

  public async welcome(member: WelcomeMember): Promise<WelcomeOutcome> {
    if (member.bot) return "bot";
    const links = await this.deps.links(member.guildId);
    if (!hasWelcomeLinks(links)) return "no-links";
    const now = this.deps.now?.() ?? new Date();
    if (!(await this.deps.storage.claimSend(member.id, now, WELCOME_DM_COOLDOWN_MS))) return "skipped";
    try {
      await this.deps.send(member.id, buildWelcomeDm(member.serverName, links));
      return "sent";
    } catch (error) {
      if ((error as { code?: unknown }).code === DMS_CLOSED) {
        this.deps.log.info(`Member ${member.id} has DMs closed; no welcome DM.`);
        return "closed";
      }
      this.deps.log.warn(`Couldn't send the welcome DM to ${member.id}.`, error);
      return "failed";
    }
  }

  /** The DM's opt-out and its undo. Only ever changes the presser's own account. */
  public setOptedOut(userId: string, optedOut: boolean): Promise<void> {
    return this.deps.storage.setOptedOut(userId, optedOut);
  }
}
