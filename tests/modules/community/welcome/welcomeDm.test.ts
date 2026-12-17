import { describe, expect, it, vi } from "vitest";

import { localizeMessagePayload } from "../../../../src/support/i18n/localizePayload.js";
import { WelcomeDmService, WELCOME_DM_COOLDOWN_MS } from "../../../../src/modules/community/welcome/WelcomeDmService.js";
import {
  WELCOME_DM_OFF_ID,
  WELCOME_DM_ON_ID,
  buildWelcomeDm,
  channelUrl,
  resolveWelcomeLinks,
  welcomeDmChoice,
  welcomeDmEnabled,
  type WelcomeLinks,
} from "../../../../src/modules/community/welcome/welcomeDm.js";

const GUILD = "123456789012345678";
const allLinks: WelcomeLinks = {
  link: `https://discord.com/channels/${GUILD}/223456789012345678`,
  roles: `https://discord.com/channels/${GUILD}/323456789012345678`,
  startHere: `https://discord.com/channels/${GUILD}/423456789012345678`,
};
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
const flat = (value: unknown) => JSON.stringify(json(value));

describe("welcome DM payload (#101)", () => {
  it("has the three quick-start link buttons and the opt-out button", () => {
    const payload = json(buildWelcomeDm("Crimson Skies", allLinks)) as { components: Array<{ components: Array<{ type: number; content?: string; components?: Array<{ url?: string; label?: string; custom_id?: string }> }> }> };
    const parts = payload.components[0]!.components;
    expect(parts[0]!.content).toBe("## Welcome to Crimson Skies!");
    const buttons = parts.flatMap((part) => part.components ?? []);
    expect(buttons.map((button) => button.label)).toEqual(["Link your character", "Pick your roles", "Start here", "Don't send welcome DMs to this account again"]);
    expect(buttons.slice(0, 3).map((button) => button.url)).toEqual([allLinks.link, allLinks.roles, allLinks.startHere]);
    expect(buttons[3]!.custom_id).toBe(WELCOME_DM_OFF_ID);
  });

  it("leaves out buttons and lines for links that are not set up", () => {
    const text = flat(buildWelcomeDm("Crimson Skies", { link: null, roles: allLinks.roles, startHere: null }));
    expect(text).toContain("Pick your roles");
    expect(text).not.toContain("Link your character");
    expect(text).not.toContain("Start here");
  });

  it("is written in the member's language, server name and all", () => {
    const german = flat(localizeMessagePayload("de", buildWelcomeDm("Crimson Skies", allLinks)));
    expect(german).toContain("## Willkommen auf Crimson Skies!");
    expect(german).toContain("Charakter verknüpfen");
    expect(german).toContain("Diesem Konto keine Willkommens-DMs mehr schicken");
    expect(german).not.toContain("Here's how to get going:");
    const japanese = flat(localizeMessagePayload("ja", buildWelcomeDm("Crimson Skies", allLinks)));
    expect(japanese).toContain("## Crimson Skies へようこそ！");
  });

  it("swaps the opt-out for its undo after a press, and back", () => {
    const off = flat(welcomeDmChoice(true));
    expect(off).toContain("won't get welcome DMs");
    expect(off).toContain(WELCOME_DM_ON_ID);
    expect(off).not.toContain("Link your character");
    expect(flat(welcomeDmChoice(false))).toContain(WELCOME_DM_OFF_ID);
  });

  it("builds channel links only from real ids and prefers the pinned start-here post", async () => {
    expect(channelUrl(GUILD, "nope")).toBeNull();
    expect(channelUrl(GUILD, undefined)).toBeNull();
    const env = { LINK_PANEL_CHANNEL_ID: "223456789012345678", ROLE_PANEL_CHANNEL_ID: "replace_with_role_panel_channel_id", HOW_TO_CHANNEL_ID: "523456789012345678" };
    expect(await resolveWelcomeLinks(GUILD, () => Promise.resolve("423456789012345678"), env)).toEqual({ link: allLinks.link, roles: null, startHere: allLinks.startHere });
    expect((await resolveWelcomeLinks(GUILD, () => Promise.resolve(null), env)).startHere).toBe(`https://discord.com/channels/${GUILD}/523456789012345678`);
    expect((await resolveWelcomeLinks(GUILD, () => Promise.reject(new Error("db down")), { FAQ_PANEL_CHANNEL_ID: "623456789012345678" })).startHere).toBe(`https://discord.com/channels/${GUILD}/623456789012345678`);
    expect(welcomeDmEnabled({})).toBe(true);
    expect(welcomeDmEnabled({ WELCOME_DM: "off" })).toBe(false);
  });
});

describe("welcome DM service (#101)", () => {
  const setup = (claim = true) => {
    const storage = { initialize: vi.fn(), claimSend: vi.fn().mockResolvedValue(claim), setOptedOut: vi.fn(), optedOut: vi.fn() };
    const send = vi.fn().mockResolvedValue(undefined);
    const log = { info: vi.fn(), warn: vi.fn() };
    const service = new WelcomeDmService({ storage, links: () => Promise.resolve(allLinks), send, log, now: () => new Date(5_000) });
    return { storage, send, log, service };
  };
  const member = { id: "923456789012345678", guildId: GUILD, bot: false, serverName: "Crimson Skies" };

  it("claims the send before DMing and sends once", async () => {
    const { storage, send, service } = setup();
    expect(await service.welcome(member)).toBe("sent");
    expect(storage.claimSend).toHaveBeenCalledWith(member.id, new Date(5_000), WELCOME_DM_COOLDOWN_MS);
    expect(send).toHaveBeenCalledTimes(1);
    expect(storage.claimSend.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]!);
  });

  it("skips bots, opted-out or recently welcomed accounts, and servers with no links", async () => {
    const skipped = setup(false);
    expect(await skipped.service.welcome(member)).toBe("skipped");
    expect(skipped.send).not.toHaveBeenCalled();
    const bot = setup();
    expect(await bot.service.welcome({ ...member, bot: true })).toBe("bot");
    expect(bot.storage.claimSend).not.toHaveBeenCalled();
    const { storage, send, log } = setup();
    const empty = new WelcomeDmService({ storage, send, log, links: () => Promise.resolve({ link: null, roles: null, startHere: null }) });
    expect(await empty.welcome(member)).toBe("no-links");
    expect(storage.claimSend).not.toHaveBeenCalled();
  });

  it("treats closed DMs as normal and other failures as warnings, without retrying", async () => {
    const closed = setup();
    closed.send.mockRejectedValue(Object.assign(new Error("Cannot send messages to this user"), { code: 50007 }));
    expect(await closed.service.welcome(member)).toBe("closed");
    expect(closed.log.warn).not.toHaveBeenCalled();
    const broken = setup();
    broken.send.mockRejectedValue(new Error("gateway"));
    expect(await broken.service.welcome(member)).toBe("failed");
    expect(broken.log.warn).toHaveBeenCalledTimes(1);
    expect(broken.send).toHaveBeenCalledTimes(1);
  });
});
