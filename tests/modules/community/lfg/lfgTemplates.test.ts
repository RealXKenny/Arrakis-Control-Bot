import { describe, expect, it, vi } from "vitest";

import { changeText, groupedAction } from "../../../../src/command-actions/server/community/lfg-templates.js";
import { autocomplete, data, execute } from "../../../../src/commands/community/lfg/lfg.js";
import type { LfgTemplateStorage } from "../../../../src/infrastructure/database/lfg/LfgTemplateRepository.js";
import { LfgTemplateService } from "../../../../src/modules/community/lfg/LfgTemplateService.js";
import {
  MAX_TEMPLATES,
  READY_MADE_TEMPLATES,
  describeTemplate,
  effectiveTemplates,
  findTemplate,
  resolveTemplate,
  templateChoices,
  templateKey,
  type StoredLfgTemplate,
} from "../../../../src/modules/community/lfg/lfgTemplates.js";

/** In-memory storage that behaves like the table: one row per (server, key). */
function memoryStorage(): LfgTemplateStorage & { rows: Map<string, StoredLfgTemplate> } {
  const rows = new Map<string, StoredLfgTemplate>();
  return {
    rows,
    initialize: () => Promise.resolve(),
    list: (guildId) => Promise.resolve([...rows].filter(([key]) => key.startsWith(`${guildId}|`)).map(([, row]) => row)),
    save: (guildId, key, template) => { rows.set(`${guildId}|${key}`, template); return Promise.resolve(); },
    remove: (guildId, key) => Promise.resolve(rows.delete(`${guildId}|${key}`)),
  };
}

const stored = (overrides: Partial<StoredLfgTemplate>): StoredLfgTemplate => ({
  name: "Raid night", activity: "pvp", spots: 8, title: null, note: null, openMinutes: 120, hidden: false, ...overrides,
});

describe("group templates (#103)", () => {
  it("offers the ready-made templates until a server changes or hides them", () => {
    expect(effectiveTemplates([]).map((template) => [template.name, template.source])).toEqual(READY_MADE_TEMPLATES.map((template) => [template.name, "ready-made"]));
    const list = effectiveTemplates([
      stored({ name: "Dungeon run", activity: "dungeon", spots: 3, note: "Harko Village" }),
      stored({ name: "Spice run", activity: "spice", spots: 4, hidden: true }),
      stored({ name: "Zeta convoy", activity: "other", spots: 6 }),
      stored({ name: "Raid night" }),
    ]);
    expect(list.map((template) => `${template.name}:${template.source}:${template.spots}`)).toEqual([
      "Dungeon run:server:3", "Deep Desert trip:ready-made:4", "PvP squad:ready-made:4", "Raid night:server:8", "Zeta convoy:server:6",
    ]);
  });

  it("matches names however they are typed and builds autocomplete choices", () => {
    expect(templateKey("  Raid   NIGHT ")).toBe("raid night");
    const list = effectiveTemplates([stored({})]);
    expect(findTemplate(list, "RAID night")?.name).toBe("Raid night");
    expect(findTemplate(list, "nothing")).toBeNull();
    expect(templateChoices(list, "desert")).toEqual([{ name: "Deep Desert trip (4)", value: "deep desert trip" }]);
    expect(templateChoices(list, "")).toHaveLength(5);
  });

  it("needs an activity and spots for a new template and keeps unchanged fields on a change", () => {
    expect(resolveTemplate({ name: "New" }, null)).toEqual({ error: "A new template needs an `activity` and `spots`." });
    expect(resolveTemplate({ name: "New", activity: "pvp" }, null)).toEqual({ error: "A new template needs an `activity` and `spots`." });
    expect(resolveTemplate({ name: "x".repeat(51), activity: "pvp", spots: 4 }, null)).toHaveProperty("error");
    expect(resolveTemplate({ name: "New", activity: "raid-boss", spots: 4 }, null)).toHaveProperty("error");
    expect(resolveTemplate({ name: "New", activity: "pvp", spots: 21 }, null)).toHaveProperty("error");
    expect(resolveTemplate({ name: "New", activity: "pvp", spots: 4, openMinutes: 45 }, null)).toHaveProperty("error");
    const current = { name: "Raid night", activity: "pvp", spots: 8, title: "Arena", note: "Meds", openMinutes: 240 };
    expect(resolveTemplate({ name: "raid night", spots: 10, note: null }, current)).toEqual({
      template: { name: "raid night", activity: "pvp", spots: 10, title: "Arena", note: null, openMinutes: 240 },
    });
    expect(resolveTemplate({ name: "dungeon RUN", note: "  Harko  " }, READY_MADE_TEMPLATES[0]!)).toEqual({
      template: { ...READY_MADE_TEMPLATES[0], note: "Harko" },
    });
    expect(changeText(null)).toBeUndefined();
    expect(changeText(" - ")).toBeNull();
    expect(changeText("Bring meds")).toBe("Bring meds");
  });

  it("describes a template for staff", () => {
    const [dungeon] = effectiveTemplates([]);
    expect(describeTemplate(dungeon!)).toBe("**Dungeon run**: 🗝️ Dungeon run, 4 spots, open 2 hours · ready-made");
    expect(describeTemplate({ ...dungeon!, source: "server", title: "Harko", note: "Meds" })).toBe("**Dungeon run**: 🗝️ Dungeon run, 4 spots, open 2 hours, title \"Harko\", note \"Meds\"");
  });
});

describe("group template service (#103)", () => {
  it("adds, changes, hides and removes templates", async () => {
    const storage = memoryStorage();
    const service = new LfgTemplateService(storage);
    expect(await service.save("g", { name: "Raid night", activity: "pvp", spots: 8 }, "u")).toMatchObject({ created: true, saved: { name: "Raid night", spots: 8 } });
    expect(await service.save("g", { name: "raid NIGHT", spots: 10 }, "u")).toMatchObject({ created: false, saved: { activity: "pvp", spots: 10 } });
    expect(await service.save("g", { name: "Dungeon run", spots: 3 }, "u")).toMatchObject({ created: false, saved: { name: "Dungeon run", activity: "dungeon", spots: 3 } });
    expect(await service.remove("g", "spice RUN", "u")).toBe("hidden");
    expect(storage.rows.get("g|spice run")).toMatchObject({ hidden: true });
    expect(await service.remove("g", "Raid night", "u")).toBe("removed");
    expect(await service.remove("g", "Raid night", "u")).toBe("missing");
    expect((await service.list("g")).map((template) => template.name)).toEqual(["Dungeon run", "Deep Desert trip", "PvP squad"]);
    expect(await service.save("g", { name: "Spice run" }, "u")).toMatchObject({ created: true, saved: { name: "Spice run", activity: "spice" } });
    expect((await service.list("other")).map((template) => template.source)).toEqual(["ready-made", "ready-made", "ready-made", "ready-made"]);
  });

  it("caps a server at 25 templates, ready-made ones included", async () => {
    const service = new LfgTemplateService(memoryStorage());
    for (let index = 0; index < MAX_TEMPLATES - READY_MADE_TEMPLATES.length; index += 1) {
      expect(await service.save("g", { name: `Group ${index}`, activity: "other", spots: 2 }, "u")).toHaveProperty("saved");
    }
    expect(await service.save("g", { name: "One more", activity: "other", spots: 2 }, "u")).toEqual({ error: `This server already has ${MAX_TEMPLATES} templates. Remove one first.` });
    expect(await service.save("g", { name: "Group 0", spots: 3 }, "u")).toHaveProperty("saved");
  });

  it("reuses the list for a minute and reads it again after a change", async () => {
    const storage = memoryStorage();
    const list = vi.spyOn(storage, "list");
    let now = 0;
    const service = new LfgTemplateService(storage, () => now);
    await service.list("g");
    await service.list("g");
    expect(list).toHaveBeenCalledTimes(1);
    now = 61_000;
    await service.list("g");
    expect(list).toHaveBeenCalledTimes(2);
    await service.save("g", { name: "Raid night", activity: "pvp", spots: 8 }, "u");
    expect((await service.list("g")).some((template) => template.name === "Raid night")).toBe(true);
  });
});

interface LfgOptions { template?: string; activity?: string; spots?: number; title?: string; note?: string; "open-for"?: number }

function lfgInteraction(options: LfgOptions, templates: LfgTemplateService | undefined) {
  const create = vi.fn((post: Record<string, unknown>) => Promise.resolve({ id: 7, ...post }));
  const reply = vi.fn<(payload: unknown) => Promise<void>>(() => Promise.resolve());
  const editReply = vi.fn<(payload: unknown) => Promise<void>>(() => Promise.resolve());
  const interaction = {
    guildId: "g",
    channelId: "c",
    user: { id: "u" },
    inGuild: () => true,
    memberPermissions: { has: () => false },
    reply,
    editReply,
    deferReply: vi.fn(() => Promise.resolve()),
    client: { lfg: { create }, lfgTemplates: templates },
    options: {
      getString: (name: keyof LfgOptions) => (options[name] as string | undefined) ?? null,
      getInteger: (name: keyof LfgOptions) => (options[name] as number | undefined) ?? null,
      getRole: () => null,
    },
  };
  return { interaction, create, reply, editReply };
}

describe("/lfg with a template (#103)", () => {
  it("fills in the template and lets typed values replace its own", async () => {
    const service = new LfgTemplateService(memoryStorage());
    await service.save("g", { name: "Raid night", activity: "pvp", spots: 8, title: "Arena", note: "Meds", openMinutes: 240 }, "u");
    const before = Date.now();
    const { interaction, create } = lfgInteraction({ template: "raid night", spots: 6 }, service);
    await execute(interaction as never);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ activity: "pvp", spots: 6, title: "Arena", note: "Meds" }));
    const closesAt = (create.mock.calls[0]![0] as { closesAt: Date }).closesAt.getTime();
    expect(closesAt).toBeGreaterThanOrEqual(before + 240 * 60_000);
    expect(closesAt).toBeLessThan(before + 241 * 60_000);

    const ready = lfgInteraction({ template: "deep desert trip", title: "To the wrecks" }, service);
    await execute(ready.interaction as never);
    expect(ready.create).toHaveBeenCalledWith(expect.objectContaining({ activity: "deep-desert", spots: 4, title: "To the wrecks", note: null }));
    const named = lfgInteraction({ template: "Dungeon run" }, service);
    await execute(named.interaction as never);
    expect(named.create).toHaveBeenCalledWith(expect.objectContaining({ title: "Dungeon run" }));
  });

  it("still works without a template and refuses a post with neither", async () => {
    const service = new LfgTemplateService(memoryStorage());
    const plain = lfgInteraction({ activity: "spice", spots: 3 }, service);
    await execute(plain.interaction as never);
    expect(plain.create).toHaveBeenCalledWith(expect.objectContaining({ activity: "spice", spots: 3, title: "Spice harvest" }));
    for (const options of [{}, { activity: "pvp" }, { spots: 4 }] satisfies LfgOptions[]) {
      const empty = lfgInteraction(options, service);
      await execute(empty.interaction as never);
      expect(empty.create).not.toHaveBeenCalled();
      expect(JSON.stringify(empty.reply.mock.calls[0]?.[0])).toContain("Pick an `activity` and `spots`, or a `template`.");
    }
    const unknown = lfgInteraction({ template: "nope" }, service);
    await execute(unknown.interaction as never);
    expect(JSON.stringify(unknown.reply.mock.calls[0]?.[0])).toContain("That template doesn't exist here any more.");
  });

  it("answers a failed template read without posting", async () => {
    const broken = { find: () => Promise.reject(new Error("db down")) } as unknown as LfgTemplateService;
    const { interaction, create, reply } = lfgInteraction({ template: "raid night" }, broken);
    await execute(interaction as never);
    expect(create).not.toHaveBeenCalled();
    expect(JSON.stringify(reply.mock.calls[0]?.[0])).toContain("Templates can't be read right now.");
  });

  it("autocompletes templates and stays quiet on errors", async () => {
    const respond = vi.fn<(choices: unknown) => Promise<void>>(() => Promise.resolve());
    const make = (templates: unknown, value: string) => ({ guildId: "g", client: { lfgTemplates: templates }, respond, options: { getFocused: () => ({ name: "template", value }) } });
    await autocomplete(make(new LfgTemplateService(memoryStorage()), "pvp") as never);
    expect(respond).toHaveBeenLastCalledWith([{ name: "PvP squad (4)", value: "pvp squad" }]);
    await autocomplete(make({ list: () => Promise.reject(new Error("db down")) }, "") as never);
    expect(respond).toHaveBeenLastCalledWith([]);
    await autocomplete(make(undefined, "") as never);
    expect(respond).toHaveBeenLastCalledWith([]);
  });

  it("keeps every /lfg option optional, template first", () => {
    const options = data.toJSON().options ?? [];
    expect(options[0]).toMatchObject({ name: "template", autocomplete: true });
    expect(options.every((option) => !option.required)).toBe(true);
  });
});

describe("/server lfg-templates (#103)", () => {
  async function run(options: Record<string, string | number | undefined>, service: LfgTemplateService | undefined) {
    const editReply = vi.fn<(payload: unknown) => Promise<void>>(() => Promise.resolve());
    const interaction = {
      guildId: "g",
      user: { id: "u" },
      inGuild: () => true,
      deferReply: vi.fn(() => Promise.resolve()),
      editReply,
      client: { lfgTemplates: service },
      options: {
        getString: (name: string) => (options[name] as string | undefined) ?? null,
        getInteger: (name: string) => (options[name] as number | undefined) ?? null,
      },
    };
    await groupedAction.execute(interaction as never);
    return JSON.stringify(editReply.mock.calls.at(-1)?.[0]);
  }

  it("adds, changes, lists and removes templates privately", async () => {
    const service = new LfgTemplateService(memoryStorage());
    expect(await run({ action: "save", name: "Raid night", activity: "pvp", spots: 8, note: "Meds" }, service)).toContain("Template added.");
    expect(await run({ action: "save", name: "Raid night", note: "-" }, service)).toContain("Template saved.");
    expect((await service.find("g", "raid night"))?.note).toBeNull();
    const list = await run({ action: "list" }, service);
    expect(list).toContain("**Raid night**: ⚔️ PvP, 8 spots, open 2 hours");
    expect(list).toContain("5 of 25.");
    expect(await run({ action: "remove", name: "PvP squad" }, service)).toContain("Hidden.");
    expect(await run({ action: "remove", name: "Raid night" }, service)).toContain("Removed.");
    expect(await run({ action: "remove", name: "Raid night" }, service)).toContain("There is no template with that name.");
  });

  it("explains what is missing", async () => {
    const service = new LfgTemplateService(memoryStorage());
    expect(await run({ action: "save" }, service)).toContain("Choose the template `name`.");
    expect(await run({ action: "save", name: "New" }, service)).toContain("A new template needs an `activity` and `spots`.");
    expect(await run({ action: "list" }, undefined)).toContain("Group templates need the bot's database");
  });
});
