import { ComponentType } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { AiMessageTranslator, cleanAnswer } from "../../../../src/modules/community/translation/aiMessageTranslator.js";
import { googleTranslateRow, translateCommandNames, translateMessage, type Reply } from "../../../../src/modules/community/translation/messageTranslation.js";
import { DISCORD_LOCALES } from "../../../../src/shared/i18n/languages.js";

function model(answer: string | null, ready = true) {
  return { ready, generate: vi.fn().mockResolvedValue(answer) };
}

const textOf = (replies: Reply[]): string => replies.flatMap((reply) => reply.components)
  .map((component) => (component.type === ComponentType.TextDisplay ? component.content : "")).join("\n");
const linkOf = (replies: Reply[]): string | undefined => {
  const row = replies[0]!.components.find((component) => component.type === ComponentType.ActionRow);
  return row && "components" in row ? (row.components[0] as { url?: string }).url : undefined;
};

describe("Translate message app command", () => {
  it("names itself in every language the bot speaks, within Discord's 32-character limit", () => {
    const names = translateCommandNames();
    expect(Object.keys(names).sort()).toEqual(Object.values(DISCORD_LOCALES).flat().sort());
    expect(names.de).toBe("Übersetzen");
    expect(Object.values(names).every((name) => name.length > 0 && name.length <= 32)).toBe(true);
  });

  it("translates a member's message with the AI model into the clicker's language", async () => {
    const ai = model("Hallo, wer kommt mit in die Tiefe Wüste?");
    const replies = await translateMessage("de", { content: "Hi, who's coming to the Deep Desert?" }, new AiMessageTranslator(ai));
    expect(textOf(replies)).toContain("Hallo, wer kommt mit in die Tiefe Wüste?");
    expect(textOf(replies)).toContain("-# Vom KI-Modell des Bots übersetzt");
    expect(ai.generate).toHaveBeenCalledOnce();
    expect(ai.generate.mock.calls[0]![0].system).toContain("German");
    expect(ai.generate.mock.calls[0]![0].message).toBe("Hi, who's coming to the Deep Desert?");
  });

  it("translates the bot's own posts from the catalog without the AI model", async () => {
    const ai = model("unused");
    const replies = await translateMessage("de", { author: { id: "bot" }, content: "Nothing is playing right now." }, new AiMessageTranslator(ai), "bot");
    expect(textOf(replies)).not.toContain("Nothing is playing right now.");
    expect(ai.generate).not.toHaveBeenCalled();
  });

  it("never runs members' messages through the catalog's patterns", async () => {
    const ai = model("Tempête dans 2 heures");
    const replies = await translateMessage("fr", { author: { id: "member" }, content: "Storm in 2 hours" }, new AiMessageTranslator(ai), "bot");
    expect(ai.generate).toHaveBeenCalledOnce();
    expect(textOf(replies)).toContain("Tempête dans 2 heures");
  });

  it("translates into English for English speakers, too", async () => {
    const ai = model("Who wants to farm spice?");
    const replies = await translateMessage("en", { content: "Wer will Spice farmen?" }, new AiMessageTranslator(ai));
    expect(textOf(replies)).toContain("Who wants to farm spice?");
    expect(ai.generate.mock.calls[0]![0].system).toContain("into English");
  });

  it("offers a Google Translate link when the AI model is off", async () => {
    const replies = await translateMessage("fr", { content: "Storm in 2 hours" }, undefined);
    expect(textOf(replies)).toContain("CHATBOT_AI");
    expect(linkOf(replies)).toBe("https://translate.google.com/?sl=auto&tl=fr&op=translate&text=Storm%20in%202%20hours");
  });

  it("says the model is busy and still offers the link when it gives no answer", async () => {
    const replies = await translateMessage("pt-BR", { content: "See you at the base" }, new AiMessageTranslator(model(null)));
    expect(textOf(replies)).toContain("ocupado");
    expect(linkOf(replies)).toContain("tl=pt&");
  });

  it("answers plainly for a message with no text, such as a picture", async () => {
    const replies = await translateMessage("de", { content: "", embeds: [] }, new AiMessageTranslator(model("x")));
    expect(textOf(replies)).toBe("Diese Nachricht enthält keinen Text zum Übersetzen.");
  });

  it("leaves the link out when the message is too long for a button URL", () => {
    expect(googleTranslateRow("de", "spice ".repeat(200))).toBeNull();
  });

  it("splits a long translation into replies under Discord's text limit", async () => {
    const long = Array.from({ length: 3 }, (_, index) => `${index}`.repeat(3_000)).join("\n\n");
    const replies = await translateMessage("de", { content: "long" }, new AiMessageTranslator(model(long)));
    expect(replies.length).toBeGreaterThan(1);
    for (const reply of replies) expect(textOf([reply]).length).toBeLessThanOrEqual(4_000);
  });

  it("reuses a finished translation and retries a failed one", async () => {
    const ai = model("Hallo");
    const translator = new AiMessageTranslator(ai);
    await translator.translate("de", "Hello");
    await translator.translate("de", "Hello");
    expect(ai.generate).toHaveBeenCalledOnce();

    const failing = model(null);
    const retrying = new AiMessageTranslator(failing);
    await retrying.translate("de", "Hello");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await retrying.translate("de", "Hello");
    expect(failing.generate).toHaveBeenCalledTimes(2);
  });

  it("does not call a model that is not ready", async () => {
    const ai = model("Hallo", false);
    expect(await new AiMessageTranslator(ai).translate("de", "Hello")).toBeNull();
    expect(ai.generate).not.toHaveBeenCalled();
  });

  it("strips labels and quotes small models wrap around answers", () => {
    expect(cleanAnswer("Translation: Hallo")).toBe("Hallo");
    expect(cleanAnswer("\"Hallo zusammen\"")).toBe("Hallo zusammen");
    expect(cleanAnswer("Er sagte \"Hallo\" und ging")).toBe("Er sagte \"Hallo\" und ging");
  });
});
