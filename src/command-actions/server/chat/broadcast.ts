import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { BROADCAST_CANCEL_PREFIX, BROADCAST_MAX, BROADCAST_SEND_PREFIX, broadcastLine, cleanBroadcastText, historyLine, holdBroadcast } from "../../../modules/chat/broadcast/gameBroadcast.js";
import { broadcastCard } from "../../../modules/chat/broadcast/gameBroadcastActions.js";
import { readableForGame } from "../../../modules/chat/readableGameText.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const ACTIONS = ["send", "history"] as const;

const data = new SlashCommandBuilder()
  .setName("broadcast")
  .setDescription("Send one staff message to every game chat, or list recent broadcasts.")
  .addStringOption((option) => option.setName("action").setDescription("What to do.").setRequired(true).addChoices(
    { name: "Send a message to every game chat", value: "send" },
    { name: "List recent broadcasts", value: "history" },
  ))
  .addStringOption((option) => option.setName("message").setDescription("The message players see in game chat (send).").setMaxLength(BROADCAST_MAX));

/**
 * `/server broadcast` (#139): staff send one message to every bridged map's game chat, for restarts and events. Staff
 * access is checked by the grouped command before this runs, and again when Send is pressed. `send` only previews:
 * nothing reaches the game until the same member presses **Send to game chat**. `history` lists the ten newest
 * broadcasts from `bot_game_broadcasts`. Always private.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const bridge = interaction.client.chatBridge;
  const storage = interaction.client.gameBroadcasts;
  if (!interaction.inGuild() || !interaction.guildId) {
    await interaction.editReply(broadcastCard("This command can only be used inside a server.", PANEL_COLORS.danger));
    return;
  }
  if (!bridge) {
    await interaction.editReply(broadcastCard("The game chat bridge is off (RABBITMQ_URL and CHAT_BRIDGE_ROUTES).", PANEL_COLORS.danger));
    return;
  }
  if (!storage) {
    await interaction.editReply(broadcastCard("Broadcasts are logged in the bot's database, which isn't set up (`DATABASE_URL`).", PANEL_COLORS.danger));
    return;
  }
  const action = interaction.options.getString("action", true) as (typeof ACTIONS)[number];
  if (!ACTIONS.includes(action)) {
    await interaction.editReply(broadcastCard("Unknown action. Refresh Discord's command list and try again.", PANEL_COLORS.danger));
    return;
  }

  if (action === "history") {
    try {
      const records = await storage.recent(interaction.guildId, 10);
      await interaction.editReply(broadcastCard(records.length ? records.map(historyLine).join("\n") : "No broadcasts have been sent yet.", PANEL_COLORS.accent));
    } catch (error: unknown) {
      interaction.client.logger.warn("Unable to read the game chat broadcast log.", error);
      await interaction.editReply(broadcastCard("The broadcast log could not be read right now. Please try again shortly.", PANEL_COLORS.warning));
    }
    return;
  }

  const guild = interaction.guild;
  // Mentions, channels and emoji typed in the option read as names in game chat, as for relayed Discord messages.
  const text = cleanBroadcastText(readableForGame(interaction.options.getString("message") ?? "", {
    member: (id) => guild?.members.cache.get(id)?.displayName ?? interaction.client.users.cache.get(id)?.displayName,
    channel: (id) => guild?.channels.cache.get(id)?.name,
    role: (id) => guild?.roles.cache.get(id)?.name,
  })).slice(0, BROADCAST_MAX);
  if (!text) {
    await interaction.editReply(broadcastCard("Write the `message` players should see.", PANEL_COLORS.warning));
    return;
  }
  const maps = bridge.gameMaps();
  if (!maps.length) {
    await interaction.editReply(broadcastCard("No game chat is bridged to this server, so there is nowhere to send. Check CHAT_BRIDGE_ROUTES.", PANEL_COLORS.danger));
    return;
  }
  const line = broadcastLine(text);
  const token = holdBroadcast({ userId: interaction.user.id, guildId: interaction.guildId, line, text, maps });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${BROADCAST_SEND_PREFIX}${token}`).setStyle(ButtonStyle.Danger).setLabel("Send to game chat"),
    new ButtonBuilder().setCustomId(`${BROADCAST_CANCEL_PREFIX}${token}`).setStyle(ButtonStyle.Secondary).setLabel("Cancel"),
  );
  await interaction.editReply(broadcastCard([
    "Players will see this in game chat:",
    `\`\`\`\n${line.replaceAll("```", "'''")}\n\`\`\``,
    `Maps: ${maps.join(", ")}`,
    "-# Nothing is sent until you press Send. The button works for you only, once, for 5 minutes. Every broadcast is logged.",
  ].join("\n"), PANEL_COLORS.warning, [row]));
}

export const groupedAction = { data, execute };
