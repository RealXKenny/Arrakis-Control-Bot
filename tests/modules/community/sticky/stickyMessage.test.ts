import { describe, expect, it } from "vitest";

import {
  DEFAULT_MIN_MESSAGES,
  MAX_MIN_MESSAGES,
  MAX_STICKY_LENGTH,
  STICKY_MAX_WAIT_MS,
  STICKY_MIN_GAP_MS,
  STICKY_QUIET_MS,
  buildStickyPayload,
  channelNameMatches,
  clampMinMessages,
  normalizeStickyText,
  resolveChannelPlaceholders,
  stickyDueAt,
} from "../../../../src/modules/community/sticky/stickyMessage.js";
import { STICKY_PRESETS, findStickyPreset, matchPresetChannels } from "../../../../src/modules/community/sticky/stickyPresets.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";

describe("sticky timing", () => {
  const base = { messagesSince: 4, firstPendingAt: 100_000, lastMessageAt: 110_000, lastPostAt: 0 };

  it("waits for enough member messages", () => {
    expect(stickyDueAt({ ...base, messagesSince: 3 }, 4)).toBeNull();
    expect(stickyDueAt(base, 4)).toBe(110_000 + STICKY_QUIET_MS);
  });

  it("does not wait forever in a busy channel", () => {
    expect(stickyDueAt({ ...base, lastMessageAt: 100_000 + STICKY_MAX_WAIT_MS + 5_000 }, 4)).toBe(100_000 + STICKY_MAX_WAIT_MS);
  });

  it("never posts sooner than the minimum gap after the last post", () => {
    expect(stickyDueAt({ ...base, lastPostAt: 105_000 }, 4)).toBe(105_000 + STICKY_MIN_GAP_MS);
  });
});

describe("sticky text", () => {
  it("turns \\n into line breaks and refuses empty or long text", () => {
    expect(normalizeStickyText("  Line one\\nLine two ")).toBe("Line one\nLine two");
    expect(normalizeStickyText("   ")).toBeUndefined();
    expect(normalizeStickyText("x".repeat(MAX_STICKY_LENGTH + 1))).toBeUndefined();
  });

  it("clamps the message count", () => {
    expect(clampMinMessages(undefined)).toBe(DEFAULT_MIN_MESSAGES);
    expect(clampMinMessages(0)).toBe(1);
    expect(clampMinMessages(500)).toBe(MAX_MIN_MESSAGES);
  });

  it("links channels by name, with or without an emoji prefix", () => {
    const channels = [{ id: "1", name: "📜・rules" }, { id: "2", name: "general-two" }, { id: "3", name: "💬・general" }];
    expect(channelNameMatches("📜・rules", "rules")).toBe(true);
    expect(channelNameMatches("general-two", "general")).toBe(false);
    expect(channelNameMatches("server-rules", "rules")).toBe(true);
    expect(resolveChannelPlaceholders("Read {#rules}, chat in {#General}, see {#missing}.", channels)).toBe("Read <#1>, chat in <#3>, see #missing.");
  });

  it("renders a Components V2 card that never pings", () => {
    const payload = buildStickyPayload("### Hello\n@everyone");
    expect(payload.allowedMentions).toEqual({ parse: [] });
    const json = (payload.components ?? []).map((component) => ("toJSON" in component ? component.toJSON() : component));
    expect(countComponents(json)).toBeLessThan(DISCORD_LIMITS.componentCount);
    expect(JSON.stringify(json)).toContain("Sticky note");
  });

  it("keeps every preset inside the length limit with unique keys", () => {
    expect(new Set(STICKY_PRESETS.map((preset) => preset.key)).size).toBe(STICKY_PRESETS.length);
    for (const preset of STICKY_PRESETS) {
      expect(normalizeStickyText(preset.content), preset.key).toBe(preset.content);
      const json = (buildStickyPayload(preset.content).components ?? []).map((component) => ("toJSON" in component ? component.toJSON() : component));
      expect(countDisplayableText(json)).toBeLessThan(DISCORD_LIMITS.componentDisplayableText);
      expect(preset.content).not.toMatch(/<#\d+>/);
    }
    expect(findStickyPreset(" General ")?.key).toBe("general");
  });
});

describe("sticky setup", () => {
  it("pairs presets with the one channel of the same name", () => {
    const matches = matchPresetChannels([
      { id: "1", name: "💬・general" },
      { id: "2", name: "🙋・introductions" },
      { id: "3", name: "🗡️・pvp" },
      { id: "4", name: "pvp" },
      { id: "5", name: "🏹・pve" },
      { id: "6", name: "old-pve" },
    ]);
    expect(matches.map((match) => [match.preset.key, match.channelId])).toEqual([["general", "1"], ["introductions", "2"], ["pvp", "4"]]);
  });
});
