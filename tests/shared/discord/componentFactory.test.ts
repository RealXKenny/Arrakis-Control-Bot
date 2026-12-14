import { PANEL_COLORS } from "../../../src/shared/discord/panelStyle.js";
import { ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags } from "discord.js";
import { describe, expect, it } from "vitest";
import { createContainer, createV2Response } from "../../../src/shared/discord/componentFactory.js";

describe("componentFactory", () => {
  it("truncates text, applies the default accent, and separates children", () => {
    const container = createContainer({ title: "T".repeat(600), body: "B".repeat(3_300), children: [(builder) => builder.addTextDisplayComponents((text) => text.setContent("child"))] }).toJSON();
    expect(container.accent_color).toBe(PANEL_COLORS.accent);
    expect(container.components).toHaveLength(4);
    expect((container.components[0] as { content: string }).content).toHaveLength(500);
    expect((container.components[1] as { content: string }).content).toHaveLength(3_200);
    expect(container.components[2]?.type).toBe(14);
  });

  it("creates a Components V2 response without mutating its inputs", () => {
    const components = [createContainer({ title: "Status" })];
    const files: never[] = [];
    const response = createV2Response(components, files);
    expect(response.flags).toBe(MessageFlags.IsComponentsV2);
    expect(response.components).toHaveLength(1);
    expect(response.files).toHaveLength(1);
    expect(components).toHaveLength(1);
    expect(components[0]!.toJSON().components).toHaveLength(1);
    expect(files).toHaveLength(0);
  });

  it("puts a feature banner inside the first card, keeping its accent", () => {
    const card = createContainer({ title: "Banned", color: PANEL_COLORS.danger });
    const response = createV2Response([card], [], { artwork: "moderation", title: "Moderation", subtitle: "Member ban" });
    const json = (response.components[0] as ContainerBuilder).toJSON();
    expect(json.accent_color).toBe(PANEL_COLORS.danger);
    expect(json.components[0]).toMatchObject({ type: 12, items: [{ media: { url: "attachment://arrakis-temporary-response.png" }, description: "Moderation banner" }] });
    expect(json.components[1]).toMatchObject({ content: "Banned" });
    expect((response.files[0] as { description?: string }).description).toContain("Moderation — Member ban");
  });

  it("preserves panels that already provide their own visual", () => {
    const panel = new ContainerBuilder().addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL("attachment://existing.png")));
    const response = createV2Response([panel], [{ attachment: Buffer.from("image"), name: "existing.png" }]);
    expect(response.components).toEqual([panel]);
    expect(response.files).toHaveLength(1);
  });
});
