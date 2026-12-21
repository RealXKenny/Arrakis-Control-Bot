import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { BotControlRepository } from "../../../../src/infrastructure/database/control/BotControlRepository.js";

describe("bot module switch storage", () => {
  it("creates its one-row table idempotently and reads the saved switches", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ revision: "7", paused: ["chatbot"] }] });
    const storage = new BotControlRepository({ query } as unknown as Pool);
    await storage.initialize();
    expect(query.mock.calls[0][0]).toContain("CREATE TABLE IF NOT EXISTS bot_module_switches");
    expect(query.mock.calls[1][0]).toContain("CREATE TABLE IF NOT EXISTS bot_setting_overrides");
    expect(await storage.load()).toBeNull();
    expect(await storage.load()).toEqual({ revision: 7, paused: ["chatbot"] });
  });

  it("saves with a parameterized upsert on the single row", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 1 });
    await new BotControlRepository({ query } as unknown as Pool).save({ revision: 3, paused: ["leveling", "honeypot"] });
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("ON CONFLICT (id) DO UPDATE"), [3, ["leveling", "honeypot"]]);
  });

  it("keeps channel and role overrides as JSON in one row", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ revision: "2", overrides: { WELCOME_CHANNEL_ID: "300000000000000001" } }] });
    const storage = new BotControlRepository({ query } as unknown as Pool);
    await storage.saveSettings({ revision: 2, values: { WELCOME_CHANNEL_ID: "300000000000000001" } });
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("bot_setting_overrides"), [2, '{"WELCOME_CHANNEL_ID":"300000000000000001"}']);
    expect(await storage.loadSettings()).toEqual({ revision: 2, values: { WELCOME_CHANNEL_ID: "300000000000000001" } });
  });
});
