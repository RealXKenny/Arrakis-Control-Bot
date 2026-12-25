import { readFileSync, readdirSync } from "node:fs";

import { MessagePayload } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { decorateComponents, duneText, loadDuneEmoji, resetDuneEmoji } from "../../../src/shared/discord/duneEmoji.js";
import { installPanelMessages, plainMessage } from "../../../src/shared/discord/panelMessages.js";

const create = vi.fn(({ name }: { name: string }) => Promise.resolve({ id: `id-${name}`, name }));
const load = () => loadDuneEmoji({ fetch: () => Promise.resolve(new Map([["1", { id: "1", name: "dune_check" }]])), create });

const drawn = readdirSync("data/emojis").map((file) => file.replace(/\.png$/u, ""));

describe("desert emoji", () => {
  afterEach(() => { resetDuneEmoji(); create.mockClear(); });

  it("has a picture for every emoji it swaps in", () => {
    const named = readFileSync("src/shared/discord/duneEmoji.ts", "utf8").match(/(?<=: ")dune_\w+(?=")/gu) ?? [];
    expect(named.filter((name) => !drawn.includes(name))).toEqual([]);
  });

  it("keeps ordinary emoji until ours are loaded", () => {
    expect(duneText("✅ Done")).toBe("✅ Done");
  });

  it("uploads only what is missing and leaves code alone", async () => {
    expect(await load()).toBe(drawn.length);
    expect(create).toHaveBeenCalledTimes(drawn.length - 1);
    expect(duneText("✅ Done ⚔️ `✅` ```\n✅\n```")).toBe("<:dune_check:1> Done <:dune_blades:id-dune_blades> `✅` ```\n✅\n```");
  });

  it("swaps panel text and button emoji as a message is built", async () => {
    await load();
    const components = [{ type: 17, components: [{ type: 10, content: "🏆 Winners" }, { type: 1, components: [{ type: 2, emoji: { name: "🔔" } }] }] }];
    decorateComponents(components);
    expect(JSON.stringify(components)).toContain("<:dune_trophy:id-dune_trophy> Winners");
    expect(JSON.stringify(components)).toContain('"id":"id-dune_bell"');

    installPanelMessages();
    const payload = new MessagePayload({ client: { options: { jsonTransformer: (value: unknown) => value } } } as never, { content: "✅ Saved" }).resolveBody();
    expect(JSON.stringify((payload as unknown as { body: unknown }).body)).toContain("<:dune_check:1> Saved");
  });

  it("swaps numbered steps, progress bars and arrows", async () => {
    await load();
    expect(duneText("1️⃣ 6️⃣ ▰▱ ▲ ▶️")).toBe(["num_1", "num_6"].map((name) => `<:dune_${name}:id-dune_${name}>`).join(" ")
      + " <:dune_bar_full:id-dune_bar_full><:dune_bar_empty:id-dune_bar_empty> <:dune_up:id-dune_up> <:dune_play:id-dune_play>");
    expect(duneText("Room 12, #1")).toBe("Room 12, #1");
  });

  it("keeps bars ordinary when a panel has no room for them", async () => {
    await load();
    const components = [{ type: 10, content: `🏆 ${"▰".repeat(300)}` }];
    decorateComponents(components);
    expect(components[0]?.content).toBe(`<:dune_trophy:id-dune_trophy> ${"▰".repeat(300)}`);
  });

  it("swaps content and embeds but not embed footers or relayed chat", async () => {
    await load();
    installPanelMessages();
    const target = { client: { options: { jsonTransformer: (value: unknown) => value } } } as never;
    const sent = (options: object): string => JSON.stringify((new MessagePayload(target, options).resolveBody() as unknown as { body: unknown }).body);
    const body = sent({ content: "🏆 Hi", embeds: [{ title: "🎵 Lounge", footer: { text: "🎵" } }] });
    expect(body).toContain("<:dune_trophy:id-dune_trophy> Hi");
    expect(body).toContain("<:dune_music:id-dune_music> Lounge");
    expect(body).toContain('"footer":{"text":"🎵"}');
    expect(sent(plainMessage({ content: "🏆 gg" }))).toContain('"content":"🏆 gg"');
  });

  it("has a desert emoji for every emoji written in the bot's messages", async () => {
    await load();
    // Canvas cards draw their own symbols and the console logger never reaches Discord.
    const skipped = ["announcementCards.ts", "logger.ts"];
    const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !skipped.some((name) => file.endsWith(name)));
    const left = sources.flatMap((file) => duneText(readFileSync(`src/${file}`, "utf8").replace(/`/gu, "")).match(/\p{Extended_Pictographic}|\u20E3|[▰▱▲▼]/gu) ?? []);
    // Legal marks are punctuation, not emoji.
    expect([...new Set(left)].filter((glyph) => !"©®™".includes(glyph))).toEqual([]);
  });
});
