import { ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, SeparatorSpacingSize, escapeMarkdown, type Client, type MessageCreateOptions, type MessageEditOptions } from "discord.js";

import type { NewPoll, Poll, PollStorage, VoteOutcome } from "../../../infrastructure/database/polls/PollRepository.js";
import { PollsUnsupportedError, type PollSnapshot } from "../../../infrastructure/http/dashboard/DashboardPollsClient.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";

const TICK_MS = 30_000;
const CLAIM_BATCH = 10;
export const MAX_ACTIVE_POLLS = 25;
export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 10;
export const MAX_OPTION_LENGTH = 80;
export const MAX_QUESTION_LENGTH = 300;
export const VOTE_PREFIX = "poll-vote:";
const BAR_CELLS = 10;

interface PollLog { warn(message: string): void; error(message: string, error?: unknown): void }

/** Where snapshots go: `DashboardPollsClient.report`. */
interface PollReporter { report(guildId: string, poll: PollSnapshot): Promise<boolean> }

class PollLimitError extends Error {
  public constructor() {
    super(`This server already has ${MAX_ACTIVE_POLLS} polls running. End one with /poll end first.`);
    this.name = "PollLimitError";
  }
}

type VoteResult = { outcome: VoteOutcome; answer: string } | { refused: "role"; roleId: string } | null;

const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);

/**
 * Splits `/poll create answers:` into answers: separated by `;` or new lines, trimmed, empty ones dropped and repeats
 * (ignoring case) kept once. Null unless there are 2 to 10 answers of at most 80 characters each.
 */
function parsePollOptions(text: string): string[] | null {
  const seen = new Set<string>();
  const options: string[] = [];
  for (const raw of text.split(/[;\n]/)) {
    const option = raw.trim().replace(/\s+/g, " ");
    if (!option || seen.has(option.toLowerCase())) continue;
    if (option.length > MAX_OPTION_LENGTH) return null;
    seen.add(option.toLowerCase());
    options.push(option);
  }
  return options.length >= MIN_POLL_OPTIONS && options.length <= MAX_POLL_OPTIONS ? options : null;
}

function parseVoteId(customId: string): { id: number; option: number } | null {
  const match = /^poll-vote:(\d{1,15}):(\d)$/.exec(customId);
  return match ? { id: Number(match[1]), option: Number(match[2]) } : null;
}

/** A ten-cell bar for a share of the vote, such as ▰▰▰▰▱▱▱▱▱▱ for 40%. */
function bar(share: number): string {
  const filled = Math.round(Math.max(0, Math.min(1, share)) * BAR_CELLS);
  return `${"▰".repeat(filled)}${"▱".repeat(BAR_CELLS - filled)}`;
}

const percent = (votes: number, total: number): number => (total ? Math.round((votes / total) * 100) : 0);

/** The indexes of the answers with the most votes (all of them on a tie); empty when nobody voted. */
function leaders(tally: readonly number[]): number[] {
  const most = Math.max(0, ...tally);
  return most > 0 ? tally.flatMap((votes, index) => (votes === most ? [index] : [])) : [];
}

/**
 * The poll post: question, each answer with its bar, share and votes (live while open, as Discord's own polls do),
 * when it closes, who can vote, and one button per answer. Once closed the buttons are disabled and the winner is
 * marked.
 */
function buildPollMessage(poll: Poll, tally: readonly number[]): MessageCreateOptions & MessageEditOptions {
  const total = tally.reduce((sum, votes) => sum + votes, 0);
  const winners = poll.ended ? leaders(tally) : [];
  const answers = poll.options.map((option, index) => {
    const votes = tally[index] ?? 0;
    const mark = winners.includes(index) ? "🏆 " : "";
    return `${mark}**${escapeMarkdown(option)}**\n${bar(total ? votes / total : 0)} ${percent(votes, total)}% · ${votes.toLocaleString("en-US")} ${votes === 1 ? "vote" : "votes"}`;
  });
  const card = new ContainerBuilder()
    .setAccentColor(poll.ended ? PANEL_COLORS.neutral : PANEL_COLORS.accent)
    .addTextDisplayComponents((text) => text.setContent(`## 📊 Poll\n### ${escapeMarkdown(poll.question)}`))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(answers.join("\n")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent([
      poll.ended ? `**Closed** <t:${seconds(poll.closedAt ?? poll.endsAt)}:R>` : `**Closes** <t:${seconds(poll.endsAt)}:R> (<t:${seconds(poll.endsAt)}:f>)`,
      `**Votes:** ${total.toLocaleString("en-US")}`,
      ...(poll.roleId ? [`**Who can vote:** members with <@&${poll.roleId}>`] : []),
      `**Asked by** <@${poll.hostId}>`,
    ].join("\n")));
  for (let start = 0; start < poll.options.length; start += 5) {
    card.addActionRowComponents((row) => row.setComponents(poll.options.slice(start, start + 5).map((option, offset) =>
      new ButtonBuilder()
        .setCustomId(`${VOTE_PREFIX}${poll.id}:${start + offset}`)
        .setLabel(option.slice(0, MAX_OPTION_LENGTH))
        .setStyle(winners.includes(start + offset) ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(poll.ended),
    )));
  }
  card.addTextDisplayComponents((text) => text.setContent(poll.ended
    ? `-# Poll #${poll.id} · Closed. Results are on the dashboard's Community events page.`
    : `-# Poll #${poll.id} · One vote each; press another answer to move your vote.`));
  return withTranslateButton({ components: [card], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }) as MessageCreateOptions & MessageEditOptions;
}

/** The message posted under the poll when it closes. */
function closingAnnouncement(poll: Poll, tally: readonly number[]): string {
  const total = tally.reduce((sum, votes) => sum + votes, 0);
  const top = leaders(tally);
  const question = escapeMarkdown(poll.question);
  if (top.length === 0) return `📊 Poll #${poll.id} has closed: **${question}**\nNobody voted.`;
  const names = top.map((index) => `**${escapeMarkdown(poll.options[index]!)}**`).join(", ");
  const votes = tally[top[0]!]!;
  return top.length === 1
    ? `📊 Poll #${poll.id} has closed: **${question}**\nThe winner is ${names} with ${votes.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} votes (${percent(votes, total)}%).`
    : `📊 Poll #${poll.id} has closed: **${question}**\nIt's a tie between ${names}, with ${votes.toLocaleString("en-US")} votes each.`;
}

/**
 * Community polls (#104) stored in PostgreSQL. Members vote with the buttons under the post (one vote each, which
 * they can move until the poll closes); the shard that holds the guild closes due polls every 30 seconds, posts the
 * result and edits the post. Tallies on the post and the dashboard snapshot are refreshed at most every 30 seconds per
 * poll, batched, so a burst of votes costs one edit and one request.
 */
class PollService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  /** Polls with new votes since their post and snapshot were last refreshed. */
  private readonly dirty = new Map<number, string>();
  /** Polls whose last snapshot did not reach the dashboard; retried each tick. */
  private readonly unreported = new Map<number, string>();
  private reportFailing = false;
  private reportsUnsupported = false;

  public constructor(
    private readonly client: Client,
    private readonly storage: PollStorage,
    private readonly log: PollLog,
    private readonly reporter?: PollReporter,
    private readonly now: () => number = Date.now,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    const tick = (): void => { void this.tick(); };
    tick();
    this.timer = setInterval(tick, TICK_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Stores the poll and posts it in `channelId`. */
  public async create(poll: NewPoll): Promise<Poll> {
    if (await this.storage.countActive(poll.guildId) >= MAX_ACTIVE_POLLS) throw new PollLimitError();
    const channel = await this.client.channels.fetch(poll.channelId);
    if (!channel?.isSendable()) throw new Error("I can't post in that channel.");
    const stored = await this.storage.create(poll);
    const tally = poll.options.map(() => 0);
    const message = await channel.send(buildPollMessage(stored, tally));
    await this.storage.setMessage(stored.id, message.id);
    const posted = { ...stored, messageId: message.id };
    await this.report(posted, tally);
    return posted;
  }

  public listActive(guildId: string): Promise<Poll[]> {
    return this.storage.listActive(guildId, MAX_ACTIVE_POLLS);
  }

  /**
   * Records or moves the member's vote. A poll limited to a role refuses members without it (their roles come from
   * the button press). Null when the poll is unknown, or the answer is not one of its answers.
   */
  public async vote(guildId: string, id: number, userId: string, option: number, roleIds: readonly string[]): Promise<VoteResult> {
    const poll = await this.storage.get(guildId, id);
    if (!poll || option < 0 || option >= poll.options.length) return null;
    if (poll.roleId && !roleIds.includes(poll.roleId)) return { refused: "role", roleId: poll.roleId };
    const outcome = poll.ended ? "closed" : await this.storage.vote(id, userId, option);
    if (outcome === "voted" || outcome === "moved") this.dirty.set(id, guildId);
    return { outcome, answer: poll.options[option]! };
  }

  /** Closes a running poll now and posts its result. Null when there is no running poll with that number. */
  public async endNow(guildId: string, id: number): Promise<Poll | null> {
    const poll = await this.storage.endNow(guildId, id);
    return poll ? this.finish(poll) : null;
  }

  /** A poll with its current votes per answer, for `/poll results`. */
  public async results(guildId: string, id: number): Promise<{ poll: Poll; tally: number[] } | null> {
    const poll = await this.storage.get(guildId, id);
    return poll ? { poll, tally: await this.storage.tally(id, poll.options.length) } : null;
  }

  public async tick(): Promise<void> {
    if (this.busy || !this.client.isReady()) return;
    this.busy = true;
    try {
      const guildIds = [...this.client.guilds.cache.keys()];
      for (const poll of await this.storage.claimDue(guildIds, new Date(this.now()), CLAIM_BATCH)) {
        this.dirty.delete(poll.id);
        await this.finish(poll).catch((error: unknown) => this.log.error(`Unable to close poll #${poll.id}.`, error));
      }
      for (const [id, guildId] of [...this.dirty]) {
        this.dirty.delete(id);
        const poll = await this.storage.get(guildId, id);
        if (!poll || poll.ended) continue;
        const tally = await this.storage.tally(id, poll.options.length);
        await this.refresh(poll, tally).catch(() => undefined);
        await this.report(poll, tally);
      }
      for (const [id, guildId] of [...this.unreported]) {
        const poll = await this.storage.get(guildId, id);
        if (!poll) {
          this.unreported.delete(id);
          continue;
        }
        await this.report(poll, await this.storage.tally(id, poll.options.length));
      }
    } catch (error: unknown) {
      this.log.error("Unable to check polls; will retry.", error);
    } finally {
      this.busy = false;
    }
  }

  private async finish(poll: Poll): Promise<Poll> {
    const tally = await this.storage.tally(poll.id, poll.options.length);
    await this.refresh(poll, tally).catch(() => undefined);
    await this.announce(poll, tally).catch((error: unknown) => this.log.error(`Unable to post the result of poll #${poll.id}.`, error));
    await this.report(poll, tally);
    return poll;
  }

  private async refresh(poll: Poll, tally: readonly number[]): Promise<void> {
    if (!poll.messageId) return;
    const channel = await this.client.channels.fetch(poll.channelId);
    if (!channel?.isSendable() || !("messages" in channel)) return;
    const message = await channel.messages.fetch(poll.messageId);
    await message.edit(buildPollMessage(poll, tally));
  }

  private async announce(poll: Poll, tally: readonly number[]): Promise<void> {
    const channel = await this.client.channels.fetch(poll.channelId);
    if (!channel?.isSendable()) return;
    await channel.send({
      content: closingAnnouncement(poll, tally),
      allowedMentions: { parse: [] },
      ...(poll.messageId ? { reply: { messageReference: poll.messageId, failIfNotExists: false } } : {}),
    });
  }

  /**
   * Sends the dashboard this poll's snapshot. Never throws: a failure is logged once until a report succeeds again and
   * the poll is retried on the next tick; a dashboard without the route (404) stops reports until the bot restarts.
   */
  private async report(poll: Poll, tally: readonly number[]): Promise<void> {
    if (!this.reporter || this.reportsUnsupported || !poll.messageId) return;
    try {
      await this.reporter.report(poll.guildId, this.snapshot(poll, tally));
      this.unreported.delete(poll.id);
      this.reportFailing = false;
    } catch (error: unknown) {
      if (error instanceof PollsUnsupportedError) {
        this.reportsUnsupported = true;
        this.unreported.clear();
        this.log.warn(`${error.message} Polls still run in Discord.`);
        return;
      }
      this.unreported.set(poll.id, poll.guildId);
      if (!this.reportFailing) {
        this.reportFailing = true;
        this.log.warn(`Could not send poll #${poll.id} to the dashboard; will retry. ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private snapshot(poll: Poll, tally: readonly number[]): PollSnapshot {
    const role = poll.roleId ? this.client.guilds.cache.get(poll.guildId)?.roles.cache.get(poll.roleId)?.name ?? null : null;
    return {
      id: poll.id,
      question: poll.question,
      options: poll.options.map((label, index) => ({ label, votes: tally[index] ?? 0 })),
      // The page only says who can vote when the role's name is known; a deleted role leaves the line out.
      role: role?.trim().slice(0, 100) || null,
      status: poll.ended ? "closed" : "open",
      createdAt: poll.createdAt.toISOString(),
      endsAt: poll.endsAt.toISOString(),
      closedAt: poll.ended ? (poll.closedAt ?? new Date(this.now())).toISOString() : null,
      url: `https://discord.com/channels/${poll.guildId}/${poll.channelId}/${poll.messageId}`,
    };
  }
}

export { PollLimitError, PollService, bar, buildPollMessage, closingAnnouncement, leaders, parsePollOptions, parseVoteId };
export type { PollReporter, VoteResult };
