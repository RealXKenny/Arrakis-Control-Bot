import { describe, expect, it, vi } from "vitest";

import type { LinkRule, LinkRuleStorage } from "../../../../src/infrastructure/database/moderation/LinkRuleRepository.js";
import { AllowedLinksService, NOTICE_COOLDOWN_MS, type LinkMessage } from "../../../../src/modules/moderation/allowed-links/AllowedLinksService.js";
import { loadAllowedLinksExemptRoles } from "../../../../src/modules/moderation/allowed-links/allowedLinksDiscord.js";
import { blockedHosts, hostAllowed, linkHosts, normalizeDomain, parseDomainList } from "../../../../src/modules/moderation/allowed-links/linkPolicy.js";

const GUILD = "100000000000000001";
const CHANNEL = "200000000000000002";
const THREAD = "200000000000000003";
const USER = "300000000000000004";

describe("link policy", () => {
  it("finds the hosts of http and https links, including wrapped and Markdown links", () => {
    expect(linkHosts("see https://www.YouTube.com/watch?v=1 and <http://user:pw@evil.example:8080/x> or [here](https://twitch.tv/a). bare example.org")).toEqual([
      "www.youtube.com", "evil.example", "twitch.tv",
    ]);
    expect(linkHosts("no links here")).toEqual([]);
  });

  it("allows listed domains, their subdomains and Discord's own, but not look-alikes", () => {
    expect(hostAllowed("m.youtube.com", ["youtube.com"])).toBe(true);
    expect(hostAllowed("notyoutube.com", ["youtube.com"])).toBe(false);
    expect(hostAllowed("youtube.com.evil.example", ["youtube.com"])).toBe(false);
    expect(hostAllowed("cdn.discordapp.com", [])).toBe(true);
    expect(hostAllowed("discord.gg", [])).toBe(false);
    expect(blockedHosts("https://youtube.com/a https://evil.example https://discord.com/channels/1/2", ["youtube.com"])).toEqual(["evil.example"]);
  });

  it("normalizes and validates the sites staff type", () => {
    expect(normalizeDomain("HTTPS://www.YouTube.com/watch")).toBe("youtube.com");
    expect(normalizeDomain("youtube")).toBeNull();
    expect(normalizeDomain("http://")).toBeNull();
    expect(parseDomainList("youtube.com, twitch.tv youtube.com")).toEqual({ domains: ["youtube.com", "twitch.tv"] });
    expect(parseDomainList("")).toEqual({ domains: [] });
    expect(parseDomainList("youtube.com, not a site")).toEqual({ invalid: "not" });
    expect(parseDomainList(Array.from({ length: 26 }, (_, index) => `site${index}.com`).join(","))).toEqual({ invalid: "more than 25 domains" });
  });

  it("reads the exempt roles and rejects entries that are not role ids", () => {
    expect(loadAllowedLinksExemptRoles({})).toEqual([]);
    expect(loadAllowedLinksExemptRoles({ ALLOWED_LINKS_EXEMPT_ROLE_IDS: " 400000000000000005, 400000000000000005 ,400000000000000006" })).toEqual(["400000000000000005", "400000000000000006"]);
    expect(() => loadAllowedLinksExemptRoles({ ALLOWED_LINKS_EXEMPT_ROLE_IDS: "Moderators" })).toThrow(/role IDs/);
  });
});

function memoryStorage(initial: LinkRule[] = []): LinkRuleStorage {
  let rules = [...initial];
  return {
    initialize: () => Promise.resolve(),
    all: () => Promise.resolve(rules.map((rule) => ({ ...rule }))),
    set: (rule) => {
      rules = [...rules.filter((entry) => entry.channelId !== rule.channelId), rule];
      return Promise.resolve();
    },
    clear: (_guildId, channelId) => {
      const before = rules.length;
      rules = rules.filter((entry) => entry.channelId !== channelId);
      return Promise.resolve(rules.length < before);
    },
  };
}

async function setup(rules: LinkRule[] = [{ guildId: GUILD, channelId: CHANNEL, domains: ["youtube.com"] }]) {
  let time = 1_000_000;
  const deps = { language: vi.fn(() => Promise.resolve("en" as const)), log: vi.fn<(title: string, lines: string[]) => Promise<void>>(() => Promise.resolve()) };
  const log = { warn: vi.fn() };
  const service = new AllowedLinksService(memoryStorage(rules), deps, log, () => time);
  await service.initialize();
  return { service, deps, log, advance: (ms: number) => { time += ms; } };
}

function message(content: string, overrides: Partial<LinkMessage> = {}) {
  const remove = vi.fn(() => Promise.resolve());
  const notify = vi.fn<(content: string, lifetimeMs: number) => Promise<void>>(() => Promise.resolve());
  const input: LinkMessage = { guildId: GUILD, channelId: CHANNEL, parentId: null, authorId: USER, content, exempt: false, remove, notify, ...overrides };
  return { input, remove: input.remove === remove ? remove : vi.mocked(input.remove), notify };
}

describe("AllowedLinksService", () => {
  it("removes a message with a link to a site that is not allowed, tells the member and logs it for staff", async () => {
    const { service, deps } = await setup();
    const { input, remove, notify } = message("look @everyone https://evil.example/free");
    expect(await service.handle(input)).toEqual(["evil.example"]);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toContain(`<@${USER}>`);
    expect(notify.mock.calls[0]?.[0]).toContain("evil.example");
    expect(notify.mock.calls[0]?.[0]).toContain("Allowed here: youtube.com");
    const [title, lines] = deps.log.mock.calls[0]!;
    expect(title).toBe("Link removed");
    expect(lines.join("\n")).toContain("**Blocked:** evil.example");
    expect(lines.join("\n")).toContain("@\u200beveryone");
  });

  it("leaves allowed links, other channels, exempt members and other servers alone", async () => {
    const { service } = await setup();
    for (const input of [
      message("https://www.youtube.com/watch?v=1").input,
      message("https://evil.example", { channelId: "200000000000000099" }).input,
      message("https://evil.example", { exempt: true }).input,
      message("https://evil.example", { guildId: "100000000000000099" }).input,
    ]) {
      expect(await service.handle(input)).toEqual([]);
      expect(input.remove).not.toHaveBeenCalled();
    }
  });

  it("applies a channel's rule to its threads", async () => {
    const { service } = await setup();
    const { input, remove } = message("https://evil.example", { channelId: THREAD, parentId: CHANNEL });
    expect(await service.handle(input)).toEqual(["evil.example"]);
    expect(remove).toHaveBeenCalled();
  });

  it("tells a member once per channel within 30 seconds, but removes every bad link", async () => {
    const { service, advance } = await setup();
    const first = message("https://evil.example");
    const second = message("https://evil.example/again");
    await service.handle(first.input);
    await service.handle(second.input);
    expect(second.remove).toHaveBeenCalled();
    expect(second.notify).not.toHaveBeenCalled();
    advance(NOTICE_COOLDOWN_MS);
    const third = message("https://evil.example/third");
    await service.handle(third.input);
    expect(third.notify).toHaveBeenCalled();
  });

  it("keeps the message and logs a warning when it cannot remove it", async () => {
    const { service, deps, log } = await setup();
    const { input } = message("https://evil.example", { remove: () => Promise.reject(new Error("Missing Permissions")) });
    expect(await service.handle(input)).toEqual([]);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Manage Messages"), expect.any(Error));
    expect(deps.log).not.toHaveBeenCalled();
  });

  it("says only Discord links are allowed for an empty list, and set, list and clear change the rules", async () => {
    const { service } = await setup([]);
    await service.set({ guildId: GUILD, channelId: CHANNEL, domains: [] });
    expect(service.list(GUILD)).toEqual([{ guildId: GUILD, channelId: CHANNEL, domains: [] }]);
    const { input, notify } = message("https://youtube.com https://discord.com/channels/1/2/3");
    expect(await service.handle(input)).toEqual(["youtube.com"]);
    expect(notify.mock.calls[0]?.[0]).toContain("Only Discord links are allowed here.");
    expect(await service.clear(GUILD, CHANNEL)).toBe(true);
    expect(await service.clear(GUILD, CHANNEL)).toBe(false);
    expect(service.ruleFor(CHANNEL)).toBeUndefined();
  });
});
