import { describe, expect, it, vi } from "vitest";

const { sync, list } = vi.hoisted(() => ({ sync: vi.fn(), list: vi.fn() }));
vi.mock("../../../../src/modules/moderation/automod/automodRules.js", () => ({ syncAutoModRules: sync, listAutoModRules: list }));
vi.mock("../../../../src/support/access/staffAccess.js", () => ({ getConfiguredStaffRoleIds: () => ["staff-role"] }));

import { describeSync, groupedAction } from "../../../../src/command-actions/moderation/automod/automod.js";

function interaction(options: { action?: string | null; manageGuild?: boolean; channel?: string | null } = {}) {
  return {
    inGuild: () => true,
    guild: { id: "guild" },
    client: { user: { id: "bot" } },
    memberPermissions: { has: () => options.manageGuild ?? true },
    options: { getString: () => options.action ?? null, getChannel: () => (options.channel ? { id: options.channel } : null) },
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
}

const reply = (fake: ReturnType<typeof interaction>): string => JSON.stringify(fake.editReply.mock.calls.at(-1));

describe("/moderation automod (#55)", () => {
  it("creates or updates the rules with the chosen alert channel, whatever AUTOMOD_RULES says", async () => {
    vi.stubEnv("AUTOMOD_RULES", "off");
    sync.mockResolvedValueOnce({ created: ["Arrakis Control: Known scam links"], updated: [], unchanged: [], removed: [], skipped: [] });
    const fake = interaction({ channel: "300000000000000001" });
    await groupedAction.execute(fake as never);
    expect(sync).toHaveBeenCalledWith(fake.guild, expect.objectContaining({ mode: "on", alertChannelId: "300000000000000001" }), "bot", ["staff-role"]);
    expect(reply(fake)).toContain("Known scam links");
    expect(reply(fake)).toContain("<#300000000000000001>");
    vi.unstubAllEnvs();
  });

  it("needs Manage Server to change the rules but not to see them", async () => {
    const denied = interaction({ manageGuild: false });
    await groupedAction.execute(denied as never);
    expect(reply(denied)).toContain("Manage Server");
    list.mockResolvedValueOnce([{ name: "Arrakis Control: Mention spam", enabled: false, alertChannelId: null }]);
    const status = interaction({ action: "status", manageGuild: false });
    await groupedAction.execute(status as never);
    expect(reply(status)).toContain("turned off in Discord");
  });

  it("deletes the bot's rules and reports Discord's refusals", async () => {
    sync.mockResolvedValueOnce({ created: [], updated: [], unchanged: [], removed: ["Arrakis Control: Mention spam"], skipped: [] });
    const remove = interaction({ action: "remove" });
    await groupedAction.execute(remove as never);
    expect(sync).toHaveBeenLastCalledWith(remove.guild, expect.objectContaining({ mode: "remove" }), "bot", ["staff-role"]);
    expect(reply(remove)).toContain("AutoMod rules deleted");
    sync.mockRejectedValueOnce(new Error("Missing Permissions"));
    const refused = interaction();
    await groupedAction.execute(refused as never);
    expect(reply(refused)).toContain("Missing Permissions");
  });

  it("says when no alert channel is set", () => {
    const result = { created: [], updated: [], unchanged: ["x"], removed: [], skipped: [] };
    expect(describeSync(result, null).join("\n")).toContain("alert-channel");
    expect(describeSync(result, undefined).join("\n")).not.toContain("alert");
  });
});
