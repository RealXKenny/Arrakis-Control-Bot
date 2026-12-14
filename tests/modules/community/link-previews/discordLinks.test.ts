import { describe, expect, it } from "vitest";
import { findGuildLinks, linkUrl } from "../../../../src/modules/community/link-previews/discordLinks.js";

const GUILD = "100000000000000001";
const OTHER = "100000000000000002";
const THREAD = "200000000000000001";
const MESSAGE = "300000000000000001";

describe("Discord link parsing", () => {
  it("finds thread and message links of this server, in order and once each", () => {
    const text = `see https://discord.com/channels/${GUILD}/${THREAD} and https://ptb.discord.com/channels/${GUILD}/${THREAD}/${MESSAGE} plus https://discord.com/channels/${GUILD}/${THREAD} again`;
    expect(findGuildLinks(text, GUILD)).toEqual([
      { guildId: GUILD, channelId: THREAD },
      { guildId: GUILD, channelId: THREAD, messageId: MESSAGE },
    ]);
  });

  it("ignores other servers and links the author hid", () => {
    const hidden = [
      `https://discord.com/channels/${OTHER}/${THREAD}`,
      `<https://discord.com/channels/${GUILD}/${THREAD}>`,
      `\`https://discord.com/channels/${GUILD}/${THREAD}\``,
      `\`\`\`\nhttps://discord.com/channels/${GUILD}/${THREAD}\n\`\`\``,
      `||https://discord.com/channels/${GUILD}/${THREAD}||`,
      `https://discord.com/channels/@me/${THREAD}`,
    ];
    for (const text of hidden) expect(findGuildLinks(text, GUILD)).toEqual([]);
  });

  it("answers at most two links per message", () => {
    const text = [1, 2, 3].map((n) => `https://discordapp.com/channels/${GUILD}/20000000000000000${n}`).join(" ");
    expect(findGuildLinks(text, GUILD)).toHaveLength(2);
  });

  it("builds the canonical link", () => {
    expect(linkUrl({ guildId: GUILD, channelId: THREAD, messageId: MESSAGE })).toBe(`https://discord.com/channels/${GUILD}/${THREAD}/${MESSAGE}`);
    expect(linkUrl({ guildId: GUILD, channelId: THREAD })).toBe(`https://discord.com/channels/${GUILD}/${THREAD}`);
  });
});
