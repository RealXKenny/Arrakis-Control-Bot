import { afterEach, describe, expect, it, vi } from "vitest";

import { groupedAction } from "../../../../src/command-actions/moderation/message-log/messageLogSearch.js";
import { MessageLogRepository, buildMessageLogQuery, type MessageLogEntry, type MessageLogFilter, type MessageLogSearch } from "../../../../src/infrastructure/database/messages/MessageLogRepository.js";
import { PAGE_SIZE, TEXT_LIMIT, formatEntry, parseDay, quote } from "../../../../src/modules/moderation/message-log/messageLog.js";

const base: MessageLogFilter = { guildId: "g1", kind: "both", limit: 5, offset: 0 };

function entry(overrides: Partial<MessageLogEntry> = {}): MessageLogEntry {
  return {
    kind: "deleted",
    messageId: "m1",
    channelId: "c1",
    authorId: "u1",
    authorTag: "sand_walker",
    at: new Date("2027-04-02T10:00:00Z"),
    before: "hello",
    after: null,
    attachments: 0,
    ...overrides,
  };
}

interface FakeOptions {
  kind?: string | null;
  from?: string | null;
  to?: string | null;
  page?: number | null;
  member?: string | null;
  channel?: string | null;
}

function fakeInteraction(options: FakeOptions, messageLog: MessageLogSearch | undefined, guildId: string | null = "g1") {
  const editReply = vi.fn<(payload: unknown) => Promise<void>>(() => Promise.resolve());
  const interaction = {
    guildId,
    inGuild: () => guildId !== null,
    deferReply: vi.fn(() => Promise.resolve()),
    editReply,
    client: { messageLog },
    options: {
      getString: (name: string) => (options as Record<string, string | null | undefined>)[name] ?? null,
      getInteger: (name: string) => (name === "page" ? options.page ?? null : null),
      getUser: () => (options.member ? { id: options.member } : null),
      getChannel: () => (options.channel ? { id: options.channel } : null),
    },
  };
  return { interaction, editReply };
}

/** All text a Components V2 reply shows, flattened. */
function replyText(editReply: ReturnType<typeof vi.fn>): string {
  return JSON.stringify(editReply.mock.calls.at(-1)?.[0]);
}

async function run(options: FakeOptions, messageLog: MessageLogSearch | undefined, guildId: string | null = "g1") {
  const { interaction, editReply } = fakeInteraction(options, messageLog, guildId);
  await groupedAction.execute(interaction as never);
  return { interaction, editReply, text: replyText(editReply) };
}

afterEach(() => {
  delete process.env.MESSAGE_ARCHIVE_RETENTION_DAYS;
});

describe("message log helpers (#106)", () => {
  it("parses whole New York days and rejects anything else", () => {
    expect(parseDay("2027-04-01")?.toISOString()).toBe("2027-04-01T04:00:00.000Z");
    expect(parseDay(" 2028-02-29 ")?.toISOString()).toBe("2028-02-29T05:00:00.000Z");
    for (const bad of ["2027-02-30", "2027-13-01", "2027-4-1", "01-04-2027", "", null, undefined, "2027-04-01T00:00"]) {
      expect(parseDay(bad)).toBeNull();
    }
  });

  it("quotes message text safely and briefly", () => {
    expect(quote("hi @everyone **bold**")).toBe("hi @\u200beveryone \\*\\*bold\\*\\*");
    expect(quote("line one\n\nline   two")).toBe("line one line two");
    expect(quote("   ")).toBe("*[no text]*");
    const long = quote("a".repeat(TEXT_LIMIT + 50));
    expect(long.length).toBe(TEXT_LIMIT);
    expect(long.endsWith("…")).toBe(true);
  });

  it("formats deletions and edits with author, channel, time and attachments", () => {
    const deleted = formatEntry(entry({ attachments: 2 }), "g1");
    expect(deleted[0]).toBe("🗑️ **Deleted** · <@u1> (sand\\_walker) in <#c1> · <t:1806660000:f> · 2 attachments");
    expect(deleted[1]).toBe("> hello");
    const edited = formatEntry(entry({ kind: "edited", before: "old", after: "new <@123>", attachments: 1 }), "g1");
    expect(edited[0]).toContain("✏️ **Edited**");
    expect(edited[0]).toContain("· 1 attachment ·");
    expect(edited[0]).toContain("[jump](<https://discord.com/channels/g1/c1/m1>)");
    expect(edited.slice(1)).toEqual(["> **Before:** old", "> **After:** new <@\u200b123>"]);
  });
});

describe("message log query (#106)", () => {
  it("searches deletions and edits together, newest first, without bots or webhooks", () => {
    const { text, values } = buildMessageLogQuery(base);
    expect(text).toContain("FROM bot_discord_messages m");
    expect(text).toContain("FROM bot_discord_message_edits e JOIN bot_discord_messages m");
    expect(text).toContain("UNION ALL");
    expect(text.match(/m\.is_bot = false/g)).toHaveLength(2);
    expect(text.match(/m\.webhook_id IS NULL/g)).toHaveLength(2);
    expect(text).toMatch(/ORDER BY at DESC, message_id DESC LIMIT \$2 OFFSET \$3$/);
    expect(values).toEqual(["g1", 6, 0]);
  });

  it("asks only for the chosen kind and binds every filter as a value", () => {
    const from = new Date("2027-04-01T00:00:00Z");
    const to = new Date("2027-04-03T00:00:00Z");
    const deleted = buildMessageLogQuery({ ...base, kind: "deleted", authorId: "u'1", channelId: "c1", from, to, offset: 10 });
    expect(deleted.text).not.toContain("bot_discord_message_edits");
    expect(deleted.text).not.toContain("u'1");
    expect(deleted.text).toContain("m.author_id = $2");
    expect(deleted.text).toContain("m.deleted_at >= $4");
    expect(deleted.text).toContain("m.deleted_at < $5");
    expect(deleted.values).toEqual(["g1", "u'1", "c1", from, to, 6, 10]);
    const edited = buildMessageLogQuery({ ...base, kind: "edited", from });
    expect(edited.text).not.toContain("'deleted' AS kind");
    expect(edited.text).toContain("e.edited_at >= $2");
  });

  it("maps rows and tells whether there is another page", async () => {
    const row = { kind: "edited", message_id: "m1", channel_id: "c1", author_id: "u1", author_tag: "a", at: new Date(0), before: "x", after: "y", attachments: "2" };
    const query = vi.fn(() => Promise.resolve({ rows: [row, row, row] }));
    const repository = new MessageLogRepository({ query } as never);
    const result = await repository.search({ ...base, limit: 2 });
    expect(result.more).toBe(true);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toEqual({ kind: "edited", messageId: "m1", channelId: "c1", authorId: "u1", authorTag: "a", at: new Date(0), before: "x", after: "y", attachments: 2 });
    query.mockResolvedValueOnce({ rows: [row] });
    expect((await repository.search({ ...base, limit: 2 })).more).toBe(false);
  });
});

describe("/moderation message-log (#106)", () => {
  it("replies privately and searches with the chosen filters and page", async () => {
    const search = vi.fn<MessageLogSearch["search"]>(() => Promise.resolve({ entries: [entry()], more: true }));
    process.env.MESSAGE_ARCHIVE_RETENTION_DAYS = "30";
    const { interaction, text } = await run({ kind: "deleted", member: "u1", channel: "c1", from: "2027-04-01", to: "2027-04-02", page: 3 }, { search });
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(search).toHaveBeenCalledWith({
      guildId: "g1",
      kind: "deleted",
      authorId: "u1",
      channelId: "c1",
      from: new Date("2027-04-01T04:00:00Z"),
      to: new Date("2027-04-03T04:00:00Z"),
      limit: PAGE_SIZE,
      offset: 2 * PAGE_SIZE,
    });
    expect(text).toContain("Deleted");
    expect(text).toContain("Page 3 · more with `page:4`");
    expect(text).toContain("Messages are kept for 30 days");
    expect(text).toContain('"allowedMentions":{"parse":[]}');
  });

  it("defaults to both kinds, page one and no filters", async () => {
    const search = vi.fn<MessageLogSearch["search"]>(() => Promise.resolve({ entries: [], more: false }));
    const { text } = await run({}, { search });
    expect(search).toHaveBeenCalledWith({ guildId: "g1", kind: "both", authorId: null, channelId: null, from: null, to: null, limit: PAGE_SIZE, offset: 0 });
    expect(text).toContain("No deleted or edited messages match.");
    expect(text).toContain("Messages are kept until MESSAGE_ARCHIVE_RETENTION_DAYS is set.");
  });

  it("rejects bad dates and reversed ranges without searching", async () => {
    const search = vi.fn<MessageLogSearch["search"]>();
    expect((await run({ from: "2027-02-30" }, { search })).text).toContain("Dates must be real days");
    expect((await run({ to: "tomorrow!!" }, { search })).text).toContain("Dates must be real days");
    expect((await run({ from: "2027-04-03", to: "2027-04-02" }, { search })).text).toContain("The first day must not be after the last day.");
    expect((await run({ from: "2027-04-02", to: "2027-04-02" }, { search: vi.fn<MessageLogSearch["search"]>(() => Promise.resolve({ entries: [], more: false })) })).text).toContain("No deleted or edited");
    expect(search).not.toHaveBeenCalled();
  });

  it("explains a missing database and use outside a server", async () => {
    expect((await run({}, undefined)).text).toContain("needs the bot's database");
    expect((await run({}, { search: vi.fn() }, null)).text).toContain("only be used inside a server");
  });

  it("says when a later page is empty", async () => {
    const search = vi.fn<MessageLogSearch["search"]>(() => Promise.resolve({ entries: [], more: false }));
    expect((await run({ page: 2 }, { search })).text).toContain("No more results.");
  });
});
