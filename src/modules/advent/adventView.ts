import { ButtonBuilder, ButtonStyle, ContainerBuilder, SeparatorSpacingSize } from "discord.js";

import type { AdventSnapshot } from "../../infrastructure/http/dashboard/DashboardAdventClient.js";

const CHRISTMAS_RED = 0xc8323c;
const quantity = (value: number) => value.toLocaleString("en-US");
const seconds = (ms: number) => Math.floor(ms / 1000);

/**
 * `/advent`: today's door, when the next one opens, the gifts behind the doors opened so far, and a link to claim them
 * on the dashboard. Gifts of doors that have not opened are never shown (the dashboard does not send them).
 */
function buildAdventView(snapshot: AdventSnapshot, origin: string): ContainerBuilder {
  const lines: string[] = [];
  if (!snapshot.enabled) lines.push("The advent calendar is turned off on this server.");
  else if (snapshot.phase === "upcoming") lines.push(`The first door opens <t:${seconds(snapshot.startsAt)}:F>.`);
  else if (snapshot.phase === "ended") lines.push("This year's calendar has ended. See you next December!");
  else {
    const today = snapshot.gifts.find((gift) => gift.day === snapshot.opened);
    if (today) lines.push(`🎁 Door ${today.day} is open: ${today.name} × ${quantity(today.quantity)}`);
    lines.push(snapshot.nextOpensAt ? `⏰ Next door opens <t:${seconds(snapshot.nextOpensAt)}:R>.` : "Every door is open. Merry Christmas!");
    const earlier = snapshot.gifts.filter((gift) => gift.day !== snapshot.opened);
    if (earlier.length) {
      lines.push("", "**Still open:**");
      for (const gift of earlier) lines.push(`- Door ${gift.day}: ${gift.name} × ${quantity(gift.quantity)}`);
    }
    lines.push("", "Claim your gifts on the dashboard. Each one arrives within a minute or two of logging out of the game.");
  }
  const container = new ContainerBuilder()
    .setAccentColor(CHRISTMAS_RED)
    .addTextDisplayComponents((display) => display.setContent("## 🎄 Arrakis Advent Calendar\n-# A free in-game gift behind every door, December 1 to 25"))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((display) => display.setContent(lines.join("\n")));
  if (snapshot.stale) container.addTextDisplayComponents((display) => display.setContent("-# The dashboard could not be reached just now, so this may be out of date."));
  return container.addActionRowComponents((row) => row.addComponents(
    new ButtonBuilder().setLabel("Open the advent calendar").setEmoji("🎄").setStyle(ButtonStyle.Link).setURL(`${origin}/advent`),
  ));
}

export { buildAdventView };
