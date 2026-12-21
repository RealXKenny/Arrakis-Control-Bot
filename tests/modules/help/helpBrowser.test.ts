import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";

import { data, execute } from "../../../src/commands/general/help/help.js";
import { HELP_CATEGORIES, getHelpCategory, searchHelp } from "../../../src/modules/help/helpCatalog.js";
import { createHelpCard, createHelpSearchModal } from "../../../src/modules/help/helpBrowser.js";
import { CURATED_EXAMPLES, commandExample, commandReference, flattenCommands } from "../../../src/modules/help/commandReference.js";
import { createHelpSession, getHelpSession, sweepHelpSessions } from "../../../src/modules/help/helpSessions.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../src/shared/discord/discordLimits.js";
import { getStoreSnapshot } from "../../helpers/storeSnapshot.js";

describe("interactive help browser", () => {
  it("catalogs every registered command exactly once, Apps included (#147)", async () => {
    const { slashCommands: commands } = await getStoreSnapshot();
    const catalogNames = HELP_CATEGORIES.flatMap((category) => category.commands.map((command) => command.name));
    const registered = [...flattenCommands(JSON.parse(readFileSync("data/commands.json", "utf8")) as Parameters<typeof flattenCommands>[0]).keys()];

    expect(HELP_CATEGORIES).toHaveLength(21);
    expect(catalogNames).toHaveLength(new Set(catalogNames).size);
    // Every runnable command path (and both Apps commands) is listed, and nothing that is not registered.
    expect(new Set(catalogNames)).toEqual(new Set(registered));
    expect(new Set(catalogNames.filter((name) => !["Report player", "Translate"].includes(name)).map((name) => name.split(" ")[0]))).toEqual(new Set(commands));
    expect(getHelpCategory("player-progression")?.commands).toHaveLength(15);
  });

  it("registers category choices and a search option, and keeps a rendered page within Discord limits", async () => {
    await getStoreSnapshot();
    const command = data.toJSON();
    const choices = command.options?.[0] && "choices" in command.options[0] ? command.options[0].choices : [];
    const session = createHelpSession({ ownerId: "owner", requestedBy: "Tester", categoryId: "player-progression" });
    const card = createHelpCard(session).toJSON();

    expect(choices).toHaveLength(21);
    expect(command.options?.[1]).toMatchObject({ name: "search", max_length: 100 });
    expect(session.totalPages).toBe(3);
    expect(countDisplayableText(card)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
    expect(countComponents(card)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
  });

  it("gives every command a description and an example", () => {
    for (const category of HELP_CATEGORIES) {
      for (const entry of category.commands) {
        expect(entry.description, entry.name).toBeTruthy();
        expect(entry.example, entry.name).toBeTruthy();
        if (!entry.app) expect(entry.example!.startsWith(`/${entry.name}`), entry.name).toBe(true);
      }
    }
    expect(commandExample("voice setup")).toBe("/voice setup join:#channel category:#channel panel:#channel");
    expect(commandExample("remind me")).toBe("/remind me in:2h what:Check the spice field");
    expect(commandExample("Report player")).toBe("Right-click a member > Apps > Report player");
    expect(commandExample("Translate")).toBe("Right-click a message > Apps > Translate");
    expect(commandExample("remind cancel")).toBe("/remind cancel id:<pick id>");
    expect(commandExample("no such command")).toBeUndefined();
  });

  it("only curates examples for registered commands, using their real option names", () => {
    const reference = commandReference();
    for (const [path, example] of Object.entries(CURATED_EXAMPLES)) {
      const command = reference.get(path);
      expect(command, path).toBeDefined();
      expect(example.startsWith(`/${path}`), path).toBe(true);
      const names = new Set(command!.options.map((option) => option.name));
      for (const used of example.slice(path.length + 1).matchAll(/(?:^| )([a-z-]+):/g)) expect(names.has(used[1]!), `${path} ${used[1]}`).toBe(true);
      for (const option of command!.options.filter((option) => option.required)) expect(example, `${path} needs ${option.name}`).toContain(`${option.name}:`);
    }
  });

  it("finds commands by name first, then by description, needing every word", () => {
    const names = (query: string) => searchHelp(query).map((hit) => hit.entry.name);
    expect(names("bank")[0]).toBe("bank balance");
    expect(names("/storm")[0]).toBe("storm");
    // Names containing both words come first; /music play only mentions playlists in its description.
    expect(names("music playlist").slice(0, 5)).toEqual(["music playlist save", "music playlist play", "music playlist list", "music playlist delete", "music playlist import"]);
    expect(names("music playlist").slice(5)).toEqual(["music play"]);
    // "Coriolis" is only in the description of /storm.
    expect(names("coriolis")).toContain("storm");
    expect(names("playlist zzzz")).toEqual([]);
    expect(names("   ")).toEqual([]);
    expect(searchHelp("trade").every((hit) => hit.category.commands.includes(hit.entry))).toBe(true);
  });

  it("falls back cleanly when data/commands.json cannot be read", () => {
    expect(commandReference("/no/such/commands.json").size).toBe(0);
  });

  it("shows search results with their category and keeps every page within Discord limits", async () => {
    await getStoreSnapshot();
    for (const query of ["a", "music", "nothing-matches-this"]) {
      const session = createHelpSession({ ownerId: "owner", requestedBy: "Tester", query });
      const card = createHelpCard(session).toJSON();
      const text = JSON.stringify(card);
      expect(countDisplayableText(card)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
      expect(countComponents(card)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
      expect(text).toContain(`help-search:${session.id}`);
      expect(text).toContain(`help-page:${session.id}:clear`);
      if (query === "music") expect(text).toContain("· Voice & Music");
      if (query === "nothing-matches-this") expect(text).toContain("No command matches that search.");
    }
    // A search text with backticks cannot break out of its code span.
    const tricky = createHelpCard(createHelpSession({ ownerId: "owner", requestedBy: "Tester", query: "`**bold**`" })).toJSON();
    expect(JSON.stringify(tricky)).toContain("'**bold**'");
  });

  it("keeps every category page within Discord limits with examples", async () => {
    await getStoreSnapshot();
    for (const category of HELP_CATEGORIES) {
      const session = createHelpSession({ ownerId: "owner", requestedBy: "Tester", categoryId: category.id });
      for (let page = 1; page <= Math.max(1, Math.ceil(category.commands.length / 6)); page += 1) {
        session.page = page;
        const card = createHelpCard(session).toJSON();
        expect(countDisplayableText(card), `${category.id} ${page}`).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
        expect(countComponents(card)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
      }
    }
    const modal = createHelpSearchModal(createHelpSession({ ownerId: "owner", requestedBy: "Tester", query: "bank" })).toJSON();
    expect(modal.custom_id).toMatch(/^help-search-modal:/);
    expect(JSON.stringify(modal)).toContain('"value":"bank"');
  });

  it("binds sessions to their identifiers and expires stale sessions", () => {
    const session = createHelpSession({ ownerId: "owner", requestedBy: "Tester" });
    expect(getHelpSession(session.id)?.ownerId).toBe("owner");
    sweepHelpSessions(session.touchedAt + 16 * 60 * 1_000);
    expect(getHelpSession(session.id)).toBeNull();
  });

  it("publishes a public Components V2 reply", async () => {
    const deferReply = vi.fn().mockResolvedValue(undefined);
    const editReply = vi.fn().mockResolvedValue(undefined);
    const interaction = {
      user: { id: "owner", tag: "Tester" },
      options: { getString: () => null },
      deferReply,
      editReply,
    } as unknown as ChatInputCommandInteraction;

    await execute(interaction);

    expect(deferReply).toHaveBeenCalledWith();
    expect(editReply).toHaveBeenCalledWith(expect.objectContaining({
      components: expect.any(Array),
      flags: MessageFlags.IsComponentsV2,
    }));
  });
});
