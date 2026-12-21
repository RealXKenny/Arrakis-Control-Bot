import { readFileSync } from "node:fs";
import { join } from "node:path";
import { container } from "@sapphire/framework";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { data, execute } from "../../../../src/commands/economy/daily/daily.js";
import { BankRefusedError, BankUnavailableError } from "../../../../src/infrastructure/http/dashboard/DashboardBankClient.js";
import { parseStreakView, type StreakView } from "../../../../src/infrastructure/http/dashboard/DashboardStreaksClient.js";
import { dailyBody, dailyRefusalText, shouldCollect, sumSolaris } from "../../../../src/modules/players/streaks/dailyCard.js";

const ORIGIN = "https://dashboard.example.com";
const GUILD = "200000000000000001";
const fixture = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/bot-api/streaks.json"), "utf8")) as {
  examples: Record<string, { response: Record<string, unknown> }>;
};
const viewOf = (name: string): StreakView => parseStreakView(fixture.examples[name]!.response, ORIGIN);
const collectedOf = (name: string) => fixture.examples[name]!.response.collected as { days: number; amount: string; full: boolean };

/** Every text in a Components V2 payload, however deeply nested. */
function textOf(payload: unknown): string {
  return JSON.stringify(payload, (_key, value: unknown) => (value && typeof value === "object" && "toJSON" in value && typeof value.toJSON === "function" ? value.toJSON() : value));
}

function command(streaks: unknown, guildId: string | null = GUILD) {
  return {
    id: "900000000000000001",
    guildId,
    channelId: "400000000000000001",
    member: null,
    inGuild: () => false,
    user: { id: "100000000000000001", username: "muaddib" },
    client: { dashboardStreaks: streaks, allowedGuildIds: [GUILD] },
    reply: vi.fn(() => Promise.resolve()),
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
}
const lastReply = (interaction: ReturnType<typeof command>) => textOf((interaction.editReply.mock.calls.at(-1) as unknown[] | undefined)?.[0]);

describe("dailyCard", () => {
  it("collects only for a linked member with an open bank and something waiting", () => {
    expect(shouldCollect(viewOf("view"))).toBe(true);
    expect(shouldCollect(viewOf("view-unlinked"))).toBe(false);
    expect(shouldCollect({ ...viewOf("view"), bankOpen: false })).toBe(false);
    expect(shouldCollect(viewOf("collect"))).toBe(false);
  });

  it("adds Solaris amounts exactly, past the safe integer range", () => {
    expect(sumSolaris(["9007199254740993", "10"])).toBe("9007199254741003");
    expect(sumSolaris([])).toBe("0");
  });

  it("shows the streak, the day's end, what was collected and the next reward", () => {
    const view = viewOf("collect");
    const body = dailyBody(view, collectedOf("collect"));
    expect(body).toContain("**Current streak:** 3");
    expect(body).toContain("**Best streak:** 5");
    expect(body).toContain(`This streak day ends <t:${Math.floor(view.dayEndsAt / 1000)}:R>.`);
    expect(body).toContain("Collected **25,000 Solaris** into your bank.");
    expect(body).toContain("Your next streak day pays **20,000 Solaris**.");
    expect(body).toContain(`-# Your streak on the dashboard: ${ORIGIN}/playtime?tab=streak`);
    expect(body).not.toContain("bank is full");
  });

  it("asks a member who has not played today to play, keeping or starting a streak", () => {
    const view = { ...viewOf("view"), playedToday: false };
    expect(dailyBody(view, null)).toContain("to keep your streak going.");
    expect(dailyBody({ ...view, streak: 0 }, null)).toContain("to start a new streak.");
  });

  it("says when the bank filled up and when rewards wait behind a closed bank", () => {
    expect(dailyBody(viewOf("view"), { days: 1, amount: "15000", full: true })).toContain("Your bank is full, so some rewards still wait.");
    expect(dailyBody({ ...viewOf("view"), bankOpen: false }, null)).toContain("**25,000 Solaris** in streak rewards waits for you. The bank is closed right now");
  });

  it("points an unlinked member at linking", () => {
    const body = dailyBody(viewOf("view-unlinked"), null);
    expect(body).toContain("Link your game character with the player link panel to start a daily streak.");
    expect(body).not.toContain("Current streak");
  });

  it("maps the dashboard's refusal codes and keeps its reason for anything else", () => {
    expect(dailyRefusalText("RESTRICTED", "x")).toContain("restricted");
    expect(dailyRefusalText("WRONG_GUILD", "x")).toBe("Daily streaks only work on the community server.");
    expect(dailyRefusalText("SOMETHING_NEW", "The dashboard's reason.")).toBe("The dashboard's reason.");
  });
});

describe("/daily", () => {
  beforeEach(() => {
    container.logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn(), trace: vi.fn(), write: vi.fn(), has: vi.fn() } as never;
  });

  it("is one command with no options, and its description fits Discord's limit", () => {
    const json = data.toJSON();
    expect(json.name).toBe("daily");
    expect(json.options ?? []).toHaveLength(0);
    expect(json.description.length).toBeLessThanOrEqual(100);
  });

  it("views, collects what is waiting and answers privately with the refreshed streak", async () => {
    const streaks = { view: vi.fn(() => Promise.resolve(viewOf("view"))), collect: vi.fn(() => Promise.resolve({ collected: collectedOf("collect"), view: viewOf("collect") })) };
    const interaction = command(streaks);
    await execute(interaction as never);
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(streaks.collect).toHaveBeenCalledWith({ userId: "100000000000000001", guildId: GUILD, username: "muaddib", roleIds: [] });
    expect(lastReply(interaction)).toContain("Collected **25,000 Solaris** into your bank.");
  });

  it("only views for an unlinked member, and uses the community server from a DM", async () => {
    const streaks = { view: vi.fn(() => Promise.resolve(viewOf("view-unlinked"))), collect: vi.fn() };
    const interaction = command(streaks, null);
    await execute(interaction as never);
    expect(streaks.view).toHaveBeenCalledWith(expect.objectContaining({ guildId: GUILD }));
    expect(streaks.collect).not.toHaveBeenCalled();
    expect(lastReply(interaction)).toContain("Link your game character");
  });

  it("shows the fresh streak when another collect got there first", async () => {
    const streaks = {
      view: vi.fn().mockResolvedValueOnce(viewOf("view")).mockResolvedValueOnce(viewOf("collect")),
      collect: vi.fn(() => Promise.reject(new BankRefusedError("NOTHING_TO_COLLECT", "You have no streak rewards to collect."))),
    };
    const interaction = command(streaks);
    await execute(interaction as never);
    expect(streaks.view).toHaveBeenCalledTimes(2);
    expect(lastReply(interaction)).toContain("**Current streak:** 3");
    expect(lastReply(interaction)).not.toContain("Collected");
  });

  it("shows refusals, an older dashboard and a collect that timed out", async () => {
    const refused = command({ view: vi.fn(() => Promise.reject(new BankRefusedError("RESTRICTED", "Your dashboard access is restricted."))) });
    await execute(refused as never);
    expect(lastReply(refused)).toContain("daily streaks are not available to you");

    const older = command({ view: vi.fn(() => Promise.reject(new BankUnavailableError("unsupported"))) });
    await execute(older as never);
    expect(lastReply(older)).toContain("The dashboard does not have daily streaks yet.");

    const lost = command({ view: vi.fn(() => Promise.resolve(viewOf("view"))), collect: vi.fn(() => Promise.reject(new Error("timeout"))) });
    await execute(lost as never);
    expect(lastReply(lost)).toContain("Run /daily again in a moment; no reward is paid twice.");
  });

  it("explains a bot without the dashboard configured", async () => {
    const interaction = command(undefined);
    await execute(interaction as never);
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(textOf(interaction.reply.mock.calls[0])).toContain("Daily streaks are not set up on this bot");
  });
});
