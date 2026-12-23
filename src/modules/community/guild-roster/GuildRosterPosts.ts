import { escapeMarkdown, type Client } from "discord.js";

import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { consoleRows } from "../guild-roles/GuildRoleService.js";
import { messageText } from "../../../shared/discord/panelMessages.js";

/**
 * Guild roster posts (roadmap b118): with `GUILD_ROSTER_CHANNEL_ID`, one message per in-game guild in that channel,
 * edited when its roster changes. The messages are found again by their last line, so nothing is stored. If any
 * reading fails, the pass changes nothing.
 */
export const ROSTER_REFRESH_MS = 30 * 60_000;
export const MAX_GUILDS = 50;
/** Role ids from 50 up are officers, as the dashboard reads them. */
const OFFICER_ROLE = 50;
const MARKER = /\n-# Guild roster ([A-Za-z0-9_-]{1,64})$/;

export interface RosterGuild { id: string; name: string; members: { name: string; officer: boolean }[] }

export function rosterMessage(guild: RosterGuild): string {
  const head = `## 🛡️ ${escapeMarkdown(guild.name).slice(0, 100)} · ${guild.members.length}`;
  const tail = `\n-# Guild roster ${guild.id}`;
  const names = [...guild.members]
    .sort((a, b) => Number(b.officer) - Number(a.officer) || a.name.localeCompare(b.name))
    .map((member) => `${member.officer ? "⭐ " : ""}${escapeMarkdown(member.name)}`);
  const lines = [head];
  let length = head.length + tail.length;
  for (const [index, name] of names.entries()) {
    if (length + name.length + 1 > 1_960) { lines.push(`+${names.length - index}`); break; }
    lines.push(name);
    length += name.length + 1;
  }
  return lines.join("\n") + tail;
}

export type ConsoleReader = { call(method: "GET", route: string, options?: { query?: Record<string, string | number>; routeParams?: Record<string, string> }): Promise<unknown> };

export async function readRosters(console: ConsoleReader): Promise<RosterGuild[]> {
  const guilds = consoleRows(await console.call("GET", "/api/guilds", { query: { page: 0, pageSize: MAX_GUILDS } }));
  const rosters: RosterGuild[] = [];
  for (const row of guilds.slice(0, MAX_GUILDS)) {
    const id = String(row.guild_id ?? row.id ?? "");
    const name = String(row.guild_name ?? row.name ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !name) continue;
    const members = consoleRows(await console.call("GET", "/api/guilds/{guildId}/members", { routeParams: { guildId: id } }));
    rosters.push({
      id,
      name,
      members: members.flatMap((member) => typeof member.character_name === "string" && member.character_name.trim()
        ? [{ name: member.character_name.trim().slice(0, 64), officer: Number(member.role_id) >= OFFICER_ROLE }]
        : []),
    });
  }
  return rosters.sort((a, b) => a.name.localeCompare(b.name));
}

export interface PostedRoster { guildId: string; content: string; edit(content: string): Promise<unknown>; remove(): Promise<unknown> }
export interface RosterChannel { posted(): Promise<PostedRoster[]>; post(content: string): Promise<unknown> }

/** Brings the channel in step with the rosters; only messages this feature posted are edited or deleted. */
export async function syncRosters(channel: RosterChannel, rosters: readonly RosterGuild[]): Promise<void> {
  const posted = await channel.posted();
  const kept = new Set<PostedRoster>();
  for (const roster of rosters) {
    const content = rosterMessage(roster);
    const message = posted.find((entry) => entry.guildId === roster.id);
    if (!message) { await channel.post(content); continue; }
    kept.add(message);
    if (message.content !== content) await message.edit(content);
  }
  for (const message of posted) if (!kept.has(message)) await message.remove();
}

export function discordRosterChannel(client: Client, channelId: string): RosterChannel {
  const fetch = async () => {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased() || !channel.isSendable()) throw new Error("GUILD_ROSTER_CHANNEL_ID is not a text channel the bot can post in.");
    return channel;
  };
  return {
    posted: async () => [...(await (await fetch()).messages.fetch({ limit: 100 })).values()].flatMap((message) => {
      const guildId = message.author.id === client.user?.id ? MARKER.exec(messageText(message))?.[1] : undefined;
      return guildId ? [{ guildId, content: messageText(message), edit: (content: string) => message.edit({ content, allowedMentions: { parse: [] } }), remove: () => message.delete() }] : [];
    }),
    post: async (content) => (await fetch()).send({ content, allowedMentions: { parse: [] } }),
  };
}

export class GuildRosterPosts {
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;

  public constructor(private readonly console: ConsoleReader, private readonly channel: RosterChannel, private readonly warn: (message: string, error: unknown) => void) {}

  public start(): void {
    if (this.timer || !isPrimaryShard()) return;
    void this.run();
    this.timer = setInterval(() => void this.run(), ROSTER_REFRESH_MS);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  public async run(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await syncRosters(this.channel, await readRosters(this.console));
    } catch (error: unknown) {
      this.warn("Guild roster posts were not updated.", error);
    } finally {
      this.busy = false;
    }
  }
}
