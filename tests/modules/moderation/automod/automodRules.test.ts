import { AutoModerationActionType, AutoModerationRuleTriggerType, Collection } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { loadAutoModConfig } from "../../../../src/infrastructure/config/automod.js";
import { INVITE_PATTERN, RULE_PREFIX, desiredRules, syncAutoModRules } from "../../../../src/modules/moderation/automod/automodRules.js";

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
  it("wants four rules by default and a fifth for blocked words", () => {
    expect(desiredRules(config(), [], []).map((rule) => rule.name)).toEqual([
      `${RULE_PREFIX}Slurs and sexual content`, `${RULE_PREFIX}Suspected spam`, `${RULE_PREFIX}Mention spam`, `${RULE_PREFIX}Invites to other servers`,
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
    expect(result.created).toHaveLength(4);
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
    expect(result.unchanged).toHaveLength(4);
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
    expect(result.removed).toHaveLength(4);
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
