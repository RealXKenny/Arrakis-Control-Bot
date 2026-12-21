import { Collection, ContainerBuilder, type Client, type Message } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { LEGACY_PANEL_MARKER, removeVerificationPanel } from "../../../../src/modules/community/verification/verificationPanel.js";
import { createPanelStorage } from "../../../helpers/panelStorage.js";

function message(id: string, authorId: string, text: string): Message & { delete: ReturnType<typeof vi.fn> } {
  const components = [new ContainerBuilder().addTextDisplayComponents((display) => display.setContent(text)).toJSON()];
  return { id, author: { id: authorId }, webhookId: null, components, delete: vi.fn(() => Promise.resolve()) } as unknown as Message & { delete: ReturnType<typeof vi.fn> };
}

function setup(messages: Message[]) {
  const all = new Collection(messages.map((entry) => [entry.id, entry]));
  const fetch = vi.fn((options: { message?: string }) => options.message
    ? all.has(options.message) ? Promise.resolve(all.get(options.message)) : Promise.reject({ code: 10008 })
    : Promise.resolve(all));
  const channel = { id: "channel", isDMBased: () => false, isTextBased: () => true, messages: { fetch } };
  const panelStorage = createPanelStorage();
  const client = { user: { id: "bot" }, panelStorage, channels: { fetch: vi.fn(() => Promise.resolve(channel)) } } as unknown as Client;
  return { client, panelStorage };
}

describe("old verification panel removal", () => {
  it("deletes only the bot's own Verify Your Membership panel, once", async () => {
    const panel = message("1", "bot", LEGACY_PANEL_MARKER);
    const memberCopy = message("2", "member", LEGACY_PANEL_MARKER);
    const otherPanel = message("3", "bot", "## Rules");
    const { client } = setup([panel, memberCopy, otherPanel]);
    expect(await removeVerificationPanel(client, "channel")).toBe(1);
    expect(panel.delete).toHaveBeenCalledTimes(1);
    expect(memberCopy.delete).not.toHaveBeenCalled();
    expect(otherPanel.delete).not.toHaveBeenCalled();
  });

  it("uses the saved panel record and clears it", async () => {
    const panel = message("9", "bot", LEGACY_PANEL_MARKER);
    const { client, panelStorage } = setup([panel]);
    await panelStorage.withPanel("channel", "verification", (session) => session.save("9"));
    expect(await removeVerificationPanel(client, "channel")).toBe(1);
    let saved: string | null | undefined;
    await panelStorage.withPanel("channel", "verification", async (session) => { saved = (await session.get())?.messageId; });
    expect(saved).toBeNull();
  });

  it("does nothing without a channel", async () => {
    const { client } = setup([]);
    expect(await removeVerificationPanel(client, undefined)).toBe(0);
  });
});
