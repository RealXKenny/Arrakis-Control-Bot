import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client } from "discord.js";

import { TRANSLATE_ANNOUNCEMENT_ID } from "../../system/dashboardJobs.js";
import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { containsText } from "../../../shared/discord/containsText.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { TRANSLATE_LABEL } from "../../../shared/discord/translateButton.js";

const PANEL_MARKER = "# 👋・WELCOME TO CRIMSON SKIES";
const PANEL_IMAGE_NAME = "crimson-skies-welcome.png";

/** Fixed Crimson Skies channels the welcome panel sends new members to, as the FAQ does. */
const CHANNELS = {
  rules: "1538602111951175791",
  roles: "1539717619584864398",
  connect: "1581840130694455386",
  settings: "1539717593164947548",
  link: "1540105536526356611",
  faq: "1539717880256536639",
  tickets: "1547327929086775376",
};

function buildWelcomePanel(guildId: string): ContainerBuilder {
  const link = (label: string, emoji: string, channelId: string) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setEmoji(emoji).setURL(`https://discord.com/channels/${guildId}/${channelId}`);
  return new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Crimson Skies welcome banner")))
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) => text.setContent("A **North American, self-hosted Dune: Awakening server** for exploring, building, trading and surviving Arrakis together.\n**PvE, with PvP in the Deep Desert.**"))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`### 🚪 GET STARTED\n1️⃣ Read <#${CHANNELS.rules}>\n2️⃣ Pick your roles in <#${CHANNELS.roles}>\n3️⃣ See how to connect in <#${CHANNELS.connect}>\n4️⃣ Add our player settings from <#${CHANNELS.settings}>\n5️⃣ Link your game account in <#${CHANNELS.link}>`))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`### 🧭 NEED SOMETHING?\nQuestions are answered in <#${CHANNELS.faq}>. For staff help, open a ticket in <#${CHANNELS.tickets}>.`))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(link("Rules", "📜", CHANNELS.rules), link("FAQ", "❓", CHANNELS.faq), link("Link account", "🔗", CHANNELS.link), link("Get help", "🎫", CHANNELS.tickets)))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(TRANSLATE_ANNOUNCEMENT_ID).setStyle(ButtonStyle.Secondary).setEmoji("🌐").setLabel(TRANSLATE_LABEL)))
    .addTextDisplayComponents((text) => text.setContent("-# Crimson Skies • Dune: Awakening Community Server"));
}

/** Keeps the welcome panel in `WELCOME_PANEL_CHANNEL_ID`, editing the one that is there. */
async function ensureWelcomePanel(client: Client, channelId?: string | null): Promise<void> {
  if (!channelId) return;
  if (!client.user) throw new Error("Cannot create the welcome panel before the Discord client is ready.");
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isSendable() || !("guildId" in channel) || !channel.guildId) throw new Error(`Welcome panel channel ${channelId} is not a sendable server channel.`);
  const banner = createPanelBanner({ artwork: "welcome", filename: PANEL_IMAGE_NAME, title: "Crimson Skies", subtitle: "Welcome to Arrakis", detail: "Explore • Build • Trade • Survive" });
  await publishPersistentPanel(client, channel, "welcome", {
    matches: (message) => containsText(message.components, PANEL_MARKER),
    payload: {
      components: [buildWelcomePanel(channel.guildId)],
      files: [{ attachment: banner.attachment, name: PANEL_IMAGE_NAME, description: banner.description ?? undefined }],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    },
  });
}

export { buildWelcomePanel, ensureWelcomePanel };
