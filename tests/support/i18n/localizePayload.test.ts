import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, EmbedBuilder, MessagePayload, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { describe, expect, it } from "vitest";

import { localizeChoices, localizeMessagePayload, localizeModal } from "../../../src/support/i18n/localizePayload.js";

describe("localizeMessagePayload", () => {
  it("leaves English payloads untouched", () => {
    const payload = { content: "Nothing is playing right now." };
    expect(localizeMessagePayload("en", payload)).toBe(payload);
  });

  it("translates string replies and content", () => {
    expect(localizeMessagePayload("de", "Nothing is playing right now.")).toBe("Gerade läuft nichts.");
    expect(localizeMessagePayload("fr", { content: "Nothing is playing right now.", flags: 64 })).toEqual({ content: "Rien n'est en cours de lecture.", flags: 64 });
  });

  it("translates Components V2 text, labels and placeholders but never identifiers", () => {
    const container = new ContainerBuilder().addTextDisplayComponents((text) => text.setContent("## Your reminders\nNothing here"));
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("Lock Room").setLabel("Lock Room").setStyle(ButtonStyle.Secondary));
    const menu = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("menu").setPlaceholder("Choose a member")
      .addOptions({ label: "All categories", value: "All categories", description: "Unknown item" }));
    const result = localizeMessagePayload("de", { components: [container, row, menu] }) as unknown as { components: Array<Record<string, unknown>> };
    const json = JSON.stringify(result.components);
    expect(json).toContain("## Deine Erinnerungen\\nNothing here");
    expect(json).toContain("\"label\":\"Raum sperren\"");
    expect(json).toContain("\"custom_id\":\"Lock Room\"");
    expect(json).toContain("\"placeholder\":\"Mitglied wählen\"");
    expect(json).toContain("\"label\":\"Alle Kategorien\"");
    expect(json).toContain("\"value\":\"All categories\"");
    expect(json).toContain("\"description\":\"Unbekannter Gegenstand\"");
  });

  it("translates embed titles, descriptions, footers and field names and values", () => {
    const embed = new EmbedBuilder().setTitle("Dune status").setDescription("No data reported.").setFooter({ text: "Not available" })
      .addFields({ name: "Game servers", value: "No data reported." });
    const result = localizeMessagePayload("fr", { embeds: [embed] }) as unknown as { embeds: Array<Record<string, unknown>> };
    expect(result.embeds[0]).toMatchObject({
      title: "État de Dune",
      description: "Aucune donnée signalée.",
      footer: { text: "Non disponible" },
      fields: [{ name: "Serveurs de jeu", value: "Aucune donnée signalée." }],
    });
  });

  it("keeps English when a translation would exceed Discord's limits", () => {
    const long = Array.from({ length: 70 }, () => "Your voice room was closed.").join("\n");
    expect(localizeMessagePayload("de", long)).toBe(long);
    const container = new ContainerBuilder().addTextDisplayComponents((text) => text.setContent(Array.from({ length: 140 }, () => "Your voice room was closed.").join("\n")));
    const payload = { components: [container] };
    expect((localizeMessagePayload("de", payload) as { components: unknown[] }).components).toBe(payload.components);
  });

  it("passes prepared message payloads through", () => {
    const prepared = Object.create(MessagePayload.prototype) as MessagePayload;
    expect(localizeMessagePayload("de", prepared)).toBe(prepared);
  });
});

describe("localizeModal and localizeChoices", () => {
  it("translates modal titles and input labels", () => {
    const modal = new ModalBuilder().setCustomId("voice-rename").setTitle("Rename Your Room").addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId("name").setLabel("Room name").setStyle(TextInputStyle.Short)),
    );
    const json = JSON.stringify(localizeModal("de", modal));
    expect(json).toContain("\"title\":\"Raum umbenennen\"");
    expect(json).toContain("\"label\":\"Raumname\"");
    expect(json).toContain("\"custom_id\":\"voice-rename\"");
  });

  it("translates autocomplete choice names and keeps their values", () => {
    expect(localizeChoices("fr", [{ name: "All categories", value: "all" }])).toEqual([{ name: "Toutes les catégories", value: "all" }]);
  });
});
