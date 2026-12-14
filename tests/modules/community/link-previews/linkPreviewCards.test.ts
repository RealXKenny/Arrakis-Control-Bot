import { describe, expect, it } from "vitest";
import { messagePreviewCard, threadPreviewCard } from "../../../../src/modules/community/link-previews/linkPreviewCards.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";

const thread = {
  url: "https://discord.com/channels/1/2",
  name: "Best *spice* routes",
  parentId: "300000000000000001",
  ownerId: "400000000000000001",
  createdAt: 1_765_000_000,
  messageCount: 12,
  memberCount: 1,
  tags: ["Guide", "Tip"],
  archived: false,
  locked: false,
  description: "Where to farm spice safely.",
  imageUrl: null,
};

const message = {
  url: "https://discord.com/channels/1/2/3",
  channelId: "300000000000000001",
  authorId: "400000000000000001",
  authorName: "Kenny",
  authorAvatarUrl: "https://cdn.discordapp.com/embed/avatars/0.png",
  createdAt: 1_765_000_000,
  edited: true,
  text: "Server restarts at 4 AM.",
  imageUrls: ["https://cdn.discordapp.com/attachments/1/2/a.png"],
  files: ["notes.txt"],
};

describe("link preview cards", () => {
  it("shows a thread's name, description, tags, numbers and an open button", () => {
    const json = threadPreviewCard(thread).toJSON();
    const text = JSON.stringify(json);
    expect(text).toContain("Best \\\\*spice\\\\* routes");
    expect(text).toContain("Where to farm spice safely.");
    expect(text).toContain("`Guide` `Tip`");
    expect(text).toContain("12 messages · 1 member · open");
    expect(text).toContain("Open thread");
    expect(text).toContain(thread.url);
  });

  it("says so when a thread has no description, and shows its picture as a thumbnail", () => {
    const text = JSON.stringify(threadPreviewCard({ ...thread, description: "  ", imageUrl: "https://cdn.discordapp.com/attachments/1/2/b.png", locked: true }).toJSON());
    expect(text).toContain("no description yet");
    expect(text).toContain("b.png");
    expect(text).toContain("locked");
  });

  it("reposts a message with author, text, pictures, files and a jump button", () => {
    const text = JSON.stringify(messagePreviewCard(message).toJSON());
    for (const part of ["**Kenny**", "<#300000000000000001>", "edited", "Server restarts at 4 AM.", "a.png", "`notes.txt`", "Jump to message", message.url]) expect(text).toContain(part);
  });

  it("stays within Discord's limits for very long text", () => {
    for (const card of [
      threadPreviewCard({ ...thread, description: "x ".repeat(5_000), tags: Array.from({ length: 5 }, (_, i) => `tag ${i}`) }),
      messagePreviewCard({ ...message, text: "y ".repeat(5_000), imageUrls: Array.from({ length: 10 }, (_, i) => `https://cdn.discordapp.com/${i}.png`), files: Array.from({ length: 10 }, (_, i) => `f${i}.zip`) }),
    ]) {
      const json = card.toJSON();
      expect(countDisplayableText(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
      expect(countComponents(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    }
  });

  it("says so when a message has nothing to show", () => {
    expect(JSON.stringify(messagePreviewCard({ ...message, text: "", imageUrls: [], files: [] }).toJSON())).toContain("no text to show");
  });
});
