import { ChatInputCommandInteraction, CommandInteraction } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installInteractionLocalization, interactionLanguage } from "../../../src/support/i18n/localizeInteractions.js";

const INSTALLED = Symbol.for("arrakis.i18n.interactions");
const registry = globalThis as Record<symbol, unknown>;
const originalReply = Object.getOwnPropertyDescriptor(CommandInteraction.prototype, "reply")!;

afterEach(() => {
  Object.defineProperty(CommandInteraction.prototype, "reply", originalReply);
  delete registry[INSTALLED];
});

function fakeInteraction(locale: string, guildLocale: string | null = null): ChatInputCommandInteraction {
  const interaction = Object.create(ChatInputCommandInteraction.prototype) as ChatInputCommandInteraction;
  Object.defineProperty(interaction, "locale", { value: locale });
  Object.defineProperty(interaction, "guildLocale", { value: guildLocale });
  return interaction;
}

describe("installInteractionLocalization", () => {
  it("answers in the member's Discord language", async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(CommandInteraction.prototype, "reply", { configurable: true, writable: true, value: reply });
    delete registry[INSTALLED];
    expect(installInteractionLocalization({})).toBe(true);

    await fakeInteraction("de").reply({ content: "Nothing is playing right now.", flags: 64 });
    await fakeInteraction("en-US").reply("Nothing is playing right now.");
    await fakeInteraction("sv-SE", "fr").reply("Nothing is playing right now.");
    await fakeInteraction("es-419").reply("Nothing is playing right now.");

    expect(reply).toHaveBeenNthCalledWith(1, { content: "Gerade läuft nichts.", flags: 64 });
    expect(reply).toHaveBeenNthCalledWith(2, "Nothing is playing right now.");
    expect(reply).toHaveBeenNthCalledWith(3, "Rien n'est en cours de lecture.");
    expect(reply).toHaveBeenNthCalledWith(4, "Ahora mismo no suena nada.");
  });

  it("can be turned off with BOT_TRANSLATIONS=false", () => {
    expect(installInteractionLocalization({ BOT_TRANSLATIONS: "false" })).toBe(false);
    expect(registry[INSTALLED]).toBeUndefined();
  });

  it("resolves the interaction language with the server fallback", () => {
    expect(interactionLanguage({ locale: "fr", guildLocale: "de" })).toBe("fr");
    expect(interactionLanguage({ locale: "sv-SE", guildLocale: "de" })).toBe("de");
    expect(interactionLanguage({ locale: "ko", guildLocale: "de" })).toBe("ko");
    expect(interactionLanguage({ locale: "sv-SE", guildLocale: "en-US" })).toBe("en");
  });
});
