import { MessageFlags, type ButtonInteraction } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { UNAVAILABLE_MESSAGE, respondWithUnavailableControl } from "../../src/interaction-handlers/system/fallbacks/unavailable-component.js";
import { respondWithRateLimit } from "../../src/support/interactions/RateLimitedInteractionHandler.js";
import { isKnownComponentInteraction, matchesCustomId } from "../../src/support/interactions/componentCustomIds.js";

describe("Sapphire interaction routing", () => {
  it("matches exact and ticket-prefixed custom IDs without accepting near misses", () => {
    expect(matchesCustomId("ticket-claim", "ticket-claim", "ticket-claim:")).toBe(true);
    expect(matchesCustomId("ticket-claim:42", "ticket-claim", "ticket-claim:")).toBe(true);
    expect(matchesCustomId("ticket-claiming:42", "ticket-claim", "ticket-claim:")).toBe(false);
    expect(isKnownComponentInteraction(fakeButton("ticket-review:42"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("market-page:session:next"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("leaderboard-page:session:next"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("help-page:session:next"))).toBe(true);
    expect(isKnownComponentInteraction(fakeSelect("market-category:session"))).toBe(true);
    expect(isKnownComponentInteraction(fakeSelect("help-category:session"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("suggestion-status:planned"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("suggestion-summary"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("suggestion-similar"))).toBe(true);
    expect(isKnownComponentInteraction(fakeSelect("suggestion-feature:12:123456789012345678"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("expired-control"))).toBe(false);
    expect(isKnownComponentInteraction(fakeButton("honeypot:status"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("honeypot:status-extra"))).toBe(false);
    expect(isKnownComponentInteraction(fakeButton("honeypot-unban:423456789012345678"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("new-account:approve:423456789012345678"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("new-account:kick:423456789012345678"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("new-account:ban:423456789012345678"))).toBe(false);
    expect(isKnownComponentInteraction(fakeButton("event-rsvp:join:spice-race"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("giveaway-enter:12"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("player-report:combat:7"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("player-report:verdict:7"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("player-report:delete:7"))).toBe(false);
    expect(isKnownComponentInteraction(fakeButton("self-roles:mine"))).toBe(true);
    expect(isKnownComponentInteraction(fakeButton("self-roles:clear"))).toBe(true);
    expect(isKnownComponentInteraction(fakeSelect("self-assignable-roles"))).toBe(true);
    expect(isKnownComponentInteraction(fakeSelect("self-assignable-roles:playstyle"))).toBe(true);
  });

  it("returns the exact stale-control fallback ephemerally", async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    await respondWithUnavailableControl({ reply } as unknown as ButtonInteraction);
    expect(reply).toHaveBeenCalledWith({ content: UNAVAILABLE_MESSAGE, flags: MessageFlags.Ephemeral });
  });

  it("uses reply, edit, and follow-up paths for rate-limit responses", async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    await respondWithRateLimit({ deferred: false, replied: false, reply } as unknown as ButtonInteraction);
    expect(reply).toHaveBeenCalledWith({ content: "Please wait a moment before trying that again.", flags: MessageFlags.Ephemeral });

    const editReply = vi.fn().mockResolvedValue(undefined);
    await respondWithRateLimit({ deferred: true, replied: false, editReply } as unknown as ButtonInteraction);
    expect(editReply).toHaveBeenCalledWith({ content: "Please wait a moment before trying that again." });

    const followUp = vi.fn().mockResolvedValue(undefined);
    await respondWithRateLimit({ deferred: false, replied: true, followUp } as unknown as ButtonInteraction);
    expect(followUp).toHaveBeenCalledWith({ content: "Please wait a moment before trying that again.", flags: MessageFlags.Ephemeral });
  });

});

function fakeButton(customId: string): ButtonInteraction {
  return {
    customId,
    isButton: () => true,
    isAnySelectMenu: () => false,
    isModalSubmit: () => false,
  } as unknown as ButtonInteraction;
}

function fakeSelect(customId: string): ButtonInteraction {
  return {
    customId,
    isButton: () => false,
    isAnySelectMenu: () => true,
    isModalSubmit: () => false,
  } as unknown as ButtonInteraction;
}
