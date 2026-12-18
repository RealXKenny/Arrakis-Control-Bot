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
    expect(read("look", { attachments: ["image/gif"] })).toBe("look [GIF]");
    expect(read("   ")).toBe("");
  });
});

describe("pictures from Discord in game chat (#138)", () => {
  it("counts repeated kinds in one short note, images first, spoilers last", () => {
    const attachments = [
      { contentType: "image/png", name: "a.png" },
      { contentType: "image/jpeg", name: "b.jpg" },
      { contentType: "image/webp", name: "c.webp" },
      { contentType: "image/gif", name: "d.gif" },
      { contentType: "application/pdf", name: "base.pdf" },
      { contentType: "image/png", name: "SPOILER_e.png", spoiler: true },
      { contentType: "image/png", name: "SPOILER_f.png", spoiler: true },
    ];
    expect(read("our base", { attachments })).toBe("our base [3 images] [GIF] [file] [2 spoiler images]");
    expect(read("", { attachments: [{ contentType: "video/mp4" }, { contentType: "video/webm" }, { contentType: "audio/ogg" }, { contentType: "audio/mpeg" }] }))
      .toBe("[2 videos] [2 audio clips]");
  });

  it("names an attachment without a content type by its file extension", () => {
    expect(read("", { attachments: [{ contentType: null, name: "map.PNG" }, { contentType: null, name: "dance.gif" }, { contentType: null, name: "notes" }] }))
      .toBe("[image] [GIF] [file]");
  });

  it("turns bare picture and GIF links into a note, but keeps other links and links with previews off", () => {
    expect(read("lol https://tenor.com/view/sandworm-dune-gif-1234567")).toBe("lol [GIF]");
    expect(read("https://media.giphy.com/media/abc/giphy.gif")).toBe("[GIF]");
    expect(read("look https://cdn.discordapp.com/attachments/1/2/base.png?ex=abc&is=def&hm=123 here")).toBe("look [image] here");
    expect(read("https://i.imgur.com/AbCd.jpeg.")).toBe("[image].");
    expect(read("guide https://example.com/guides/image.html")).toBe("guide example.com/guides/image.html");
    expect(read("quiet <https://example.com/map.png>")).toBe("quiet example.com/map.png");
    expect(read("[map](https://example.com/map.png)")).toBe("map (example.com/map.png)");
  });

  it("never passes on an attachment URL or file name and stays on one line", () => {
    const text = read("first line\nsecond", { attachments: [{ contentType: "image/png", name: "secret-base-coordinates.png" }] });
    expect(text).toBe("first line second [image]");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("http");
  });
});
