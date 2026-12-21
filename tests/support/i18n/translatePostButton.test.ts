import { ComponentType, MessageFlags, type ButtonInteraction } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { handleTranslatePost } from "../../../src/interaction-handlers/system/translation/translate-post-button.js";

function press(locale: string, components: unknown[]): { interaction: ButtonInteraction; reply: ReturnType<typeof vi.fn> } {
  const reply = vi.fn().mockResolvedValue(undefined);
  const interaction = { locale, guildLocale: "en-US", message: { content: "", embeds: [], components }, reply, followUp: vi.fn() } as unknown as ButtonInteraction;
  return { interaction, reply };
}

describe("Translate button", () => {
  it("shows a German member a private German copy of the post", async () => {
    const { interaction, reply } = press("de", [{ type: ComponentType.Container, components: [{ type: ComponentType.TextDisplay, content: "## Community rules" }] }]);
    await handleTranslatePost(interaction);
    const payload = reply.mock.calls[0]![0] as { components: Array<{ content: string }>; flags: number };
    expect(payload.flags).toBe(MessageFlags.Ephemeral | MessageFlags.IsComponentsV2);
    expect(payload.components[0]!.content).toContain("## Community-Regeln");
    expect(payload.components[0]!.content).toContain("Automatisch übersetzt");
  });

  it("tells English members how to get a translation", async () => {
    const { interaction, reply } = press("en-US", []);
    await handleTranslatePost(interaction);
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("already in English"), flags: MessageFlags.Ephemeral }));
  });
});
