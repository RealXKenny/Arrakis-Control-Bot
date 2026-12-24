import type { Guild, GuildMember, Collection } from "discord.js";

/** Discord allows one full member request per server about every 30 seconds. */
const REUSE_MS = 30_000;
const recent = new WeakMap<Guild, { at: number; members: Promise<Collection<string, GuildMember>> }>();

/** Every member of the server. Callers that ask close together share one request instead of being rate limited. */
export function allMembers(guild: Guild): Promise<Collection<string, GuildMember>> {
  const held = recent.get(guild);
  if (held && Date.now() - held.at < REUSE_MS) return held.members;
  const members = guild.members.fetch();
  recent.set(guild, { at: Date.now(), members });
  members.catch(() => recent.delete(guild));
  return members;
}
