import { describe, expect, it } from "vitest";
import { createSpiceMapImage, describeSizes, sectorCell, sectorZone, summarizeSectors } from "../../../../src/modules/world/spice/spiceMap.js";

describe("spice map", () => {
  it("places sectors the way the game draws them: I at the top, A at the bottom, 1 to 9 left to right", () => {
    expect(sectorCell("I1")).toEqual({ sector: "I1", column: 0, row: 0 });
    expect(sectorCell("A9")).toEqual({ sector: "A9", column: 8, row: 8 });
    expect(sectorCell("H2")).toEqual({ sector: "H2", column: 1, row: 1 });
    expect(sectorCell("J1")).toBeNull();
    expect(sectorCell("A0")).toBeNull();
  });

  it("knows the PvE rows A and B from the PvP rest", () => {
    expect(sectorZone("A4")).toBe("PvE");
    expect(sectorZone("B9")).toBe("PvE");
    expect(sectorZone("C1")).toBe("PvP");
    expect(sectorZone("I9")).toBe("PvP");
  });

  it("groups fields by sector, richest first, and names their sizes", () => {
    const sectors = summarizeSectors([
      { id: "1", sector: "F3", size: "medium" },
      { id: "2", sector: "D5", size: "large" },
      { id: "3", sector: "D5", size: null },
      { id: "4", sector: null, size: "large" },
    ]);
    expect(sectors.map((entry) => entry.sector)).toEqual(["D5", "F3"]);
    expect(describeSizes(sectors[0]!)).toBe("1 Large, 1 field");
  });

  it("renders a PNG for fields with a sector and nothing without one", async () => {
    const image = await createSpiceMapImage([{ id: "1", sector: "H2", size: "large" }]);
    const png = image?.attachment as Buffer;
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(684);
    expect(image?.description).toContain("sector H2");
    await expect(createSpiceMapImage([{ id: "1", sector: null, size: "large" }])).resolves.toBeNull();
  });
});
