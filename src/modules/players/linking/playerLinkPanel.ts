import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client } from "discord.js";

import { containsText } from "../../../shared/discord/containsText.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";


const PANEL_MARKER = "# Link Account";
const PANEL_IMAGE_NAME = "dune-player-link.png";

function buildPlayerLinkPanel(): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Dune desert landscape for character linking")))
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) => text.setContent("Link your Discord account to your Dune account.\n\nYou must be online before you can receive a verification code.\n\nPlaying a new character? Press Switch Character to move your link to it. Your roles and bank stay with you."))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder().setCustomId("player-link").setLabel("Link Account").setStyle(ButtonStyle.Primary),

        // #65: moves an existing link to another character in one verification.
        new ButtonBuilder().setCustomId("player-switch").setLabel("Switch Character").setStyle(ButtonStyle.Secondary),

        new ButtonBuilder().setCustomId("player-unlink").setLabel("Unlink Account").setStyle(ButtonStyle.Danger),
      ),
    );
}

async function ensurePlayerLinkPanel(client: Client, channelId?: string | null): Promise<void> {
  if (!channelId) {
    return;
  }

  if (!client.user) {
    throw new Error("Cannot create player link panel before the Discord client is ready.");
  }

  const channel = await client.channels.fetch(channelId);

  if (!channel || !channel.isSendable()) {
    throw new Error(`Panel channel ${channelId} is not a sendable channel.`);
  }

  await publishPersistentPanel(client, channel, "player-link", {
    matches: (message) => containsText(message.components, PANEL_MARKER),
    payload: { components: [buildPlayerLinkPanel()], files: [createPlayerLinkBanner()], flags: MessageFlags.IsComponentsV2 },
  });
}

function createPlayerLinkBanner() {
  return createPanelBanner({
    artwork: "player-link",
    filename: PANEL_IMAGE_NAME,
    title: "Link Account",
    subtitle: "Connect your account",
    detail: "Link your account to get started",
  });
}

export { buildPlayerLinkPanel, ensurePlayerLinkPanel };
