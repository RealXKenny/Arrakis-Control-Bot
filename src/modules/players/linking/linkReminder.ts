import type { Client, GuildMember } from "discord.js";

import { createBackgroundActorContext, type ActorContext } from "../../../shared/actors/createActorContext.js";
import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import { allMembers } from "../../../shared/discord/allMembers.js";

const DAY_MS = 24 * 60 * 60_000;
/** Only members who joined this long ago are asked, so switching it on never messages the whole server. */
const JOINED_MIN_DAYS = 3;
const JOINED_MAX_DAYS = 14;
const MAX_PER_RUN = 20;

interface LinkSource { getCurrentPlayer(actor: ActorContext): Promise<{ linked?: boolean } | null> }
interface ReminderLog { error(message: string, error?: unknown): void }

const reminderText = (guildName: string): string =>
  `👋 You haven't linked your Dune: Awakening character on **${guildName}** yet. Linking unlocks your personal features, such as your stats and rewards. Use the player link panel in the server. This is the only reminder you'll get.`;

const isDue = (joinedAt: number | null, now: number): boolean =>
  joinedAt !== null && now - joinedAt >= JOINED_MIN_DAYS * DAY_MS && now - joinedAt <= JOINED_MAX_DAYS * DAY_MS;

/**
 * One friendly DM to a newer member who has not linked a character (#228). Each member is claimed in PostgreSQL first,
 * so nobody is reminded twice. Off unless `LINK_REMINDER=true`; runs daily on shard 0.
 */
class LinkReminderService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  public constructor(
    private readonly client: Client,
    private readonly players: LinkSource,
    private readonly storage: DashboardNoticeStorage,
    private readonly log: ReminderLog,
    private readonly now: () => number = Date.now,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    if (this.client.shard && !this.client.shard.ids.includes(0)) return;
    this.timer = setInterval(() => { void this.run(); }, DAY_MS);
    this.timer.unref?.();
    void this.run();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass; the number of members it reminded. */
  public async run(): Promise<number> {
    if (this.busy || !this.client.isReady()) return 0;
    this.busy = true;
    let sent = 0;
    try {
      for (const guildId of this.client.allowedGuildIds) {
        const guild = this.client.guilds.cache.get(guildId);
        if (!guild) continue;
        for (const member of (await allMembers(guild)).values()) {
          if (sent >= MAX_PER_RUN) return sent;
          if (await this.remind(member)) sent += 1;
        }
      }
    } catch (error: unknown) {
      this.log.error("Unable to send link reminders; will retry tomorrow.", error);
    } finally {
      this.busy = false;
    }
    return sent;
  }

  private async remind(member: GuildMember): Promise<boolean> {
    if (member.user.bot || !isDue(member.joinedTimestamp, this.now())) return false;
    // A failed lookup throws and ends the pass before anyone is claimed or messaged.
    const player = await this.players.getCurrentPlayer(createBackgroundActorContext(member.guild.id, member, "link-reminder"));
    if (player?.linked !== false) return false;
    if (!(await this.storage.claim(`link-reminder:${member.guild.id}:${member.id}`))) return false;
    try {
      await member.send({ content: reminderText(member.guild.name), allowedMentions: { parse: [] } });
      return true;
    } catch {
      return false; // Closed DMs: they are not asked again.
    }
  }
}

export { LinkReminderService, isDue };
