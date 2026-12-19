import { ChannelType, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { describe, expect, it } from "vitest";

import { vi } from "vitest";

import { DirectoryRejectedError, type BotGuildDirectory } from "../../../src/infrastructure/http/dashboard/DashboardControlClient.js";
import { GuildDirectoryReporter, buildGuildDirectory } from "../../../src/modules/system/guildDirectory.js";
import { BOT_SETTINGS, ENV_ONLY_SETTINGS } from "../../../src/modules/system/botSettingsCatalog.js";
import { botApiExample } from "../../helpers/botApiContract.js";

const collection = <T extends { id: string }>(items: T[]) => ({ values: () => items.values() });

function guild() {
  return {
    id: "200000000000000000",
    channels: {
      cache: collection([
        { id: "300000000000000000", name: "Community", type: ChannelType.GuildCategory, parentId: null, position: 0 },
        { id: "300000000000000001", name: "announcements", type: ChannelType.GuildAnnouncement, parentId: "300000000000000000", position: 1 },
        { id: "300000000000000009", name: "a thread", type: ChannelType.PublicThread, parentId: "300000000000000001" },
      ]),
    },
    roles: {
      cache: collection([
        { id: "200000000000000000", name: "@everyone", colors: { primaryColor: 0 }, position: 0, managed: false, permissions: new PermissionsBitField() },
        { id: "400000000000000003", name: "Moderators", colors: { primaryColor: 3447003 }, position: 6, managed: false, permissions: new PermissionsBitField([PermissionFlagsBits.BanMembers]) },
      ]),
    },
  } as never;
}

describe("guild directory for the portal", () => {
  it("lists channels and roles with names and ids only, flags staff-power roles and skips threads", () => {
    const directory = buildGuildDirectory(guild(), ["music panel"], { WELCOME_CHANNEL_ID: "300000000000000001", VERIFIED_MEMBER_ROLE_ID: "replace_me" });
    expect(directory.channels.map((channel) => channel.type)).toEqual(["category", "announcement"]);
    expect(directory.roles).toEqual([
      { id: "400000000000000003", name: "Moderators", color: 3447003, position: 6, managed: false, elevated: true },
      { id: "200000000000000000", name: "@everyone", color: 0, position: 0, managed: false, elevated: false },
    ]);
    expect(directory.panels).toEqual(["music panel"]);
    expect(directory.settings.find((setting) => setting.key === "WELCOME_CHANNEL_ID")?.value).toBe("300000000000000001");
    // Placeholders are not ids.
    expect(directory.settings.find((setting) => setting.key === "VERIFIED_MEMBER_ROLE_ID")?.value).toBeNull();
  });

  it("builds requests the dashboard's example accepts", () => {
    const example = botApiExample("guild.json", "ok").request as { settings: Array<Record<string, unknown>> };
    const directory = buildGuildDirectory(guild(), [], {});
    expect(Object.keys(directory).sort()).toEqual(Object.keys(example).sort());
    expect(Object.keys(directory.settings[0]!).sort()).toEqual(Object.keys(example.settings[0]!).sort());
  });

  it("keeps staff roles and staff-only channels out of the portal settings", () => {
    const keys = BOT_SETTINGS.map((setting) => setting.key);
    for (const key of ENV_ONLY_SETTINGS) expect(keys).not.toContain(key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("reports the chatbot channels as a normalized list (#57)", () => {
    const directory = buildGuildDirectory(guild(), [], { CHATBOT_CHANNEL_IDS: "300000000000000001 300000000000000002" });
    expect(directory.settings.find((setting) => setting.key === "CHATBOT_CHANNEL_IDS")).toMatchObject({ kind: "channels", value: "300000000000000001,300000000000000002" });
  });

  it("sends the directory again without list settings to a dashboard that refuses them, until the next start (#57)", async () => {
    const sent: BotGuildDirectory[] = [];
    const sendDirectory = vi.fn((directory: BotGuildDirectory) => {
      sent.push(directory);
      return directory.settings.some((setting) => setting.kind === "channels") ? Promise.reject(new DirectoryRejectedError(400)) : Promise.resolve();
    });
    const client = { allowedGuildIds: ["200000000000000000"], guilds: { cache: new Map([["200000000000000000", guild()]]) } };
    const log = { info: vi.fn(), warn: vi.fn() };
    const reporter = new GuildDirectoryReporter(client as never, { sendDirectory }, log);
    expect(await reporter.send()).toBe(true);
    expect(await reporter.send()).toBe(true);
    expect(sent.map((directory) => directory.settings.some((setting) => setting.kind === "channels"))).toEqual([true, false, false]);
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.warn).not.toHaveBeenCalled();
  });
});
