import { MessagePayload } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { decorateComponents, duneText, loadDuneEmoji, resetDuneEmoji } from "../../../src/shared/discord/duneEmoji.js";
import { installPanelMessages } from "../../../src/shared/discord/panelMessages.js";

const create = vi.fn(({ name }: { name: string }) => Promise.resolve({ id: `id-${name}`, name }));
const load = () => loadDuneEmoji({ fetch: () => Promise.resolve(new Map([["1", { id: "1", name: "dune_check" }]])), create });

describe("desert emoji", () => {
  afterEach(() => { resetDuneEmoji(); create.mockClear(); });

  it("keeps ordinary emoji until ours are loaded", () => {
    expect(duneText("✅ Done")).toBe("✅ Done");
  });

  it("uploads only what is missing and leaves code alone", async () => {
    expect(await load()).toBe(23);
    expect(create).toHaveBeenCalledTimes(22);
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
});
