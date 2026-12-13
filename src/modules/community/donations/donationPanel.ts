import { ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client } from "discord.js";
import { publishPersistentPanel } from "../../panels/persistentPanel";
import { createPanelBanner } from "../../../shared/discord/imageFactory";
import { containsText } from "../../../shared/discord/containsText";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle";
import type { DonationPanelConfig } from "../../../infrastructure/config/donations";

const PANEL_MARKER = "# 💖 Support the Server!";
const PANEL_IMAGE_NAME = "support-the-server.png";

function buildDonationPanel(url: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Support the server banner")))
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) => text.setContent("Enjoying your time in our community? Consider supporting us with a donation! Every contribution, big or small, helps us keep the server running, improve our services, and continue bringing new features, events, and experiences to everyone.\n\nDonations are completely optional, and we appreciate every bit of support. Whether you donate or simply hang out and be part of our community, we're glad to have you here!"))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    // Dev note: The link shows as text too, so members whose client hides buttons can still find the till.
    .addTextDisplayComponents((text) => text.setContent(`☕ **Want to support us?**\n${url}`))
    .addActionRowComponents((row) => row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Donate on Ko-fi").setEmoji("☕").setURL(url)))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent("**Thank you for being part of our community!** ❤️"));
}

async function ensureDonationPanel(client: Client, config?: DonationPanelConfig): Promise<void> {
  if (!config) return;
  if (!client.user) throw new Error("Cannot create the donation panel before the Discord client is ready.");
  const channel = await client.channels.fetch(config.channelId);
  if (!channel?.isSendable()) throw new Error(`Donation panel channel ${config.channelId} is not a sendable channel.`);

  const banner = createPanelBanner({ artwork: "welcome", filename: PANEL_IMAGE_NAME, title: "Support the Server", subtitle: "Every bit helps", detail: "Thank you for being part of our community" });
  const files = [{ attachment: banner.attachment, name: PANEL_IMAGE_NAME, description: banner.description ?? undefined }];
  await publishPersistentPanel(client, channel, "donation", {
    matches: (message) => containsText(message.components, PANEL_MARKER),
    payload: { components: [buildDonationPanel(config.url)], files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } },
  });
}

export { buildDonationPanel, ensureDonationPanel };
