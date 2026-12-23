import { describe, expect, it, vi } from "vitest";

import { loadTwitchConfig } from "../../../src/infrastructure/config/twitch.js";
import { TwitchClient, parseStreams } from "../../../src/infrastructure/http/twitch/TwitchClient.js";
import { TwitchAnnouncerService } from "../../../src/modules/community/streams/twitchAnnouncer.js";

const env = { TWITCH_ANNOUNCE_CHANNEL_ID: "111111111111111111", TWITCH_CLIENT_ID: "id", TWITCH_CLIENT_SECRET: "secret", TWITCH_CHANNELS: "Chani, https://www.twitch.tv/stilgar/,chani" };
const row = { id: "9", user_login: "chani", user_name: "Chani", type: "live", title: "Spice run", game_name: "Dune: Awakening" };

describe("Twitch announcements (#193)", () => {
  it("reads the channel list and stays off without a channel", () => {
    expect(loadTwitchConfig(env)?.logins).toEqual(["chani", "stilgar"]);
    expect(loadTwitchConfig({})).toBeUndefined();
    expect(() => loadTwitchConfig({ ...env, TWITCH_CLIENT_SECRET: "" })).toThrow("TWITCH_CLIENT_SECRET");
    expect(() => loadTwitchConfig({ ...env, TWITCH_CHANNELS: "not a name" })).toThrow("TWITCH_CHANNELS");
  });

  it("asks for a token once and reads live streams", async () => {
    const request = vi.fn((url: string | URL | Request) =>
      Promise.resolve(Response.json((url as string).includes("oauth2") ? { access_token: "t", expires_in: 3600 } : { data: [row] })),
    );
    const client = new TwitchClient("id", "secret", request);
    await client.liveStreams(["chani"]);
    expect(await client.liveStreams(["chani"])).toEqual(parseStreams({ data: [row] }));
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("skips other games, and announces the stream once it switches to Dune", async () => {
    const send = vi.fn(() => Promise.resolve());
    const client = { isReady: () => true, allowedGuildIds: ["1"], channels: { fetch: () => Promise.resolve({ guildId: "1", isSendable: () => true, send }) } };
    const claim = vi.fn(() => Promise.resolve(true));
    let game = "Just Chatting";
    const announcer = new TwitchAnnouncerService(client as never, { liveStreams: () => Promise.resolve(parseStreams({ data: [{ ...row, game_name: game }] })), gameStreams: () => Promise.resolve([]) }, { initialize: () => Promise.resolve(), claim } as never, { channelId: "2", logins: ["chani"] }, { warn: vi.fn(), error: vi.fn() });
    expect(await announcer.run()).toBe(0);
    expect(claim).not.toHaveBeenCalled();
    game = "Dune: Awakening";
    expect(await announcer.run()).toBe(1);
  });

  it("announces a stream once and mentions nobody", async () => {
    const send = vi.fn(() => Promise.resolve());
    const client = { isReady: () => true, allowedGuildIds: ["1"], channels: { fetch: () => Promise.resolve({ guildId: "1", isSendable: () => true, send }) } };
    const claimed = new Set<string>();
    const storage = { initialize: () => Promise.resolve(), claim: (key: string) => Promise.resolve(!claimed.has(key) && Boolean(claimed.add(key))) };
    const announcer = new TwitchAnnouncerService(client as never, { liveStreams: () => Promise.resolve(parseStreams({ data: [row] })), gameStreams: () => Promise.resolve([]) }, storage as never, { channelId: "2", logins: ["chani"] }, { warn: vi.fn(), error: vi.fn() });
    expect(await announcer.run()).toBe(1);
    expect(await announcer.run()).toBe(0);
    const posted = JSON.stringify((send.mock.calls[0] as unknown[])[0]);
    expect(posted).toContain("Chani is live");
    expect(posted).toContain("https://www.twitch.tv/chani");
    expect(posted).toContain('"parse":[]');
  });

  it("reads the whole category when no channels are listed, a few posts at a time", async () => {
    expect(loadTwitchConfig({ ...env, TWITCH_CHANNELS: "all" })?.logins).toEqual([]);
    const request = vi.fn((url: string | URL | Request) => {
      const address = url as string;
      if (address.includes("oauth2")) return Promise.resolve(Response.json({ access_token: "t", expires_in: 3600 }));
      if (address.includes("/games")) return Promise.resolve(Response.json({ data: [{ id: "42" }] }));
      const second = address.includes("after=");
      const data = Array.from({ length: 4 }, (_, index) => ({ ...row, id: `${second ? 1 : 0}${index}`, user_login: `s${index}` }));
      return Promise.resolve(Response.json({ data, pagination: second ? {} : { cursor: "next" } }));
    });
    const send = vi.fn(() => Promise.resolve());
    const client = { isReady: () => true, allowedGuildIds: ["1"], channels: { fetch: () => Promise.resolve({ guildId: "1", isSendable: () => true, send }) } };
    const claimed = new Set<string>();
    const storage = { initialize: () => Promise.resolve(), claim: (key: string) => Promise.resolve(!claimed.has(key) && Boolean(claimed.add(key))) };
    const announcer = new TwitchAnnouncerService(client as never, new TwitchClient("id", "secret", request), storage as never, { channelId: "2", logins: [] }, { warn: vi.fn(), error: vi.fn() });
    expect(await announcer.run()).toBe(5);
    expect(await announcer.run()).toBe(3);
  });
});
