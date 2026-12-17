import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { readSavedSettings } from "../../../src/infrastructure/database/control/BotControlRepository.js";
import { BOT_SETTINGS, ENV_ONLY_SETTINGS, MAX_SETTING_CHANNELS, normalizeSettingValue } from "../../../src/modules/system/botSettingsCatalog.js";
import { appliedSettingsRevision, overlaySettings } from "../../../src/modules/system/settingOverrides.js";

describe("portal setting overrides", () => {
  it("cover every channel, category and role setting in .env.example, or keep it env-only on purpose", () => {
    const example = readFileSync(join(process.cwd(), ".env.example"), "utf8");
    const keys = [...example.matchAll(/^([A-Z][A-Z0-9_]*_(?:CHANNEL|ROLE|CATEGORY)_ID)=/gm)].map((match) => match[1]!);
    const known = new Set([...BOT_SETTINGS.map((setting) => setting.key), ...ENV_ONLY_SETTINGS]);
    expect(keys.filter((key) => !known.has(key))).toEqual([]);
    // List settings (#57) are only those staff may pick on the portal; other `*_CHANNEL_IDS` stay environment-only.
    const listKeys = [...example.matchAll(/^([A-Z][A-Z0-9_]*_CHANNEL_IDS)=/gm)].map((match) => match[1]!);
    for (const setting of BOT_SETTINGS) expect([...keys, ...listKeys], setting.key).toContain(setting.key);
    for (const setting of BOT_SETTINGS) expect(setting.key.endsWith("_IDS"), setting.key).toBe(setting.kind === "channels");
  });

  it("lays only catalog keys with Discord ids over the environment", () => {
    const env: NodeJS.ProcessEnv = { WELCOME_CHANNEL_ID: "300000000000000001", OWNER_ROLE_ID: "400000000000000009" };
    const changed = overlaySettings(env, {
      revision: 7,
      values: {
        WELCOME_CHANNEL_ID: "300000000000000002",
        GOODBYE_CHANNEL_ID: "300000000000000001",
        OWNER_ROLE_ID: "400000000000000001",
        TOKEN: "300000000000000003",
        STORM_ALERT_ROLE_ID: "not-an-id",
      },
    });
    expect(changed).toEqual(["WELCOME_CHANNEL_ID", "GOODBYE_CHANNEL_ID"]);
    expect(env).toEqual({ WELCOME_CHANNEL_ID: "300000000000000002", GOODBYE_CHANNEL_ID: "300000000000000001", OWNER_ROLE_ID: "400000000000000009" });
    expect(appliedSettingsRevision()).toBe(7);
  });

  it("reads no overrides before the table exists", async () => {
    const queries: string[] = [];
    const pool = {
      query: (sql: string) => {
        queries.push(sql);
        return Promise.resolve({ rows: [{ found: null }] });
      },
    };
    expect(await readSavedSettings(pool as never)).toBeNull();
    expect(queries).toHaveLength(1);
  });

  it("reads saved overrides and drops values that are not text", async () => {
    let call = 0;
    const pool = {
      query: () => Promise.resolve({ rows: call++ === 0 ? [{ found: "bot_setting_overrides" }] : [{ revision: "4", overrides: { WELCOME_CHANNEL_ID: "300000000000000001", X: 5 } }] }),
    };
    expect(await readSavedSettings(pool as never)).toEqual({ revision: 4, values: { WELCOME_CHANNEL_ID: "300000000000000001" } });
  });
});

describe("list settings (#57)", () => {
  it("normalizes a list of distinct channel ids and refuses anything else", () => {
    expect(normalizeSettingValue("channels", " 300000000000000001, 300000000000000002 300000000000000001 ")).toBe("300000000000000001,300000000000000002");
    expect(normalizeSettingValue("channels", "300000000000000001,#general")).toBeNull();
    expect(normalizeSettingValue("channels", Array.from({ length: MAX_SETTING_CHANNELS + 1 }, (_, index) => `3000000000000001${String(index).padStart(2, "0")}`).join(","))).toBeNull();
    expect(normalizeSettingValue("channels", "")).toBeNull();
    expect(normalizeSettingValue("channel", "300000000000000001,300000000000000002")).toBeNull();
    expect(normalizeSettingValue("role", " 400000000000000001 ")).toBe("400000000000000001");
  });

  it("lays a saved channel list over the environment, but never a list on a single-id setting", () => {
    const env: NodeJS.ProcessEnv = { CHATBOT_CHANNEL_IDS: "300000000000000001" };
    const changed = overlaySettings(env, {
      revision: 9,
      values: { CHATBOT_CHANNEL_IDS: "300000000000000002,300000000000000003", WELCOME_CHANNEL_ID: "300000000000000004,300000000000000005" },
    });
    expect(changed).toEqual(["CHATBOT_CHANNEL_IDS"]);
    expect(env.CHATBOT_CHANNEL_IDS).toBe("300000000000000002,300000000000000003");
    expect(env.WELCOME_CHANNEL_ID).toBeUndefined();
  });
});
