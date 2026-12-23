import { ContainerBuilder } from "discord.js";
import { SeparatorSpacingSize } from "discord.js";
import { truncateDiscordText } from "./discordLimits.js";

/** A titled card with its lines underneath. */
export function titledCard(title: string, lines: readonly string[], accent: number): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(lines.join("\n"), 3_000)));
}
