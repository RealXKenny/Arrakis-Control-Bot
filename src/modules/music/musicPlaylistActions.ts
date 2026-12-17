import { escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import type { MusicPlaylistStorage } from "../../infrastructure/database/music/MusicPlaylistRepository.js";
import type { MusicService } from "./MusicService.js";
import { MAX_NAME_LENGTH, MAX_PLAYLISTS, describePlaylists, normalizePlaylistName, parseShareCode } from "./musicPlaylists.js";
import { MusicUserError } from "./musicTracks.js";

const NAME_RULE = `Playlist names are 1 to ${MAX_NAME_LENGTH} characters, without @, #, <, > or backticks.`;

/**
 * `/music playlist save|play|list|delete` (#75). Saving and the list need only the music request channel; playing goes
 * through `MusicService.enqueue`, which also checks that the member is in the music voice channel and that the whole
 * playlist fits the queue. Members only ever change or delete their own playlists; a share code only plays one.
 * Errors meant for the member are thrown as `MusicUserError` and shown by the command's usual error reply.
 */
async function runPlaylistCommand(interaction: ChatInputCommandInteraction, service: MusicService, storage: MusicPlaylistStorage): Promise<string> {
  const guild = interaction.guild;
  if (!guild) throw new MusicUserError("Playlists work inside the server only.");
  const action = interaction.options.getSubcommand(true);
  const guildId = guild.id;
  const ownerId = interaction.user.id;
  if (action === "list") {
    await service.authorize(guild, interaction.channelId, ownerId, false);
    return describePlaylists(await storage.list(guildId, ownerId));
  }
  if (action === "save") {
    await service.authorize(guild, interaction.channelId, ownerId, false);
    const name = normalizePlaylistName(interaction.options.getString("name", true));
    if (!name) throw new MusicUserError(NAME_RULE);
    const tracks = service.requestedTracks();
    if (!tracks.length) throw new MusicUserError("Nothing is queued to save. Request some songs first; waiting music isn't saved.");
    const result = await storage.save(guildId, ownerId, name, tracks);
    if (result.kind === "limit") throw new MusicUserError(`You already have ${MAX_PLAYLISTS} playlists. Delete one with \`/music playlist delete\` or save over one by using its name.`);
    const { playlist } = result;
    const verb = result.replaced ? "Updated" : "Saved";
  return playlist.trackCount === 1
    ? `${verb} **${escapeMarkdown(playlist.name)}** with 1 song. Share code: \`${playlist.code}\``
    : `${verb} **${escapeMarkdown(playlist.name)}** with ${playlist.trackCount} songs. Share code: \`${playlist.code}\``;
  }
  if (action === "delete") {
    await service.authorize(guild, interaction.channelId, ownerId, false);
    const name = normalizePlaylistName(interaction.options.getString("name", true));
    if (!name || !(await storage.remove(guildId, ownerId, name))) throw new MusicUserError("You have no playlist with that name. `/music playlist list` shows yours.");
    return `Deleted **${escapeMarkdown(name)}**.`;
  }
  // play: the member's own playlist by name first, then any playlist in this server by its share code.
  const typed = interaction.options.getString("playlist", true);
  await service.authorize(guild, interaction.channelId, ownerId, true);
  const playlist = await storage.find(guildId, ownerId, normalizePlaylistName(typed) ?? typed.trim(), parseShareCode(typed));
  if (!playlist) throw new MusicUserError("No playlist of yours has that name, and no playlist in this server has that code.");
  await service.waitUntilReady();
  const added = await service.enqueue(guild, interaction.channelId, ownerId, playlist.tracks);
  // Two lines, so each is a whole catalog phrase and both are translated.
  const heading = playlist.ownerId === ownerId ? `Playing **${escapeMarkdown(playlist.name)}**.` : `Playing **${escapeMarkdown(playlist.name)}** from <@${playlist.ownerId}>.`;
  return `${heading}\n${added}`;
}

export { runPlaylistCommand };
