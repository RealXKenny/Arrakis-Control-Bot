import { ChannelType, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorSpacingSize, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { describeRelay, relayFilter, resolveRelaySetting } from "../../../modules/chat/relay-settings/relaySettings.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "server-status", title: "Server", subtitle: "Game chat relay", detail: "Staff action" };
const ACTIONS = ["set", "list", "reset"] as const;

const data = new SlashCommandBuilder()
  .setName("chat-relay")
  .setDescription("Choose which game chats each bridge channel shows and whether it sends to the game.")
  .addStringOption((option) => option.setName("action").setDescription("What to do.").setRequired(true).addChoices(
    { name: "Choose a channel's chats", value: "set" },
    { name: "List bridge channels", value: "list" },
    { name: "Reset a channel to everything", value: "reset" },
  ))
  .addChannelOption((option) => option.setName("channel").setDescription("The bridge channel (choose, reset).").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
  .addBooleanOption((option) => option.setName("map-chat").setDescription("Show the game's map chat here."))
  .addBooleanOption((option) => option.setName("proximity-chat").setDescription("Show proximity (nearby) chat here, when that relay is on."))
  .addBooleanOption((option) => option.setName("to-game").setDescription("Send messages written here into the game's map chat."));

function card(title: string, lines: readonly string[], accent: number): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(lines.join("\n"), 3_500)));
}

async function show(interaction: ChatInputCommandInteraction, title: string, lines: readonly string[], accent: number = PANEL_COLORS.accent): Promise<void> {
  await interaction.editReply({ ...createV2Response([card(title, lines, accent)], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

/**
 * `/server chat-relay` (#114): staff with Manage Channels choose, per bridge channel, whether it shows map chat and
 * proximity chat from the game and whether messages written there go into the game. The bridge routes in the bot's
 * settings still decide which channels are bridge channels and for which maps. Changes apply at once, without a
 * restart. Replies are private.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const bridge = interaction.client.chatBridge;
  const settings = interaction.client.chatRelaySettings;
  if (!interaction.inGuild() || !interaction.guildId) {
    await show(interaction, "## Game chat relay", ["This command can only be used inside a server."], PANEL_COLORS.danger);
    return;
  }
  if (!bridge) {
    await show(interaction, "## Game chat relay", ["The game chat bridge is off (RABBITMQ_URL and CHAT_BRIDGE_ROUTES)."], PANEL_COLORS.danger);
    return;
  }
  if (!settings) {
    await show(interaction, "## Game chat relay", ["Choosing chats per channel needs the bot's database, which isn't set up."], PANEL_COLORS.danger);
    return;
  }
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageChannels)) {
    await show(interaction, "## 🔒 Permission denied", ["You need the Manage Channels permission to change the game chat relay."], PANEL_COLORS.danger);
    return;
  }
  const action = interaction.options.getString("action", true) as (typeof ACTIONS)[number];
  if (!ACTIONS.includes(action)) {
    await show(interaction, "## Game chat relay", ["Unknown action. Refresh Discord's command list and try again."], PANEL_COLORS.danger);
    return;
  }

  if (action === "list") {
    const channels = bridge.channelIds().filter((channelId) => interaction.guild?.channels.cache.has(channelId) ?? true);
    await show(interaction, "## 💬 Game chat relay", channels.length
      ? [...channels.map((channelId) => describeRelay(channelId, bridge.relayCapabilities(channelId), settings)), "", "-# Changes apply at once. Guild chat channels always relay both ways."]
      : ["This server has no bridge channels. They are set with CHAT_BRIDGE_ROUTES and CHAT_BRIDGE_PROXIMITY_ROUTES."]);
    return;
  }

  const channel = interaction.options.getChannel("channel");
  if (!channel) {
    await show(interaction, "## Game chat relay", ["Choose the `channel`."], PANEL_COLORS.danger);
    return;
  }
  const capabilities = bridge.relayCapabilities(channel.id);

  if (action === "reset") {
    const removed = await settings.reset(interaction.guildId, channel.id);
    await show(interaction, "## 💬 Game chat relay", [removed
      ? `Reset. ${describeRelay(channel.id, capabilities, relayFilter([]))}`
      : `<#${channel.id}> already relays everything its routes allow.`]);
    return;
  }

  const result = resolveRelaySetting({ guildId: interaction.guildId, channelId: channel.id }, capabilities, settings.get(channel.id), {
    map: interaction.options.getBoolean("map-chat"),
    proximity: interaction.options.getBoolean("proximity-chat"),
    toGame: interaction.options.getBoolean("to-game"),
  });
  if ("error" in result) {
    await show(interaction, "## Game chat relay", [result.error], PANEL_COLORS.danger);
    return;
  }
  await settings.save(result.setting, interaction.user.id);
  await show(interaction, "## 💬 Game chat relay", [`Saved. ${describeRelay(channel.id, capabilities, relayFilter([result.setting]))}`, "This applies now; no restart is needed."]);
}

export const groupedAction = { data, execute };
