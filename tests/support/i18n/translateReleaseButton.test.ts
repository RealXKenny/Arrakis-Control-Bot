import { ComponentType, MessageFlags, type ButtonInteraction } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { handleTranslateRelease } from "../../../src/interaction-handlers/system/translation/translate-release-button.js";

function press(locale: string, customId: string, getTranslatedRelease = vi.fn()) {
  const interaction = {
    locale, guildLocale: "en-US", customId,
    client: { dashboardChangelog: { origin: "https://dashboard.example", getTranslatedRelease } },
    reply: vi.fn().mockResolvedValue(undefined), deferReply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined), followUp: vi.fn().mockResolvedValue(undefined),
  };
  return { interaction, run: () => handleTranslateRelease(interaction as unknown as ButtonInteraction), getTranslatedRelease };
}

describe("release Translate button", () => {
  it("shows a German member the dashboard's German notes privately", async () => {
    const getTranslatedRelease = vi.fn().mockResolvedValue({ project: "bot", version: "2.0.15", language: "de", sections: [{ title: "Neu", items: ["Etwas Neues."] }], englishSections: [{ title: "Added", items: ["Something new."] }] });
    const { interaction, run } = press("de", "translate-release:bot:2.0.15", getTranslatedRelease);
    await run();
    expect(getTranslatedRelease).toHaveBeenCalledWith("bot", "2.0.15", "de");
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    const payload = interaction.editReply.mock.calls[0]![0] as { components: Array<{ type: number; content: string }> };
    expect(payload.components[0]).toMatchObject({ type: ComponentType.TextDisplay });
    expect(payload.components[0]!.content).toContain("### ✨ Neu\n- Etwas Neues.");
  });

  it("tells English members the post is already English, without asking the dashboard", async () => {
    const { interaction, run, getTranslatedRelease } = press("en-US", "translate-release:bot:2.0.15");
    await run();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("already in English") }));
    expect(getTranslatedRelease).not.toHaveBeenCalled();
  });

  it("says the notes are unavailable when the dashboard can't be read", async () => {
    const { interaction, run } = press("ja", "translate-release:dashboard:2.0.15", vi.fn().mockRejectedValue(new Error("down")));
    await run();
    expect(interaction.editReply).toHaveBeenCalledWith({ content: "The release notes are unavailable right now. Please try again shortly." });
  });
});
