import { describe, expect, it, vi } from "vitest";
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

describe("translated spice map (#63)", () => {
  async function drawnText(draw: () => Promise<unknown>): Promise<string[]> {
    const { CanvasRenderingContext2D } = await import("canvas");
    const texts: string[] = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    const spy = vi.spyOn(CanvasRenderingContext2D.prototype, "fillText").mockImplementation(function (this: InstanceType<typeof CanvasRenderingContext2D>, text: string, x: number, y: number, maxWidth?: number) {
      texts.push(text);
      return original.call(this, text, x, y, maxWidth);
    });
    try {
      await draw();
    } finally {
      spy.mockRestore();
    }
    return texts;
  }

  it("draws the footer in the given language and keeps sector names", async () => {
    const one = await drawnText(() => createSpiceMapImage([{ id: "1", sector: "H2", size: "large" }], "spice.png", "fr"));
    expect(one).toEqual(expect.arrayContaining(["Grand champ d’épice · Secteur H2", "Désert profond · Zone JcJ", "Arrakis Control · veille d’épice", "H2"]));

    const many = await drawnText(() => createSpiceMapImage([{ id: "1", sector: "B3", size: "small" }, { id: "2", sector: "D5", size: "large" }], "spice.png", "ja"));
    expect(many).toEqual(expect.arrayContaining(["新しいスパイスフィールド 2 件 · 最多は D5"]));
  });

  it("stays English by default", async () => {
    const texts = await drawnText(() => createSpiceMapImage([{ id: "1", sector: "H2", size: "large" }]));
    expect(texts).toEqual(expect.arrayContaining(["Large spice field · Sector H2", "Arrakis Control · spice watch"]));
  });
});
