import { Collection, MessageFlagsBitField, type Message } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { MessageArchiveService, snapshot } from "../../../src/modules/audit/MessageArchiveService.js";

function fakeMessage(content: string, editedAt: Date | null = null, author: { bot?: boolean; webhookId?: string } = {}): Message {
  return {
    id: "message", guildId: "guild", channelId: "channel", content, partial: false,
    author: { id: author.bot ? "bot" : "user", tag: author.bot ? "Bot#0001" : "User#0001", bot: author.bot ?? false }, type: 0,
    flags: new MessageFlagsBitField(), webhookId: author.webhookId ?? null,
    createdAt: new Date("2026-09-20T12:00:00Z"), editedAt,
    attachments: new Collection(), embeds: [], components: [], stickers: new Collection(), reference: null,
  } as unknown as Message;
}

describe("MessageArchiveService", () => {
  it("captures stable message context and metadata", () => {
    expect(snapshot(fakeMessage("hello"))).toMatchObject({
      messageId: "message", guildId: "guild", channelId: "channel", authorId: "user", content: "hello",
      metadata: { attachments: [], embeds: [], components: [], stickers: [], reference: null },
    });
  });

  it("logs before and after content only when the repository records a real edit", async () => {
    const before = snapshot(fakeMessage("before"));
    const repository = { initialize: vi.fn(), save: vi.fn(), recordEdit: vi.fn().mockResolvedValue({ ...before, deletedAt: null }), markDeleted: vi.fn() };
    const sendTo = vi.fn().mockResolvedValue(undefined);
    const service = new MessageArchiveService(repository as never, { activityChannelId: "log", sendTo } as never);
    await service.edited(fakeMessage("before"), fakeMessage("after", new Date("2026-09-20T12:01:00Z")));
    expect(sendTo).toHaveBeenCalledWith("log", "Message edited", expect.arrayContaining([expect.stringContaining("Before"), expect.stringContaining("After")]));
    repository.recordEdit.mockResolvedValueOnce(null);
    await service.edited(fakeMessage("after"), fakeMessage("after"));
    expect(sendTo).toHaveBeenCalledOnce();
  });

  it("logs recovered database content when a message is deleted", async () => {
    const archived = { ...snapshot(fakeMessage("saved content")), deletedAt: new Date() };
    const repository = { initialize: vi.fn(), save: vi.fn(), recordEdit: vi.fn(), markDeleted: vi.fn().mockResolvedValue(archived) };
    const sendTo = vi.fn().mockResolvedValue(undefined);
    await new MessageArchiveService(repository as never, { activityChannelId: "log", sendTo } as never).deleted(fakeMessage(""));
    expect(sendTo).toHaveBeenCalledWith("log", "Message deleted", expect.arrayContaining([expect.stringContaining("saved content")]));
  });

  it("archives bot and webhook edits but leaves them out of the activity log", async () => {
    for (const author of [{ bot: true }, { webhookId: "webhook" }]) {
      const before = snapshot(fakeMessage("panel v1", null, author));
      const repository = { recordEdit: vi.fn().mockResolvedValue({ ...before, deletedAt: null }) };
      const sendTo = vi.fn().mockResolvedValue(undefined);
      await new MessageArchiveService(repository as never, { activityChannelId: "log", sendTo } as never)
        .edited(fakeMessage("panel v1", null, author), fakeMessage("panel v2", new Date("2026-09-20T12:01:00Z"), author));
      expect(repository.recordEdit).toHaveBeenCalledOnce();
      expect(sendTo).not.toHaveBeenCalled();
    }
  });

  it("archives deleted bot messages without logging them", async () => {
    const archived = { ...snapshot(fakeMessage("old panel", null, { bot: true })), deletedAt: new Date() };
    const repository = { markDeleted: vi.fn().mockResolvedValue(archived) };
    const sendTo = vi.fn().mockResolvedValue(undefined);
    await new MessageArchiveService(repository as never, { activityChannelId: "log", sendTo } as never).deleted(fakeMessage("", null, { bot: true }));
    expect(repository.markDeleted).toHaveBeenCalledOnce();
    expect(sendTo).not.toHaveBeenCalled();
  });

  it("lists only member messages in bulk-delete logs and skips bot-only purges", async () => {
    const member = { ...snapshot(fakeMessage("member text")), messageId: "m1", deletedAt: new Date() };
    const bot = { ...snapshot(fakeMessage("bot text", null, { bot: true })), messageId: "b1", deletedAt: new Date() };
    const repository = { markDeleted: vi.fn().mockResolvedValueOnce(member).mockResolvedValueOnce(bot) };
    const sendTo = vi.fn().mockResolvedValue(undefined);
    const service = new MessageArchiveService(repository as never, { activityChannelId: "log", sendTo } as never);
    await service.bulkDeleted(new Collection([["m1", fakeMessage("member text")], ["b1", fakeMessage("bot text", null, { bot: true })]]));
    expect(sendTo).toHaveBeenCalledWith("log", "Messages bulk deleted", expect.arrayContaining(["**Messages archived:** 1"]));
    expect(sendTo.mock.calls[0][2].join("\n")).not.toContain("bot text");

    repository.markDeleted.mockResolvedValueOnce(bot);
    await service.bulkDeleted(new Collection([["b1", fakeMessage("bot text", null, { bot: true })]]));
    expect(sendTo).toHaveBeenCalledOnce();
  });

  it("queues new messages instead of writing each one and flushes on stop", async () => {
    const repository = { enqueue: vi.fn(), start: vi.fn(), stop: vi.fn().mockResolvedValue(undefined), takeDroppedCount: vi.fn().mockReturnValue(3), purgeOlderThan: vi.fn().mockResolvedValue(0), bufferedCount: 0 };
    const service = new MessageArchiveService(repository as never, { activityChannelId: "log", sendTo: vi.fn() } as never);
    await service.created(fakeMessage("hello"));
    expect(repository.enqueue).toHaveBeenCalledWith(expect.objectContaining({ messageId: "message", content: "hello" }));
    const onError = vi.fn();
    service.start(onError, 30);
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("Dropped 3 message"));
    expect(repository.purgeOlderThan).toHaveBeenCalledWith(30);
    await service.stop();
    expect(repository.stop).toHaveBeenCalledOnce();
  });

  it("never purges when retention is off", () => {
    const repository = { enqueue: vi.fn(), start: vi.fn(), stop: vi.fn(), takeDroppedCount: vi.fn().mockReturnValue(0), purgeOlderThan: vi.fn(), bufferedCount: 0 };
    const service = new MessageArchiveService(repository as never, { activityChannelId: "log", sendTo: vi.fn() } as never);
    service.start(vi.fn(), 0);
    expect(repository.purgeOlderThan).not.toHaveBeenCalled();
    void service.stop();
  });
});
