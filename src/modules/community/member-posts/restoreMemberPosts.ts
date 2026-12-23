import { MessageFlags, type Client, type Guild, type Message, type MessageCreateOptions, type User } from "discord.js";

import type { KnownUser } from "../../../infrastructure/database/members/MemberHistoryRepository.js";
import { goodbyePost, welcomePost, type MemberPostData } from "./memberPosts.js";
import { allMembers } from "../../../shared/discord/allMembers.js";

/** Pages of 100 read from each channel: enough for 20,000 messages. */
const MAX_PAGES = 200;
const POST_PAUSE_MS = 1_500;

interface LoggedMember {
  tag?: string;
  joinedAt?: number;
  leftAt?: number;
}

interface PlannedPost {
  kind: "welcome" | "goodbye";
  data: MemberPostData;
}

interface RestorePlan {
  posts: PlannedPost[];
  welcomes: number;
  goodbyes: number;
  /** Goodbyes for people whose leave date was never stored. */
  undatedGoodbyes: number;
  alreadyPosted: number;
}

/** All display text in a message, whatever layout it used. */
function messageText(message: { components?: readonly unknown[] }): string {
  const parts: string[] = [];
  const walk = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const node = value as { content?: unknown; components?: unknown; toJSON?: () => unknown };
    if (typeof node.toJSON === "function") return walk(node.toJSON());
    if (typeof node.content === "string") parts.push(node.content);
    if (Array.isArray(node.components)) node.components.forEach(walk);
  };
  (message.components ?? []).forEach(walk);
  return parts.join("\n");
}

/** Reads "Member joined" and "Member left" log cards, both the old layout and the current one. */
function readLogCard(text: string, at: number, members: Map<string, LoggedMember>): void {
  const kind = /^#{2,3} .*Member (joined|left)\b/m.exec(text)?.[1];
  if (!kind) return;
  const old = /\*\*User:\*\* (.+?) \((\d{15,25})\)/.exec(text);
  const current = /<@(\d{15,25})>(?: \((.+?)\))?/.exec(text);
  const userId = old?.[2] ?? current?.[1];
  if (!userId) return;
  const entry = members.get(userId) ?? {};
  const tag = (old?.[1] ?? current?.[2])?.replace(/\\(.)/g, "$1");
  if (tag) entry.tag = tag;
  // The newest card of each kind wins.
  const field = kind === "joined" ? "joinedAt" : "leftAt";
  entry[field] = Math.max(entry[field] ?? 0, at);
  members.set(userId, entry);
}

async function scanOwnMessages(client: Client, channelId: string, visit: (text: string, message: Message) => void): Promise<void> {
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased() || !("messages" in channel)) throw new Error(`Channel ${channelId} is not a text channel.`);
  let before: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await channel.messages.fetch({ limit: 100, before });
    for (const message of batch.values()) if (message.author.id === client.user?.id) visit(messageText(message), message);
    before = batch.lastKey();
    if (batch.size < 100 || !before) return;
  }
}

interface RestoreInput {
  client: Client;
  guild: Guild;
  welcomeChannelId?: string;
  goodbyeChannelId?: string;
  /** Channels that may still hold the bot's join and leave log cards. */
  logChannelIds: (string | undefined)[];
  knownUsers: KnownUser[];
}

/**
 * Works out which welcome and goodbye cards are missing. Current members come from Discord. People who left come from
 * the bot's own log cards (with dates) and from stored activity (without a leave date). Anyone already on a card in
 * the target channel is skipped, so running it again only fills gaps. Bots are left out.
 */
async function planRestore({ client, guild, welcomeChannelId, goodbyeChannelId, logChannelIds, knownUsers }: RestoreInput): Promise<RestorePlan> {
  const logged = new Map<string, LoggedMember>();
  for (const channelId of new Set(logChannelIds.filter((id): id is string => Boolean(id)))) {
    await scanOwnMessages(client, channelId, (text, message) => readLogCard(text, message.createdTimestamp, logged));
  }

  const welcomed = new Set<string>();
  const departed = new Set<string>();
  const departedTags = new Set<string>();
  if (welcomeChannelId) {
    await scanOwnMessages(client, welcomeChannelId, (text) => {
      for (const match of text.matchAll(/<@(\d{15,25})>|\bID (\d{15,25})\b/g)) welcomed.add((match[1] ?? match[2])!);
    });
  }
  if (goodbyeChannelId) {
    await scanOwnMessages(client, goodbyeChannelId, (text) => {
      for (const match of text.matchAll(/\bID (\d{15,25})\b/g)) departed.add(match[1]!);
      // Goodbye posts from before this release only named the member.
      for (const match of text.matchAll(/\*\*(.+?)\*\* has left/g)) departedTags.add(match[1]!.replace(/\\(.)/g, "$1"));
    });
  }

  const members = await allMembers(guild);
  const serverName = guild.name;
  const posts: PlannedPost[] = [];
  let alreadyPosted = 0;

  if (welcomeChannelId) {
    const byJoin = [...members.values()].sort((a, b) => (a.joinedTimestamp ?? 0) - (b.joinedTimestamp ?? 0));
    for (const [index, member] of byJoin.entries()) {
      if (member.user.bot) continue;
      if (welcomed.has(member.id)) { alreadyPosted++; continue; }
      posts.push({ kind: "welcome", data: {
        userId: member.id, tag: member.user.tag, serverName, avatarUrl: member.user.displayAvatarURL({ size: 128 }),
        createdAt: member.user.createdTimestamp, joinedAt: member.joinedTimestamp, memberNumber: index + 1,
      } });
    }
  }

  const stored = new Map(knownUsers.map((user) => [user.userId, user.tag]));
  const leavers = new Set([...stored.keys(), ...[...logged].filter(([, entry]) => entry.leftAt).map(([id]) => id)]);
  for (const userId of leavers) {
    // Someone who came back still gets a goodbye when their leaving was logged.
    const entry = logged.get(userId);
    if (members.has(userId) && !entry?.leftAt) continue;
    const user: User | null = await client.users.fetch(userId).catch(() => null);
    if (user?.bot) continue;
    const tag = user?.tag ?? entry?.tag ?? stored.get(userId) ?? "Unknown member";
    const data: MemberPostData = {
      userId, tag, serverName, avatarUrl: user?.displayAvatarURL({ size: 128 }),
      createdAt: user?.createdTimestamp, joinedAt: entry?.joinedAt, leftAt: entry?.leftAt,
    };
    if (goodbyeChannelId) {
      if (departed.has(userId) || departedTags.has(tag)) alreadyPosted++;
      else posts.push({ kind: "goodbye", data });
    }
    // They joined once too; a member who is back already has a welcome from the list above.
    if (welcomeChannelId && !members.has(userId) && !welcomed.has(userId)) {
      posts.push({ kind: "welcome", data: { ...data, leftAt: undefined } });
    }
  }

  // Oldest first, so the channels read like the originals; undated ones go last.
  const when = (post: PlannedPost) => (post.kind === "welcome" ? post.data.joinedAt : post.data.leftAt) ?? Number.MAX_SAFE_INTEGER;
  posts.sort((a, b) => when(a) - when(b));
  return {
    posts,
    welcomes: posts.filter((post) => post.kind === "welcome").length,
    goodbyes: posts.filter((post) => post.kind === "goodbye").length,
    undatedGoodbyes: posts.filter((post) => post.kind === "goodbye" && !post.data.leftAt).length,
    alreadyPosted,
  };
}

/** Sends the planned cards one at a time, silently and without pinging anyone. */
async function sendRestore(
  posts: PlannedPost[],
  send: (kind: PlannedPost["kind"], message: MessageCreateOptions) => Promise<unknown>,
  pause: () => Promise<unknown> = () => new Promise((resolve) => setTimeout(resolve, POST_PAUSE_MS)),
): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const post of posts) {
    const message = post.kind === "welcome" ? welcomePost(post.data) : goodbyePost(post.data);
    try {
      await send(post.kind, { ...message, flags: MessageFlags.IsComponentsV2 | MessageFlags.SuppressNotifications });
      sent++;
    } catch {
      failed++;
      // Nothing is getting through (missing permission, deleted channel): stop instead of failing hundreds of times.
      if (!sent && failed >= 3) break;
    }
    await pause();
  }
  return { sent, failed };
}

export { messageText, planRestore, readLogCard, sendRestore };
export type { LoggedMember, PlannedPost, RestorePlan };
