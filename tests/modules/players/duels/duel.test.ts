import { afterEach, describe, expect, it, vi } from "vitest";

import { execute } from "../../../../src/commands/economy/duel/duel.js";
import { DuelButtonHandler } from "../../../../src/interaction-handlers/economy/duel/duel-button.js";
import { challengeMessage, closeWhenExpired, DUEL_ACCEPT_MS, duelOutcome, expiresAt, parseDuelButton, type Challenge } from "../../../../src/modules/players/duels/duelCard.js";

const A = "100000000000000001";
const B = "100000000000000002";
/** A snowflake made now, so the challenge has not ended. */
const nowId = (): string => String((BigInt(Date.now() - 1_420_070_400_000) << 22n));
const challenge = (id = nowId()): Challenge => ({ challengerId: A, opponentId: B, game: "dice", amount: "500", id });
const won = { state: "completed" as const, amount: "500", winnerId: B, rolls: [[3, 3], [2, 5]] as Array<[number, number]>, failureCode: null, failedUserId: null };

const press = (customId: string, userId: string, duel = vi.fn(() => Promise.resolve(won))) => ({
  customId,
  user: { id: userId },
  inGuild: () => true,
  guild: { id: "200000000000000001", members: { fetch: vi.fn(() => Promise.resolve({ id: A, user: { username: "paul" }, roles: { cache: new Map() } })) } },
  client: { dashboardBank: { duel } },
  reply: vi.fn(() => Promise.resolve()),
  update: vi.fn(() => Promise.resolve()),
  deferUpdate: vi.fn(() => Promise.resolve()),
  editReply: vi.fn(() => Promise.resolve()),
  followUp: vi.fn(() => Promise.resolve()),
  duel,
});

const handle = (interaction: unknown): Promise<void> =>
  (DuelButtonHandler.prototype as unknown as { handle(this: unknown, i: unknown): Promise<void> }).handle.call({ container: { logger: console } }, interaction);

const text = (mock: ReturnType<typeof vi.fn>): string => JSON.stringify(mock.mock.calls.at(-1));

describe("/duel", () => {
  it("carries the whole challenge in buttons Discord accepts", () => {
    const value = challenge();
    const buttons = JSON.stringify(challengeMessage(value).components.at(-1)!.toJSON());
    const id = /duel:a:[^"]+/.exec(buttons)![0];
    expect(id.length).toBeLessThanOrEqual(100);
    expect(parseDuelButton(id)).toEqual({ ...value, accept: true });
    expect(expiresAt(value) - Date.now()).toBeGreaterThan(290_000);
  });

  it("pings only the challenged member", () => {
    expect(challengeMessage(challenge()).allowedMentions).toEqual({ parse: [], users: [B] });
  });

  it("refuses a duel with yourself before posting anything", async () => {
    const reply = vi.fn(() => Promise.resolve());
    await execute({
      user: { id: A }, id: nowId(), inGuild: () => true, client: { dashboardBank: {} }, reply,
      options: { getUser: () => ({ id: A, bot: false }), getString: (name: string) => (name === "amount" ? "500" : null) },
    } as never);
    expect(text(reply)).toContain("cannot duel yourself");
  });

  it("settles once the challenged member accepts, keyed by the challenge", async () => {
    const value = challenge();
    const interaction = press(`duel:a:${A}:${B}:dice:500:${value.id}`, B);
    await handle(interaction);
    expect(interaction.duel).toHaveBeenCalledWith(expect.objectContaining({ userId: A }), { opponentId: B, game: "dice", amount: "500", idempotencyKey: `duel-${value.id}` });
    expect(text(interaction.editReply)).toContain(`<@${B}> won`);
  });

  it.each([
    ["the challenger", A],
    ["someone else", "100000000000000009"],
  ])("does not let %s accept", async (_name, userId) => {
    const interaction = press(`duel:a:${A}:${B}:coin:500:${nowId()}`, userId);
    await handle(interaction);
    expect(interaction.duel).not.toHaveBeenCalled();
    expect(text(interaction.reply)).toContain("Only the challenged member");
  });

  it("moves nothing when the challenge is declined or has ended", async () => {
    const declined = press(`duel:d:${A}:${B}:coin:500:${nowId()}`, B);
    await handle(declined);
    expect(text(declined.update)).toContain("declined");
    const late = press(`duel:a:${A}:${B}:coin:500:100000000000000000`, B);
    await handle(late);
    expect(text(late.update)).toContain("Nothing moved");
    expect(declined.duel).not.toHaveBeenCalled();
    expect(late.duel).not.toHaveBeenCalled();
  });

  it("says who could not cover the stake", () => {
    const card = duelOutcome(challenge(), { ...won, state: "failed", winnerId: null, rolls: [], failureCode: "INSUFFICIENT_BANK_FUNDS", failedUserId: B });
    expect(JSON.stringify(card.components[0]!.toJSON())).toContain(`<@${B}> does not have enough`);
  });
});

describe("an unanswered challenge", () => {
  afterEach(() => vi.useRealTimers());

  it("closes its panel when the time runs out, and leaves an answered one alone", async () => {
    vi.useFakeTimers();
    const id = String((BigInt(Date.now() - 1_420_070_400_000) << 22n));
    const challenge = { challengerId: "111111111111111111", opponentId: "222222222222222222", game: "coin" as const, amount: "5", id };
    const open = { fetchReply: vi.fn(() => Promise.resolve({ components: [{ type: 17 }, { type: 1 }] })), editReply: vi.fn(() => Promise.resolve()) };
    const answered = { fetchReply: vi.fn(() => Promise.resolve({ components: [{ type: 17 }] })), editReply: vi.fn(() => Promise.resolve()) };

    closeWhenExpired(challenge, open);
    closeWhenExpired(challenge, answered);
    await vi.advanceTimersByTimeAsync(DUEL_ACCEPT_MS + 1_000);

    expect(open.editReply).toHaveBeenCalledOnce();
    expect(answered.editReply).not.toHaveBeenCalled();
  });
});
