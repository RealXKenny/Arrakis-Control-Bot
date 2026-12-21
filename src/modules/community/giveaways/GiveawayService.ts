import { randomInt } from "node:crypto";
import { ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, SeparatorSpacingSize, escapeMarkdown, type Client, type MessageCreateOptions, type MessageEditOptions } from "discord.js";

import type { Giveaway, GiveawayStorage, NewGiveaway } from "../../../infrastructure/database/giveaways/GiveawayRepository.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import { describeRules, entryRefusal, type EntrantFacts } from "./giveawayRules.js";

const POLL_INTERVAL_MS = 30_000;
const CLAIM_BATCH = 10;
const MAX_ENTRANTS = 100_000;
const MAX_ACTIVE_PER_GUILD = 25;
const ENTER_PREFIX = "giveaway-enter:";

interface GiveawayLog { error(message: string, error?: unknown): void }

class GiveawayLimitError extends Error {
  public constructor() {
    super(`This server already has ${MAX_ACTIVE_PER_GUILD} giveaways running. End one with /giveaway end first.`);
    this.name = "GiveawayLimitError";
  }
}

const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);
const mentions = (ids: readonly string[]): string => ids.map((id) => `<@${id}>`).join(", ");

/** The giveaway post: prize, end time, host, entry count and the Enter button; winners once it has ended. */
function buildGiveawayMessage(giveaway: Giveaway, entries: number): MessageCreateOptions & MessageEditOptions {
  const prize = escapeMarkdown(giveaway.prize);
  const ended = giveaway.ended;
  const card = new ContainerBuilder()
    .setAccentColor(ended ? PANEL_COLORS.neutral : PANEL_COLORS.accent)
    .addTextDisplayComponents((text) => text.setContent(`## 🎉 Giveaway\n### ${prize}`))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent([
      ended ? `**Ended** <t:${seconds(giveaway.endsAt)}:R>` : `**Ends** <t:${seconds(giveaway.endsAt)}:R> (<t:${seconds(giveaway.endsAt)}:f>)`,
      `**Winners:** ${ended ? (giveaway.winnerIds.length ? mentions(giveaway.winnerIds) : "No one entered, so there is no winner.") : giveaway.winnerCount}`,
      `**Hosted by** <@${giveaway.hostId}>`,
      `**Entries:** ${entries.toLocaleString("en-US")}`,
      ...(describeRules(giveaway.rules) ? [`**Who can enter:** ${describeRules(giveaway.rules)}`] : []),
    ].join("\n")))
    .addActionRowComponents((row) => row.setComponents(
      new ButtonBuilder().setCustomId(`${ENTER_PREFIX}${giveaway.id}`).setLabel(ended ? "Giveaway ended" : "Enter").setEmoji("🎉").setStyle(ended ? ButtonStyle.Secondary : ButtonStyle.Primary).setDisabled(ended),
    ))
    .addTextDisplayComponents((text) => text.setContent(`-# Giveaway #${giveaway.id} · Press Enter again to leave.`));
  return withTranslateButton({ components: [card], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }) as MessageCreateOptions & MessageEditOptions;
}

/** Picks up to `count` different members at random, leaving out `exclude`. */
function drawWinners(entrants: readonly string[], count: number, exclude: readonly string[] = []): string[] {
  const pool = entrants.filter((id) => !exclude.includes(id));
  const winners: string[] = [];
  while (winners.length < count && pool.length) {
    const index = randomInt(pool.length);
    winners.push(pool[index]!);
    pool.splice(index, 1);
  }
  return winners;
}

function parseEnterId(customId: string): number | null {
  const match = /^giveaway-enter:(\d{1,15})$/.exec(customId);
  return match ? Number(match[1]) : null;
}

/** Staff giveaways stored in PostgreSQL: members press Enter, and the shard that holds the guild draws the winners when time is up. */
class GiveawayService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  /** Giveaways whose entry count changed since their post was last edited. */
  private readonly dirty = new Map<number, string>();

  public constructor(private readonly client: Client, private readonly storage: GiveawayStorage, private readonly log: GiveawayLog, private readonly now: () => number = Date.now) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    const tick = (): void => { void this.tick(); };
    tick();
    this.timer = setInterval(tick, POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Stores the giveaway and posts it in `channelId`, or, with a future `startsAt`, keeps it until then and posts it on that tick. */
  public async create(giveaway: NewGiveaway): Promise<Giveaway> {
    if (await this.storage.countActive(giveaway.guildId) >= MAX_ACTIVE_PER_GUILD) throw new GiveawayLimitError();
    const channel = await this.client.channels.fetch(giveaway.channelId);
    if (!channel?.isSendable()) throw new Error("I can't post in that channel.");
    const scheduled = giveaway.startsAt && giveaway.startsAt.getTime() > this.now() ? giveaway.startsAt : null;
    const stored = await this.storage.create({ ...giveaway, startsAt: scheduled });
    if (scheduled) return stored;
    const message = await channel.send(buildGiveawayMessage(stored, 0));
    await this.storage.setMessage(stored.id, message.id);
    return { ...stored, messageId: message.id };
  }

  public listActive(guildId: string): Promise<Giveaway[]> {
    return this.storage.listActive(guildId, MAX_ACTIVE_PER_GUILD);
  }

  /**
   * Enter, or leave when already entered. Null when the giveaway is over or unknown. Joining a giveaway with entry rules
   * (#89) first asks `facts` about the member and answers `{ refused }` with the reason when they do not qualify; leaving
   * never checks the rules, and `facts` is only called when there are rules to check.
   */
  public async toggle(guildId: string, id: number, userId: string, facts?: () => Promise<EntrantFacts>): Promise<boolean | { refused: string } | null> {
    const giveaway = await this.storage.get(guildId, id);
    if (!giveaway || giveaway.ended) return null;
    if (describeRules(giveaway.rules) && !(await this.storage.hasEntry(id, userId))) {
      const refusal = facts ? entryRefusal(giveaway.rules, await facts()) : "I can't check this giveaway's entry rules right now. Try again in a minute.";
      if (refusal) return { refused: refusal };
    }
    const entered = await this.storage.toggleEntry(id, userId);
    if (entered !== null) this.dirty.set(id, guildId);
    return entered;
  }

  /** Ends a running giveaway now and draws its winners. A scheduled giveaway that hasn't been posted yet is cancelled quietly. */
  public async endNow(guildId: string, id: number): Promise<Giveaway | null> {
    const giveaway = await this.storage.endNow(guildId, id);
    if (!giveaway) return null;
    if (!giveaway.posted) return { ...giveaway, ended: true };
    return this.finish(giveaway);
  }

  /**
   * Rerolls an ended giveaway. With `replace` (#89) only that winner is swapped for a new one and every other winner
   * stays; without it one more winner is added, as before. The new winner is never someone who already won it, nor anyone
   * a reroll replaced. Every reroll, including one that found nobody left to draw, is logged with the staff member who
   * asked for it. Answers `notWinner` when `replace` did not win this giveaway, and null when it has not ended.
   */
  public async reroll(guildId: string, id: number, staffId: string, replace?: string): Promise<{ giveaway: Giveaway; winner: string | null; replaced: string | null } | "notWinner" | null> {
    const giveaway = await this.storage.get(guildId, id);
    if (!giveaway?.ended) return null;
    if (replace && !giveaway.winnerIds.includes(replace)) return "notWinner";
    const excluded = [...giveaway.winnerIds, ...(await this.storage.replacedWinners(id))];
    const [winner] = drawWinners(await this.storage.entrants(id, MAX_ENTRANTS), 1, excluded);
    await this.storage.logReroll({ giveawayId: id, guildId, staffId, replacedId: replace ?? null, winnerId: winner ?? null });
    if (!winner) return { giveaway, winner: null, replaced: replace ?? null };
    const winnerIds = replace ? giveaway.winnerIds.map((existing) => (existing === replace ? winner : existing)) : [...giveaway.winnerIds, winner];
    const updated = { ...giveaway, winnerIds };
    await this.storage.setWinners(id, updated.winnerIds);
    await this.refresh(updated);
    await this.announce(updated, [winner], true);
    return { giveaway: updated, winner, replaced: replace ?? null };
  }

  public async tick(): Promise<void> {
    if (this.busy || !this.client.isReady()) return;
    this.busy = true;
    try {
      const guildIds = [...this.client.guilds.cache.keys()];
      for (const giveaway of await this.storage.claimStarts(guildIds, new Date(this.now()), CLAIM_BATCH)) {
        await this.post(giveaway).catch((error: unknown) => this.log.error(`Unable to post scheduled giveaway #${giveaway.id}; it still ends on time.`, error));
      }
      for (const giveaway of await this.storage.claimDue(guildIds, new Date(this.now()), CLAIM_BATCH)) {
        this.dirty.delete(giveaway.id);
        await this.finish(giveaway).catch((error: unknown) => this.log.error(`Unable to finish giveaway #${giveaway.id}.`, error));
      }
      for (const [id, guildId] of [...this.dirty]) {
        this.dirty.delete(id);
        const giveaway = await this.storage.get(guildId, id);
        if (giveaway && !giveaway.ended) await this.refresh(giveaway).catch(() => undefined);
      }
    } catch (error: unknown) {
      this.log.error("Unable to check giveaways; will retry.", error);
    } finally {
      this.busy = false;
    }
  }

  private async finish(giveaway: Giveaway): Promise<Giveaway> {
    const winners = drawWinners(await this.storage.entrants(giveaway.id, MAX_ENTRANTS), giveaway.winnerCount);
    await this.storage.setWinners(giveaway.id, winners);
    const ended = { ...giveaway, ended: true, winnerIds: winners };
    await this.refresh(ended).catch(() => undefined);
    await this.announce(ended, winners, false).catch((error: unknown) => this.log.error(`Unable to announce the winners of giveaway #${giveaway.id}.`, error));
    return ended;
  }

  /** Posts a scheduled giveaway whose start time has come. */
  private async post(giveaway: Giveaway): Promise<void> {
    const channel = await this.client.channels.fetch(giveaway.channelId);
    if (!channel?.isSendable()) throw new Error("The giveaway channel can't be posted in.");
    const message = await channel.send(buildGiveawayMessage({ ...giveaway, posted: true }, 0));
    await this.storage.setMessage(giveaway.id, message.id);
  }

  private async refresh(giveaway: Giveaway): Promise<void> {
    if (!giveaway.messageId) return;
    const channel = await this.client.channels.fetch(giveaway.channelId);
    if (!channel?.isSendable() || !("messages" in channel)) return;
    const message = await channel.messages.fetch(giveaway.messageId);
    await message.edit(buildGiveawayMessage(giveaway, await this.storage.countEntries(giveaway.id)));
  }

  private async announce(giveaway: Giveaway, winners: readonly string[], reroll: boolean): Promise<void> {
    const channel = await this.client.channels.fetch(giveaway.channelId);
    if (!channel?.isSendable()) return;
    const prize = escapeMarkdown(giveaway.prize);
    const content = winners.length
      ? `🎉 ${reroll ? "New winner" : "Congratulations"} ${mentions(winners)}! You won **${prize}**. <@${giveaway.hostId}> will be in touch.`
      : `The giveaway for **${prize}** has ended. No one entered, so there is no winner.`;
    await channel.send({
      content,
      allowedMentions: { parse: [], users: [...winners, giveaway.hostId] },
      ...(giveaway.messageId ? { reply: { messageReference: giveaway.messageId, failIfNotExists: false } } : {}),
    });
  }
}

export { ENTER_PREFIX, GiveawayLimitError, GiveawayService, MAX_ACTIVE_PER_GUILD, buildGiveawayMessage, drawWinners, parseEnterId };
