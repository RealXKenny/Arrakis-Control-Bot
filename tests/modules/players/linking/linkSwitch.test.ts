import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { container } from "@sapphire/framework";

import type { PlayerLinkHistoryEntry, PlayerLinkHistoryStorage } from "../../../../src/infrastructure/database/members/PlayerLinkHistoryRepository.js";
import { DiscordAdapterClient } from "../../../../src/infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import { playerVerifyHandler } from "../../../../src/interaction-handlers/players/linking/player-verify-modal.js";
import { playerUnlinkHandler } from "../../../../src/interaction-handlers/players/linking/player-unlink-button.js";
import { buildPlayerLinkPanel } from "../../../../src/modules/players/linking/playerLinkPanel.js";
import { PENDING_SWITCH_MS, PendingSwitches, linkHistoryLines, pendingSwitches, recordUnlink, recordVerifiedLink } from "../../../../src/modules/players/linking/linkSwitch.js";
import { pressSwitchUnlink, submitSwitchCharacter } from "../../../../src/modules/players/linking/linkSwitchActions.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

/** In-memory history, newest first, like the repository. */
class MemoryHistory implements PlayerLinkHistoryStorage {
  public entries: Array<PlayerLinkHistoryEntry & { userId: string }> = [];
  public initialize() {
    return Promise.resolve();
  }
  public add(userId: string, entry: Omit<PlayerLinkHistoryEntry, "at">) {
    this.entries.unshift({ ...entry, userId, at: new Date() });
    return Promise.resolve();
  }
  public recent(userId: string, limit: number) {
    return Promise.resolve(this.entries.filter((entry) => entry.userId === userId).slice(0, limit));
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Routes Console adapter calls by path; each route answers with the next queued body. */
function stubConsole(routes: Record<string, unknown[]>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string | URL) => {
      const path = new URL(String(url)).pathname.replace("/api/integrations/discord/", "");
      calls.push(path);
      const queue = routes[path];
      if (!queue || queue.length === 0) return Promise.resolve(json({ ok: false, error: `unexpected ${path}` }, 500));
      return Promise.resolve(json(queue.shift()));
    }),
  );
  return calls;
}

function setUpClient(history: PlayerLinkHistoryStorage | null = new MemoryHistory()) {
  const auditLogger = { playerLinkRequested: vi.fn(), playerLinked: vi.fn(), playerSwitched: vi.fn(), playerUnlinked: vi.fn() };
  const playerLinkRecords = { remove: vi.fn().mockResolvedValue(undefined), linked: vi.fn().mockResolvedValue(undefined) };
  Object.assign(container, {
    client: { discordAdapter: new DiscordAdapterClient("https://console.example", "token"), auditLogger, playerLinkRecords, playerLinkHistory: history ?? undefined },
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  });
  return { auditLogger, playerLinkRecords, history };
}

function interaction(customId: string, field = "") {
  return {
    id: "i", user: { id: "u1", username: "u", tag: "u" }, inGuild: () => false, guildId: "g", channelId: "c", customId, guild: null,
    fields: { getTextInputValue: () => field },
    deferReply: vi.fn(), editReply: vi.fn(),
  };
}

const replyText = (mock: ReturnType<typeof vi.fn>) => JSON.stringify(mock.mock.calls.at(-1)?.[0]);

beforeEach(() => {
  pendingSwitches.take("u1");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("pending switches (#65)", () => {
  it("remembers a switch for 15 minutes and hands it out once", () => {
    let now = 0;
    const pending = new PendingSwitches(() => now);
    pending.start("u", "Paul", "Chani");
    expect(pending.peek("u")).toMatchObject({ oldName: "Paul", newName: "Chani" });
    expect(pending.take("u")).toMatchObject({ oldName: "Paul" });
    expect(pending.take("u")).toBeNull();

    pending.start("u", "Paul", "Chani");
    now = PENDING_SWITCH_MS + 1;
    expect(pending.peek("u")).toBeNull();
  });

  it("is bounded: the oldest switch is dropped first", () => {
    const pending = new PendingSwitches(() => 0);
    for (let index = 0; index < 501; index += 1) pending.start(`u${index}`, null, "x");
    expect(pending.peek("u0")).toBeNull();
    expect(pending.peek("u500")).not.toBeNull();
  });
});

describe("link history records (#65)", () => {
  it("records a switch from the started switch's old character", async () => {
    const history = new MemoryHistory();
    await expect(recordVerifiedLink(history, "u", "Chani", { oldName: "Paul", newName: "Chani", startedAt: 0 })).resolves.toEqual({ event: "switched", previousName: "Paul" });
    expect(history.entries[0]).toMatchObject({ event: "switched", characterName: "Chani", previousName: "Paul" });
  });

  it("falls back to the last linked character when the switch was forgotten (a restart)", async () => {
    const history = new MemoryHistory();
    await history.add("u", { event: "linked", characterName: "Paul", previousName: null });
    await expect(recordVerifiedLink(history, "u", "Chani", null)).resolves.toMatchObject({ event: "switched", previousName: "Paul" });
  });

  it("is a plain link after an unlink, for the same character, or with no history", async () => {
    const history = new MemoryHistory();
    await expect(recordVerifiedLink(history, "u", "Paul", null)).resolves.toMatchObject({ event: "linked" });
    await expect(recordVerifiedLink(history, "u", "paul", null)).resolves.toMatchObject({ event: "linked", previousName: null });
    await recordUnlink(history, "u");
    expect(history.entries[0]).toMatchObject({ event: "unlinked", characterName: "paul" });
    await expect(recordVerifiedLink(history, "u", "Chani", null)).resolves.toMatchObject({ event: "linked" });
  });

  it("writes escaped, newest-first lines for staff", () => {
    const at = new Date("2027-01-05T10:00:00Z");
    const lines = linkHistoryLines([
      { event: "switched", characterName: "Chani_*", previousName: "Paul", at },
      { event: "unlinked", characterName: null, previousName: null, at },
      { event: "linked", characterName: "<@1>", previousName: null, at },
    ]);
    expect(lines).toEqual([
      "<t:1799143200:f> Switched from Paul to Chani\\_\\*",
      "<t:1799143200:f> Unlinked unknown character",
      "<t:1799143200:f> Linked \\<\\@1\\>",
    ]);
    expect(linkHistoryLines([])).toEqual(["No link changes recorded through the bot."]);
  });

  it("translates the staff lines and the switch texts", () => {
    expect(translate("de", "<t:1:f> Switched from Paul to Chani")).toBe("<t:1:f> Gewechselt von Paul zu Chani");
    expect(translate("fr", "Your current link to **Paul** stays in place until you enter this code.")).toBe("Votre lien actuel avec **Paul** reste en place jusqu’à ce que vous saisissiez ce code.");
    expect(translate("ja", "This switch has expired. Press Switch Character again.")).toBe("この切り替えは期限切れです。 もう一度 Switch Character を押してください。");
  });
});

describe("switch character flow (#65)", () => {
  it("sends a code to the new character while the old link stays, then records the switch on verify", async () => {
    const { auditLogger, history } = setUpClient();
    const calls = stubConsole({
      "players/me": [{ linked: true, characterName: "Paul" }],
      "players/link": [{ ok: true, message: "Code sent to Chani.", characterName: "Chani" }],
      "players/link/verify": [{ ok: true, characterName: "Chani", controllerId: 9 }],
    });

    const submit = interaction("player-switch-modal", " Chani ");
    await submitSwitchCharacter(submit as never);
    expect(calls).toEqual(["players/me", "players/link"]);
    expect(replyText(submit.editReply)).toContain("Your current link to **Paul** stays in place until you enter this code.");
    expect(replyText(submit.editReply)).toContain("player-verify");
    expect(auditLogger.playerLinkRequested).toHaveBeenCalled();

    const verify = interaction("player-verify-modal", "acp-123456");
    await playerVerifyHandler.execute(verify as never);
    expect(verify.editReply).toHaveBeenCalledWith("Your link has moved to your new Dune character.");
    expect(auditLogger.playerSwitched).toHaveBeenCalledWith(verify, "Paul", { characterName: "Chani", controllerId: "9" });
    expect(auditLogger.playerLinked).not.toHaveBeenCalled();
    expect((history as MemoryHistory).entries[0]).toMatchObject({ event: "switched", characterName: "Chani", previousName: "Paul" });
    expect(pendingSwitches.peek("u1")).toBeNull();
  });

  it("does not start a switch to the character already linked", async () => {
    setUpClient();
    const calls = stubConsole({ "players/me": [{ linked: true, characterName: "Paul" }] });
    const submit = interaction("player-switch-modal", "paul");
    await submitSwitchCharacter(submit as never);
    expect(calls).toEqual(["players/me"]);
    expect(replyText(submit.editReply)).toContain("You are already linked to **Paul**.");
  });

  it("shows the Console's refusal and offers Unlink and Send Code only to a linked member", async () => {
    setUpClient();
    stubConsole({ "players/me": [{ linked: true, characterName: "Paul" }, { linked: false }], "players/link": [{ ok: false, error: "Account already linked." }, { ok: false, error: "No such character." }] });
    const linked = interaction("player-switch-modal", "Chani");
    await submitSwitchCharacter(linked as never);
    expect(replyText(linked.editReply)).toContain("Account already linked.");
    expect(replyText(linked.editReply)).toContain("player-switch-unlink");

    const unlinked = interaction("player-switch-modal", "Chani");
    await submitSwitchCharacter(unlinked as never);
    expect(replyText(unlinked.editReply)).toContain("No such character.");
    expect(replyText(unlinked.editReply)).not.toContain("player-switch-unlink");
  });

  it("Unlink and Send Code unlinks, records it and asks for the new code in one press", async () => {
    const { auditLogger, playerLinkRecords, history } = setUpClient();
    pendingSwitches.start("u1", "Paul", "Chani");
    const calls = stubConsole({ "players/unlink": [{ ok: true }], "players/link": [{ ok: true, message: "Code sent." }] });
    const press = interaction("player-switch-unlink");
    await pressSwitchUnlink(press as never);
    expect(calls).toEqual(["players/unlink", "players/link"]);
    expect(playerLinkRecords.remove).toHaveBeenCalledWith("u1");
    expect(auditLogger.playerUnlinked).toHaveBeenCalled();
    expect((history as MemoryHistory).entries[0]).toMatchObject({ event: "unlinked", characterName: "Paul" });
    expect(replyText(press.editReply)).toContain("player-verify");
    // The switch is kept so the verification records "switched from Paul".
    expect(pendingSwitches.peek("u1")).toMatchObject({ oldName: "Paul" });
  });

  it("Unlink and Send Code changes nothing when the switch expired or the unlink is refused", async () => {
    const { auditLogger } = setUpClient();
    const calls = stubConsole({ "players/unlink": [{ ok: false, error: "Console busy." }] });
    const expired = interaction("player-switch-unlink");
    await pressSwitchUnlink(expired as never);
    expect(expired.editReply).toHaveBeenCalledWith("This switch has expired. Press Switch Character again.");
    expect(calls).toEqual([]);

    pendingSwitches.start("u1", "Paul", "Chani");
    const refused = interaction("player-switch-unlink");
    await pressSwitchUnlink(refused as never);
    expect(calls).toEqual(["players/unlink"]);
    expect(refused.editReply).toHaveBeenCalledWith("Console busy.");
    expect(auditLogger.playerUnlinked).not.toHaveBeenCalled();
  });

  it("says so when the old link was removed but no new code was sent", async () => {
    setUpClient();
    pendingSwitches.start("u1", "Paul", "Chani");
    stubConsole({ "players/unlink": [{ ok: true }], "players/link": [{ ok: false, error: "Character offline." }] });
    const press = interaction("player-switch-unlink");
    await pressSwitchUnlink(press as never);
    expect(press.editReply).toHaveBeenCalledWith(expect.stringContaining("Your old character was unlinked, but the game console did not send a code to the new one: Character offline."));
  });

  it("the Unlink button records the last linked character", async () => {
    const history = new MemoryHistory();
    await history.add("u1", { event: "linked", characterName: "Paul", previousName: null });
    setUpClient(history);
    stubConsole({ "players/unlink": [{ ok: true, message: "Unlinked." }] });
    await playerUnlinkHandler.execute(interaction("player-unlink") as never);
    expect(history.entries[0]).toMatchObject({ event: "unlinked", characterName: "Paul" });
  });

  it("linking still works without the history table", async () => {
    const { auditLogger } = setUpClient(null);
    stubConsole({ "players/link/verify": [{ ok: true, characterName: "Paul", controllerId: 1 }] });
    const verify = interaction("player-verify-modal", "acp-123456");
    await playerVerifyHandler.execute(verify as never);
    expect(verify.editReply).toHaveBeenCalledWith("Your Dune character has been linked.");
    expect(auditLogger.playerLinked).toHaveBeenCalled();
  });

  it("the link panel offers Switch Character between Link and Unlink", () => {
    const ids = JSON.stringify(buildPlayerLinkPanel().toJSON());
    expect(ids.indexOf("player-link\"")).toBeLessThan(ids.indexOf("player-switch"));
    expect(ids.indexOf("player-switch")).toBeLessThan(ids.indexOf("player-unlink"));
  });
});
