import { ComponentType, MessageFlags, type ButtonInteraction } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { handleTranslateAnnouncement } from "../../../src/interaction-handlers/system/translation/translate-announcement-button.js";
import { AiMessageTranslator } from "../../../src/modules/community/translation/aiMessageTranslator.js";
import { buildAnnouncement } from "../../../src/modules/system/dashboardJobs.js";

function press(locale: string, translator?: AiMessageTranslator) {
  const card = buildAnnouncement("Deep Desert wipe", "The Deep Desert resets Tuesday.", undefined, [], true).toJSON();
  const interaction = {
    locale,
    guildLocale: "en-US",
    message: { content: "", embeds: [], components: [card] },
    client: { messageTranslator: translator },
    reply: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
    followUp: vi.fn().mockResolvedValue(undefined),
  };
  return interaction as typeof interaction & ButtonInteraction;
}

function model(answer: string | null) {
  return { ready: true, generate: vi.fn().mockResolvedValue(answer) };
}

describe("Translate button on dashboard announcements", () => {
  it("privately shows a member the AI translation of the title and text, without the footer", async () => {
    const ai = model("## Wipe der Tiefen Wüste\n\nDie Tiefe Wüste wird am Dienstag zurückgesetzt.");
    const interaction = press("de", new AiMessageTranslator(ai));
    await handleTranslateAnnouncement(interaction);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    const sent = ai.generate.mock.calls[0]![0] as { message: string };
    expect(sent.message).toBe("## Deep Desert wipe\n\nThe Deep Desert resets Tuesday.");
    const payload = interaction.editReply.mock.calls[0]![0] as { components: Array<{ type: number; content: string }>; flags: number; allowedMentions: unknown };
    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(payload.components.map((part) => part.content).join("\n")).toContain("Die Tiefe Wüste wird am Dienstag zurückgesetzt.");
  });

  it("asks the model once per language, however many members press it", async () => {
    const ai = model("Traduction");
    const translator = new AiMessageTranslator(ai);
    await handleTranslateAnnouncement(press("fr", translator));
    await handleTranslateAnnouncement(press("fr", translator));
    expect(ai.generate).toHaveBeenCalledTimes(1);
  });

  it("offers a Google Translate link when the AI model is off", async () => {
    const interaction = press("es-ES");
    await handleTranslateAnnouncement(interaction);
    const payload = interaction.editReply.mock.calls[0]![0] as { components: Array<{ type: number; components?: Array<{ url?: string }> }> };
    const row = payload.components.find((part) => part.type === ComponentType.ActionRow);
    expect(row?.components?.[0]?.url).toContain("https://translate.google.com/");
  });

  it("tells English members how to get a translation without asking the model", async () => {
    const ai = model("unused");
    const interaction = press("en-US", new AiMessageTranslator(ai));
    await handleTranslateAnnouncement(interaction);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("already in English"), flags: MessageFlags.Ephemeral }));
    expect(ai.generate).not.toHaveBeenCalled();
  });
});
