import { DashboardTicketDeskClient, type DeskResult, type DeskTicket } from "../../../../src/infrastructure/http/dashboard/DashboardTicketDeskClient.js";
import { DashboardGameAchievementsClient, type GameAchievementsActor } from "../../../../src/infrastructure/http/dashboard/DashboardGameAchievementsClient.js";
import { DashboardUnwrappedClient, type UnwrappedActor } from "../../../../src/infrastructure/http/dashboard/DashboardUnwrappedClient.js";
import { DashboardClubsClient, type ClubRequest } from "../../../../src/infrastructure/http/dashboard/DashboardClubsClient.js";
import { DashboardAwardsClient, type AwardInput } from "../../../../src/infrastructure/http/dashboard/DashboardAwardsClient.js";
import { DashboardCommunityXpClient } from "../../../../src/infrastructure/http/dashboard/DashboardCommunityXpClient.js";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { AuditLogEvent } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { answering, BOT_API_FIXTURES, omit, botApiContract, botApiContractFiles, botApiExample } from "../../../helpers/botApiContract.js";
import { BankRefusedError, BankUnavailableError, DashboardBankClient } from "../../../../src/infrastructure/http/dashboard/DashboardBankClient.js";
import { DashboardMarketReportClient } from "../../../../src/infrastructure/http/dashboard/DashboardMarketReportClient.js";
import { AchievementRewardsRefusedError, DashboardAchievementsClient } from "../../../../src/infrastructure/http/dashboard/DashboardAchievementsClient.js";
import { DashboardBountyClaimsClient } from "../../../../src/infrastructure/http/dashboard/DashboardBountyClaimsClient.js";
import { DashboardGuildOverviewClient } from "../../../../src/infrastructure/http/dashboard/DashboardGuildOverviewClient.js";
import { DashboardMarketWatchClient } from "../../../../src/infrastructure/http/dashboard/DashboardMarketWatchClient.js";
import { DashboardStreaksClient } from "../../../../src/infrastructure/http/dashboard/DashboardStreaksClient.js";
import { DashboardSeasonClient } from "../../../../src/infrastructure/http/dashboard/DashboardSeasonClient.js";
import { DashboardTradeClient } from "../../../../src/infrastructure/http/dashboard/DashboardTradeClient.js";
import { DashboardBasesClient } from "../../../../src/infrastructure/http/dashboard/DashboardBasesClient.js";
import { DashboardWhereamiClient } from "../../../../src/infrastructure/http/dashboard/DashboardWhereamiClient.js";
import { DashboardLanguageClient } from "../../../../src/infrastructure/http/dashboard/DashboardLanguageClient.js";
import { DashboardPollsClient, PollsUnsupportedError, type PollSnapshot } from "../../../../src/infrastructure/http/dashboard/DashboardPollsClient.js";
import { DashboardDmSettingsClient, type DmKind } from "../../../../src/infrastructure/http/dashboard/DashboardDmSettingsClient.js";
import { BaseImportRefusedError, BaseImportUnavailableError, DashboardBaseBackupsClient } from "../../../../src/infrastructure/http/dashboard/DashboardBaseBackupsClient.js";
import { BountyRefusedError, BountyUnavailableError, DashboardBountyClient } from "../../../../src/infrastructure/http/dashboard/DashboardBountyClient.js";
import { DashboardMarketHistoryClient } from "../../../../src/infrastructure/http/dashboard/DashboardMarketHistoryClient.js";
import { DashboardEventsClient, EventAttendanceRefusedError, EventCheckInUnavailableError, EventRsvpUnavailableError } from "../../../../src/infrastructure/http/dashboard/DashboardEventsClient.js";
import { DashboardFactionsClient } from "../../../../src/infrastructure/http/dashboard/DashboardFactionsClient.js";
import { DashboardHallOfFameClient } from "../../../../src/infrastructure/http/dashboard/DashboardHallOfFameClient.js";
import { buildHeartbeat, DashboardHeartbeatClient } from "../../../../src/infrastructure/http/dashboard/DashboardHeartbeatClient.js";
import { DashboardControlClient, type BotControlReport, type BotGuildDirectory } from "../../../../src/infrastructure/http/dashboard/DashboardControlClient.js";
import { DashboardDatabaseClient, type DatabaseExchange } from "../../../../src/infrastructure/http/dashboard/DashboardDatabaseClient.js";
import { DashboardModerationClient, type ModerationEvent } from "../../../../src/infrastructure/http/dashboard/DashboardModerationClient.js";
import { DashboardReminderClient } from "../../../../src/infrastructure/http/dashboard/DashboardReminderClient.js";
import { DashboardSpiceClient } from "../../../../src/infrastructure/http/dashboard/DashboardSpiceClient.js";
import { DashboardPopulationClient } from "../../../../src/infrastructure/http/dashboard/DashboardPopulationClient.js";
import { DashboardDonationsClient } from "../../../../src/infrastructure/http/dashboard/DashboardDonationsClient.js";
import { DashboardServerConfigClient } from "../../../../src/infrastructure/http/dashboard/DashboardServerConfigClient.js";
import { DashboardStaffRolesClient } from "../../../../src/infrastructure/http/dashboard/DashboardStaffRolesClient.js";
import { DashboardRulesClient } from "../../../../src/infrastructure/http/dashboard/DashboardRulesClient.js";
import { DashboardStatsClient, type BotStats } from "../../../../src/infrastructure/http/dashboard/DashboardStatsClient.js";
import { DashboardWeeklyClient } from "../../../../src/infrastructure/http/dashboard/DashboardWeeklyClient.js";
import { moderationEvent } from "../../../../src/modules/moderation/feed/ModerationFeed.js";
import { WarningService } from "../../../../src/modules/moderation/warnings/WarningService.js";
import { DashboardTicketTranscriptsClient, TicketTranscriptsUnsupportedError, type TicketTranscriptPayload } from "../../../../src/infrastructure/http/dashboard/DashboardTicketTranscriptsClient.js";
import { transcriptPayload } from "../../../../src/modules/tickets/transcriptUpload.js";
import type { TicketRecord } from "../../../../src/infrastructure/database/tickets/TicketRepository.js";
import { DashboardPlayerReportsClient, PlayerReportsUnsupportedError, playerReportPayload, type PlayerReportVerdictPayload } from "../../../../src/infrastructure/http/dashboard/DashboardPlayerReportsClient.js";
import type { BotStatsSections } from "../../../../src/infrastructure/database/stats/BotStatsRepository.js";
import { DashboardStatsFeed } from "../../../../src/modules/system/DashboardStatsFeed.js";

/**
 * Consumer side of the dashboard bot API contract: every dashboard client reads the shared examples in
 * `tests/fixtures/bot-api/` without dropping anything, and sends exactly the example requests. The dashboard's tests
 * check that its routes answer the same files.
 */

const ORIGIN = "https://dashboard.example.com";
const NOW = Date.parse("2026-12-08T20:00:00.000Z");
const at = (value: unknown): number => Date.parse(value as string);
const sentBody = (init: RequestInit): unknown => JSON.parse(String(init.body));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("bot API contract examples", () => {
  it("cover every /api/v1/bot route a dashboard client calls", () => {
    const dir = join(process.cwd(), "src/infrastructure/http/dashboard");
    const called = new Set(
      readdirSync(dir).flatMap((file) => [...readFileSync(join(dir, file), "utf8").matchAll(/"(\/api\/v1\/bot\/[a-z/-]+)"/g)].map((match) => match[1])),
    );
    expect(new Set(botApiContractFiles().map((file) => botApiContract(file).path))).toEqual(called);
  });

  const other = process.env.ARRAKIS_DASHBOARD_DIR;
  it.skipIf(!other)("are byte-identical to the dashboard's copy when ARRAKIS_DASHBOARD_DIR points at a dashboard checkout", () => {
    const theirs = join(resolve(other ?? "."), "tests/fixtures/bot-api");
    const names = (dir: string): string[] => readdirSync(dir).sort();
    expect(names(theirs)).toEqual(names(BOT_API_FIXTURES));
    for (const name of names(BOT_API_FIXTURES)) expect(readFileSync(join(theirs, name), "utf8"), name).toBe(readFileSync(join(BOT_API_FIXTURES, name), "utf8"));
  });
});

describe("POST /api/v1/bot/files", () => {
  it("sends the example request and reads a missing file as null", async () => {
    const example = botApiExample("files.json", "gone");
    const { fetcher, calls } = answering(example);
    const client = new DashboardControlClient("https://dashboard.example.com", "t".repeat(32), fetcher);
    expect(await client.file((example.request as { id: string }).id)).toBeNull();
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(example.request);
  });
});

describe("GET /api/v1/bot/bases", () => {
  const member = (query: Record<string, string>) => ({
    userId: query.userId!,
    guildId: query.guildId!,
    username: query.username!,
    roleIds: query.roles ? query.roles.split(",") : [],
  });

  it("sends the example query and reads every base", async () => {
    const example = botApiExample("bases.json", "ok");
    const { fetcher, calls } = answering(example);
    const result = await new DashboardBasesClient(ORIGIN, "token", fetcher).getBases(member(example.query!));
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual(example.query);
    expect(calls[0]!.url.pathname).toBe(botApiContract("bases.json").path);
    const bases = example.response.bases as Array<Record<string, unknown>>;
    expect(result).toEqual({
      status: "ok",
      observedAt: at(example.response.observedAt),
      limited: false,
      url: example.response.url,
      bases: bases.map((base) => ({
        name: base.name,
        owned: base.owned,
        waterPercent: base.waterPercent,
        waterEmptyAt: base.waterEmptyAt === null ? null : at(base.waterEmptyAt),
        waterAlertAt: base.waterAlertAt === null ? null : at(base.waterAlertAt),
        waterAlertPercent: base.waterAlertPercent,
        generatorRunsOutAt: base.generatorRunsOutAt === null ? null : at(base.generatorRunsOutAt),
      })),
    });
  });

  it("reads an unlinked member and a refused lookup", async () => {
    for (const [name, status] of [["unlinked", "unlinked"], ["limited", "limited"]] as const) {
      const example = botApiExample("bases.json", name);
      const { fetcher } = answering(example);
      expect(await new DashboardBasesClient(ORIGIN, "token", fetcher).getBases(member(example.query!))).toEqual({ status });
    }
  });
});

describe("GET /api/v1/bot/whereami (#113)", () => {
  const member = (query: Record<string, string>) => ({
    userId: query.userId!,
    guildId: query.guildId!,
    username: query.username!,
    roleIds: query.roles ? query.roles.split(",") : [],
  });

  it("sends the example query and reads every position example", async () => {
    for (const name of ["ok", "just-logged-out", "unmapped"]) {
      const example = botApiExample("whereami.json", name);
      const { fetcher, calls } = answering(example);
      const result = await new DashboardWhereamiClient(ORIGIN, "token", fetcher).whereami(member(example.query!));
      expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual(example.query);
      expect(calls[0]!.url.pathname).toBe(botApiContract("whereami.json").path);
      const response = example.response;
      expect(result, name).toEqual({
        status: "ok",
        online: response.online,
        lastSeenAt: at(response.lastSeenAt),
        map: response.map,
        mapLabel: response.mapLabel,
        place: response.place,
        position: response.position,
        url: response.url,
      });
    }
  });

  it("reads an offline character and every refusal", async () => {
    const offline = botApiExample("whereami.json", "offline");
    expect(await new DashboardWhereamiClient(ORIGIN, "token", answering(offline).fetcher).whereami(member(offline.query!)))
      .toEqual({ status: "offline", lastSeenAt: at(offline.response.lastSeenAt) });
    for (const name of ["unlinked", "disabled", "unavailable", "limited"] as const) {
      const example = botApiExample("whereami.json", name);
      expect(await new DashboardWhereamiClient(ORIGIN, "token", answering(example).fetcher).whereami(member(example.query!))).toEqual({ status: name });
    }
  });
});

describe("POST /api/v1/bot/language and GET /api/v1/bot/languages (#115)", () => {
  it("sends each example request and reads the member's choice", async () => {
    for (const name of ["status", "automatic", "set", "clear"]) {
      const example = botApiExample("language.json", name);
      const request = example.request as { userId: string; action: "status" | "set" | "clear"; locale?: "fr" };
      const { fetcher, calls } = answering(example);
      const result = await new DashboardLanguageClient(ORIGIN, "token", fetcher).change(request.userId, request.action, request.locale);
      expect(calls[0]!.url.pathname).toBe(botApiContract("language.json").path);
      expect(calls[0]!.init.method).toBe("POST");
      expect(sentBody(calls[0]!.init), name).toEqual(example.request);
      expect(result, name).toEqual({ status: "ok", locale: example.response.locale, url: example.response.url });
    }
  });

  it("reads storage trouble and the per-member limit, and refuses a mismatched request before sending it", async () => {
    for (const name of ["unavailable", "limited"] as const) {
      const example = botApiExample("language.json", name);
      expect(await new DashboardLanguageClient(ORIGIN, "token", answering(example).fetcher).change("100000000000000001", "set", "fr")).toEqual({ status: name });
    }
    const { fetcher, calls } = answering(botApiExample("language.json", "set"));
    const client = new DashboardLanguageClient(ORIGIN, "token", fetcher);
    await expect(client.change("100000000000000001", "set")).rejects.toThrow();
    await expect(client.change("100000000000000001", "clear", "fr")).rejects.toThrow();
    await expect(client.change("chani", "status")).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("reads every member's choice for the sync", async () => {
    const example = botApiExample("languages.json", "ok");
    const { fetcher, calls } = answering(example);
    const list = await new DashboardLanguageClient(ORIGIN, "token", fetcher).list();
    expect(calls[0]!.url.pathname).toBe(botApiContract("languages.json").path);
    expect(list).toEqual({ complete: true, locales: new Map(Object.entries(example.response.locales as Record<string, string>)) });
    expect(await new DashboardLanguageClient(ORIGIN, "token", answering(botApiExample("languages.json", "unavailable")).fetcher).list()).toBeNull();
  });
});

describe("POST /api/v1/bot/polls (#104)", () => {
  it("sends each example snapshot exactly and reads whether it was kept", async () => {
    for (const name of ["open", "closed", "other-server"]) {
      const example = botApiExample("polls.json", name);
      const request = example.request as { guildId: string; poll: PollSnapshot };
      const { fetcher, calls } = answering(example);
      expect(await new DashboardPollsClient(ORIGIN, "token", fetcher).report(request.guildId, request.poll), name).toBe(example.response.saved);
      expect(calls[0]!.url.pathname).toBe(botApiContract("polls.json").path);
      expect(sentBody(calls[0]!.init)).toEqual(example.request);
    }
  });

  it("throws on storage trouble and on a dashboard without the route", async () => {
    const example = botApiExample("polls.json", "unavailable");
    const request = example.request as { guildId: string; poll: PollSnapshot };
    await expect(new DashboardPollsClient(ORIGIN, "token", answering(example).fetcher).report(request.guildId, request.poll)).rejects.toThrow("HTTP 503");
    const missing = { ...example, status: 404, response: { ok: false } };
    await expect(new DashboardPollsClient(ORIGIN, "token", answering(missing).fetcher).report(request.guildId, request.poll)).rejects.toBeInstanceOf(PollsUnsupportedError);
  });
});

describe("POST /api/v1/bot/upkeep-alerts", () => {
  type Sent = { userId: string; guildId: string; username: string; roles: string[]; action: "on" | "off" };
  const member = (sent: Sent) => ({ userId: sent.userId, guildId: sent.guildId, username: sent.username, roleIds: sent.roles });

  it("sends the example requests and reads the member's setting", async () => {
    for (const [name, expected] of [["on", true], ["off", false]] as const) {
      const example = botApiExample("upkeep-alerts.json", name);
      const sent = example.request as Sent;
      const { fetcher, calls } = answering(example);
      const result = await new DashboardBasesClient(ORIGIN, "token", fetcher).upkeepAlerts(member(sent), sent.action);
      expect(calls[0]!.init.method).toBe("POST");
      expect(calls[0]!.url.pathname).toBe(botApiContract("upkeep-alerts.json").path);
      expect(sentBody(calls[0]!.init)).toEqual(example.request);
      expect(result).toEqual({ status: "ok", enabled: expected, url: example.response.url });
    }
  });

  it("reads an unlinked member, and an older dashboard as unavailable", async () => {
    const example = botApiExample("upkeep-alerts.json", "unlinked");
    const sent = example.request as Sent;
    const { fetcher } = answering(example);
    expect(await new DashboardBasesClient(ORIGIN, "token", fetcher).upkeepAlerts(member(sent), sent.action)).toEqual({ status: "unlinked" });
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    expect(await new DashboardBasesClient(ORIGIN, "token", older).upkeepAlerts(member(sent), "on")).toEqual({ status: "unavailable" });
  });
});

describe("POST /api/v1/bot/dm-settings", () => {
  type Sent = { userId: string; action: "status" | "set"; off?: DmKind[] };
  const call = (client: DashboardDmSettingsClient, sent: Sent) => (sent.action === "set" ? client.set(sent.userId, sent.off ?? []) : client.status(sent.userId));

  it("sends the example requests and reads every kind and the muted ones", async () => {
    for (const name of ["status", "set"]) {
      const example = botApiExample("dm-settings.json", name);
      const sent = example.request as Sent;
      const { fetcher, calls } = answering(example);
      const result = await call(new DashboardDmSettingsClient(ORIGIN, "token", fetcher), sent);
      expect(calls[0]!.init.method).toBe("POST");
      expect(calls[0]!.url.pathname).toBe(botApiContract("dm-settings.json").path);
      expect(sentBody(calls[0]!.init)).toEqual(example.request);
      expect(result).toEqual({ status: "ok", kinds: example.response.kinds, off: example.response.off });
    }
  });

  it("snoozes a kind for a week", async () => {
    const example = botApiExample("dm-settings.json", "snooze");
    const { fetcher, calls } = answering(example);
    const result = await new DashboardDmSettingsClient(ORIGIN, "token", fetcher).snooze("100000000000000001", "storm", 7);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual({ status: "ok", kinds: example.response.kinds, off: example.response.off, snoozed: example.response.snoozed });
  });

  it("reads a dashboard without the settings store, and an older dashboard, as unavailable", async () => {
    const example = botApiExample("dm-settings.json", "unavailable");
    const sent = example.request as Sent;
    const { fetcher } = answering(example);
    expect(await call(new DashboardDmSettingsClient(ORIGIN, "token", fetcher), sent)).toEqual({ status: "unavailable" });
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    expect(await new DashboardDmSettingsClient(ORIGIN, "token", older).status(sent.userId)).toEqual({ status: "unavailable" });
  });
});

describe("GET /api/v1/bot/market-history", () => {
  const request = (query: Record<string, string>) => ({ userId: query.userId!, search: query.q!, grade: query.grade === undefined ? null : Number(query.grade) });

  it("sends the example queries and reads the item, other matches, every hour and the summary", async () => {
    for (const name of ["ok", "grade"]) {
      const example = botApiExample("market-history.json", name);
      const { fetcher, calls } = answering(example);
      const result = await new DashboardMarketHistoryClient(ORIGIN, "token", fetcher).getHistory(request(example.query!));
      expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual(example.query);
      expect(calls[0]!.url.pathname).toBe(botApiContract("market-history.json").path);
      const hours = example.response.hours as Array<{ at: string; lowest: string }>;
      expect(result).toEqual({
        status: "ok",
        item: example.response.item,
        others: example.response.others,
        hours: hours.map((hour) => ({ at: at(hour.at), lowest: hour.lowest })),
        summary: example.response.summary,
        url: example.response.url,
      });
    }
  });

  it("reads a search with no match, an unavailable market and a refused lookup", async () => {
    for (const name of ["not-found", "unavailable", "limited"] as const) {
      const example = botApiExample("market-history.json", name);
      const { fetcher } = answering(example);
      expect(await new DashboardMarketHistoryClient(ORIGIN, "token", fetcher).getHistory(request(example.query!))).toEqual({ status: name });
    }
  });
});

describe("POST /api/v1/bot/community-xp", () => {
  it("reads the boosts and level roles", async () => {
    const example = botApiExample("community-xp.json", "set");
    const { fetcher, calls } = answering(example);
    const { revision, boosts, levelRoles } = example.response as Record<string, unknown>;
    expect(await new DashboardCommunityXpClient(ORIGIN, "token", fetcher).read()).toEqual({ revision, boosts, levelRoles });
    expect(calls[0]!.url.pathname).toBe(botApiContract("community-xp.json").path);
  });
});

describe("GET /api/v1/bot/market-report", () => {
  it("reads the example report", async () => {
    const example = botApiExample("market-report.json", "ok");
    const { fetcher, calls } = answering(example);
    const report = await new DashboardMarketReportClient(ORIGIN, "token", fetcher).getReport();
    expect(calls[0]!.url.pathname).toBe(botApiContract("market-report.json").path);
    expect(report).toEqual({ up: example.response.up, down: example.response.down, url: example.response.url });
  });
});

describe("POST /api/v1/bot/duel", () => {
  type Sent = { userId: string; guildId: string; username: string; roles: string[]; opponentId: string; game: "coin" | "dice"; amount: string; idempotencyKey: string };
  const member = (sent: Sent) => ({ userId: sent.userId, guildId: sent.guildId, username: sent.username, roleIds: sent.roles });

  it.each(["won", "short"])("sends the example %s duel and reads the answer", async (name) => {
    const example = botApiExample("duel.json", name);
    const sent = example.request as Sent;
    const { fetcher, calls } = answering(example);
    const result = await new DashboardBankClient(ORIGIN, "token", fetcher).duel(member(sent), { opponentId: sent.opponentId, game: sent.game, amount: sent.amount, idempotencyKey: sent.idempotencyKey });
    expect(calls[0]!.url.pathname).toBe(botApiContract("duel.json").path);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    const { duel } = example.response as { duel: Record<string, unknown> };
    expect(duel).toMatchObject(result);
  });
});

describe("POST /api/v1/bot/bank", () => {
  type Sent = { userId: string; guildId: string; username: string; roles: string[] };
  const member = (sent: Sent) => ({ userId: sent.userId, guildId: sent.guildId, username: sent.username, roleIds: sent.roles });

  it("sends the example balance request and reads the whole bank", async () => {
    const example = botApiExample("bank.json", "view");
    const { fetcher, calls } = answering(example);
    const result = await new DashboardBankClient(ORIGIN, "token", fetcher).view(member(example.request as Sent));
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.url.pathname).toBe(botApiContract("bank.json").path);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual({ bank: example.response.bank, url: example.response.url });
  });

  it("sends the example withdrawal and reads the transfer", async () => {
    const example = botApiExample("bank.json", "withdrawn");
    const sent = example.request as Sent & { lot: string; quantity: number; idempotencyKey: string };
    const { fetcher, calls } = answering(example);
    const result = await new DashboardBankClient(ORIGIN, "token", fetcher)
      .withdraw(member(sent), { asset: "item", lot: sent.lot, quantity: sent.quantity, idempotencyKey: sent.idempotencyKey });
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual({ transfer: example.response.transfer, url: example.response.url });
  });

  it("sends a payment and reads both a paid answer and a confirmation request", async () => {
    for (const name of ["pay", "payConfirm"] as const) {
      const example = botApiExample("bank.json", name);
      const { fetcher, calls } = answering(example);
      const sent = example.request as Sent & { recipientId: string; amount: string; note?: string; idempotencyKey: string };
      const result = await new DashboardBankClient(ORIGIN, "token", fetcher).pay(member(sent), {
        recipientId: sent.recipientId, amount: sent.amount, ...(sent.note ? { note: sent.note } : {}), confirmed: false, idempotencyKey: sent.idempotencyKey,
      });
      expect(sentBody(calls[0]!.init)).toEqual(sent);
      expect(result.kind).toBe(name === "pay" ? "payment" : "confirm");
    }
  });

  it("sends the example history request and reads the page", async () => {
    const example = botApiExample("bank.json", "history");
    const { fetcher, calls } = answering(example);
    const sent = example.request as Sent & { page: number };
    const result = await new DashboardBankClient(ORIGIN, "token", fetcher).history(member(sent), sent.page);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual({ history: example.response.history, url: example.response.url });
  });

  it("reports a dashboard without a newer action as unsupported", async () => {
    const sent = botApiExample("bank.json", "view").request as Sent;
    const older = (() => Promise.resolve(Response.json({ ok: false, apiVersion: "1", status: "invalid", error: "Invalid bank request." }, { status: 400 }))) as typeof fetch;
    const bank = await new DashboardBankClient(ORIGIN, "token", older).history(member(sent), 1).catch((caught: unknown) => caught);
    const bounties = await new DashboardBountyClient(ORIGIN, "token", older).mine(member(sent)).catch((caught: unknown) => caught);
    expect(bank).toMatchObject({ reason: "unsupported" });
    expect(bounties).toMatchObject({ reason: "unsupported" });
  });

  it("sends the example own-bounties request and reads how each ended", async () => {
    const example = botApiExample("bounties.json", "mine");
    const { fetcher, calls } = answering(example);
    const result = await new DashboardBountyClient(ORIGIN, "token", fetcher).mine(member(example.request as Sent));
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual({ bounties: example.response.bounties, total: example.response.total, url: example.response.url });
  });

  it("reads the bank's own refusal and tells an older dashboard apart", async () => {
    const example = botApiExample("bank.json", "online");
    const sent = example.request as Sent & { amount: string; idempotencyKey: string };
    const { fetcher, calls } = answering(example);
    const error = await new DashboardBankClient(ORIGIN, "token", fetcher)
      .withdraw(member(sent), { asset: "solaris", amount: sent.amount, idempotencyKey: sent.idempotencyKey })
      .catch((caught: unknown) => caught);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(error).toBeInstanceOf(BankRefusedError);
    expect(error).toMatchObject({ code: example.response.code, reason: example.response.error });
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    const missing = await new DashboardBankClient(ORIGIN, "token", older).view(member(sent)).catch((caught: unknown) => caught);
    expect(missing).toBeInstanceOf(BankUnavailableError);
    expect((missing as BankUnavailableError).reason).toBe("unsupported");
  });
});

describe("POST /api/v1/bot/bank-trades", () => {
  type Sent = { userId: string; guildId: string; username: string; displayName: string };
  const member = (sent: Sent) => ({ userId: sent.userId, guildId: sent.guildId, username: sent.username, displayName: sent.displayName });
  const client = (fetcher: typeof fetch) => new DashboardTradeClient(ORIGIN, "token", fetcher);

  it("sends the example list request and reads every trade", async () => {
    const example = botApiExample("bank-trades.json", "list");
    const { fetcher, calls } = answering(example);
    const result = await client(fetcher).list(member(example.request as Sent));
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.url.pathname).toBe(botApiContract("bank-trades.json").path);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual({ trades: example.response.trades, url: example.response.url });
  });

  it("sends the example preview and reads what the code offers", async () => {
    const example = botApiExample("bank-trades.json", "preview");
    const sent = example.request as Sent & { code: string };
    const { fetcher, calls } = answering(example);
    const result = await client(fetcher).preview(member(sent), sent.code);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual({ preview: example.response.preview, url: example.response.url });
  });

  it("sends the example proposal, answer, acceptance and cancellation and reads each change with its notify target", async () => {
    type Offer = { solaris: string; items: Array<{ lot: string; quantity: number }> };
    const cases: Array<[string, (trades: DashboardTradeClient, sent: Record<string, unknown>) => Promise<unknown>]> = [
      ["propose", (trades, sent) => trades.propose(member(sent as Sent), { solaris: sent.solaris as string, items: sent.items as Offer["items"] }, sent.idempotencyKey as string)],
      ["answer", (trades, sent) => trades.answer(member(sent as Sent), sent.code as string, sent.rev as number, { solaris: sent.solaris as string, items: sent.items as Offer["items"] })],
      ["accept", (trades, sent) => trades.accept(member(sent as Sent), sent.id as string, sent.rev as number)],
      ["cancel", (trades, sent) => trades.cancel(member(sent as Sent), sent.id as string)],
    ];
    for (const [name, run] of cases) {
      const example = botApiExample("bank-trades.json", name);
      const { fetcher, calls } = answering(example);
      const result = await run(client(fetcher), example.request as Record<string, unknown>);
      expect(sentBody(calls[0]!.init), name).toEqual(example.request);
      expect(result, name).toEqual({ trade: example.response.trade, notify: example.response.notify, url: example.response.url });
    }
  });

  it("reads the trade's own refusal and tells an older dashboard apart", async () => {
    const example = botApiExample("bank-trades.json", "unknown-code");
    const sent = example.request as Sent & { code: string };
    const { fetcher, calls } = answering(example);
    const error = await client(fetcher).preview(member(sent), sent.code).catch((caught: unknown) => caught);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(error).toBeInstanceOf(BankRefusedError);
    expect(error).toMatchObject({ code: example.response.code, reason: example.response.error });
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    const missing = await client(older).list(member(sent)).catch((caught: unknown) => caught);
    expect(missing).toBeInstanceOf(BankUnavailableError);
    expect((missing as BankUnavailableError).reason).toBe("unsupported");
  });
});

describe("POST /api/v1/bot/streaks", () => {
  type Sent = { userId: string; guildId: string; username: string; roles: string[] };
  type Body = { streak: Record<string, unknown>; day: { endsAt: number }; bankOpen: boolean; url: string };
  const member = (sent: Sent) => ({ userId: sent.userId, guildId: sent.guildId, username: sent.username, roleIds: sent.roles });
  const client = (fetcher: typeof fetch) => new DashboardStreaksClient(ORIGIN, "token", fetcher);
  /** The bot's flat view: the member's streak plus the day's end, the bank state and the link (the ladder is unused). */
  const flat = (response: Body) => ({ ...response.streak, dayEndsAt: response.day.endsAt, bankOpen: response.bankOpen, url: response.url });

  it("sends the example view requests and reads every streak field, linked or not", async () => {
    for (const name of ["view", "view-unlinked"]) {
      const example = botApiExample("streaks.json", name);
      const { fetcher, calls } = answering(example);
      const result = await client(fetcher).view(member(example.request as Sent));
      expect(calls[0]!.init.method).toBe("POST");
      expect(calls[0]!.url.pathname).toBe(botApiContract("streaks.json").path);
      expect(sentBody(calls[0]!.init), name).toEqual(example.request);
      expect(result, name).toEqual(flat(example.response as unknown as Body));
    }
  });

  it("sends the example collection and reads what was paid with the refreshed streak", async () => {
    const example = botApiExample("streaks.json", "collect");
    const { fetcher, calls } = answering(example);
    const result = await client(fetcher).collect(member(example.request as Sent));
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual({ collected: example.response.collected, view: flat(example.response as unknown as Body) });
  });

  it("reads the streak's own refusal and tells an older dashboard apart", async () => {
    const example = botApiExample("streaks.json", "nothing-to-collect");
    const { fetcher, calls } = answering(example);
    const error = await client(fetcher).collect(member(example.request as Sent)).catch((caught: unknown) => caught);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(error).toBeInstanceOf(BankRefusedError);
    expect(error).toMatchObject({ code: example.response.code, reason: example.response.error });
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    const missing = await client(older).view(member(example.request as Sent)).catch((caught: unknown) => caught);
    expect(missing).toBeInstanceOf(BankUnavailableError);
    expect((missing as BankUnavailableError).reason).toBe("unsupported");
  });
});

describe("POST /api/v1/bot/season (#134)", () => {
  type Sent = { userId: string; guildId: string };
  const client = (fetcher: typeof fetch) => new DashboardSeasonClient(ORIGIN, "token", fetcher);

  it("sends the example view requests and reads the whole pass, or none", async () => {
    for (const name of ["view", "no-season"]) {
      const example = botApiExample("season.json", name);
      const { fetcher, calls } = answering(example);
      const result = await client(fetcher).view(example.request as Sent);
      expect(calls[0]!.init.method).toBe("POST");
      expect(calls[0]!.url.pathname).toBe(botApiContract("season.json").path);
      expect(sentBody(calls[0]!.init), name).toEqual(example.request);
      const response = example.response as { pass: Record<string, unknown> | null; url: string };
      expect(result.url, name).toBe(response.url);
      if (!response.pass) {
        expect(result.pass, name).toBeNull();
        continue;
      }
      // Times arrive as ISO strings and are kept as epoch milliseconds for Discord timestamps; nothing is dropped.
      const season = response.pass.season as Record<string, unknown>;
      expect(result.pass, name).toEqual({ ...response.pass, season: { ...season, startsAt: at(season.startsAt), endsAt: at(season.endsAt) } });
    }
  });

  it("reads the dashboard's refusals and outages and tells an older dashboard apart", async () => {
    for (const name of ["other-server", "restricted"]) {
      const example = botApiExample("season.json", name);
      const { fetcher } = answering(example);
      const error = await client(fetcher).view(example.request as Sent).catch((caught: unknown) => caught);
      expect(error, name).toBeInstanceOf(BankRefusedError);
      expect(error, name).toMatchObject({ code: example.response.code, reason: example.response.error });
    }
    const unavailable = botApiExample("season.json", "unavailable");
    const busy = await client(answering(unavailable).fetcher).view(unavailable.request as Sent).catch((caught: unknown) => caught);
    expect(busy).toBeInstanceOf(BankUnavailableError);
    expect((busy as BankUnavailableError).reason).toBe("busy");
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    const missing = await client(older).view(unavailable.request as Sent).catch((caught: unknown) => caught);
    expect((missing as BankUnavailableError).reason).toBe("unsupported");
  });
});

describe("POST /api/v1/bot/guild-overview", () => {
  type Sent = { userId: string; guildId: string; username: string; roles: string[] };
  const member = (sent: Sent) => ({ userId: sent.userId, guildId: sent.guildId, username: sent.username, roleIds: sent.roles });
  const client = (fetcher: typeof fetch) => new DashboardGuildOverviewClient(ORIGIN, "token", fetcher);

  it("sends the example requests and reads every section, with or without a guild", async () => {
    for (const name of ["ok", "no-guild"]) {
      const example = botApiExample("guild-overview.json", name);
      const { fetcher, calls } = answering(example);
      const result = await client(fetcher).view(member(example.request as Sent));
      expect(calls[0]!.init.method).toBe("POST");
      expect(calls[0]!.url.pathname).toBe(botApiContract("guild-overview.json").path);
      expect(sentBody(calls[0]!.init), name).toEqual(example.request);
      expect(result, name).toEqual(omit(omit(omit(example.response, "ok"), "apiVersion"), "status"));
    }
  });

  it("reads the overview's own refusal and tells an older dashboard apart", async () => {
    const example = botApiExample("guild-overview.json", "unlinked");
    const { fetcher, calls } = answering(example);
    const error = await client(fetcher).view(member(example.request as Sent)).catch((caught: unknown) => caught);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(error).toBeInstanceOf(BankRefusedError);
    expect(error).toMatchObject({ code: example.response.code, reason: example.response.error });
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    const missing = await client(older).view(member(example.request as Sent)).catch((caught: unknown) => caught);
    expect(missing).toBeInstanceOf(BankUnavailableError);
    expect((missing as BankUnavailableError).reason).toBe("unsupported");
  });
});

describe("POST /api/v1/bot/market-watch", () => {
  type Sent = { userId: string; guildId: string; username: string; roles: string[]; [key: string]: unknown };
  const member = (sent: Sent) => ({ userId: sent.userId, guildId: sent.guildId, username: sent.username, roleIds: sent.roles });
  const client = (fetcher: typeof fetch) => new DashboardMarketWatchClient(ORIGIN, "token", fetcher);
  const body = (name: string) => omit(omit(omit(botApiExample("market-watch.json", name).response, "ok"), "apiVersion"), "status");

  it("sends the example requests and reads search, list, add and remove answers", async () => {
    const run = async (name: string, call: (watch: DashboardMarketWatchClient, sent: Sent) => Promise<unknown>) => {
      const example = botApiExample("market-watch.json", name);
      const { fetcher, calls } = answering(example);
      const result = await call(client(fetcher), example.request as Sent);
      expect(calls[0]!.init.method).toBe("POST");
      expect(calls[0]!.url.pathname).toBe(botApiContract("market-watch.json").path);
      expect(sentBody(calls[0]!.init), name).toEqual(example.request);
      return result;
    };
    expect(await run("search", (watch, sent) => watch.search(member(sent), sent.q as string))).toEqual(body("search").items);
    expect(await run("list", (watch, sent) => watch.list(member(sent)))).toEqual(body("list"));
    expect(await run("add", (watch, sent) => watch.add(member(sent), {
      item: sent.item as string,
      grade: sent.grade as number | null,
      below: sent.below as string | null,
      above: sent.above as string | null,
      cooldownMinutes: sent.cooldownMinutes as number,
    }))).toEqual(body("add"));
    expect(await run("remove", (watch, sent) => watch.remove(member(sent), sent.watchId as string))).toEqual(body("remove"));
  });

  it("reads the watchlist's own refusals and tells an older dashboard apart", async () => {
    for (const name of ["add-unknown", "add-limit"]) {
      const example = botApiExample("market-watch.json", name);
      const sent = example.request as Sent;
      const { fetcher } = answering(example);
      const error = await client(fetcher).add(member(sent), { item: sent.item as string, grade: null, below: "900", above: null, cooldownMinutes: 60 }).catch((caught: unknown) => caught);
      expect(error, name).toBeInstanceOf(BankRefusedError);
      expect(error, name).toMatchObject({ code: example.response.code, reason: example.response.error });
    }
    const example = botApiExample("market-watch.json", "remove-missing");
    const { fetcher } = answering(example);
    const error = await client(fetcher).remove(member(example.request as Sent), (example.request as Sent).watchId as string).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "NOT_FOUND" });
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    const missing = await client(older).list(member(example.request as Sent)).catch((caught: unknown) => caught);
    expect(missing).toBeInstanceOf(BankUnavailableError);
    expect((missing as BankUnavailableError).reason).toBe("unsupported");
  });
});

describe("POST /api/v1/bot/bounties", () => {
  type Sent = { userId: string; guildId: string; username: string; roles: string[] };
  const member = (sent: Sent) => ({ userId: sent.userId, guildId: sent.guildId, username: sent.username, roleIds: sent.roles });
  const client = (fetcher: typeof fetch) => new DashboardBountyClient(ORIGIN, "token", fetcher);

  it("sends the example board request and reads the whole board", async () => {
    const example = botApiExample("bounties.json", "view");
    const { fetcher, calls } = answering(example);
    const result = await client(fetcher).view(member(example.request as Sent));
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.url.pathname).toBe(botApiContract("bounties.json").path);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual({ board: omit(example.response, "ok", "apiVersion", "status", "url"), url: example.response.url });
  });

  it("sends the example target search, post, cancel and collect and reads every answer", async () => {
    const targets = botApiExample("bounties.json", "targets");
    let answer = answering(targets);
    const sentTargets = targets.request as Sent & { query: string };
    expect(await client(answer.fetcher).targets(member(sentTargets), sentTargets.query)).toEqual(targets.response.targets);
    expect(sentBody(answer.calls[0]!.init)).toEqual(targets.request);

    const posted = botApiExample("bounties.json", "posted");
    const sentPost = posted.request as Sent & { targetName: string; amount: string; idempotencyKey: string };
    answer = answering(posted);
    expect(await client(answer.fetcher).post(member(sentPost), sentPost)).toEqual({ bounty: posted.response.bounty, url: posted.response.url });
    expect(sentBody(answer.calls[0]!.init)).toEqual(posted.request);

    const cancelled = botApiExample("bounties.json", "cancelled");
    const sentCancel = cancelled.request as Sent & { id: string };
    answer = answering(cancelled);
    expect(await client(answer.fetcher).cancel(member(sentCancel), sentCancel.id)).toEqual({ bounty: cancelled.response.bounty, url: cancelled.response.url });
    expect(sentBody(answer.calls[0]!.init)).toEqual(cancelled.request);

    const collected = botApiExample("bounties.json", "collected");
    answer = answering(collected);
    expect(await client(answer.fetcher).collect(member(collected.request as Sent))).toEqual(omit(collected.response, "ok", "apiVersion", "status"));
    expect(sentBody(answer.calls[0]!.init)).toEqual(collected.request);
  });

  it("reads the board's own refusal and tells an older dashboard apart", async () => {
    const example = botApiExample("bounties.json", "refused");
    const sent = example.request as Sent & { targetName: string; amount: string; idempotencyKey: string };
    const { fetcher } = answering(example);
    const error = await client(fetcher).post(member(sent), sent).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BountyRefusedError);
    expect(error).toMatchObject({ code: example.response.code, reason: example.response.error });
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    const missing = await client(older).view(member(sent)).catch((caught: unknown) => caught);
    expect(missing).toBeInstanceOf(BountyUnavailableError);
    expect((missing as BountyUnavailableError).reason).toBe("unsupported");
  });
});

describe("POST /api/v1/bot/base-backups", () => {
  type Sent = { userId: string; guildId: string; username: string; roles: string[]; requestId: string; file: Record<string, unknown> };
  const member = (sent: Sent) => ({ userId: sent.userId, guildId: sent.guildId, username: sent.username, roleIds: sent.roles });
  const client = (fetcher: typeof fetch) => new DashboardBaseBackupsClient(ORIGIN, "token", fetcher);

  it("sends the example import and reads the whole answer", async () => {
    for (const name of ["imported", "failed"]) {
      const example = botApiExample("base-backups.json", name);
      const sent = example.request as Sent;
      const { fetcher, calls } = answering(example);
      const result = await client(fetcher).importBase(member(sent), sent.requestId, sent.file);
      expect(calls[0]!.init.method).toBe("POST");
      expect(calls[0]!.url.pathname).toBe(botApiContract("base-backups.json").path);
      expect(sentBody(calls[0]!.init)).toEqual(example.request);
      expect(result).toEqual(omit(example.response, "ok", "apiVersion", "status"));
    }
  });

  it("reads the dashboard's refusals, with the unknown pieces, and tells an older dashboard apart", async () => {
    for (const name of ["missing", "unlinked", "daily-limit"]) {
      const example = botApiExample("base-backups.json", name);
      const sent = example.request as Sent;
      const error = await client(answering(example).fetcher).importBase(member(sent), sent.requestId, sent.file).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BaseImportRefusedError);
      const missing = example.response.missing as { placeables: string[]; pieces: string[] } | undefined;
      expect(error).toMatchObject({ code: example.response.code, reason: example.response.error, missing: missing ? [...missing.placeables, ...missing.pieces] : [] });
    }
    const sent = botApiExample("base-backups.json", "imported").request as Sent;
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    const error = await client(older).importBase(member(sent), sent.requestId, sent.file).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BaseImportUnavailableError);
    expect((error as BaseImportUnavailableError).reason).toBe("unsupported");
  });
});

describe("POST /api/v1/bot/events/rsvp", () => {
  it("sends the example request and reads the whole answer", async () => {
    const example = botApiExample("event-rsvp.json", "joined");
    const request = example.request as { eventId: string; userId: string; action: "join" };
    const { fetcher, calls } = answering(example);
    const result = await new DashboardEventsClient(ORIGIN, "token", fetcher).rsvp(request.eventId, request.userId, request.action);
    expect(calls[0]!.init.method).toBe("POST");
    expect(sentBody(calls[0]!.init)).toEqual(request);
    const response = example.response as { outcome: string; event: unknown; registration: unknown };
    expect(result).toEqual({ outcome: response.outcome, event: response.event, registration: response.registration });
  });

  it("tells a missing event apart from an older dashboard", async () => {
    const example = botApiExample("event-rsvp.json", "missing");
    const request = example.request as { eventId: string; userId: string; action: "status" };
    const { fetcher } = answering(example);
    const error = await new DashboardEventsClient(ORIGIN, "token", fetcher).rsvp(request.eventId, request.userId, request.action).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EventRsvpUnavailableError);
    expect((error as EventRsvpUnavailableError).reason).toBe("missing");
  });
});

describe("POST /api/v1/bot/events/attendance", () => {
  it("sends the example roll call and reads the whole answer", async () => {
    const example = botApiExample("event-attendance.json", "recorded");
    const request = example.request as { eventId: string | null; staffUserId: string; present: string[] };
    const { fetcher, calls } = answering(example);
    const result = await new DashboardEventsClient(ORIGIN, "token", fetcher).recordAttendance(request);
    expect(calls[0]!.url.pathname).toBe(botApiContract("event-attendance.json").path);
    expect(calls[0]!.init.method).toBe("POST");
    expect(sentBody(calls[0]!.init)).toEqual(request);
    expect(result).toEqual(omit(example.response, "ok", "apiVersion"));
  });

  it.each([
    ["not-staff", "not-staff"],
    ["no-event", "no-event"],
  ] as const)("turns the %s refusal into a reason", async (name, reason) => {
    const example = botApiExample("event-attendance.json", name);
    const request = example.request as { eventId: string | null; staffUserId: string; present: string[] };
    const { fetcher, calls } = answering(example);
    const error = await new DashboardEventsClient(ORIGIN, "token", fetcher).recordAttendance(request).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EventAttendanceRefusedError);
    expect((error as EventAttendanceRefusedError).reason).toBe(reason);
    expect(sentBody(calls[0]!.init)).toEqual(request);
  });
});

describe("GET /api/v1/bot/events/check-ins", () => {
  it.each(["open", "none"])("reads the %s example list", async (name) => {
    const example = botApiExample("event-check-ins.json", name);
    const { fetcher, calls } = answering(example);
    const events = await new DashboardEventsClient(ORIGIN, "token", fetcher).openCheckIns();
    expect(calls[0]!.url.pathname).toBe(botApiContract("event-check-ins.json").path);
    expect(calls[0]!.init.method).toBe("GET");
    expect(events).toEqual((example.response as { events: unknown[] }).events);
  });
});

describe("GET /api/v1/bot/events/results", () => {
  it.each(["posted", "none"])("reads the %s example feed", async (name) => {
    const example = botApiExample("event-results.json", name);
    const { fetcher, calls } = answering(example);
    const feed = await new DashboardEventsClient(ORIGIN, "token", fetcher).eventResults();
    expect(calls[0]!.url.pathname).toBe(botApiContract("event-results.json").path);
    expect(calls[0]!.init.method).toBe("GET");
    expect(feed).toEqual(omit(example.response, "ok", "apiVersion"));
  });

  it("throws on the unavailable example so the last post stays as it is", async () => {
    const { fetcher } = answering(botApiExample("event-results.json", "unavailable"));
    await expect(new DashboardEventsClient(ORIGIN, "token", fetcher).eventResults()).rejects.toThrow(/503/);
  });
});

describe("POST /api/v1/bot/events/check-in", () => {
  it.each(["checked-in", "already", "not-signed-up", "closed"])("sends the %s example press and reads the whole answer", async (name) => {
    const example = botApiExample("event-check-in.json", name);
    const request = example.request as { eventId: string; userId: string };
    const { fetcher, calls } = answering(example);
    const result = await new DashboardEventsClient(ORIGIN, "token", fetcher).checkIn(request.eventId, request.userId);
    expect(calls[0]!.url.pathname).toBe(botApiContract("event-check-in.json").path);
    expect(calls[0]!.init.method).toBe("POST");
    expect(sentBody(calls[0]!.init)).toEqual(request);
    expect(result).toEqual(omit(example.response, "ok", "apiVersion"));
  });

  it("turns the no-event answer into a missing event", async () => {
    const example = botApiExample("event-check-in.json", "no-event");
    const request = example.request as { eventId: string; userId: string };
    const { fetcher } = answering(example);
    const error = await new DashboardEventsClient(ORIGIN, "token", fetcher).checkIn(request.eventId, request.userId).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EventCheckInUnavailableError);
    expect((error as EventCheckInUnavailableError).reason).toBe("missing");
  });
});

describe("POST /api/v1/bot/achievements", () => {
  type Sent = { userId: string; guildId: string; unlocked: string[] };

  it("sends the example report and reads the whole answer", async () => {
    const example = botApiExample("achievements.json", "paid");
    const { fetcher, calls } = answering(example);
    const result = await new DashboardAchievementsClient(ORIGIN, "token", fetcher).report(example.request as Sent);
    expect(calls[0]!.url.pathname).toBe(botApiContract("achievements.json").path);
    expect(calls[0]!.init.method).toBe("POST");
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    expect(result).toEqual(omit(example.response, "ok", "apiVersion"));
  });

  it("turns a restricted member and an older dashboard into reasons", async () => {
    const example = botApiExample("achievements.json", "restricted");
    const { fetcher } = answering(example);
    const error = await new DashboardAchievementsClient(ORIGIN, "token", fetcher).report(example.request as Sent).catch((caught: unknown) => caught);
    expect((error as AchievementRewardsRefusedError).reason).toBe("restricted");
    const older = (() => Promise.resolve(new Response("<html>Not found</html>", { status: 404 }))) as typeof fetch;
    const missing = await new DashboardAchievementsClient(ORIGIN, "token", older).report(example.request as Sent).catch((caught: unknown) => caught);
    expect((missing as AchievementRewardsRefusedError).reason).toBe("unsupported");
  });
});

describe("GET feeds", () => {
  it("factions", async () => {
    const example = botApiExample("factions.json", "ok");
    const { fetcher } = answering(example);
    expect(await new DashboardFactionsClient(ORIGIN, "token", () => NOW, fetcher).getFactions()).toEqual({
      ...omit(example.response, "ok", "apiVersion"),
      fetchedAt: at(example.response.fetchedAt),
    });
  });

  it("spice", async () => {
    for (const name of ["ok", "none"]) {
      const example = botApiExample("spice.json", name);
      const { fetcher } = answering(example);
      const spice = example.response.spice as { fields: unknown[] } | null;
      expect(await new DashboardSpiceClient(ORIGIN, "token", () => NOW, fetcher).getSpice()).toEqual({
        observedAt: at(example.response.observedAt),
        fields: spice ? spice.fields : [],
      });
    }
  });

  it("population (#90)", async () => {
    const ok = botApiExample("population.json", "ok");
    const population = ok.response.population as { hours: Array<Record<string, unknown>>; busiest: unknown[]; latest: { at: string; online: number }; samples: number };
    expect(await new DashboardPopulationClient(ORIGIN, "token", () => NOW, answering(ok).fetcher).getPopulation()).toEqual({
      generatedAt: at(ok.response.generatedAt),
      hours: population.hours.map((hour) => ({ ...hour, at: at(hour.at) })),
      busiest: population.busiest,
      latest: { at: at(population.latest.at), online: population.latest.online },
      samples: population.samples,
    });
    const none = botApiExample("population.json", "unavailable");
    expect(await new DashboardPopulationClient(ORIGIN, "token", () => NOW, answering(none).fetcher).getPopulation()).toBeNull();
  });

  it("donations", async () => {
    for (const name of ["ok", "empty"]) {
      const example = botApiExample("donations.json", name);
      const { fetcher } = answering(example);
      const month = example.response.month as { since: string; count: number; totals: unknown[] };
      expect(await new DashboardDonationsClient(ORIGIN, "token", fetcher).getDonations()).toEqual({
        donations: (example.response.donations as Array<Record<string, unknown>>).map((entry) => ({ ...entry, receivedAt: at(entry.receivedAt) })),
        month: { since: at(month.since), count: month.count, totals: month.totals },
      });
    }
  });

  it("bounty-claims", async () => {
    for (const name of ["ok", "empty"]) {
      const example = botApiExample("bounty-claims.json", name);
      const { fetcher, calls } = answering(example);
      expect(await new DashboardBountyClaimsClient(ORIGIN, "token", fetcher).getClaims()).toEqual({
        claims: (example.response.claims as Array<Record<string, unknown>>).map((entry) => ({ ...entry, claimedAt: at(entry.claimedAt) })),
        url: example.response.url,
      });
      expect(calls[0]!.url.pathname).toBe(botApiContract("bounty-claims.json").path);
    }
  });

  it("hall-of-fame", async () => {
    const example = botApiExample("hall-of-fame.json", "ok");
    const { fetcher } = answering(example);
    expect(await new DashboardHallOfFameClient(ORIGIN, "token", () => NOW, fetcher).getHallOfFame()).toEqual({
      weeks: example.response.weeks,
      champions: example.response.champions,
      fetchedAt: NOW,
    });
  });

  it("reminders, keeping every item and each recipient's language", async () => {
    const example = botApiExample("reminders.json", "ok");
    const { fetcher, calls } = answering(example);
    vi.stubGlobal("fetch", fetcher);
    const items = await new DashboardReminderClient(ORIGIN, "token").fetchDue();
    expect(calls[0]!.url.pathname).toBe(botApiContract("reminders.json").path);
    // The bot does not use `startsAt`; everything else reaches it unchanged.
    expect(items).toEqual((example.response.items as Array<Record<string, unknown>>).map((item) => omit(item, "startsAt")));
  });

  it("server-config, and an error while the Console cannot be read", async () => {
    const example = botApiExample("server-config.json", "ok");
    const { response } = example;
    expect(await new DashboardServerConfigClient(ORIGIN, "token", () => NOW, answering(example).fetcher).getServerConfig()).toEqual({
      server: response.server,
      gameplay: response.gameplay,
      clientGame: response.clientGame,
      clientEngine: response.clientEngine,
      fetchedAt: at(response.fetchedAt),
    });
    const unavailable = answering(botApiExample("server-config.json", "unavailable")).fetcher;
    await expect(new DashboardServerConfigClient(ORIGIN, "token", () => NOW, unavailable).getServerConfig()).rejects.toThrow("HTTP 503");
  });

  it("rules, the rule book and its notice, or nothing until the first save", async () => {
    const example = botApiExample("rules.json", "ok");
    const book = example.response.ruleBook as Record<string, unknown>;
    const notice = example.response.notice as Record<string, unknown>;
    const { fetcher, calls } = answering(example);
    expect(await new DashboardRulesClient(ORIGIN, "token", fetcher).getRules()).toEqual({
      ruleBook: { ...book, updatedAt: at(book.updatedAt) },
      notice: { ...notice, createdAt: at(notice.createdAt) },
    });
    expect(calls[0]!.url.pathname).toBe(botApiContract("rules.json").path);
    expect(calls[0]!.url.search).toBe("");
    const unset = answering(botApiExample("rules.json", "unset")).fetcher;
    expect(await new DashboardRulesClient(ORIGIN, "token", unset).getRules()).toEqual({ ruleBook: null, notice: null });
  });

  it("staff-roles, every tier's role IDs", async () => {
    const example = botApiExample("staff-roles.json", "ok");
    expect(await new DashboardStaffRolesClient(ORIGIN, "token", answering(example).fetcher).getStaffRoles()).toEqual(example.response.tiers);
  });

  it("weekly-leaderboards, every race", async () => {
    const example = botApiExample("weekly-leaderboards.json", "ok");
    const { fetcher } = answering(example);
    const snapshot = await new DashboardWeeklyClient(ORIGIN, "token", () => NOW, fetcher).getWeekly();
    type Board = { week: { id: string; endsAt: number; standings: unknown[] }; prizes: string[]; last: { id: string; winners: Array<Record<string, unknown>> } | null };
    const board = (value: unknown) => {
      const { week, prizes, last } = value as Board;
      return {
        weekId: week.id,
        endsAt: week.endsAt,
        standings: week.standings,
        prizes,
        last: last && { weekId: last.id, winners: last.winners.map(({ place, ...winner }) => ({ rank: place, ...winner })) },
      };
    };
    const guildWars = example.response.guildWars as {
      week: { id: string; endsAt: number; standings: unknown[]; rivalries: unknown[] };
      last: { id: string; winners: Array<Record<string, unknown>> };
    };
    expect(snapshot).toEqual({
      solaris: board(example.response.solaris),
      dungeons: board(example.response.dungeons),
      pvp: board(example.response.pvp),
      playtime: board(example.response.playtime),
      guildWars: {
        weekId: guildWars.week.id,
        endsAt: guildWars.week.endsAt,
        standings: guildWars.week.standings,
        rivalries: guildWars.week.rivalries,
        last: { weekId: guildWars.last.id, winners: guildWars.last.winners.map(({ place, ...winner }) => ({ rank: place, ...winner })) },
      },
      economy: (({ id, ...rest }) => ({ weekId: id, ...rest }))((example.response.economy as { last: { id: string } & Record<string, unknown> }).last),
      fetchedAt: NOW,
    });
  });
});

describe("POST check-ins to the dashboard", () => {
  it("heartbeat: the bot builds and sends exactly the example", async () => {
    const example = botApiExample("heartbeat.json", "ok");
    const request = example.request as ReturnType<typeof buildHeartbeat>;
    const heartbeat = buildHeartbeat(
      {
        at: "2026-12-08T20:00:00.000Z",
        ready: true,
        gateway: { ready: true, pingMs: 41.6 },
        database: { configured: true, healthy: true, pools: null },
        eventLoop: { p50Ms: 1, p99Ms: 12.2, maxMs: 30 },
        memory: { rssMb: 299.7, heapUsedMb: 120 },
        archiveBuffered: null,
        openCircuits: [],
        restRateLimits: 0,
        cachedMessages: null,
      },
      { version: request.version, intervalSeconds: request.intervalSeconds, startedAt: new Date(request.startedAt), chatBridge: request.chatBridge, music: request.music, commands: request.commands, replies: request.replies },
    );
    expect(heartbeat).toEqual(request);
    const { fetcher, calls } = answering(example);
    await new DashboardHeartbeatClient(ORIGIN, "token", fetcher).send(heartbeat);
    expect(sentBody(calls[0]!.init)).toEqual(request);
  });

  it("control: the bot sends exactly the example report and reads every switch", async () => {
    for (const name of ["ok", "nothing-paused"]) {
      const example = botApiExample("control.json", name);
      const { fetcher, calls } = answering(example);
      const answer = await new DashboardControlClient(ORIGIN, "token", fetcher).exchange(example.request as BotControlReport);
      expect(sentBody(calls[0]!.init)).toEqual(example.request);
      expect(calls[0]!.init.method).toBe("POST");
      expect(answer).toEqual(omit(example.response, "ok", "apiVersion"));
    }
    const refused = botApiExample("control.json", "unavailable");
    await expect(new DashboardControlClient(ORIGIN, "token", answering(refused).fetcher).exchange(refused.request as BotControlReport)).rejects.toThrow("HTTP 503");
  });

  it("database: the bot sends exactly the example answers and reads every owner request", async () => {
    for (const name of ["ok", "idle"]) {
      const example = botApiExample("database.json", name);
      const { fetcher, calls } = answering(example);
      const answer = await new DashboardDatabaseClient(ORIGIN, "token", fetcher).exchange(example.request as DatabaseExchange);
      expect(sentBody(calls[0]!.init)).toEqual(example.request);
      expect(calls[0]!.init.method).toBe("POST");
      expect(answer).toEqual(omit(example.response, "ok", "apiVersion"));
    }
    const refused = botApiExample("database.json", "unavailable");
    await expect(new DashboardDatabaseClient(ORIGIN, "token", answering(refused).fetcher).exchange(refused.request as DatabaseExchange)).rejects.toThrow("HTTP 503");
  });

  it("guild: the bot sends exactly the example server directory", async () => {
    const example = botApiExample("guild.json", "ok");
    const { fetcher, calls } = answering(example);
    await new DashboardControlClient(ORIGIN, "token", fetcher).sendDirectory(example.request as BotGuildDirectory);
    expect(calls[0]!.url.pathname).toBe(botApiContract("guild.json").path);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
    const refused = botApiExample("guild.json", "invalid");
    await expect(new DashboardControlClient(ORIGIN, "token", answering(refused).fetcher).sendDirectory(refused.request as BotGuildDirectory)).rejects.toThrow("HTTP 400");
  });

  it("moderation-events: audit log entries become exactly the example", async () => {
    const example = botApiExample("moderation-events.json", "ok");
    const [timeout, automod] = (example.request as { events: ModerationEvent[] }).events;
    const events = [
      moderationEvent({
        id: timeout!.id,
        action: AuditLogEvent.MemberUpdate,
        targetId: timeout!.targetId,
        target: { username: "paul", globalName: timeout!.targetName },
        executorId: timeout!.moderatorId,
        executor: { username: "gurney", globalName: timeout!.moderatorName },
        reason: timeout!.reason,
        createdTimestamp: at(timeout!.at),
        changes: [{ key: "communication_disabled_until", old: undefined, new: timeout!.until }],
      }, "900000000000000001"),
      moderationEvent({
        id: automod!.id,
        action: AuditLogEvent.AutoModerationBlockMessage,
        targetId: automod!.targetId,
        target: null,
        executorId: "900000000000000002",
        executor: null,
        reason: null,
        createdTimestamp: at(automod!.at),
        changes: [],
      }, "900000000000000001"),
    ];
    expect(events).toEqual([timeout, automod]);
    const { fetcher, calls } = answering(example);
    await new DashboardModerationClient(ORIGIN, "token", fetcher).send(events as ModerationEvent[]);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
  });

  it("moderation-events: a warning and its removal become exactly the example (#53)", async () => {
    const example = botApiExample("moderation-events.json", "warning");
    const [warn, removed] = (example.request as { events: ModerationEvent[] }).events;
    const recorded: ModerationEvent[] = [];
    const member = (id: string, globalName: string | null) => ({ id, guild: { id: "900000000000000009", name: "Crimson Skies" }, user: { username: "x", globalName }, moderatable: true, communicationDisabledUntilTimestamp: null, timeout: vi.fn() });
    const stored = { id: 12, guildId: "900000000000000009", userId: warn!.targetId, moderatorId: warn!.moderatorId!, points: 2, reason: "Spam in trade chat", createdAt: new Date(warn!.at), removedAt: new Date(removed!.at), removedBy: removed!.moderatorId };
    const service = new WarningService({
      initialize: () => Promise.resolve(),
      add: () => Promise.resolve({ warning: stored, before: 3, total: 5 }),
      history: () => Promise.resolve({ warnings: [], activePoints: 0, totalCount: 0 }),
      remove: () => Promise.resolve(stored),
    }, { windowDays: 30, steps: [] }, { recordDirect: (event) => { recorded.push(event); return event; } }, () => Promise.resolve(true), { warn: vi.fn() }, () => at(removed!.at));
    await service.warn({ target: member(warn!.targetId, warn!.targetName) as never, moderator: member(warn!.moderatorId!, warn!.moderatorName) as never, points: 2, reason: "Spam in trade chat", eventId: warn!.id });
    await service.remove("900000000000000009", 12, member(removed!.moderatorId!, removed!.moderatorName) as never, removed!.id, null);
    expect(recorded).toEqual([warn, removed]);
    const { fetcher, calls } = answering(example);
    await new DashboardModerationClient(ORIGIN, "token", fetcher).send(recorded);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
  });

  it("stats: the feed collects and sends exactly the example", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const example = botApiExample("stats.json", "ok");
    const { version, members } = example.request as BotStats;
    const sections = omit(example.request as Record<string, unknown>, "version", "collectedAt", "members") as unknown as BotStatsSections;
    const { fetcher, calls } = answering(example);
    const client = new DashboardStatsClient(ORIGIN, "token", fetcher);
    const feed = new DashboardStatsFeed(client, {
      intervalMs: 300_000,
      firstDelayMs: 90_000,
      version: () => version,
      members: () => Promise.resolve(members),
      sections: () => Promise.resolve(sections),
      warn: vi.fn(),
      info: vi.fn(),
    });
    expect(await feed.send()).toEqual(example.request);
    expect(sentBody(calls[0]!.init)).toEqual(example.request);
  });

  it("player-reports: a stored verdict becomes exactly the example, and an older dashboard is told apart", async () => {
    for (const name of ["ok", "repeat"]) {
      const example = botApiExample("player-reports.json", name);
      const request = example.request as PlayerReportVerdictPayload;
      const payload = playerReportPayload({
        ticketId: request.ticketId,
        guildId: "200000000000000001",
        reporterId: request.reporterId,
        reportedName: request.reportedName,
        reportedUserId: request.reportedUserId,
        createdAt: new Date(request.openedAt),
        outcome: request.outcome,
        note: request.note,
        resolvedBy: request.moderatorId,
        resolvedByName: request.moderatorName,
        resolvedAt: new Date(request.resolvedAt),
        dashboardSentAt: null,
      });
      expect(payload).toEqual(request);
      const { fetcher, calls } = answering(example);
      await new DashboardPlayerReportsClient(ORIGIN, "token", fetcher).send(payload!);
      expect(sentBody(calls[0]!.init)).toEqual(request);
    }
    const missing = vi.fn().mockResolvedValue(new Response("{}", { status: 404 }));
    const request = botApiExample("player-reports.json", "ok").request as PlayerReportVerdictPayload;
    await expect(new DashboardPlayerReportsClient(ORIGIN, "token", missing).send(request)).rejects.toBeInstanceOf(PlayerReportsUnsupportedError);
  });

  it("ticket-transcripts: a closed ticket becomes exactly the example request, and the link and refusals are read", async () => {
    const example = botApiExample("ticket-transcripts.json", "ok");
    const request = example.request as TicketTranscriptPayload;
    const ticket = {
      id: request.ticketId, openerId: request.openerId, category: request.category, subject: request.subject,
      createdAt: new Date(request.openedAt), closedAt: new Date(request.closedAt), closedBy: request.closedBy, claimedBy: request.claimedBy,
      transcriptMessageCount: request.messageCount,
    } as TicketRecord;
    const payload = transcriptPayload(ticket, request.transcript);
    expect(payload).toEqual(request);
    const { fetcher, calls } = answering(example);
    expect(await new DashboardTicketTranscriptsClient(ORIGIN, "token", fetcher).send(payload)).toEqual(example.response && { url: "https://dashboard.example.com/tickets/7/transcript", expiresAt: "2027-12-08T20:00:00.000Z" });
    expect(sentBody(calls[0]!.init)).toEqual(request);

    const unavailable = botApiExample("ticket-transcripts.json", "unavailable");
    await expect(new DashboardTicketTranscriptsClient(ORIGIN, "token", answering(unavailable).fetcher).send(unavailable.request as TicketTranscriptPayload)).rejects.toThrow(/HTTP 503/);
    const missing = vi.fn().mockResolvedValue(new Response("{}", { status: 404 }));
    await expect(new DashboardTicketTranscriptsClient(ORIGIN, "token", missing).send(request)).rejects.toBeInstanceOf(TicketTranscriptsUnsupportedError);
    const elsewhere = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, url: "https://evil.example.net/tickets/7/transcript", expiresAt: "2027-12-08T20:00:00.000Z" }), { status: 200 }));
    await expect(new DashboardTicketTranscriptsClient(ORIGIN, "token", elsewhere).send(request)).rejects.toThrow(/outside the dashboard/);
  });

  it("tickets: the desk report is sent as the example, and its jobs are read", async () => {
    const example = botApiExample("tickets.json", "ok");
    const request = example.request as { tickets: DeskTicket[]; results: DeskResult[] };
    const { fetcher, calls } = answering(example);
    const answer = await new DashboardTicketDeskClient(ORIGIN, "token", fetcher).sync(request.tickets, request.results);
    expect(answer).toEqual({ actions: example.response.actions, watching: true });
    expect(sentBody(calls[0]!.init)).toEqual(request);
  });

  it("awards: the vote is sent as the example and a refusal is read", async () => {
    for (const name of ["list", "refused"]) {
      const example = botApiExample("awards.json", name);
      const request = example.request as { userId: string; username: string; input: AwardInput };
      const { fetcher, calls } = answering(example);
      const answer = await new DashboardAwardsClient(ORIGIN, "token", fetcher).run(request, request.input);
      expect(answer.status).toBe((example.response as { status: string }).status);
      expect(sentBody(calls[0]!.init)).toEqual(request);
    }
  });

  it("clubs: the request is sent as the example and the answer is read", async () => {
    for (const name of ["list", "refused"]) {
      const example = botApiExample("clubs.json", name);
      const request = example.request as ClubRequest & { userId: string; username: string };
      const { fetcher, calls } = answering(example);
      const answer = await new DashboardClubsClient(ORIGIN, "token", fetcher).run(request, { tool: request.tool, staff: request.staff, input: request.input });
      expect(answer.status).toBe((example.response as { status: string }).status);
      expect(sentBody(calls[0]!.init)).toEqual(request);
    }
  });

  it("game achievements: the request is sent as the example and another server reads as none", async () => {
    const example = botApiExample("game-achievements.json", "other-server");
    const request = example.request as GameAchievementsActor;
    const { fetcher, calls } = answering(example);
    await expect(new DashboardGameAchievementsClient(ORIGIN, "token", fetcher).read(request)).resolves.toEqual([]);
    expect(sentBody(calls[0]!.init)).toEqual(request);
  });

  it("unwrapped: the request is sent as the example and another server reads as disabled", async () => {
    const example = botApiExample("unwrapped.json", "other-server");
    const request = example.request as UnwrappedActor;
    const { fetcher, calls } = answering(example);
    await expect(new DashboardUnwrappedClient(ORIGIN, "token", fetcher).read(request)).resolves.toEqual({ status: "disabled" });
    expect(sentBody(calls[0]!.init)).toEqual(request);
  });
});
