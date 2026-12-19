import { container } from "@sapphire/framework";
import { ChatInputCommandInteraction, ContainerBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import { scopedLogger } from "../../../client/logger.js";
import { linkStatusLines, readLinkStatus } from "../../../modules/players/linking/linkStatus.js";
import { HISTORY_SHOWN, linkHistoryLines } from "../../../modules/players/linking/linkSwitch.js";
import { withDeadline } from "../../../shared/async/withDeadline.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";

/** How long the staff link check may wait for the Console before the card says it is unavailable. */
const LINK_CHECK_DEADLINE_MS = 5_000;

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

    // Link status (#112) is for staff only: the character name is private, so staff get the whole card privately.
    const staff = hasStaffRole(await resolveActingMember(interaction));
    if (staff) await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const card = new ContainerBuilder()
      .setAccentColor(ACCENT_COLOR)

      .addTextDisplayComponents((text) => text.setContent(`## 👤 User Information\n**${user.tag}**`))

      .addTextDisplayComponents((text) => text.setContent([`**User ID:** \`${user.id}\``, `**Account created:** ${createdAt}`, `**Joined this server:** ${joinedAt}`, `**Bot account:** ${user.bot ? "Yes" : "No"}`].join("\n")));

    if (!staff) {
      await interaction.reply({ ...createV2Response([card], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
      return;
    }

    const { discordAdapter, playerLinkRecords } = container.client;
    if (!user.bot && discordAdapter) {
      const log = scopedLogger(container.logger, "USERINFO");
      const status = await readLinkStatus(user.id, {
        // Read as the inspected member, the way the adapter identifies a Discord account's link.
        readPlayer: (userId) => withDeadline(discordAdapter.getCurrentPlayer({ userId, commandName: "userinfo" }), LINK_CHECK_DEADLINE_MS),
        records: playerLinkRecords ?? null,
        warn: (message) => log.warn(message),
      });
      card.addTextDisplayComponents((text) => text.setContent(["### 🔗 Link status (staff only)", ...linkStatusLines(status)].join("\n")));
    }
    const { playerLinkHistory } = container.client;
    if (!user.bot && playerLinkHistory) {
      // Link history (#65): the newest changes made through the bot. A failed read leaves the section out.
      const history = await playerLinkHistory.recent(user.id, HISTORY_SHOWN).catch((error: unknown) => {
        scopedLogger(container.logger, "USERINFO").warn(`Link history read failed: ${(error as Error).message}`);
        return null;
      });
      if (history) card.addTextDisplayComponents((text) => text.setContent(["### Link history (staff only)", ...linkHistoryLines(history)].join("\n")));
    }

    await interaction.editReply({ ...createV2Response([card], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
  },
};




export const groupedAction = command;
