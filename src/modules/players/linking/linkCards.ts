import { ButtonBuilder, ButtonStyle, ContainerBuilder, LabelBuilder, ModalBuilder, SeparatorSpacingSize, TextInputBuilder, TextInputStyle } from "discord.js";

import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import type { ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

/** Banner shared by every private linking and switching reply. */
const LINK_RESPONSE_BANNER: ResponseBanner = { artwork: "player-link", title: "Player linking", subtitle: "Link your character", detail: "Discord and Dune: Awakening" };

/** The longest character name the link and switch forms accept (the Console checks the name itself). */
const CHARACTER_NAME_MAX = 80;

/** The card after the Console sent a code in game, with the Verify Code button that opens `player-verify-modal`. */
function linkVerificationCard(message: string | null | undefined, note?: string): ContainerBuilder {
  const card = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.success)
    .addTextDisplayComponents((text) => text.setContent("## Verification code sent"))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(message ?? "A private verification code was sent to your character in-game.", note ? 3_000 : 3_500)));
  if (note) card.addTextDisplayComponents((text) => text.setContent(note));
  return card
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents((row) => row.setComponents(new ButtonBuilder().setCustomId("player-verify").setLabel("Verify Code").setStyle(ButtonStyle.Success)));
}

/** The form that asks for the character to switch to (#65). */
function switchCharacterModal(): ModalBuilder {
  const input = new TextInputBuilder().setCustomId("character-name").setStyle(TextInputStyle.Short).setPlaceholder("Enter the exact name of your new character").setRequired(true).setMaxLength(CHARACTER_NAME_MAX);
  return new ModalBuilder().setCustomId("player-switch-modal").setTitle("Switch Dune Character").addLabelComponents(new LabelBuilder().setLabel("New character name").setTextInputComponent(input));
}

/**
 * The Console refused to send a code to the new character while the old link is in place. Shows its reason and, when
 * the member is linked, the one button that unlinks and asks for the code in the same press.
 */
function switchRefusedCard(reason: string, linkedName: string | null): ContainerBuilder {
  const card = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.warning)
    .addTextDisplayComponents((text) => text.setContent("## Switch not started"))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(reason, 1_500, "…")));
  if (!linkedName) return card;
  return card
    .addTextDisplayComponents((text) =>
      text.setContent(
        "If the game console asks you to unlink first, press Unlink and Send Code. " +
          "Your current link is removed and a code is sent to your new character in the same step. " +
          "Your roles and bank stay with you, but you have no linked character until you enter the new code.",
      ),
    )
    .addActionRowComponents((row) => row.setComponents(new ButtonBuilder().setCustomId("player-switch-unlink").setLabel("Unlink and Send Code").setStyle(ButtonStyle.Danger)));
}

export { CHARACTER_NAME_MAX, LINK_RESPONSE_BANNER, linkVerificationCard, switchCharacterModal, switchRefusedCard };
