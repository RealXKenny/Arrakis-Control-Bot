import { describe, expect, it } from "vitest";
import { loadLinkPreviewConfig } from "../../../src/infrastructure/config/linkPreviews.js";

describe("link preview configuration", () => {
  it("previews thread links for everyone and message links for staff by default", () => {
    expect(loadLinkPreviewConfig({})).toEqual({ threads: "everyone", messages: "staff" });
  });

  it("reads each audience, with on/off words", () => {
    expect(loadLinkPreviewConfig({ LINK_PREVIEW_THREADS: " Staff ", LINK_PREVIEW_MESSAGES: "everyone" })).toEqual({ threads: "staff", messages: "everyone" });
    expect(loadLinkPreviewConfig({ LINK_PREVIEW_THREADS: "off", LINK_PREVIEW_MESSAGES: "owner" })).toEqual({ threads: "off", messages: "owner" });
    expect(loadLinkPreviewConfig({ LINK_PREVIEW_THREADS: "false", LINK_PREVIEW_MESSAGES: "on" })).toEqual({ threads: "off", messages: "everyone" });
  });

  it("rejects unknown audiences", () => {
    expect(() => loadLinkPreviewConfig({ LINK_PREVIEW_THREADS: "mods" })).toThrow("LINK_PREVIEW_THREADS");
    expect(() => loadLinkPreviewConfig({ LINK_PREVIEW_MESSAGES: "anyone" })).toThrow("LINK_PREVIEW_MESSAGES");
  });
});
