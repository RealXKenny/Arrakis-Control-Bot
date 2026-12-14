import { ChatInputCommandInteraction, ContainerBuilder, SlashCommandBuilder } from "discord.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "profile", title: "Member profile", subtitle: "Discord account", detail: "Arrakis Control" };


const ACCENT_COLOR = PANEL_COLORS.accent;

const formatDiscordTimestamp = (date: Date | null | undefined, fallback = "Not available"): string => (date ? `<t:${Math.floor(date.getTime() / 1000)}:F>` : fallback);

const command = {
  data: new SlashCommandBuilder()
    .setName("userinfo")
    .setDescription("Display information about a Discord member.")
    .addUserOption((option) => option.setName("user").setDescription("Member to inspect.")),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const user = interaction.options.getUser("user") ?? interaction.user;

    // The interaction already carries the selected member, so no REST call runs before the reply.
    const resolved = interaction.options.getUser("user") ? interaction.options.getMember("user") : interaction.member;
    const member = resolved && "joinedAt" in resolved ? resolved : interaction.guild?.members.cache.get(user.id) ?? null;

    const createdAt = formatDiscordTimestamp(user.createdAt);
    const joinedAt = formatDiscordTimestamp(member?.joinedAt);

    const card = new ContainerBuilder()
      .setAccentColor(ACCENT_COLOR)

      .addTextDisplayComponents((text) => text.setContent(`## 👤 User Information\n**${user.tag}**`))

      .addTextDisplayComponents((text) => text.setContent([`**User ID:** \`${user.id}\``, `**Account created:** ${createdAt}`, `**Joined this server:** ${joinedAt}`, `**Bot account:** ${user.bot ? "Yes" : "No"}`].join("\n")));

    await interaction.reply({
      ...createV2Response([card], [], RESPONSE_BANNER),
      allowedMentions: {
        parse: [],
      },
    });
  },
};




export const groupedAction = command;
