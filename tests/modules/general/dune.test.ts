import { describe, expect, it, vi } from "vitest";

import { autocomplete, data, execute } from "../../../src/commands/general/dune/dune.js";
import { findDuneAwakeningFact, suggestDuneAwakeningFacts } from "../../../src/modules/community/chatbot/duneAwakeningKnowledge.js";

describe("/dune", () => {
  it("registers a topic with autocomplete", () => {
    const json = data.toJSON();
    expect(json.name).toBe("dune");
    expect(json.options?.map((option) => option.name)).toEqual(["topic", "private"]);
  });

  it("finds facts by id, title or keywords", () => {
    expect(findDuneAwakeningFact("sandworm")?.id).toBe("sandworm");
    expect(findDuneAwakeningFact("Scout Ornithopter")?.id).toBe("scout-ornithopter");
    expect(findDuneAwakeningFact("shai hulud")?.id).toBe("sandworm");
    expect(findDuneAwakeningFact("   ")).toBeNull();
    expect(findDuneAwakeningFact("xyzzy quux")).toBeNull();
    expect(suggestDuneAwakeningFacts("orni").map((fact) => fact.id)[0]).toBe("ornithopter");
    expect(suggestDuneAwakeningFacts("")).toHaveLength(25);
  });

  it("answers with the fact, and privately when nothing matches", async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    await execute({ options: { getString: () => "spice", getBoolean: () => null }, reply } as never);
    expect(JSON.stringify(reply.mock.calls[0]![0])).toContain("Spice (melange)");
    await execute({ options: { getString: () => "nothing at all", getBoolean: () => null }, reply } as never);
    expect(reply.mock.calls[1]![0].flags & 64).toBe(64);
    const respond = vi.fn().mockResolvedValue(undefined);
    await autocomplete({ options: { getFocused: () => "storm" }, respond } as never);
    expect(respond.mock.calls[0]![0]).toEqual([{ name: "Coriolis storm", value: "coriolis-storm" }, { name: "What the Coriolis storm wipes", value: "coriolis-wipe" }]);
  });
});
