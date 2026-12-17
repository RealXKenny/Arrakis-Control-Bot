import { describe, expect, it } from "vitest";

import { readableForGame, shortLink, type ReadableLookups } from "../../../src/modules/chat/readableGameText.js";

const names: ReadableLookups = {
  member: (id) => ({ "111111111111111111": "Chani", "333333333333333333": "Line\nBreak" } as Record<string, string>)[id],
  channel: (id) => (id === "444444444444444444" ? "deep-desert" : undefined),
  role: (id) => (id === "555555555555555555" ? "Fremen" : undefined),
};
const read = (text: string, extras = {}) => readableForGame(text, names, extras);

describe("readable Discord text for game chat (#82)", () => {
  it("shows custom emoji as :name:", () => {
    expect(read("gg <:sandworm:222222222222222222> <a:spice:222222222222222223>")).toBe("gg :sandworm: :spice:");
  });

  it("shows mentions by display name, channel or role name, never as an id", () => {
    expect(read("<@111111111111111111> and <@!111111111111111111> meet in <#444444444444444444>, <@&555555555555555555>"))
      .toBe("@Chani and @Chani meet in #deep-desert, @Fremen");
    expect(read("<@999999999999999999> <#999999999999999999> <@&999999999999999999>")).toBe("@member #channel @role");
    expect(read("hi <@333333333333333333>")).toBe("hi @Line Break");
    expect(read("@everyone gather")).toBe("@everyone gather");
  });

  it("shortens links and keeps masked link text", () => {
    expect(read("watch https://www.youtube.com/watch?v=abc123, now")).toBe("watch youtube.com/…, now");
    expect(read("join https://discord.gg/dune")).toBe("join discord.gg/dune");
    expect(read("see <https://example.com/>")).toBe("see example.com");
    expect(read("[the guide](https://docs.example.com/game-guides/very/long/path/to/page)")).toBe("the guide (docs.example.com/…)");
    expect(shortLink("not a url")).toBe("not a url");
    expect(shortLink("ftp://example.com/file")).toBe("ftp://example.com/file");
  });

  it("turns slash commands and timestamps into words", () => {
    expect(read("try </market-watch add:123456789012345678>")).toBe("try /market-watch add");
    expect(read("storm at <t:1797485400:R>")).toBe("storm at 2026-12-17 05:30 UTC");
  });

  it("drops markdown markers and keeps one line", () => {
    expect(read("# Raid\n> **meet** at __base__ ~~now~~ ||secret||\n-# small")).toBe("Raid meet at base now secret small");
    expect(read("```js\nconst x = 1;\n``` and `inline`")).toBe("const x = 1; and inline");
    expect(read("a\n\n\tb")).toBe("a b");
  });

  it("names attachments and stickers, even without text", () => {
    expect(read("", { attachments: ["image/png", "video/mp4", "audio/ogg", null], stickers: ["Shai-Hulud", ""] }))
      .toBe("[image] [video] [audio] [file] [sticker: Shai-Hulud] [sticker]");
    expect(read("look", { attachments: ["image/gif"] })).toBe("look [image]");
    expect(read("   ")).toBe("");
  });
});
