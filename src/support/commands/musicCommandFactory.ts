import { Command } from "@sapphire/framework";
import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder, SlashCommandSubcommandBuilder, SlashCommandSubcommandGroupBuilder, type SlashCommandStringOption } from "discord.js";
import { registerApplicationCommand } from "./registerApplicationCommand.js";
import type { MusicAction } from "../../modules/music/MusicService.js";
import { SOUND_PRESETS } from "../../modules/music/soundPresets.js";
import { MUSIC_COMMANDS, type MusicCommandName } from "../../modules/music/musicCommands.js";
import { runPlaylistCommand } from "../../modules/music/musicPlaylistActions.js";
import { MAX_NAME_LENGTH } from "../../modules/music/musicPlaylists.js";

export function musicCommandDefinition(name: MusicCommandName) {
  const command = new SlashCommandSubcommandBuilder().setName(name === "music-panel" ? "panel" : name).setDescription(MUSIC_COMMANDS[name]);
  if (name === "play") command.addStringOption((option) => option.setName("query").setDescription("Song name or supported HTTPS link").setMaxLength(500).setRequired(true));
  if (name === "volume") command.addIntegerOption((option) => option.setName("level").setDescription("Volume from 0 to 100").setMinValue(0).setMaxValue(100).setRequired(true));
  if (name === "sound") command.addStringOption((option) => option.setName("preset").setDescription("How the music sounds").setRequired(true)
    .addChoices(...Object.entries(SOUND_PRESETS).map(([value, preset]) => ({ name: preset.label, value }))));
  return command;
}
/** `/music playlist` (#75): save the queue as a named playlist, play one by name or share code, list and delete; import (#111) queues a playlist or album link. */
export function musicPlaylistGroupDefinition() {
  const name = (description: string) => (option: SlashCommandStringOption) => option.setName("name").setDescription(description).setMaxLength(MAX_NAME_LENGTH).setRequired(true);
  return new SlashCommandSubcommandGroupBuilder().setName("playlist").setDescription("Save the queue as a playlist and play it again later.")
    .addSubcommand((sub) => sub.setName("save").setDescription("Save the current song and queue as a playlist (up to 10).").addStringOption(name("Playlist name; an existing name is replaced")))
    .addSubcommand((sub) => sub.setName("play").setDescription("Queue one of your playlists, or a shared one by its code.")
      .addStringOption((option) => option.setName("playlist").setDescription("Your playlist's name, or a share code").setMaxLength(MAX_NAME_LENGTH).setRequired(true)))
    .addSubcommand((sub) => sub.setName("list").setDescription("Show your playlists and their share codes."))
    .addSubcommand((sub) => sub.setName("delete").setDescription("Delete one of your playlists.").addStringOption(name("Playlist name")))
    .addSubcommand((sub) => sub.setName("import").setDescription("Queue a Spotify, YouTube or other playlist or album (up to 200 songs).")
      .addStringOption((option) => option.setName("link").setDescription("Playlist or album link").setMaxLength(500).setRequired(true)));
}
export function musicGroupDefinition() {
  const command = new SlashCommandBuilder().setName("music").setDescription("Music requests, playback and controls.");
  for (const name of Object.keys(MUSIC_COMMANDS) as MusicCommandName[]) command.addSubcommand(musicCommandDefinition(name));
  command.addSubcommandGroup(musicPlaylistGroupDefinition());
  return command;
}
export function createMusicCommand() { return class MusicCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "music", description: "Music requests, playback and controls.", preconditions: ["InteractionRateLimit"] });
  }
  public override registerApplicationCommands(registry: Command.Registry): void { registerApplicationCommand(registry, musicGroupDefinition()); }
  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const service = interaction.client.music;
    if (!service || !interaction.guild) {
      await interaction.editReply("Music is not configured here. Fill in the Lavalink and music channel settings, then restart the bot.");
      return;
    }
    try {
      const action = interaction.options.getSubcommand(true);
      let content: string;
      if (interaction.options.getSubcommandGroup(false) === "playlist") {
        if (!interaction.client.musicPlaylists) {
          await interaction.editReply("Saved playlists need the bot's database, which isn't set up.");
          return;
        }
        content = await runPlaylistCommand(interaction, service, interaction.client.musicPlaylists);
      } else if (action === "panel") {
        await service.authorize(interaction.guild, interaction.channelId, interaction.user.id, false);
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
          await interaction.editReply("You need Manage Server to publish the music panel.");
          return;
        }
        await service.publishPanel();
        content = "Music control panel updated.";
      } else if (action === "queue" || action === "now") {
        await service.authorize(interaction.guild, interaction.channelId, interaction.user.id, false);
        if (action === "now") {
          await interaction.editReply(service.nowPlayingMessage());
          return;
        }
        content = service.describeQueue();
      } else if (action === "play") {
        content = await service.request(interaction.guild, interaction.channelId, interaction.user.id, interaction.options.getString("query", true));
      } else {
        const vote = await service.action(interaction.guild, interaction.channelId, interaction.user.id, action as MusicAction, action === "volume" ? interaction.options.getInteger("level", true) : action === "sound" ? interaction.options.getString("preset", true) : undefined);
        content = vote ?? (action === "stop" ? "Playback stopped and the queue was cleared. I'm staying in the music channel." : "Music controls updated.");
      }
      await interaction.editReply({ content, allowedMentions: { parse: [] } });
    } catch (error) { await interaction.editReply(service.errorMessage(error)); }
  }
}
}
