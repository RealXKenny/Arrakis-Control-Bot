import { AutoModerationActionType, AutoModerationRuleTriggerType, Collection } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { loadAutoModConfig } from "../../../../src/infrastructure/config/automod.js";
import { INVITE_PATTERN, RULE_PREFIX, desiredRules, listAutoModRules, syncAutoModRules } from "../../../../src/modules/moderation/automod/automodRules.js";
import { SCAM_LINK_KEYWORDS, SCAM_LINK_PATTERNS } from "../../../../src/modules/moderation/automod/scamLinks.js";

const BOT = "100000000000000001";
const STAFF = "200000000000000001";
const ALERTS = "300000000000000001";

interface FakeRule {
  id: string;
  name: string;
  creatorId: string;
  triggerType: AutoModerationRuleTriggerType;
  enabled: boolean;
  triggerMetadata: Record<string, unknown>;
  actions: { type: AutoModerationActionType; metadata: { channelId: string | null; customMessage: string | null; durationSeconds: null } }[];
  exemptRoles: Collection<string, unknown>;
}

function guild(rules: FakeRule[], options: { manageGuild?: boolean; invites?: string[]; vanity?: string | null } = {}) {
  let next = 1;
  const manager = {
    fetch: vi.fn(() => Promise.resolve(new Collection(rules.map((rule) => [rule.id, rule])))),
    create: vi.fn((data: { name: string; triggerType: AutoModerationRuleTriggerType }) => {
      const rule = asRule({ ...data, id: `new-${next++}` });
      rules.push(rule);
      return Promise.resolve(rule);
    }),
    edit: vi.fn(() => Promise.resolve(undefined)),
    delete: vi.fn((id: string) => { rules.splice(rules.findIndex((rule) => rule.id === id), 1); return Promise.resolve(); }),
  };
  return {
    manager,
    value: {
      name: "Crimson Skies",
      vanityURLCode: options.vanity ?? null,
      members: { me: { permissions: { has: () => options.manageGuild !== false } } },
      roles: { cache: new Collection([[STAFF, {}]]) },
      invites: { fetch: vi.fn(() => Promise.resolve(new Collection((options.invites ?? []).map((code) => [code, { code }])))) },
      autoModerationRules: manager,
    } as never,
  };
}

/** What Discord sends back for a rule the bot created with `data`. */
function asRule(data: { id: string; name: string; triggerType: AutoModerationRuleTriggerType; triggerMetadata?: Record<string, unknown>; actions?: { type: AutoModerationActionType; metadata?: { channel?: string; customMessage?: string } }[]; exemptRoles?: string[] }, creatorId = BOT): FakeRule {
  return {
    id: data.id,
    name: data.name,
    creatorId,
    triggerType: data.triggerType,
    enabled: true,
    triggerMetadata: { keywordFilter: [], regexPatterns: [], presets: [], allowList: [], mentionTotalLimit: null, mentionRaidProtectionEnabled: false, ...data.triggerMetadata },
    actions: (data.actions ?? []).map((action) => ({ type: action.type, metadata: { channelId: action.metadata?.channel ?? null, customMessage: action.metadata?.customMessage ?? null, durationSeconds: null } })),
    exemptRoles: new Collection((data.exemptRoles ?? []).map((id) => [id, {}])),
  };
}

const config = (env: Record<string, string> = {}) => loadAutoModConfig({ AUTOMOD_RULES: "on", AUTOMOD_ALERT_CHANNEL_ID: ALERTS, ...env });

describe("AutoMod settings", () => {
  it("is off unless turned on", () => {
    expect(loadAutoModConfig({}).mode).toBe("off");
    expect(loadAutoModConfig({ AUTOMOD_RULES: "remove" }).mode).toBe("remove");
    expect(() => loadAutoModConfig({ AUTOMOD_RULES: "maybe" })).toThrow("AUTOMOD_RULES");
  });

  it("checks IDs, limits and invite codes", () => {
    expect(() => config({ AUTOMOD_ALERT_CHANNEL_ID: "alerts" })).toThrow("AUTOMOD_ALERT_CHANNEL_ID");
    expect(() => config({ AUTOMOD_MENTION_LIMIT: "0" })).toThrow("AUTOMOD_MENTION_LIMIT");
    expect(() => config({ AUTOMOD_BLOCKED_WORDS: "x".repeat(61) })).toThrow("60");
    expect(() => config({ AUTOMOD_EXEMPT_ROLE_IDS: "staff" })).toThrow("AUTOMOD_EXEMPT_ROLE_IDS");
    expect(config({ AUTOMOD_INVITE_ALLOW: "https://discord.gg/partner, friends" }).inviteAllowList).toEqual(["partner", "friends"]);
  });
});

describe("AutoMod rules", () => {
  it("wants five rules by default and a sixth for blocked words", () => {
    expect(desiredRules(config(), [], []).map((rule) => rule.name)).toEqual([
      `${RULE_PREFIX}Slurs and sexual content`, `${RULE_PREFIX}Suspected spam`, `${RULE_PREFIX}Mention spam`, `${RULE_PREFIX}Invites to other servers`, `${RULE_PREFIX}Known scam links`,
    ]);
    const words = desiredRules(config({ AUTOMOD_BLOCKED_WORDS: "badword, *scam*", AUTOMOD_BLOCK_INVITES: "off" }), [], []);
    expect(words.map((rule) => rule.name)).not.toContain(`${RULE_PREFIX}Invites to other servers`);
    expect(words.at(-1)!.triggerMetadata.keywordFilter).toEqual(["badword", "*scam*"]);
  });

  it("allows the server's own invites and blocks others", () => {
    const invites = desiredRules(config({ AUTOMOD_INVITE_ALLOW: "partner" }), [], ["UaFvK5ebGU"]).find((rule) => rule.name.endsWith("Invites to other servers"))!;
    expect(invites.triggerMetadata.regexPatterns).toEqual([INVITE_PATTERN]);
    expect(invites.triggerMetadata.allowList).toEqual(["*partner*", "*UaFvK5ebGU*"]);
  });

  it("creates the rules with a block message, staff exemption and alert channel", async () => {
    const { value, manager } = guild([], { invites: ["UaFvK5ebGU"] });
    const result = await syncAutoModRules(value, config(), BOT, [STAFF, "999999999999999999"]);
    expect(result.created).toHaveLength(5);
    const spam = manager.create.mock.calls.map(([data]) => data).find((data) => data.triggerType === AutoModerationRuleTriggerType.Spam)!;
    expect(spam).toMatchObject({ exemptRoles: [STAFF], enabled: true });
    expect((spam as unknown as { actions: unknown[] }).actions).toEqual([
      { type: AutoModerationActionType.BlockMessage, metadata: { customMessage: expect.stringContaining("AutoMod") } },
      { type: AutoModerationActionType.SendAlertMessage, metadata: { channel: ALERTS } },
    ]);
  });

  it("changes nothing on the next start when nothing changed", async () => {
    const rules: FakeRule[] = [];
    const first = guild(rules);
    await syncAutoModRules(first.value, config(), BOT, [STAFF]);
    const second = guild(rules);
    const result = await syncAutoModRules(second.value, config(), BOT, [STAFF]);
    expect(result.unchanged).toHaveLength(5);
    expect(second.manager.create).not.toHaveBeenCalled();
    expect(second.manager.edit).not.toHaveBeenCalled();
  });

  it("edits its own rule when a setting changes and deletes rules that were switched off", async () => {
    const rules: FakeRule[] = [];
    await syncAutoModRules(guild(rules).value, config({ AUTOMOD_BLOCKED_WORDS: "badword" }), BOT, [STAFF]);
    const next = guild(rules);
    const result = await syncAutoModRules(next.value, config({ AUTOMOD_MENTION_LIMIT: "10" }), BOT, [STAFF]);
    expect(result.updated).toEqual([`${RULE_PREFIX}Mention spam`]);
    expect(result.removed).toEqual([`${RULE_PREFIX}Blocked words`]);
  });

  it("never touches staff-made rules and skips a kind the server already has", async () => {
    const staffSpam = asRule({ id: "staff-spam", name: "Our spam rule", triggerType: AutoModerationRuleTriggerType.Spam }, "400000000000000001");
    const staffWords = asRule({ id: "staff-words", name: `${RULE_PREFIX}Blocked words`, triggerType: AutoModerationRuleTriggerType.Keyword }, "400000000000000001");
    const { value, manager } = guild([staffSpam, staffWords]);
    const result = await syncAutoModRules(value, config(), BOT, [STAFF]);
    expect(result.skipped).toEqual([`${RULE_PREFIX}Suspected spam: the server already has its own rule of this kind`]);
    expect(manager.edit).not.toHaveBeenCalled();
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it("remove deletes only the bot's own rules", async () => {
    const rules: FakeRule[] = [asRule({ id: "staff", name: `${RULE_PREFIX}Mine`, triggerType: AutoModerationRuleTriggerType.Keyword }, "400000000000000001")];
    await syncAutoModRules(guild(rules).value, config(), BOT, []);
    const result = await syncAutoModRules(guild(rules).value, config({ AUTOMOD_RULES: "remove" }), BOT, []);
    expect(result.removed).toHaveLength(5);
    expect(rules.map((rule) => rule.id)).toEqual(["staff"]);
  });

  it("does nothing without Manage Server, and nothing when off", async () => {
    const missing = guild([], { manageGuild: false });
    expect((await syncAutoModRules(missing.value, config(), BOT, [])).skipped[0]).toContain("Manage Server");
    const off = guild([]);
    await syncAutoModRules(off.value, loadAutoModConfig({}), BOT, []);
    expect(off.manager.fetch).not.toHaveBeenCalled();
  });
});

describe("known scam links (#55)", () => {
  /** Discord's `*word*` keyword match, and the Rust patterns read as JavaScript (the `(?i)` flag becomes `i`). */
  const keywordHit = (text: string): boolean => SCAM_LINK_KEYWORDS.some((keyword) => text.toLowerCase().includes(keyword.replaceAll("*", "")));
  const patternHit = (text: string): boolean => SCAM_LINK_PATTERNS.some((pattern) => new RegExp(pattern.replace("(?i)", ""), "i").test(text));
  const blocked = (text: string): boolean => keywordHit(text) || patternHit(text);

  it("catches fake Nitro gifts and look-alike Discord and Steam pages", () => {
    for (const scam of [
      "https://dlscord-app.com/gift/abc", "free nitro here: discord-nitro.click/claim", "steamcommunlty.com/tradeoffer/new",
      "https://stearncommunity.ru/id/x", "discordapp.xyz/login", "Free Nitro for everyone https://example.click/x", "steam-trade.ru",
    ]) expect(blocked(scam), scam).toBe(true);
  });

  it("never matches the real Discord and Steam addresses or ordinary chat", () => {
    for (const fine of [
      "https://discord.com/channels/1/2", "https://discord.gg/crimson", "https://discord.gift/AbCdEf", "https://discordapp.com/invite/x",
      "https://steamcommunity.com/id/paul", "https://store.steampowered.com/app/1172710", "https://steamdb.info/app/1172710",
      "anyone up for a dungeon run?", "I bought Nitro yesterday", "the steam deck runs Dune fine",
    ]) expect(blocked(fine), fine).toBe(false);
  });

  it("stays inside Discord's limits and takes extra words from the settings", () => {
    expect(SCAM_LINK_PATTERNS.length).toBeLessThanOrEqual(10);
    for (const pattern of SCAM_LINK_PATTERNS) expect(pattern.length).toBeLessThanOrEqual(260);
    for (const keyword of SCAM_LINK_KEYWORDS) expect(keyword.length).toBeLessThanOrEqual(60);
    const rule = desiredRules(config({ AUTOMOD_SCAM_LINK_WORDS: "*fake-dune.shop*, *dlscord*" }), [], []).find((entry) => entry.name.endsWith("Known scam links"))!;
    expect(rule.triggerType).toBe(AutoModerationRuleTriggerType.Keyword);
    expect(rule.triggerMetadata.keywordFilter).toContain("*fake-dune.shop*");
    expect(rule.triggerMetadata.keywordFilter!.filter((word) => word === "*dlscord*")).toHaveLength(1);
    expect(rule.triggerMetadata.regexPatterns).toEqual([...SCAM_LINK_PATTERNS]);
    expect(desiredRules(config({ AUTOMOD_SCAM_LINKS: "off" }), [], []).map((entry) => entry.name)).not.toContain(`${RULE_PREFIX}Known scam links`);
    expect(() => config({ AUTOMOD_SCAM_LINK_WORDS: "x".repeat(61) })).toThrow("AUTOMOD_SCAM_LINK_WORDS");
    expect(() => config({ AUTOMOD_SCAM_LINKS: "maybe" })).toThrow("AUTOMOD_SCAM_LINKS");
  });

  it("keeps the alert channel staff picked when AUTOMOD_ALERT_CHANNEL_ID is empty", async () => {
    const rules: FakeRule[] = [];
    await syncAutoModRules(guild(rules).value, config(), BOT, [STAFF]);
    const next = guild(rules);
    const result = await syncAutoModRules(next.value, config({ AUTOMOD_ALERT_CHANNEL_ID: "" }), BOT, [STAFF]);
    expect(result.updated).toEqual([]);
    expect(result.unchanged).toHaveLength(5);
    expect((await listAutoModRules(next.value, BOT)).every((rule) => rule.alertChannelId === ALERTS)).toBe(true);
  });

  it("lists only the bot's own rules for the status view", async () => {
    const rules: FakeRule[] = [asRule({ id: "staff", name: "Our rule", triggerType: AutoModerationRuleTriggerType.Keyword }, "400000000000000001")];
    await syncAutoModRules(guild(rules).value, config(), BOT, []);
    const listed = await listAutoModRules(guild(rules).value, BOT);
    expect(listed.map((rule) => rule.name)).toHaveLength(5);
    expect(listed.map((rule) => rule.name)).not.toContain("Our rule");
  });
});
