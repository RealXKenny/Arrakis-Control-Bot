import { ComponentType, MessageFlags, MessagePayload } from "discord.js";
import { describe, expect, it } from "vitest";

import { installPanelMessages, messageText, panelOptions, plainMessage } from "../../src/shared/discord/panelMessages.js";

const row = { type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, style: 2, custom_id: "a", label: "A" }] };
const isPanel = (options: Record<string | symbol, unknown>): boolean => Boolean(Number(options.flags ?? 0) & MessageFlags.IsComponentsV2);

describe("text messages as panels", () => {
  it("puts text and its buttons inside one panel, keeping ephemeral and mentions", () => {
    const result = panelOptions({ content: "Saved.", components: [row], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    expect(result.content).toBeNull();
    expect(Number(result.flags) & MessageFlags.Ephemeral).toBeTruthy();
    expect(result.allowedMentions).toEqual({ parse: [] });
    expect(messageText({ content: "", components: result.components as unknown[] })).toBe("Saved.");
  });

  it("keeps the text when only the buttons change, and the buttons when only the text changes", () => {
    const sent = panelOptions({ content: "Pick one", components: [row] }).components as unknown[];
    const cleared = panelOptions({ components: [] }, sent);
    expect(messageText({ components: cleared.components as unknown[] })).toBe("Pick one");
    expect(JSON.stringify(cleared.components)).not.toContain("custom_id");
    expect(JSON.stringify(panelOptions({ content: "Done" }, sent).components)).toContain("custom_id");
  });

  it("leaves embeds, files, hand-built panels, webhook personas and opted-out sends alone", () => {
    for (const options of [{ content: "x", embeds: [{}] }, { content: "x", files: [{}] }, { content: "x", components: [{ type: ComponentType.Container }] }, { content: "x", username: "Chani" }, plainMessage({ content: "x" }), { components: [row] }]) {
      expect(isPanel(panelOptions(options))).toBe(false);
    }
  });

  it("applies to everything discord.js sends once installed", () => {
    installPanelMessages();
    const target = { client: { options: { jsonTransformer: (value: unknown) => value, enforceNonce: false, allowedMentions: undefined } } };
    const payload = MessagePayload.create(target as never, "Hello") as unknown as { resolveBody(): { body: { content: unknown; flags: number } } };
    const { body } = payload.resolveBody();
    expect(body.content).toBeFalsy();
    expect(body.flags & MessageFlags.IsComponentsV2).toBeTruthy();
  });
});
