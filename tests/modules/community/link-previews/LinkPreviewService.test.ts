import { ChannelType, OverwriteType, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LinkPreviewService, audienceCovered, canShare, mayUse, messageText } from "../../../../src/modules/community/link-previews/LinkPreviewService.js";

const GUILD = "100000000000000001";
const VIEW = PermissionFlagsBits.ViewChannel;
const READ = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ReadMessageHistory;

/** A channel where each role id maps to the permissions it has there. */
function channel(id: string, roles: Record<string, bigint>, overwrites: { type: OverwriteType; allow?: bigint; deny?: bigint }[] = [], extra: Record<string, unknown> = {}) {
  return {
    id,
    type: ChannelType.GuildText,
    guild: { roles: { cache: new Map(Object.keys(roles).map((roleId) => [roleId, { id: roleId }])) } },
    permissionOverwrites: { cache: new Map(overwrites.map((overwrite, index) => [String(index), { type: overwrite.type, allow: new PermissionsBitField(overwrite.allow ?? 0n), deny: new PermissionsBitField(overwrite.deny ?? 0n) }])) },
    permissionsFor: (target: { id: string }) => new PermissionsBitField(roles[target.id] ?? (target.id === "member" || target.id === "bot" ? READ : 0n)),
    isThread: () => false,
    ...extra,
  };
}

function member(roleIds: string[] = [], id = "member") {
  return { id, guild: { id: GUILD, ownerId: "owner", members: { me: { id: "bot" } } }, roles: { cache: new Set(roleIds) } };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("link preview audience", () => {
  it("lets a preview into a channel only when everyone there can already read the target", () => {
    const publicChannel = channel("public", { everyone: VIEW, verified: VIEW });
    const verifiedTarget = channel("target", { everyone: 0n, verified: READ });
    const staffTarget = channel("staff", { everyone: 0n, verified: 0n, staff: READ });
    expect(audienceCovered(publicChannel as never, channel("open", { everyone: READ, verified: READ }) as never)).toBe(true);
    // @everyone sees the public channel but not the verified-only target.
    expect(audienceCovered(publicChannel as never, verifiedTarget as never)).toBe(false);
    expect(audienceCovered(channel("members", { everyone: 0n, verified: VIEW }) as never, verifiedTarget as never)).toBe(true);
    expect(audienceCovered(channel("members", { everyone: 0n, verified: VIEW }) as never, staffTarget as never)).toBe(false);
    expect(audienceCovered(channel("staff-chat", { everyone: 0n, verified: 0n, staff: VIEW }) as never, staffTarget as never)).toBe(true);
  });

  it("refuses channels opened to single members and targets that shut members out", () => {
    const ticket = channel("ticket", { everyone: 0n }, [{ type: OverwriteType.Member, allow: VIEW }]);
    expect(audienceCovered(ticket as never, channel("open", { everyone: READ }) as never)).toBe(false);
    const shut = channel("open", { everyone: READ }, [{ type: OverwriteType.Member, deny: VIEW }]);
    expect(audienceCovered(channel("public", { everyone: VIEW }) as never, shut as never)).toBe(false);
  });

  it("never shares private threads, or targets the member or the bot cannot read", () => {
    const source = channel("public", { everyone: VIEW });
    const parent = channel("parent", { everyone: READ });
    const thread = (extra: Record<string, unknown>) => ({ ...channel("thread", { everyone: READ }), isThread: () => true, parent, ...extra });
    expect(canShare(source as never, thread({ type: ChannelType.PublicThread }) as never, member() as never)).toBe(true);
    expect(canShare(source as never, thread({ type: ChannelType.PrivateThread }) as never, member() as never)).toBe(false);
    expect(canShare(source as never, thread({ type: ChannelType.PublicThread, permissionsFor: (target: { id: string }) => new PermissionsBitField(target.id === "bot" ? READ : 0n) }) as never, member() as never)).toBe(false);
    expect(canShare(source as never, thread({ type: ChannelType.PublicThread, permissionsFor: (target: { id: string }) => new PermissionsBitField(target.id === "member" ? READ : 0n) }) as never, member() as never)).toBe(false);
  });

  it("limits who may trigger a preview", () => {
    vi.stubEnv("MODERATOR_ROLE_ID", "500000000000000001");
    vi.stubEnv("OWNER_ROLE_ID", "500000000000000002");
    expect(mayUse("everyone", member() as never)).toBe(true);
    expect(mayUse("off", member([], "owner") as never)).toBe(false);
    expect(mayUse("staff", member() as never)).toBe(false);
    expect(mayUse("staff", member(["500000000000000001"]) as never)).toBe(true);
    expect(mayUse("staff", member([], "owner") as never)).toBe(true);
    expect(mayUse("owner", member(["500000000000000001"]) as never)).toBe(false);
    expect(mayUse("owner", member(["500000000000000002"]) as never)).toBe(true);
  });
});

describe("linked message text", () => {
  it("uses the content, else a panel's text, else the first embed", () => {
    expect(messageText({ content: "hello", components: [], embeds: [] } as never)).toBe("hello");
    const panel = { toJSON: () => ({ type: 17, components: [{ type: 10, content: "## Rules" }, { type: 9, components: [{ type: 10, content: "Be kind." }] }] }) };
    expect(messageText({ content: "", components: [panel], embeds: [] } as never)).toBe("## Rules\nBe kind.");
    expect(messageText({ content: " ", components: [], embeds: [{ title: "Patch", description: "Fixes" }] } as never)).toBe("**Patch**\nFixes");
  });
});

describe("link preview service", () => {
  const log = { debug: vi.fn(), warn: vi.fn() };

  function incoming(content: string, overrides: Record<string, unknown> = {}) {
    const source = channel("source", { everyone: VIEW });
    const parent = { ...channel("forum", { everyone: READ }), availableTags: [{ id: "t1", name: "Guide" }] };
    const thread = {
      ...channel("200000000000000001", { everyone: READ }),
      type: ChannelType.PublicThread,
      isThread: () => true,
      isDMBased: () => false,
      isTextBased: () => true,
      guildId: GUILD,
      parent,
      parentId: "forum",
      name: "Spice routes",
      ownerId: "author",
      createdTimestamp: 1_765_000_000_000,
      messageCount: 3,
      memberCount: 2,
      appliedTags: ["t1"],
      archived: false,
      locked: false,
      fetchStarterMessage: vi.fn().mockResolvedValue({ content: "Where to farm spice.", components: [], embeds: [], attachments: new Map() }),
    };
    const reply = vi.fn().mockResolvedValue(undefined);
    const author = member();
    Object.assign(author, { client: { channels: { fetch: vi.fn().mockResolvedValue(thread) } } });
    return {
      reply,
      message: {
        inGuild: () => true, author: { bot: false, id: "member" }, webhookId: null, system: false,
        content, guildId: GUILD, channelId: "source", channel: source, member: author, reply, ...overrides,
      },
    };
  }

  it("answers a thread link with the thread's description and never pings", async () => {
    const service = new LinkPreviewService({ threads: "everyone", messages: "staff" }, log);
    const { message, reply } = incoming(`look https://discord.com/channels/${GUILD}/200000000000000001`);
    await service.handleMessage(message as never);
    expect(reply).toHaveBeenCalledOnce();
    const payload = reply.mock.calls[0]![0] as { allowedMentions: unknown };
    expect(payload.allowedMentions).toEqual({ parse: [], repliedUser: false });
    const json = JSON.stringify(payload);
    expect(json).toContain("Spice routes");
    expect(json).toContain("Where to farm spice.");
    expect(json).toContain("`Guide`");

    // The same link in the same channel is not answered again right away.
    await service.handleMessage(message as never);
    expect(reply).toHaveBeenCalledOnce();
  });

  it("ignores bots, other servers and turned-off previews", async () => {
    const link = `https://discord.com/channels/${GUILD}/200000000000000001`;
    const bot = incoming(link, { author: { bot: true, id: "x" } });
    await new LinkPreviewService({ threads: "everyone", messages: "staff" }, log).handleMessage(bot.message as never);
    const other = incoming(`https://discord.com/channels/100000000000000009/200000000000000001`);
    await new LinkPreviewService({ threads: "everyone", messages: "staff" }, log).handleMessage(other.message as never);
    const off = incoming(link);
    await new LinkPreviewService({ threads: "off", messages: "off" }, log).handleMessage(off.message as never);
    expect(bot.reply).not.toHaveBeenCalled();
    expect(other.reply).not.toHaveBeenCalled();
    expect(off.reply).not.toHaveBeenCalled();
  });

  it("does not repost a message link for a member outside the allowed audience", async () => {
    const { message, reply } = incoming(`https://discord.com/channels/${GUILD}/200000000000000001/300000000000000001`);
    await new LinkPreviewService({ threads: "everyone", messages: "staff" }, log).handleMessage(message as never);
    expect(reply).not.toHaveBeenCalled();
  });
});
