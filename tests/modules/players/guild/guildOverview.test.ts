import { readFileSync } from "node:fs";
import { join } from "node:path";
import { container } from "@sapphire/framework";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { data, execute } from "../../../../src/commands/community/guild/guild.js";
import { BankRefusedError, BankUnavailableError } from "../../../../src/infrastructure/http/dashboard/DashboardBankClient.js";
import { parseGuildOverview, type GuildOverview } from "../../../../src/infrastructure/http/dashboard/DashboardGuildOverviewClient.js";
import { guildOverviewBody, guildOverviewRefusalText } from "../../../../src/modules/players/guild/guildOverviewCard.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const ORIGIN = "https://dashboard.example.com";
const GUILD = "200000000000000001";
const fixture = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/bot-api/guild-overview.json"), "utf8")) as {
  examples: Record<string, { response: Record<string, unknown> }>;
};
const viewOf = (name: string): GuildOverview => parseGuildOverview(fixture.examples[name]!.response, ORIGIN);
const textOf = (payload: unknown) => JSON.stringify(payload, (_key, value: unknown) => (value && typeof value === "object" && "toJSON" in value && typeof value.toJSON === "function" ? value.toJSON() : value));

function command(client: unknown, guildId: string | null = GUILD) {
  return {
    id: "900000000000000001",
    guildId,
    channelId: "400000000000000001",
    member: null,
    inGuild: () => false,
    user: { id: "100000000000000001", username: "muaddib" },
    client: { dashboardGuildOverview: client, allowedGuildIds: [GUILD] },
    reply: vi.fn(() => Promise.resolve()),
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
}
const lastReply = (interaction: ReturnType<typeof command>) => textOf((interaction.editReply.mock.calls.at(-1) as unknown[] | undefined)?.[0]);

describe("guildOverviewCard (#69)", () => {
  it("shows the guild, who is online, the bank, the war standing and the next operations", () => {
    const view = viewOf("ok");
    const body = guildOverviewBody(view);
    expect(body).toContain("**Sand Walkers** · Atreides · 12 members");
    expect(body).toContain("**Online now:** 3 of 12\n-# Chani, Paul, Stilgar");
    expect(body).toContain("**Guild bank:** 1,250,000 Solaris and 4 items");
    expect(body).toContain("**Guild wars this week:** rank 2 of 9 · 41 kills, 30 deaths");
    expect(body).toContain(`• Spice run at Hagga Rift · <t:${Math.floor(1765400400000 / 1000)}:f> · 5/8 signed up`);
    expect(body).toContain(`-# Your guild on the dashboard: ${ORIGIN}/guild`);
  });

  it("says when sections are empty, closed or unreadable, and counts names it does not list", () => {
    const view = viewOf("ok");
    const body = guildOverviewBody({ ...view, online: null, bank: null, war: { ...view.war!, rank: null }, operations: [] });
    expect(body).toContain("**Online now:** unavailable right now");
    expect(body).toContain("**Guild bank:** unavailable right now");
    expect(body).toContain("**Guild wars this week:** no kills recorded yet");
    expect(body).toContain("None scheduled.");
    expect(guildOverviewBody({ ...view, bankOpen: false, online: { count: 0, names: [] }, war: null })).toMatch(/nobody[\s\S]*closed[\s\S]*Guild wars this week:\*\* unavailable/);
    expect(guildOverviewBody({ ...view, online: { count: 14, names: ["Paul"] } })).toContain("-# Paul +13");
  });

  it("points a member without a guild at recruiting guilds, and escapes names", () => {
    expect(guildOverviewBody(viewOf("no-guild"))).toBe(`You are not in a guild yet. Browse guilds that are recruiting on the dashboard: ${ORIGIN}/guild`);
    const view = viewOf("ok");
    expect(guildOverviewBody({ ...view, guild: { ...view.guild!, name: "*Spice*" } })).toContain("**\\*Spice\\*** ·");
  });

  it("translates every line it writes", () => {
    const view = viewOf("ok");
    for (const body of [guildOverviewBody(view), guildOverviewBody({ ...view, online: null, bank: null, operations: [], war: { ...view.war!, rank: null } }), guildOverviewBody(viewOf("no-guild"))]) {
      for (const line of body.split("\n").filter((entry) => entry && !entry.startsWith("-# Chani"))) expect(translate("de", line), line).not.toBe(line);
    }
    expect(translate("de", guildOverviewRefusalText("RESTRICTED", "x"))).not.toBe(guildOverviewRefusalText("RESTRICTED", "x"));
  });

  it("rejects a malformed answer and keeps links on the configured dashboard", () => {
    expect(() => parseGuildOverview({ ...fixture.examples.ok!.response, bank: { solaris: "-1", items: 1 } }, ORIGIN)).toThrow();
    expect(() => parseGuildOverview({ ...fixture.examples.ok!.response, guild: { id: "7" } }, ORIGIN)).toThrow();
    expect(parseGuildOverview({ ...fixture.examples.ok!.response, url: "https://evil.example.com/guild" }, ORIGIN).url).toBe(`${ORIGIN}/guild`);
  });
});

describe("/guild (#69)", () => {
  beforeEach(() => {
    container.logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn(), trace: vi.fn(), write: vi.fn(), has: vi.fn() } as never;
  });

  it("is one command with no options, and its description fits Discord's limit", () => {
    const json = data.toJSON();
    expect(json.name).toBe("guild");
    expect(json.options ?? []).toHaveLength(0);
    expect(json.description.length).toBeLessThanOrEqual(100);
  });

  it("answers privately with the member's guild, from a DM through the community server", async () => {
    const client = { view: vi.fn(() => Promise.resolve(viewOf("ok"))) };
    const interaction = command(client, null);
    await execute(interaction as never);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(client.view).toHaveBeenCalledWith({ userId: "100000000000000001", guildId: GUILD, username: "muaddib", roleIds: [] });
    expect(lastReply(interaction)).toContain("Sand Walkers");
  });

  it("shows refusals, an older dashboard, an outage and an unconfigured bot", async () => {
    const unlinked = command({ view: vi.fn(() => Promise.reject(new BankRefusedError("NOT_LINKED", "Link your character to see your guild."))) });
    await execute(unlinked as never);
    expect(lastReply(unlinked)).toContain("Link your game character with the player link panel first");
    const older = command({ view: vi.fn(() => Promise.reject(new BankUnavailableError("unsupported"))) });
    await execute(older as never);
    expect(lastReply(older)).toContain("The dashboard does not have guild overviews yet.");
    const down = command({ view: vi.fn(() => Promise.reject(new Error("timeout"))) });
    await execute(down as never);
    expect(lastReply(down)).toContain("Your guild is unavailable right now.");
    const none = command(undefined);
    await execute(none as never);
    expect(textOf(none.reply.mock.calls[0])).toContain("Guild overviews are not set up on this bot");
  });
});
