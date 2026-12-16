import { describe, expect, it, vi } from "vitest";

import type { LfgPost, LfgStorage } from "../../../../src/infrastructure/database/lfg/LfgRepository.js";
import { LfgLimitError, LfgService } from "../../../../src/modules/community/lfg/LfgService.js";
import { buildLfgMessage, parseLfgButton } from "../../../../src/modules/community/lfg/lfgPanel.js";
import { pingRefusal } from "../../../../src/commands/community/lfg/lfg.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";
import { isKnownComponentInteraction } from "../../../../src/support/interactions/componentCustomIds.js";

const post = (overrides: Partial<LfgPost> = {}): LfgPost => ({
  id: 4, guildId: "g", channelId: "c", messageId: "m", hostId: "100000000000000001", activity: "dungeon", title: "Testing *station*",
  note: "Bring a medkit", spots: 4, roleId: "200000000000000002", memberIds: ["100000000000000001", "100000000000000003"],
  closesAt: new Date(Date.UTC(2027, 0, 10, 20)), closed: false, closedReason: null, ...overrides,
});

const json = (value: unknown): string => JSON.stringify(value);

describe("group post (#51)", () => {
  it("shows the ping, the activity, who is in and the free spots, within Discord's limits", () => {
    const message = buildLfgMessage(post());
    const text = json(message);
    expect(text).toContain("<@&200000000000000002> · Looking for group");
    expect(text).toContain("Dungeon run");
    expect(text).toContain("Testing \\\\*station\\\\*");
    expect(text).toContain("2/4 · 2 spots left");
    expect(text).toContain("1. <@100000000000000001> (host)");
    expect(message.allowedMentions).toEqual({ parse: [] });
    const card = (message.components as { toJSON(): unknown }[])[0]!.toJSON();
    expect(countDisplayableText(card)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
    expect(countComponents(card)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
  });

  it("disables the buttons and says why once closed", () => {
    for (const [reason, words] of [["full", "the group is full"], ["expired", "the time ran out"], ["host", "by the host"]] as const) {
      const text = json(buildLfgMessage(post({ closed: true, closedReason: reason })));
      expect(text).toContain(words);
      expect(text.match(/"disabled":true/g)).toHaveLength(3);
    }
  });

  it("routes its buttons and nothing else", () => {
    expect(parseLfgButton("lfg-join:12")).toEqual({ action: "join", id: 12 });
    expect(parseLfgButton("lfg-close:3")).toEqual({ action: "close", id: 3 });
    expect(parseLfgButton("lfg-join:abc")).toBeNull();
    expect(parseLfgButton("lfg-kick:1")).toBeNull();
    for (const id of ["lfg-join:1", "lfg-leave:1", "lfg-close:1"]) expect(isKnownComponentInteraction({ customId: id, isButton: () => true } as never)).toBe(true);
  });

  it("only lets members ping roles they could ping themselves", () => {
    expect(pingRefusal({ id: "g", managed: false, mentionable: true }, "g", true)).toContain("@everyone");
    expect(pingRefusal({ id: "r", managed: true, mentionable: true }, "g", true)).toContain("bot");
    expect(pingRefusal({ id: "r", managed: false, mentionable: false }, "g", false)).toContain("can't be pinged");
    expect(pingRefusal({ id: "r", managed: false, mentionable: false }, "g", true)).toBeNull();
    expect(pingRefusal({ id: "r", managed: false, mentionable: true }, "g", false)).toBeNull();
  });
});

function setup(overrides: Partial<Record<keyof LfgStorage, unknown>> = {}) {
  const sent: unknown[] = [];
  const message = { id: "msg", edit: vi.fn(() => Promise.resolve()) };
  const channel = { isSendable: () => true, send: vi.fn((payload: unknown) => { sent.push(payload); return Promise.resolve(message); }), messages: { fetch: vi.fn(() => Promise.resolve(message)) } };
  const storage = {
    initialize: vi.fn(), create: vi.fn((input: object) => Promise.resolve(post({ ...input, messageId: null, memberIds: ["100000000000000001"] }))), setMessage: vi.fn(), discard: vi.fn(() => Promise.resolve()),
    get: vi.fn(), countOpenByHost: vi.fn(() => Promise.resolve(0)), countOpen: vi.fn(() => Promise.resolve(0)), join: vi.fn(), leave: vi.fn(), close: vi.fn(),
    claimExpired: vi.fn(() => Promise.resolve([])), ...overrides,
  } as unknown as LfgStorage;
  const client = { isReady: () => true, guilds: { cache: new Map([["g", {}]]) }, channels: { fetch: vi.fn(() => Promise.resolve(channel)) } };
  const log = { warn: vi.fn() };
  return { service: new LfgService(client as never, storage, log, () => Date.UTC(2027, 0, 10, 21)), storage, channel, message, sent, log };
}

const input = { guildId: "g", channelId: "c", hostId: "100000000000000001", activity: "pvp", title: "Arena", note: null, spots: 3, roleId: "200000000000000002", closesAt: new Date() };

describe("group service (#51)", () => {
  it("posts with the role ping allowed only on the first send and saves the message", async () => {
    const { service, storage, sent } = setup();
    const created = await service.create(input);
    expect(created.messageId).toBe("msg");
    expect(storage.setMessage).toHaveBeenCalledWith(4, "msg");
    expect(sent[0]).toMatchObject({ allowedMentions: { parse: [], roles: ["200000000000000002"] } });
  });

  it("limits open groups per host and per server, and forgets a post Discord refused", async () => {
    await expect(setup({ countOpenByHost: vi.fn(() => Promise.resolve(2)) }).service.create(input)).rejects.toBeInstanceOf(LfgLimitError);
    await expect(setup({ countOpen: vi.fn(() => Promise.resolve(40)) }).service.create(input)).rejects.toBeInstanceOf(LfgLimitError);
    const refused = setup();
    refused.channel.send.mockRejectedValueOnce(new Error("Missing Access"));
    await expect(refused.service.create(input)).rejects.toThrow("Missing Access");
    expect(refused.storage.discard).toHaveBeenCalledWith(4);
  });

  it("pings the members once when the last spot fills", async () => {
    const full = post({ closed: true, closedReason: "full", memberIds: ["100000000000000001", "100000000000000003", "100000000000000004", "100000000000000005"] });
    const { service, sent } = setup({ join: vi.fn(() => Promise.resolve({ kind: "joined", post: full })) });
    await service.join("g", 4, "100000000000000005");
    expect(sent[0]).toMatchObject({ allowedMentions: { parse: [], users: full.memberIds }, reply: { messageReference: "m", failIfNotExists: false } });
    expect(json(sent[0])).toContain("is full");
  });

  it("closes expired posts on its tick and edits them", async () => {
    const expired = post({ closed: true, closedReason: "expired" });
    const { service, storage, message } = setup({ claimExpired: vi.fn(() => Promise.resolve([expired])) });
    await service.tick();
    expect(storage.claimExpired).toHaveBeenCalledWith(["g"], new Date(Date.UTC(2027, 0, 10, 21)), 20);
    expect(json(message.edit.mock.calls[0])).toContain("the time ran out");
  });
});
