import { ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SectionBuilder, SeparatorSpacingSize, type Client } from "discord.js";
import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { containsText } from "../../../shared/discord/containsText.js";
import { PANEL_COLORS, panelFooter } from "../../../shared/discord/panelStyle.js";
import type { DonationPanelConfig } from "../../../infrastructure/config/donations.js";

const PANEL_MARKER = "## Support the server";
// Heading of the first version (2.0.30), kept so the panel posted then is edited in place.
const LEGACY_PANEL_MARKER = "# 💖 Support the Server!";
const PANEL_IMAGE_NAME = "support-the-server.png";

/** Shows the page as `ko-fi.com/name` so members can read where the link goes. */
function displayUrl(url: string): string {
  const { host, pathname } = new URL(url);
  return `${host.replace(/^www\./, "")}${pathname.replace(/\/$/, "")}`;
}

function buildDonationPanel(url: string): ContainerBuilder {
  const donate = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Donate on Ko-fi").setEmoji("☕").setURL(url);
  return new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.violet)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Support the server banner")))
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) => text.setContent("Enjoying your time in our community? Consider supporting us with a donation. Every contribution, big or small, helps us keep the server running, improve our services, and keep bringing new features, events, and experiences to everyone."))
    .addTextDisplayComponents((text) => text.setContent("-# Donations are completely optional. Whether you donate or simply hang out, we're glad to have you here."))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Large))
    // Dev note: The link shows as text too, so members whose client hides buttons can still find the till.
    .addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents((text) => text.setContent(`### Donate on Ko-fi\n[${displayUrl(url)}](${url})`))
      .setButtonAccessory(donate))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(panelFooter(undefined, "Thank you for being part of our community")));
}

async function ensureDonationPanel(client: Client, config?: DonationPanelConfig): Promise<void> {
  if (!config) return;
  if (!client.user) throw new Error("Cannot create the donation panel before the Discord client is ready.");
  const channel = await client.channels.fetch(config.channelId);
  if (!channel?.isSendable()) throw new Error(`Donation panel channel ${config.channelId} is not a sendable channel.`);

  const banner = createPanelBanner({ artwork: "support", filename: PANEL_IMAGE_NAME, title: "Support the server", subtitle: "Every bit helps", detail: "Hosting • Updates • Events" });
  const files = [{ attachment: banner.attachment, name: PANEL_IMAGE_NAME, description: banner.description ?? undefined }];
  await publishPersistentPanel(client, channel, "donation", {
    matches: (message) => containsText(message.components, PANEL_MARKER) || containsText(message.components, LEGACY_PANEL_MARKER),
    payload: { components: [buildDonationPanel(config.url)], files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } },
  });
}

export { buildDonationPanel, ensureDonationPanel };
