import { createPanelStorage } from "../../../helpers/panelStorage";
import { Collection, type Client, type MessageCreateOptions } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { BASELINE_CONFIG, announceClientConfigChange, currentEntries, describeChanges, parseIni } from "../../../../src/modules/server/information/clientConfigNotice";
import { DISCORD_LIMITS, countDisplayableText } from "../../../../src/shared/discord/discordLimits";

function setup() {
  let next = 0;
  const sent: MessageCreateOptions[] = [];
  const deleted: string[] = [];
  const messages = new Map<string, { id: string; author: { id: string }; delete: () => Promise<void> }>();
  const channel = {
    id: "server-info",
    isSendable: () => true,
    send: vi.fn((payload: MessageCreateOptions) => {
      sent.push(payload);
      const id = `notice-${++next}`;
      messages.set(id, { id, author: { id: "bot" }, delete: () => { deleted.push(id); return Promise.resolve(); } });
      return Promise.resolve({ id });
    }),
    messages: { fetch: vi.fn((id: string) => messages.has(id) ? Promise.resolve(messages.get(id)) : Promise.reject(new Error("Unknown Message"))) },
  };
  const client = { panelStorage: createPanelStorage(), user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;
  return { client, sent, deleted };
}

describe("client settings update notice", () => {
  it("splits the Landsraad Data line into separate settings", () => {
    const entries = parseIni("Game.ini", BASELINE_CONFIG);
    expect(entries["Game.ini › LandsraadSettings › m_TaskGoalAmount"]).toBe("56000");
    expect(entries["Game.ini › BuildingSettings › m_MaxNumLandclaimSegments"]).toBe("9");
  });

  it("lists added, changed and removed settings", () => {
    const lines = describeChanges({ "Game.ini › A › x": "1", "Game.ini › A › gone": "2" }, { "Game.ini › A › x": "3", "Engine.ini › B › y": "4" });
    expect(lines).toEqual([
      "✏️ `Game.ini › A › x`: `1` → `3`",
      "➕ `Engine.ini › B › y` = `4`",
      "➖ `Game.ini › A › gone` (remove it)",
    ]);
  });

  it("announces the change once, then only again after another change, keeping one notice", async () => {
    const { client, sent, deleted } = setup();
    await announceClientConfigChange(client, "server-info");
    expect(sent).toHaveLength(1);
    const text = JSON.stringify(sent[0]!.components);
    expect(text).toContain("PLAYER SETTINGS UPDATED");
    expect(text).toContain("Vehicle.MaxVehiclesPerPlayer");
    expect(text).toContain("(optional fast build)");
    expect(text).toContain("m_BaseBackupToolMapRestriction");
    expect(text).not.toContain("m_TaskGoalAmount");
    expect(countDisplayableText(JSON.parse(JSON.stringify(sent[0]!.components)) as unknown)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
    expect(sent[0]!.allowedMentions).toEqual({ parse: [] });

    await announceClientConfigChange(client, "server-info");
    expect(sent).toHaveLength(1);

    const storage = client.panelStorage!;
    await storage.withPanel("server-info", "client-config-notice", async (session) => {
      const stored = await session.get();
      const entries = { ...currentEntries(), "Engine.ini › ConsoleVariables › Vehicle.MaxVehiclesPerPlayer": "50" };
      await session.save(stored!.messageId, JSON.stringify({ version: 1, entries }));
    });
    await announceClientConfigChange(client, "server-info");
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(sent[1]!.components)).toContain("`50` → `100`");
    expect(deleted).toEqual(["notice-1"]);
  });

  it("does nothing without a channel", async () => {
    const { client, sent } = setup();
    await announceClientConfigChange(client, undefined);
    expect(sent).toHaveLength(0);
    expect(new Collection().size).toBe(0);
  });
});
