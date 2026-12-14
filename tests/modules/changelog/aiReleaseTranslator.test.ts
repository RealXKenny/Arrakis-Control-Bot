import { describe, expect, it, vi } from "vitest";

import { AiReleaseTranslator, parseSection } from "../../../src/modules/changelog/aiReleaseTranslator.js";

const sections = [{ title: "Added", items: ["A new `/changelog` button.", "Faster updates."] }];

describe("AI release translator", () => {
  it("translates section by section and remembers the result", async () => {
    const generate = vi.fn().mockResolvedValue("### Neu\n- Ein neuer `/changelog`-Button.\n- Schnellere Updates.");
    const translator = new AiReleaseTranslator({ ready: true, generate });
    expect(await translator.translateSections("de", sections)).toEqual([{ title: "Neu", items: ["Ein neuer `/changelog`-Button.", "Schnellere Updates."] }]);
    expect(generate.mock.calls[0]![0].system).toContain("German");
    expect(generate.mock.calls[0]![0].message).toBe("### Added\n- A new `/changelog` button.\n- Faster updates.");
    expect(generate.mock.calls[0]![1]).toMatchObject({ temperature: 0.2 });
    await translator.translateSections("de", sections);
    expect(generate).toHaveBeenCalledOnce();
  });

  it("gives up (so English shows) when the model is off, busy or drops a bullet, and retries later", async () => {
    expect(await new AiReleaseTranslator({ ready: false, generate: vi.fn() }).translateSections("fr", sections)).toBeNull();
    const generate = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce("### Nouveau\n- Un seul point.").mockResolvedValue("### Nouveau\n- Un bouton.\n- Plus rapide.");
    const translator = new AiReleaseTranslator({ ready: true, generate });
    expect(await translator.translateSections("fr", sections)).toBeNull();
    await Promise.resolve();
    expect(await translator.translateSections("fr", sections)).toBeNull();
    await Promise.resolve();
    expect(await translator.translateSections("fr", sections)).toEqual([{ title: "Nouveau", items: ["Un bouton.", "Plus rapide."] }]);
    expect(await translator.translateSections("en", sections)).toBeNull();
  });

  it("keeps the English heading when the model leaves it out", () => {
    expect(parseSection("- Uno.\n- Dos.", sections[0]!)).toEqual({ title: "Added", items: ["Uno.", "Dos."] });
  });
});
