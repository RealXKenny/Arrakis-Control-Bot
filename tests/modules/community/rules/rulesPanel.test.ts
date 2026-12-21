import { Collection, type Client, type Message, type MessageCreateOptions } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRulesMessages, ensureRulesPanel } from "../../../../src/modules/community/rules/rulesPanel.js";
import { APPEAL_WINDOW_DAYS, ENFORCEMENT_LADDER, SECTIONS, ZERO_TOLERANCE } from "../../../../src/modules/community/rules/rulesCatalog.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";
import { createPanelStorage } from "../../../helpers/panelStorage.js";
import { botApiExample } from "../../../helpers/botApiContract.js";
import { RulesUnsupportedError, parseRules, type DashboardRuleBook, type DashboardRules } from "../../../../src/infrastructure/http/dashboard/DashboardRulesClient.js";
import { MAX_NOTICE_AGE_MS, NOTICE_HEADING } from "../../../../src/modules/community/rules/rulesChangeNotice.js";

vi.mock("../../../../src/shared/discord/imageFactory.js", () => ({
  createPanelBanner: () => ({ attachment: Buffer.from("banner"), name: "community-rules.png" }),
}));
afterEach(() => vi.unstubAllEnvs());

const json = (cards: ReturnType<typeof buildRulesMessages>[number]) => cards.map((card) => card.toJSON());
const text = (messages: ReturnType<typeof buildRulesMessages>) => JSON.stringify(messages.map(json));

describe("rules panel", () => {
  it.each([undefined, "https://dashboard.example.com"])("keeps every message within Discord's limits (dashboard %s)", (dashboardUrl) => {
    const messages = buildRulesMessages(dashboardUrl);
    expect(messages).toHaveLength(3);
    for (const cards of messages) {
      // Leaves room for the Translate button the publisher adds.
      expect(countDisplayableText(json(cards))).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText - 100);
      expect(countComponents(json(cards))).toBeLessThan(DISCORD_LIMITS.componentCount);
    }
  });

  it("opens with the rules heading and marks every later message as a part", () => {
    const messages = buildRulesMessages();
    expect(JSON.stringify(json(messages[0]!))).toContain("CRIMSON SKIES RULES");
    expect(JSON.stringify(json(messages[1]!))).toContain("-# CRIMSON SKIES RULES PART 2");
    expect(JSON.stringify(json(messages[2]!))).toContain("-# CRIMSON SKIES RULES PART 3");
  });

  it("numbers every rule once, in order, so staff can cite them", () => {
    const all = text(buildRulesMessages());
    SECTIONS.forEach((section, index) => {
      expect(all).toContain(`${index + 1} · ${section.title}`);
      section.rules.forEach((_rule, ruleIndex) => expect(all.split(`**${index + 1}.${ruleIndex + 1}**`)).toHaveLength(2));
      expect(all).not.toContain(`**${index + 1}.${section.rules.length + 1}**`);
    });
  });

  it("shows the enforcement ladder, zero-tolerance list and appeal window from the catalog", () => {
    const all = text(buildRulesMessages());
    for (const step of ENFORCEMENT_LADDER) expect(all).toContain(step.label);
    for (const item of ZERO_TOLERANCE) expect(all).toContain(item);
    expect(all).toContain(`${APPEAL_WINDOW_DAYS} days`);
  });

  it("links the Terms of Service and Privacy Policy only with a safe dashboard address", () => {
    expect(text(buildRulesMessages("https://dashboard.example.com"))).toContain("https://dashboard.example.com/terms");
    expect(text(buildRulesMessages("http://dashboard.example.com"))).not.toContain("Privacy Policy");
    expect(text(buildRulesMessages())).not.toContain("Privacy Policy");
  });

  it("turns the old single rules message into part 1 and posts the other parts after it", async () => {
    const messages = new Collection<string, Message>();
    const edit = vi.fn().mockResolvedValue(undefined);
    const legacy = { id: "1", author: { id: "bot" }, components: [{ type: 17, components: [{ type: 10, content: "## Community rules" }] }], edit } as unknown as Message;
    messages.set("1", legacy);
    const send = vi.fn().mockImplementation((payload: MessageCreateOptions) => {
      const id = String(messages.size + 1);
      const message = { id, author: { id: "bot" }, components: payload.components ?? [], edit } as unknown as Message;
      messages.set(id, message);
      return Promise.resolve(message);
    });
    const fetch = vi.fn().mockImplementation((options: { message?: string }) => options.message
      ? messages.has(options.message) ? Promise.resolve(messages.get(options.message)) : Promise.reject({ code: 10008 })
      : Promise.resolve(messages));
    const channel = { id: "channel", isSendable: () => true, messages: { fetch }, send };
    const client = { user: { id: "bot" }, panelStorage: createPanelStorage(), channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;

    await ensureRulesPanel(client, "channel");

    expect(edit).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(messages.size).toBe(3);
  });
});

describe("rules panel from the dashboard rule book", () => {
  const example = botApiExample("rules.json", "ok").response;
  const reading = (): DashboardRules => parseRules(example);
  const ruleBook = (): DashboardRuleBook => reading().ruleBook!;

  function fakeChannel() {
    const messages = new Collection<string, Message>();
    let next = 100;
    const remember = (payload: MessageCreateOptions): Message => {
      const id = String(next++);
      const message = {
        id,
        author: { id: "bot" },
        components: (payload.components ?? []).map((component) => ("toJSON" in component ? component.toJSON() : component)),
        edit: vi.fn((update: MessageCreateOptions) => {
          (message as { components: unknown[] }).components = (update.components ?? []).map((component) => ("toJSON" in component ? component.toJSON() : component));
          return Promise.resolve(message);
        }),
        delete: vi.fn(() => {
          messages.delete(id);
          return Promise.resolve();
        }),
      } as unknown as Message;
      messages.set(id, message);
      return message;
    };
    const send = vi.fn((payload: MessageCreateOptions) => Promise.resolve(remember(payload)));
    const fetch = vi.fn((options: string | { message?: string }) => {
      const id = typeof options === "string" ? options : options.message;
      if (id) return messages.has(id) ? Promise.resolve(messages.get(id)) : Promise.reject({ code: 10008 });
      return Promise.resolve(messages);
    });
    return { id: "channel", isSendable: () => true, messages: { fetch }, send, all: messages };
  }

  function clientFor(channel: ReturnType<typeof fakeChannel>, getRules?: () => Promise<DashboardRules>) {
    return {
      user: { id: "bot" },
      panelStorage: createPanelStorage(),
      channels: { fetch: vi.fn().mockResolvedValue(channel) },
      dashboardRules: getRules ? { getRules: vi.fn(getRules) } : undefined,
    } as unknown as Client;
  }

  const posted = (channel: ReturnType<typeof fakeChannel>) => JSON.stringify([...channel.all.values()].map((message) => message.components));

  it("posts the saved rule book with its own enforcement settings", async () => {
    const book = ruleBook();
    const channel = fakeChannel();
    await ensureRulesPanel(clientFor(channel, () => Promise.resolve({ ruleBook: book, notice: null })), "channel");
    const all = posted(channel);
    expect(all).toContain("**2.2** **Real-money trading is banned.**");
    expect(all).toContain("Trade in <#500000000000000001>.");
    expect(all).toContain(`**${book.enforcement.warningExpiryDays} days**`);
    expect(all).toContain("RIDE THE SAND");
    expect(all).not.toContain("RESPECT AND CONDUCT\\n");
  });

  it("keeps the built-in rules until the first save, without a dashboard feed and with an older dashboard", async () => {
    for (const getRules of [() => Promise.resolve({ ruleBook: null, notice: null }), undefined, () => Promise.reject(new RulesUnsupportedError())]) {
      const channel = fakeChannel();
      await ensureRulesPanel(clientFor(channel, getRules), "channel");
      expect(channel.send).toHaveBeenCalledTimes(3);
      expect(posted(channel)).toContain(SECTIONS[0]!.rules[0]!.slice(0, 40));
    }
  });

  it("leaves the post alone when the dashboard is set up but can't be read", async () => {
    const channel = fakeChannel();
    await expect(ensureRulesPanel(clientFor(channel, () => Promise.reject(new Error("HTTP 503"))), "channel")).rejects.toThrow("HTTP 503");
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("edits only parts that changed and deletes parts a shorter rule book no longer needs", async () => {
    const channel = fakeChannel();
    let current: DashboardRules = { ruleBook: null, notice: null };
    const client = clientFor(channel, () => Promise.resolve(current));
    await ensureRulesPanel(client, "channel");
    expect(channel.all.size).toBe(3);
    const [first, second, third] = [...channel.all.values()];

    await ensureRulesPanel(client, "channel");
    for (const message of [first, second, third]) expect(message!.edit).not.toHaveBeenCalled();

    current = { ruleBook: ruleBook(), notice: null };
    await ensureRulesPanel(client, "channel");
    expect(first!.edit).toHaveBeenCalledTimes(1);
    expect(second!.delete).toHaveBeenCalledTimes(1);
    expect(third!.delete).toHaveBeenCalledTimes(1);
    expect(channel.all.size).toBe(1);
    expect(channel.send).toHaveBeenCalledTimes(3);

    // A longer rule book later gets fresh parts again instead of reusing deleted messages.
    current = { ruleBook: null, notice: null };
    await ensureRulesPanel(client, "channel");
    expect(channel.all.size).toBe(3);
  });

  it("posts a change notice once, under the rules, and replaces the previous notice", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-08T20:00:00.000Z"), toFake: ["Date"] });
    try {
      const channel = fakeChannel();
      let current = reading();
      const client = clientFor(channel, () => Promise.resolve(current));
      await ensureRulesPanel(client, "channel");
      const sent = channel.send.mock.calls.map(([payload]) => JSON.stringify(payload.components));
      expect(sent.at(-1)).toContain(NOTICE_HEADING);
      expect(sent.at(-1)).toContain("Real-money trading now covers carries too.");
      expect(sent.at(-1)).toContain("• Changed rule 2.2");
      expect((channel.send.mock.calls.at(-1)![0] as MessageCreateOptions).allowedMentions).toEqual({ parse: [] });
      const firstNotice = [...channel.all.values()].at(-1)!;

      await ensureRulesPanel(client, "channel");
      expect(channel.send).toHaveBeenCalledTimes(2);

      current = { ...current, notice: { ...current.notice!, revision: 4, summary: "Second change." } };
      await ensureRulesPanel(client, "channel");
      expect(channel.send).toHaveBeenCalledTimes(3);
      expect(firstNotice.delete).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("records a notice first seen more than a week late without posting it", async () => {
    const stale = reading();
    vi.useFakeTimers({ now: stale.notice!.createdAt + MAX_NOTICE_AGE_MS + 60_000, toFake: ["Date"] });
    try {
      const channel = fakeChannel();
      await ensureRulesPanel(clientFor(channel, () => Promise.resolve(stale)), "channel");
      expect(JSON.stringify(channel.send.mock.calls.map(([payload]) => payload.components))).not.toContain(NOTICE_HEADING);
    } finally {
      vi.useRealTimers();
    }
  });
});
