import { describe, expect, it } from "vitest";

import { readPlayerLinkingConfig } from "../../../src/infrastructure/config/playerLinking.js";

describe("player linking settings", () => {
  it("has no linked role when the setting is empty", () => {
    expect(readPlayerLinkingConfig({})).toEqual({ linkedRoleId: null });
    expect(readPlayerLinkingConfig({ LINKED_PLAYER_ROLE_ID: "  " })).toEqual({ linkedRoleId: null });
  });

  it("reads a trimmed role ID", () => {
    expect(readPlayerLinkingConfig({ LINKED_PLAYER_ROLE_ID: " 123456789012345678 " })).toEqual({ linkedRoleId: "123456789012345678" });
  });

  it("rejects a value that is not a role ID", () => {
    expect(() => readPlayerLinkingConfig({ LINKED_PLAYER_ROLE_ID: "replace_with_linked_player_role_id" })).toThrow("LINKED_PLAYER_ROLE_ID");
    expect(() => readPlayerLinkingConfig({ LINKED_PLAYER_ROLE_ID: "12" })).toThrow("LINKED_PLAYER_ROLE_ID");
  });
});
