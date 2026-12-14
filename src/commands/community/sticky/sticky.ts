import { Command } from "@sapphire/framework";
import { ChannelType, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";

import { DEFAULT_MIN_MESSAGES, MAX_MIN_MESSAGES, MAX_STICKY_LENGTH, MIN_MIN_MESSAGES, clampMinMessages, normalizeStickyText } from "../../../modules/community/sticky/stickyMessage.js";
import { STICKY_PRESETS, findStickyPreset, matchPresetChannels } from "../../../modules/community/sticky/stickyPresets.js";
import { parseGiveawayStart } from "../../../modules/community/giveaways/giveawaySchedule.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Keep a note at the bottom of a channel that moves down as members chat.";
const STICKY_CHANNEL_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement] as const;
/** A sticky note can end up to a year ahead. */
const MAX_END_AHEAD_MS = 365 * 24 * 60 * 60_000;
const NO_END = /^(never|none|off|no)$/i;

const data = new SlashCommandBuilder()
  .setName("sticky")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand((command) => command
    .setName("set")
    .setDescription("Add or change a channel's sticky note, from a ready-made text or your own.")
    .addChannelOption((option) => option.setName("channel").setDescription("The text channel for the sticky note.").setRequired(true).addChannelTypes(...STICKY_CHANNEL_TYPES))
    .addStringOption((option) => option.setName("preset").setDescription("A ready-made text for a common channel.").setAutocomplete(true))
    .addStringOption((option) => option.setName("text").setDescription("Your own text. Write \\n for a new line and {#channel-name} for a channel link.").setMaxLength(MAX_STICKY_LENGTH))
    .addIntegerOption((option) => option.setName("after").setDescription(`Member messages before the note moves down again (default ${DEFAULT_MIN_MESSAGES}).`).setMinValue(MIN_MIN_MESSAGES).setMaxValue(MAX_MIN_MESSAGES))
    .addStringOption((option) => option.setName("ends").setDescription("Remove the note then, such as 3d or 12-31 6pm Eastern. never keeps it.").setMaxLength(40)))
  .addSubcommand((command) => command
    .setName("remove")
    .setDescription("Remove a channel's sticky note and delete its message.")
    .addChannelOption((option) => option.setName("channel").setDescription("The channel to remove the sticky note from.").setRequired(true).addChannelTypes(...STICKY_CHANNEL_TYPES)))
  .addSubcommand((command) => command.setName("setup").setDescription("Add the ready-made sticky note to every channel named like a preset that has none."))
  .addSubcommand((command) => command.setName("list").setDescription("See every channel with a sticky note."))
  .addSubcommand((command) => command
    .setName("refresh")
    .setDescription("Move a channel's sticky note to the bottom now.")
    .addChannelOption((option) => option.setName("channel").setDescription("The channel whose sticky note to move.").setRequired(true).addChannelTypes(...STICKY_CHANNEL_TYPES)));

async function reply(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  await interaction.editReply({ content, allowedMentions: { parse: [] } });
}

function describeList(lines: string[]): string {
  if (lines.length === 0) return "No channel has a sticky note yet. Add one with `/sticky set`.";
  return truncateDiscordText(`**Sticky notes**\n${lines.join("\n")}`, 2_000);
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const service = interaction.client.stickyMessages;
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({ content: "Sticky notes can only be managed inside a server.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  // Discord's default permission can be changed by server admins, so Manage Messages is checked again here.
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageMessages)) {
    await interaction.reply({ content: "You need the Manage Messages permission to change sticky notes.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  if (!service) {
    await interaction.reply({ content: "Sticky notes need the bot's database, which isn't set up here.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const subcommand = interaction.options.getSubcommand();

  if (subcommand === "list") {
    const lines = service.list(interaction.guild.id).map((sticky) => {
      const preview = sticky.content.split("\n").find((line) => line.trim())?.replace(/^#+\s*/, "") ?? "";
      const ends = sticky.endsAt ? `, ends <t:${Math.floor(sticky.endsAt / 1000)}:f>` : "";
      return `- <#${sticky.channelId}>: ${truncateDiscordText(preview, 80)} (moves after ${sticky.minMessages} message${sticky.minMessages === 1 ? "" : "s"}${ends})`;
    });
    await reply(interaction, describeList(lines));
    return;
  }

  if (subcommand === "setup") {
    const textChannels = [...interaction.guild.channels.cache.values()]
      .filter((candidate) => (STICKY_CHANNEL_TYPES as readonly ChannelType[]).includes(candidate.type))
      .map((candidate) => ({ id: candidate.id, name: candidate.name }));
    const added: string[] = [];
    const failed: string[] = [];
    let kept = 0;
    for (const match of matchPresetChannels(textChannels)) {
      if (service.get(match.channelId)) {
        kept += 1;
        continue;
      }
      const posted = await service.set({ guildId: interaction.guild.id, channelId: match.channelId, content: match.preset.content, minMessages: DEFAULT_MIN_MESSAGES }, interaction.user.id);
      (posted ? added : failed).push(`<#${match.channelId}>`);
    }
    const lines = [
      added.length > 0 ? `Added sticky notes to ${added.join(", ")}.` : "No new sticky notes were needed.",
      kept > 0 ? `${kept} channel${kept === 1 ? " already has its" : "s already have their"} note and ${kept === 1 ? "was" : "were"} left alone.` : undefined,
      failed.length > 0 ? `Saved but couldn't post in ${failed.join(", ")}. Check that I can view those channels and send messages there.` : undefined,
    ].filter((line): line is string => Boolean(line));
    await reply(interaction, lines.join("\n"));
    return;
  }

  const channel = interaction.options.getChannel("channel", true, [...STICKY_CHANNEL_TYPES]);

  if (subcommand === "remove") {
    const removed = await service.remove(channel.id);
    await reply(interaction, removed ? `The sticky note in <#${channel.id}> is gone.` : `<#${channel.id}> has no sticky note.`);
    return;
  }

  if (subcommand === "refresh") {
    if (!service.get(channel.id)) {
      await reply(interaction, `<#${channel.id}> has no sticky note. Add one with \`/sticky set\`.`);
      return;
    }
    const posted = await service.repost(channel.id, true);
    await reply(interaction, posted ? `The sticky note is at the bottom of <#${channel.id}> again.` : `I couldn't post in <#${channel.id}>. Check that I can view the channel and send messages there.`);
    return;
  }

  const presetKey = interaction.options.getString("preset");
  const preset = presetKey ? findStickyPreset(presetKey) : undefined;
  if (presetKey && !preset) {
    await reply(interaction, "Pick a preset from the list, or write your own `text`.");
    return;
  }
  const rawText = interaction.options.getString("text");
  const text = rawText !== null ? normalizeStickyText(rawText) : preset?.content ?? service.get(channel.id)?.content;
  if (!text) {
    await reply(interaction, rawText !== null ? `Write between 1 and ${MAX_STICKY_LENGTH} characters.` : "Choose a `preset` or write your own `text`.");
    return;
  }
  const minMessages = clampMinMessages(interaction.options.getInteger("after") ?? service.get(channel.id)?.minMessages);
  const endsInput = interaction.options.getString("ends")?.trim();
  let endsAt = service.get(channel.id)?.endsAt ?? null;
  if (endsInput) {
    endsAt = NO_END.test(endsInput) ? null : parseGiveawayStart(endsInput, Date.now(), MAX_END_AHEAD_MS);
    if (endsAt === null && !NO_END.test(endsInput)) {
      await reply(interaction, "I couldn't read `ends`. Use a delay such as `3d` or `2w`, or a date such as `12-31 6pm` (Eastern time), up to a year ahead. `never` keeps the note.");
      return;
    }
  }
  const posted = await service.set({ guildId: interaction.guild.id, channelId: channel.id, content: text, minMessages, endsAt }, interaction.user.id);
  const ending = endsAt ? ` I'll remove it <t:${Math.floor(endsAt / 1000)}:R> (<t:${Math.floor(endsAt / 1000)}:f>).` : "";
  await reply(interaction, posted
    ? `The sticky note is up in <#${channel.id}>. It moves back to the bottom after ${minMessages} member message${minMessages === 1 ? "" : "s"} and a quiet moment.${ending}`
    : `The sticky note is saved, but I couldn't post it in <#${channel.id}>. Check that I can view the channel and send messages there.${ending}`);
}

async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const typed = String(interaction.options.getFocused() ?? "").trim().toLowerCase();
  await interaction.respond(STICKY_PRESETS
    .filter((preset) => !typed || preset.key.includes(typed) || preset.label.toLowerCase().includes(typed))
    .slice(0, 25)
    .map((preset) => ({ name: preset.label, value: preset.key })));
}

class StickyCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "sticky", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }

  public override autocompleteRun(interaction: Command.AutocompleteInteraction): Promise<void> {
    return autocomplete(interaction);
  }
}

export { StickyCommand, autocomplete, data, execute };
