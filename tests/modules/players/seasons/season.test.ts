import { readFileSync } from "node:fs";
import { join } from "node:path";
import { container } from "@sapphire/framework";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { data, execute } from "../../../../src/commands/economy/season/season.js";
import { BankRefusedError, BankUnavailableError } from "../../../../src/infrastructure/http/dashboard/DashboardBankClient.js";
import { parseSeasonPass, type SeasonPass, type SeasonView } from "../../../../src/infrastructure/http/dashboard/DashboardSeasonClient.js";
import { rewardLine, SHOWN_REWARDS, seasonBody, seasonRefusalText } from "../../../../src/modules/players/seasons/seasonCard.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const ORIGIN = "https://dashboard.example.com";
const GUILD = "200000000000000001";
const URL_ = `${ORIGIN}/seasons`;
const fixture = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/bot-api/season.json"), "utf8")) as {
  examples: Record<string, { response: Record<string, unknown> }>;
};
const passOf = (name: string): SeasonPass => parseSeasonPass(fixture.examples[name]!.response.pass)!;
const viewOf = (name: string): SeasonView => ({ pass: parseSeasonPass(fixture.examples[name]!.response.pass), url: URL_ });
/** Before the fixture season ends (2027-01-31). */
const NOW = Date.parse("2026-12-18T00:00:00.000Z");

function textOf(payload: unknown): string {
  return JSON.stringify(payload, (_key, value: unknown) => (value && typeof value === "object" && "toJSON" in value && typeof value.toJSON === "function" ? value.toJSON() : value));
}

function command(seasons: unknown, guildId: string | null = GUILD) {
  return {
    id: "900000000000000001",
    guildId,
    channelId: "400000000000000001",
    member: null,
    inGuild: () => false,
    user: { id: "100000000000000001", username: "muaddib" },
    client: { dashboardSeason: seasons, allowedGuildIds: [GUILD] },
    reply: vi.fn(() => Promise.resolve()),
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
}
const lastReply = (interaction: ReturnType<typeof command>) => textOf((interaction.editReply.mock.calls.at(-1) as unknown[] | undefined)?.[0]);

describe("parseSeasonPass", () => {
  it("reads the example pass and none", () => {
    expect(passOf("view")).toMatchObject({ level: 4, maxLevel: 10, xp: 3600, nextLevelXp: 4500, ready: 2, claimed: 2 });
    expect(parseSeasonPass(null)).toBeNull();
  });

  it("refuses a damaged pass rather than showing wrong numbers", () => {
    const pass = fixture.examples.view!.response.pass as Record<string, unknown>;
    for (const broken of [
      { ...pass, level: -1 },
      { ...pass, xp: "3600" },
      { ...pass, fraction: 2 },
      { ...pass, season: { ...(pass.season as object), state: "draft" } },
      { ...pass, season: { ...(pass.season as object), startsAt: "soon" } },
      { ...pass, nextReward: { id: "bad id!", name: "x", level: 1, kind: "badge" } },
      { ...pass, rewards: Array.from({ length: 101 }, () => (pass.rewards as unknown[])[0]) },
    ]) expect(() => parseSeasonPass(broken)).toThrow("Invalid dashboard season response");
  });

  it("leaves out a reward with an unknown state or a damaged field", () => {
    const pass = fixture.examples.view!.response.pass as { rewards: Record<string, unknown>[] };
    const parsed = parseSeasonPass({ ...pass, rewards: [{ ...pass.rewards[0], state: "teleported" }, { ...pass.rewards[1], level: 0 }, pass.rewards[2]] });
    expect(parsed?.rewards.map((reward) => reward.id)).toEqual(["solaris-purse"]);
  });
});

describe("seasonCard", () => {
  it("shows the level, points, next reward, end time and every unlocked reward marked", () => {
    const body = seasonBody(viewOf("view"), NOW);
    expect(body).toContain("**Season of the Sandworm** · Season 12");
    expect(body).toContain("**Level:** 4 of 10");
    expect(body).toContain("**Points:** 3,600 of 4,500 for the next level");
    expect(body).toContain("**Next reward:** Stillsuit banner at level 5");
    expect(body).toContain(`The season ends <t:${Date.parse("2027-01-31T00:00:00.000Z") / 1000}:R>.`);
    expect(body).toContain("**Rewards:** 2 claimed, 2 ready to claim");
    expect(body).toContain("✅ Sand badge · level 1 · claimed");
    expect(body).toContain("🎁 Solaris purse · level 3 · ready to claim on the dashboard");
    // A delivery to retry is ready to claim again, as on the dashboard.
    expect(body).toContain("🎁 Water cache · level 4 · ready to claim on the dashboard");
    expect(body).toContain("-# Points count up when you open the season pass");
  });

  it("says when no season is running, when it starts, the top level and an ended season", () => {
    expect(seasonBody(viewOf("no-season"), NOW)).toBe("No season is running right now. A new season pass appears on the dashboard when it starts.");
    const pass = passOf("view");
    const scheduled = seasonBody({ pass: { ...pass, season: { ...pass.season, state: "scheduled" } }, url: URL_ }, NOW);
    expect(scheduled).toContain(`This season starts <t:${pass.season.startsAt / 1000}:F> (<t:${pass.season.startsAt / 1000}:R>).`);
    expect(scheduled).not.toContain("**Level:**");
    const top = seasonBody({ pass: { ...pass, nextLevelXp: null, nextReward: null }, url: URL_ }, NOW);
    expect(top).toContain("**Points:** 3,600 · top level reached");
    expect(top).toContain("Every reward is unlocked.");
    const ended = seasonBody({ pass: { ...pass, season: { ...pass.season, state: "ended" } }, url: URL_ }, NOW);
    expect(ended).toContain("This season has ended. Rewards you unlocked can still be claimed on the dashboard.");
  });

  it("lists only the newest rewards and counts the earlier ones", () => {
    const pass = passOf("view");
    const rewards = Array.from({ length: 22 }, (_, index) => ({ id: `r${index}`, name: `Reward ${index + 1}`, level: index + 1, kind: "badge", state: "claimed" as const }));
    const body = seasonBody({ pass: { ...pass, rewards }, url: URL_ }, NOW);
    expect(body).toContain(`-# and ${22 - SHOWN_REWARDS} earlier rewards on the dashboard`);
    expect(body).not.toContain("Reward 7 ·");
    expect(body).toContain("Reward 22 · level 22");
  });

  it("keeps reward names from breaking the markdown", () => {
    expect(rewardLine("**Bold** `name`", 2, "claiming")).toBe("⏳ Bold name · level 2 · delivery in progress");
    expect(rewardLine("Spice", 3, "uncertain")).toBe("⚠️ Spice · level 3 · staff are checking the delivery");
    expect(rewardLine("Spice", 3, "unavailable")).toBe("✖️ Spice · level 3 · no longer available");
  });

  it("is translated line by line into the member's language", () => {
    const body = seasonBody(viewOf("view"), NOW);
    for (const line of body.split("\n").filter((entry) => entry.trim())) {
      const text = line.replace(/^-# /, "");
      expect(translate("fr", text), line).not.toBe(text);
    }
    expect(translate("ja", "✅ Sand badge · level 1 · claimed")).toBe("✅ Sand badge · レベル 1 · 受け取り済み");
  });

  it("maps the dashboard's refusal codes and keeps its reason for anything else", () => {
    expect(seasonRefusalText("RESTRICTED", "x")).toContain("restricted");
    expect(seasonRefusalText("WRONG_GUILD", "x")).toBe("The season pass only works on the community server.");
    expect(seasonRefusalText("SOMETHING_NEW", "The dashboard's reason.")).toBe("The dashboard's reason.");
  });
});

describe("/season", () => {
  beforeEach(() => {
    container.logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn(), trace: vi.fn(), write: vi.fn(), has: vi.fn() } as never;
  });

  it("is one command with no options, and its description fits Discord's limit", () => {
    const json = data.toJSON();
    expect(json.name).toBe("season");
    expect(json.options ?? []).toHaveLength(0);
    expect(json.description.length).toBeLessThanOrEqual(100);
  });

  it("answers privately with the member's own pass and a button to the dashboard", async () => {
    const seasons = { view: vi.fn(() => Promise.resolve(viewOf("view"))) };
    const interaction = command(seasons);
    await execute(interaction as never);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(seasons.view).toHaveBeenCalledWith({ userId: "100000000000000001", guildId: GUILD });
    const reply = lastReply(interaction);
    expect(reply).toContain("**Level:** 4 of 10");
    expect(reply).toContain('"label":"Open the season pass"');
    expect(reply).toContain(`"url":"${URL_}"`);
  });

  it("uses the community server from a DM and says when no season is running", async () => {
    const seasons = { view: vi.fn(() => Promise.resolve(viewOf("no-season"))) };
    const interaction = command(seasons, null);
    await execute(interaction as never);
    expect(seasons.view).toHaveBeenCalledWith(expect.objectContaining({ guildId: GUILD }));
    expect(lastReply(interaction)).toContain("No season is running right now.");
  });

  it("shows refusals, an older dashboard and an outage, and a bot without the dashboard", async () => {
    const refused = command({ view: vi.fn(() => Promise.reject(new BankRefusedError("RESTRICTED", "Your dashboard access is restricted."))) });
    await execute(refused as never);
    expect(lastReply(refused)).toContain("the season pass is not available to you");
    expect(lastReply(refused)).not.toContain("Open the season pass");

    const older = command({ view: vi.fn(() => Promise.reject(new BankUnavailableError("unsupported"))) });
    await execute(older as never);
    expect(lastReply(older)).toContain("The dashboard does not have the season pass in Discord yet.");

    const down = command({ view: vi.fn(() => Promise.reject(new BankUnavailableError("busy"))) });
    await execute(down as never);
    expect(lastReply(down)).toContain("The season pass is unavailable right now.");
    expect(container.logger.warn).toHaveBeenCalled();

    const none = command(undefined);
    await execute(none as never);
    expect(textOf(none.reply.mock.calls[0])).toContain("not set up on this bot");
    expect(none.deferReply).not.toHaveBeenCalled();
  });
});
