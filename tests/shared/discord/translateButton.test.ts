import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, ContainerBuilder, EmbedBuilder, MessageFlags } from "discord.js";
import { describe, expect, it } from "vitest";

import { TRANSLATE_POST_ID, postText, translatedPost, withTranslateButton } from "../../../src/shared/discord/translateButton.js";

const buttonIds = (components: readonly unknown[] | undefined): string[] =>
  JSON.stringify((components ?? []).map((component) => (component as { toJSON?: () => unknown }).toJSON?.() ?? component)).match(/"custom_id":"[^"]+"/g) ?? [];

describe("withTranslateButton", () => {
  it("adds one Translate button under a Components V2 post", () => {
    const payload = { components: [new ContainerBuilder().addTextDisplayComponents((text) => text.setContent("## Community rules"))], flags: MessageFlags.IsComponentsV2 };
    const decorated = withTranslateButton(payload);
    expect(buttonIds(decorated.components)).toEqual([`"custom_id":"${TRANSLATE_POST_ID}"`]);
    expect(withTranslateButton(decorated)).toBe(decorated);
  });

  it("adds the button to plain content posts such as storm pings", () => {
    const decorated = withTranslateButton<{ content: string; components?: unknown[] }>({ content: "Storm" });
    expect(decorated.components).toHaveLength(1);
  });

  it("leaves the post alone when there is no room left", () => {
    const rows = Array.from({ length: 5 }, (_, index) => new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`b${index}`).setLabel("x").setStyle(ButtonStyle.Primary)));
    const legacy = { components: rows };
    expect(withTranslateButton(legacy)).toBe(legacy);
    const full = new ContainerBuilder();
    for (let index = 0; index < 38; index++) full.addTextDisplayComponents((text) => text.setContent(`line ${index}`));
    const v2 = { components: [full], flags: MessageFlags.IsComponentsV2 };
    expect(withTranslateButton(v2)).toBe(v2);
  });
});

describe("translated posts", () => {
  const message = {
    content: "",
    embeds: [new EmbedBuilder().setTitle("Dune status").setDescription("No data reported.").toJSON()],
    components: [
      new ContainerBuilder()
        .addTextDisplayComponents((text) => text.setContent("## Welcome aboard!"))
        .addActionRowComponents((row) => row.addComponents(new ButtonBuilder().setCustomId("member-captcha").setLabel("Verify").setStyle(ButtonStyle.Primary)))
        .toJSON(),
      { type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, custom_id: TRANSLATE_POST_ID, label: "Translate", style: ButtonStyle.Secondary }] },
    ],
  };

  it("reads content, embeds and text displays but not buttons", () => {
    expect(postText(message)).toEqual(["### Dune status\nNo data reported.", "## Welcome aboard!"]);
  });

  it("translates the readable text into the member's language", () => {
    expect(translatedPost("de", message)).toEqual(["### Dune-Status\nKeine Daten gemeldet.\n\n## Willkommen an Bord!"]);
    expect(translatedPost("fr", message)[0]).toContain("## Bienvenue à bord !");
  });

  it("translates the community rules panel", () => {
    const rules = { components: [{ type: ComponentType.TextDisplay, content: "## Community rules" }] };
    expect(translatedPost("fr", rules)).toEqual(["## Règles de la communauté"]);
  });
});
