import { Collection, MessageFlags } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { goodbyePost, welcomePost } from "../../../../src/modules/community/member-posts/memberPosts.js";
import { messageText, planRestore, readLogCard, sendRestore, type LoggedMember } from "../../../../src/modules/community/member-posts/restoreMemberPosts.js";

const STAYED = "111111111111111111";
const LEFT = "222222222222222222";
const SEEN = "333333333333333333";
const BOT = "444444444444444444";

const textMessage = (content: string, at = 1_000) => ({ author: { id: "bot" }, createdTimestamp: at, components: [{ content }] });

function channel(messages: ReturnType<typeof textMessage>[]) {
  const batch = new Collection(messages.map((message, index) => [String(index), message]));
  return { isTextBased: () => true, messages: { fetch: vi.fn().mockResolvedValue(batch) } };
}

function setUp(channels: Record<string, ReturnType<typeof channel>>) {
  const user = (id: string, bot = false) => ({ id, tag: `user-${id[0]}`, bot, createdTimestamp: 1, displayAvatarURL: () => "https://cdn.discordapp.com/a.png" });
  const members = new Collection([
    [STAYED, { id: STAYED, user: user(STAYED), joinedTimestamp: 5_000 }],
    [BOT, { id: BOT, user: user(BOT, true), joinedTimestamp: 1_000 }],
  ]);
  return {
    client: { user: { id: "bot" }, channels: { fetch: vi.fn((id: string) => Promise.resolve(channels[id])) }, users: { fetch: vi.fn((id: string) => Promise.resolve(user(id))) } } as never,
    guild: { name: "Arrakis", members: { fetch: vi.fn().mockResolvedValue(members) } } as never,
  };
}

describe("restoring member posts", () => {
  it("reads old and new join and leave log cards", () => {
    const members = new Map<string, LoggedMember>();
    readLogCard(`## Member joined\n**User:** paul (${LEFT})\n**Guild:** Arrakis`, 10, members);
    readLogCard(`### 🔴 Member left\n<@${LEFT}> (paul)`, 20, members);
    readLogCard(`## Player linked\n**User:** x (${SEEN})`, 30, members);
    expect([...members]).toEqual([[LEFT, { tag: "paul", joinedAt: 10, leftAt: 20 }]]);
  });

  it("plans current members from Discord and leavers from logs and stored activity, without bots", async () => {
    const { client, guild } = setUp({
      log: channel([textMessage(`## Member left\n**User:** paul (${LEFT})`, 9_000)]),
      welcome: channel([]),
      goodbye: channel([]),
    });
    const plan = await planRestore({ client, guild, welcomeChannelId: "welcome", goodbyeChannelId: "goodbye", logChannelIds: ["log", undefined], knownUsers: [{ userId: SEEN, tag: "stil" }, { userId: STAYED, tag: "here" }] });
    expect(plan.posts.map((post) => [post.kind, post.data.userId, post.data.leftAt])).toEqual([
      ["welcome", STAYED, undefined],
      ["goodbye", LEFT, 9_000],
      ["goodbye", SEEN, undefined],
      ["welcome", SEEN, undefined],
      ["welcome", LEFT, undefined],
    ]);
    expect(plan).toMatchObject({ welcomes: 3, goodbyes: 2, undatedGoodbyes: 1, alreadyPosted: 0 });
  });

  it("skips anyone already on a card, so running it again adds nothing", async () => {
    const posted = messageText(welcomePost({ userId: STAYED, tag: "a", serverName: "Arrakis" }) as never);
    const gone = messageText(goodbyePost({ userId: LEFT, tag: "paul", serverName: "Arrakis" }) as never);
    const { client, guild } = setUp({ welcome: channel([textMessage(posted)]), goodbye: channel([textMessage(gone)]) });
    const plan = await planRestore({ client, guild, welcomeChannelId: "welcome", goodbyeChannelId: "goodbye", logChannelIds: [], knownUsers: [] });
    expect(plan.posts).toEqual([]);
    expect(plan.alreadyPosted).toBe(1);
  });

  it("sends silently without pings and gives up when nothing gets through", async () => {
    const data = { userId: STAYED, tag: "a", serverName: "Arrakis" };
    const send = vi.fn().mockResolvedValue(undefined);
    await sendRestore([{ kind: "welcome", data }], send, () => Promise.resolve());
    const message = send.mock.calls[0]![1] as { flags: number; allowedMentions: unknown };
    expect(message.flags).toBe(MessageFlags.IsComponentsV2 | MessageFlags.SuppressNotifications);
    expect(message.allowedMentions).toEqual({ parse: [] });
    const broken = vi.fn().mockRejectedValue(new Error("Missing Access"));
    expect(await sendRestore(Array.from({ length: 10 }, () => ({ kind: "goodbye" as const, data })), broken, () => Promise.resolve())).toEqual({ sent: 0, failed: 3 });
  });
});
