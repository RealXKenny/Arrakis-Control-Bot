import { PermissionFlagsBits, PermissionsBitField, type Client, type Message } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatbotConfig } from "../../../../src/infrastructure/config/chatbot.js";
import type { ChatbotStorage, LearnedAnswer, TaughtAnswer } from "../../../../src/infrastructure/database/chatbot/ChatbotRepository.js";
import { ChatbotService, chatChannelPointer } from "../../../../src/modules/community/chatbot/ChatbotService.js";

const BOT = "100000000000000001";
const GUILD = "500000000000000005";
const OWNER = "600000000000000006";
const MEMBER = "300000000000000003";
const STAFF_ROLE = "700000000000000007";
const FRIEND_ROLE = "800000000000000008";
const CHANNEL = "900000000000000009";

const config = (overrides: Partial<ChatbotConfig> = {}): ChatbotConfig => ({
  access: "staff", roleIds: [], channelIds: [], cooldownSeconds: 3, directMessages: true,
  learn: false, learnChannelIds: [], learnLimit: 5_000,
  autoReply: false, autoChannelIds: [], autoConfidence: 0.5, autoDelaySeconds: 0, autoCooldownSeconds: 60,
  web: false, webPerMinute: 20, webAuto: false, feedback: false,
  ...overrides,
});
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function memoryStorage(): ChatbotStorage & { rows: TaughtAnswer[]; learnedRows: LearnedAnswer[]; optOuts: Set<string> } {
  const rows: TaughtAnswer[] = [];
  const learnedRows: LearnedAnswer[] = [];
  const optOuts = new Set<string>();
  const rapport = new Map<string, number>();
  let savedMood: { score: number; updatedAt: Date } | null = null;
  let next = 1;
  return {
    rows,
    learnedRows,
    optOuts,
    listLearned: (guildId) => Promise.resolve(learnedRows.filter((row) => row.guildId === guildId)),
    learn: (answer) => {
      if (optOuts.has(answer.askerId) || optOuts.has(answer.answererId) || learnedRows.some((row) => row.answerMessageId === answer.answerMessageId)) return Promise.resolve(null);
      const row = { ...answer, id: String(next++), createdAt: new Date(0), uses: 0 };
      learnedRows.push(row);
      return Promise.resolve(row);
    },
    forgetMessages: (guildId, ids) => {
      const gone = learnedRows.filter((row) => row.guildId === guildId && (ids.includes(row.questionMessageId) || ids.includes(row.answerMessageId)));
      for (const row of gone) learnedRows.splice(learnedRows.indexOf(row), 1);
      return Promise.resolve(gone.map((row) => row.id));
    },
    forgetLearned: (guildId, id) => {
      const index = learnedRows.findIndex((row) => row.guildId === guildId && row.id === id);
      return Promise.resolve(index < 0 ? null : learnedRows.splice(index, 1)[0]!);
    },
    forgetMember: (guildId, userId) => {
      const gone = learnedRows.filter((row) => row.guildId === guildId && (row.askerId === userId || row.answererId === userId));
      for (const row of gone) learnedRows.splice(learnedRows.indexOf(row), 1);
      return Promise.resolve(gone.length);
    },
    purgeLearned: () => Promise.resolve(learnedRows.splice(0).length),
    recordLearnedUse: () => Promise.resolve(),
    mood: () => Promise.resolve(savedMood),
    saveMood: (_guildId, score, updatedAt) => {
      savedMood = { score, updatedAt };
      return Promise.resolve();
    },
    saveFeedback: () => Promise.resolve(),
    feedbackSummary: () => Promise.resolve({ helpful: 0, unhelpful: 0, rated: [] }),
    rapport: (_guildId, userId) => Promise.resolve(rapport.get(userId) ?? 0),
    saveRapport: (_guildId, userId, score) => {
      rapport.set(userId, score);
      return Promise.resolve();
    },
    optedOut: () => Promise.resolve([...optOuts]),
    setOptOut: (_guildId, userId, optedOut) => {
      if (optedOut) optOuts.add(userId);
      else optOuts.delete(userId);
      return Promise.resolve();
    },
    initialize: () => Promise.resolve(),
    list: (guildId) => Promise.resolve(rows.filter((row) => row.guildId === guildId)),
    count: (guildId) => Promise.resolve(rows.filter((row) => row.guildId === guildId).length),
    add: (guildId, question, answer, createdBy) => {
      const row = { id: String(next++), guildId, question, answer, createdBy, createdAt: new Date(0), uses: 0 };
      rows.push(row);
      return Promise.resolve(row);
    },
    remove: (guildId, id) => {
      const index = rows.findIndex((row) => row.guildId === guildId && row.id === id);
      return Promise.resolve(index < 0 ? null : rows.splice(index, 1)[0]!);
    },
    recordUse: () => Promise.resolve(),
  };
}

function fakeClient(extra: Record<string, unknown> = {}): Client {
  return { user: { id: BOT }, allowedGuildIds: [GUILD], uptime: 1_000, ws: { ping: 10 }, stores: undefined, ...extra } as unknown as Client;
}

const EVERYONE = { id: GUILD };

function message(content: string, options: { id?: string; roles?: string[]; author?: string; reply?: { authorId: string; id: string; plain?: boolean; content?: string }; channelId?: string; manageGuild?: boolean; privateChannel?: boolean; visibleChannels?: string[] } = {}): Message & { reply: ReturnType<typeof vi.fn> } {
  const roles = options.roles ?? [];
  const sent = { id: `sent-${Math.random()}` };
  const referenced = options.reply ? { id: options.reply.id, author: { id: options.reply.authorId, bot: options.reply.authorId === BOT }, reference: options.reply.plain === false ? null : { messageId: "x" }, components: [], embeds: [], content: options.reply.content ?? "hi" } : null;
  return {
    id: options.id ?? `m-${content}`,
    content,
    author: { id: options.author ?? MEMBER, bot: false, displayName: "Member" },
    webhookId: null,
    system: false,
    inGuild: () => true,
    guildId: GUILD,
    guild: { ownerId: OWNER, name: "Crimson Skies", roles: { everyone: EVERYONE }, channels: { cache: new Map((options.visibleChannels ?? []).map((id) => [id, { permissionsFor: () => ({ has: () => true }) }])) } },
    channelId: options.channelId ?? CHANNEL,
    channel: { isThread: () => false, sendTyping: vi.fn(() => Promise.resolve()), permissionsFor: () => ({ has: () => !options.privateChannel }) },
    member: { displayName: "Member", roles: { cache: new Map(roles.map((role) => [role, {}])) }, permissions: new PermissionsBitField(options.manageGuild ? PermissionFlagsBits.ManageGuild : 0n) },
    reference: options.reply ? { messageId: options.reply.id } : null,
    mentions: { repliedUser: options.reply ? { id: options.reply.authorId } : null, users: new Map([...content.matchAll(/<@!?(\d+)>/g)].map((match) => [match[1], {}])), roles: new Map() },
    fetchReference: vi.fn(() => Promise.resolve(referenced)),
    reply: vi.fn(() => Promise.resolve(sent)),
  } as unknown as Message & { reply: ReturnType<typeof vi.fn> };
}

describe("ChatbotService", () => {
  beforeEach(() => {
    vi.stubEnv("MODERATOR_ROLE_ID", STAFF_ROLE);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("starts the AI model download at startup on shard 0 only", async () => {
    const ai = () => ({ ready: false, warmUp: vi.fn(), whenReady: vi.fn(() => Promise.resolve(false)), generate: vi.fn(() => Promise.resolve(null)), stop: vi.fn(() => Promise.resolve()) });
    const single = ai();
    await new ChatbotService(fakeClient(), config(), undefined, log, Date.now, undefined, undefined, single).initialize();
    expect(single.warmUp).toHaveBeenCalledTimes(1);
    const other = ai();
    await new ChatbotService(fakeClient({ shard: { ids: [1] } }), config(), undefined, log, Date.now, undefined, undefined, other).initialize();
    expect(other.warmUp).not.toHaveBeenCalled();
    const first = ai();
    await new ChatbotService(fakeClient({ shard: { ids: [0] } }), config(), undefined, log, Date.now, undefined, undefined, first).initialize();
    expect(first.warmUp).toHaveBeenCalledTimes(1);
  });

  it("answers rule questions from the dashboard rule book and follows a change without a restart (#83)", async () => {
    const section = (rule: string) => ({ title: "Deep Desert PvP", emoji: "⚔️", summary: "", rules: [rule] });
    const rules = { revision: 1, updatedAt: 0, introduction: "Welcome", sections: [section("Combat logging during a fight is not allowed.")], enforcement: { steps: [], zeroTolerance: [], warningExpiryDays: 30 }, closing: "Bye" };
    const getRules = vi.fn(() => Promise.resolve({ ruleBook: rules, notice: null }));
    const getServerConfig = vi.fn(() => Promise.resolve({ server: [{ id: "harvest_multiplier", label: "Harvest multiplier", category: "Rates", value: "3", defaultValue: "1", changed: true }], gameplay: null, clientGame: null, clientEngine: null, fetchedAt: 0 }));
    const service = new ChatbotService(fakeClient({ dashboardRules: { getRules }, dashboardServerConfig: { getServerConfig } }), config(), undefined, log);
    expect(await service.refreshServerKnowledge()).toBe(true);
    let asked = 0;
    const ask = async (text: string) => {
      // A new member each time, so the per-member answer cooldown never hides a reply.
      const incoming = message(`<@${BOT}> ${text}`, { roles: [STAFF_ROLE], id: `q-${++asked}`, author: `3000000000000000${String(asked).padStart(2, "0")}` });
      await service.handleMessage(incoming);
      return String((incoming.reply.mock.calls[0]?.[0] as { content?: string } | undefined)?.content ?? "");
    };
    expect(await ask("is combat logging allowed in deep desert pvp?")).toContain("> Combat logging during a fight is not allowed.");
    expect(await ask("what is the harvest multiplier on this server?")).toContain("**Harvest multiplier**: 3 (official default 1)");

    // An unchanged reading changes nothing; a new revision is quoted on the next question.
    expect(await service.refreshServerKnowledge()).toBe(false);
    getRules.mockResolvedValue({ ruleBook: { ...rules, revision: 2, sections: [section("Combat logging is allowed only after a 30 second safe logout.")] }, notice: null });
    expect(await service.refreshServerKnowledge()).toBe(true);
    expect(await ask("is combat logging allowed in deep desert pvp?")).toContain("> Combat logging is allowed only after a 30 second safe logout.");

    // A dashboard outage keeps the last good rules instead of falling back to the built-in ones.
    getRules.mockRejectedValue(new Error("dashboard down"));
    expect(await service.refreshServerKnowledge()).toBe(false);
    expect(await ask("is combat logging allowed in deep desert pvp?")).toContain("30 second safe logout");
  });

  it("answers staff who mention it, without pinging anyone", async () => {
    const service = new ChatbotService(fakeClient(), config(), undefined, log);
    const incoming = message(`<@${BOT}> how are you?`, { roles: [STAFF_ROLE] });
    await service.handleMessage(incoming);
    expect(incoming.reply).toHaveBeenCalledWith(expect.objectContaining({ allowedMentions: { parse: [], repliedUser: false } }));
  });

  it("ignores members without access, messages not meant for it, and other guilds", async () => {
    const service = new ChatbotService(fakeClient(), config(), undefined, log);
    const member = message(`<@${BOT}> hello`);
    await service.handleMessage(member);
    expect(member.reply).not.toHaveBeenCalled();

    const unaddressed = message("hello everyone", { roles: [STAFF_ROLE] });
    await service.handleMessage(unaddressed);
    expect(unaddressed.reply).not.toHaveBeenCalled();

    const elsewhere = new ChatbotService(fakeClient({ allowedGuildIds: ["111111111111111111"] }), config(), undefined, log);
    const other = message(`<@${BOT}> hello`, { roles: [STAFF_ROLE] });
    await elsewhere.handleMessage(other);
    expect(other.reply).not.toHaveBeenCalled();
  });

  it("lets the owner, Manage Server, listed roles or everyone in when configured", () => {
    const staffOnly = new ChatbotService(fakeClient(), config(), undefined, log);
    const subject = (userId: string, roles: string[] = [], manageGuild = false) => ({
      userId, guildOwnerId: OWNER, member: { roles } as never, permissions: new PermissionsBitField(manageGuild ? PermissionFlagsBits.ManageGuild : 0n),
    });
    expect(staffOnly.canUse(subject(OWNER))).toBe(true);
    expect(staffOnly.canUse(subject(MEMBER, [], true))).toBe(true);
    expect(staffOnly.canUse(subject(MEMBER, [STAFF_ROLE]))).toBe(true);
    expect(staffOnly.canUse(subject(MEMBER, [FRIEND_ROLE]))).toBe(false);
    expect(new ChatbotService(fakeClient(), config({ access: "roles", roleIds: [FRIEND_ROLE] }), undefined, log).canUse(subject(MEMBER, [FRIEND_ROLE]))).toBe(true);
    expect(new ChatbotService(fakeClient(), config({ access: "everyone" }), undefined, log).canUse(subject(MEMBER))).toBe(true);
  });

  it("continues a conversation when someone replies to its answer, even after a restart", async () => {
    const service = new ChatbotService(fakeClient(), config({ access: "everyone", cooldownSeconds: 0 }), undefined, log);
    const reply = message("tell me a joke", { reply: { authorId: BOT, id: "old-answer" } });
    await service.handleMessage(reply);
    expect(reply.reply).toHaveBeenCalledTimes(1);

    const toPanel = message("tell me a joke", { reply: { authorId: BOT, id: "panel", plain: false } });
    await service.handleMessage(toPanel);
    expect(toPanel.reply).not.toHaveBeenCalled();
  });

  it("stays out of restricted channels and channels other features own", async () => {
    const limited = new ChatbotService(fakeClient(), config({ access: "everyone", channelIds: ["999999999999999999"] }), undefined, log);
    // The member can't see the chatbot channel, so there is nothing to point them to.
    const outside = message(`<@${BOT}> hi`);
    await limited.handleMessage(outside);
    expect(outside.reply).not.toHaveBeenCalled();

    const music = new ChatbotService(fakeClient({ music: { config: { requestChannelId: CHANNEL } } }), config({ access: "everyone" }), undefined, log);
    const request = message(`<@${BOT}> play sandstorm`);
    await music.handleMessage(request);
    expect(request.reply).not.toHaveBeenCalled();
  });

  it("applies a per-member cooldown", () => {
    let now = 0;
    const service = new ChatbotService(fakeClient(), config({ cooldownSeconds: 5 }), undefined, log, () => now);
    expect(service.takeCooldown(MEMBER)).toBe(0);
    now = 2_000;
    expect(service.takeCooldown(MEMBER)).toBe(3);
    now = 5_000;
    expect(service.takeCooldown(MEMBER)).toBe(0);
  });

  it("learns and forgets answers right away", async () => {
    const storage = memoryStorage();
    const service = new ChatbotService(fakeClient(), config(), storage, log);
    const ask = (text: string) => service.answer({ guildId: GUILD, channelId: CHANNEL, text, seed: text, userId: MEMBER, displayName: "Member", serverName: "Crimson Skies", isStaff: true });

    expect(await ask("when is movie night")).not.toContain("Friday");
    const taught = await service.teach(GUILD, "When is movie night?", "Every Friday at 8 PM ET.", OWNER);
    expect(await ask("when is movie night")).toBe("Every Friday at 8 PM ET.");
    expect(await service.forget(GUILD, taught.id)).toMatchObject({ id: taught.id });
    expect(await ask("when is movie night")).not.toContain("Friday");
  });

  it("refuses to learn without a database or past the limit", async () => {
    await expect(new ChatbotService(fakeClient(), config(), undefined, log).teach(GUILD, "q?", "a", OWNER)).rejects.toThrow("DATABASE_URL");
    const storage = memoryStorage();
    storage.count = () => Promise.resolve(500);
    await expect(new ChatbotService(fakeClient(), config(), storage, log).teach(GUILD, "q?", "a", OWNER)).rejects.toBeInstanceOf(RangeError);
  });

  it("learns a member's answer to a question, keeps it across restarts and forgets it when deleted", async () => {
    const storage = memoryStorage();
    const client = fakeClient();
    const service = new ChatbotService(client, config({ access: "everyone", learn: true }), storage, log);
    const question = message("Where do I find titanium ore?", { id: "q1", author: OWNER });
    await service.handleMessage(question);
    await service.handleMessage(message("Titanium is in the rock outcrops near the shield wall.", { id: "a1", author: MEMBER }));
    expect(storage.learnedRows).toHaveLength(1);
    expect(storage.learnedRows[0]).toMatchObject({ question: "Where do I find titanium ore?", askerId: OWNER, answererId: MEMBER, fromStaff: false });

    // A fresh service (as after a restart) answers from what was saved in the database.
    const restarted = new ChatbotService(client, config({ access: "everyone" }), storage, log);
    const ask = (text: string) => restarted.answer({ guildId: GUILD, channelId: CHANNEL, text, seed: text, userId: STAFF_ROLE, displayName: "New", serverName: "Crimson Skies", isStaff: false });
    const answer = await ask("where can I find titanium ore");
    expect(answer).toContain("rock outcrops near the shield wall");
    expect(answer).not.toContain(`https://discord.com/channels/${GUILD}/${CHANNEL}/a1`);

    await restarted.handleDeleted(GUILD, ["a1"]);
    expect(storage.learnedRows).toHaveLength(0);
    expect(await ask("where can I find titanium ore")).not.toContain("shield wall");
  });

  it("learns from Discord replies, but not from private channels, opted-out members or non-answers", async () => {
    const storage = memoryStorage();
    const service = new ChatbotService(fakeClient(), config({ access: "everyone", learn: true }), storage, log);
    await service.handleMessage(message("Spice blooms show up after a storm, look for the orange dust.", { id: "a2", author: MEMBER, reply: { authorId: OWNER, id: "q2", content: "When do spice blooms happen?" } }));
    expect(storage.learnedRows.map((row) => row.question)).toEqual(["When do spice blooms happen?"]);

    await service.handleMessage(message("Where is the private stash kept?", { id: "q3", author: OWNER, privateChannel: true }));
    await service.handleMessage(message("It is behind the third rock on the left.", { id: "a3", author: MEMBER, privateChannel: true }));
    await service.handleMessage(message("How do I get water early on?", { id: "q4", author: OWNER }));
    await service.handleMessage(message("idk", { id: "a4", author: MEMBER }));
    expect(storage.learnedRows).toHaveLength(1);

    await service.setOptOut(GUILD, MEMBER, true);
    expect(storage.learnedRows).toHaveLength(0);
    await service.handleMessage(message("What's the best early weapon?", { id: "q5", author: OWNER }));
    await service.handleMessage(message("The Maula pistol is great early because ammo is cheap.", { id: "a5", author: MEMBER }));
    expect(storage.learnedRows).toHaveLength(0);
  });

  it("answers a question by itself when it knows, but steps back if someone else replies first", async () => {
    vi.useFakeTimers();
    try {
      const storage = memoryStorage();
      const service = new ChatbotService(fakeClient(), config({ autoReply: true, autoDelaySeconds: 10, autoCooldownSeconds: 0 }), storage, log);
      const asked = message("Is Crimson Skies PvP or PvE?", { id: "q6", author: MEMBER });
      await service.handleMessage(asked);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(asked.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("PvP in the Deep Desert"), allowedMentions: { parse: [], repliedUser: false } }));

      const again = message("Is crimson skies pvp or pve?", { id: "q7", author: OWNER, channelId: "910000000000000009" });
      await service.handleMessage(again);
      await service.handleMessage(message("It's PvE, no fighting other players here.", { id: "a7", author: MEMBER, channelId: "910000000000000009" }));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(again.reply).not.toHaveBeenCalled();

      const unknown = message("Does anyone want to go to the deep desert tonight?", { id: "q8", author: MEMBER, channelId: "920000000000000009" });
      await service.handleMessage(unknown);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(unknown.reply).not.toHaveBeenCalled();
      service.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("remembers its mood and how it feels about members across restarts", async () => {
    const storage = memoryStorage();
    const service = new ChatbotService(fakeClient(), config({ access: "everyone", cooldownSeconds: 0 }), storage, log, () => 1_000);
    const before = (await service.describeMood(GUILD)).score;
    await service.answer({ guildId: GUILD, channelId: CHANNEL, text: "good bot", seed: "x", userId: MEMBER, displayName: "M", serverName: "S", isStaff: false });
    const restarted = new ChatbotService(fakeClient(), config(), storage, log, () => 1_000);
    expect((await restarted.describeMood(GUILD)).score).toBeGreaterThan(before);
    expect(await storage.rapport(GUILD, MEMBER)).toBeGreaterThan(0);
  });

  it("sets a real reminder when asked in chat", async () => {
    const create = vi.fn().mockImplementation((reminder: { dueAt: Date }) => Promise.resolve({ ...reminder, id: 4 }));
    const service = new ChatbotService(fakeClient({ reminders: { create } }), config(), undefined, log, () => 1_000_000);
    const reply = await service.answer({ guildId: GUILD, channelId: CHANNEL, text: `<@${BOT}> remind me in 10m to check the spice`, seed: "r", userId: MEMBER, displayName: "M", serverName: "S", isStaff: false });
    expect(create).toHaveBeenCalledWith({ guildId: GUILD, channelId: CHANNEL, userId: MEMBER, text: "check the spice", dueAt: new Date(1_000_000 + 600_000), private: false });
    expect(reply).toContain("#4");
  });
});

describe("ChatbotService conversations (#56)", () => {
  beforeEach(() => vi.stubEnv("MODERATOR_ROLE_ID", STAFF_ROLE));
  afterEach(() => vi.unstubAllEnvs());

  const buttonIds = (call: unknown): string[] => JSON.stringify((call as { components?: unknown[] }).components ?? []).match(/chat:reset:\d+/g) ?? [];

  it("adds Start fresh only to answers that continued a conversation, and forgets on reset", async () => {
    let now = 1_000_000;
    const service = new ChatbotService(fakeClient(), config({ access: "everyone", cooldownSeconds: 0 }), undefined, log, () => now);
    const first = message(`<@${BOT}> what is the deep desert?`, { id: "q1" });
    await service.handleMessage(first);
    expect(buttonIds(first.reply.mock.calls[0]![0])).toEqual([]);

    const second = message(`<@${BOT}> and what about the Polar Sink?`, { id: "q2" });
    await service.handleMessage(second);
    const answer = second.reply.mock.calls[0]![0] as { content: string };
    expect(answer.content).toContain("Polar Sink");
    expect(buttonIds(answer)).toEqual([`chat:reset:${MEMBER}`]);

    expect(service.resetConversation(CHANNEL, MEMBER)).toBe(true);
    expect(service.resetConversation(CHANNEL, MEMBER)).toBe(false);
    const fresh = await service.converse({ guildId: GUILD, channelId: CHANNEL, text: "what is spice?", seed: "q3", userId: MEMBER, displayName: "Member", serverName: "Crimson Skies", isStaff: false });
    expect(fresh.continued).toBe(false);

    now += 10 * 60_000;
    expect((await service.converse({ guildId: GUILD, channelId: CHANNEL, text: "and what about water?", seed: "q4", userId: MEMBER, displayName: "Member", serverName: "Crimson Skies", isStaff: false })).continued).toBe(false);
  });

  it("keeps each member's conversation to its own channel", async () => {
    const service = new ChatbotService(fakeClient(), config({ access: "everyone", cooldownSeconds: 0 }), undefined, log);
    const ask = (channelId: string, text: string) => service.converse({ guildId: GUILD, channelId, text, seed: text, userId: MEMBER, displayName: "Member", serverName: "Crimson Skies", isStaff: false });
    await ask(CHANNEL, "what is the deep desert?");
    expect((await ask("thread-1", "and what about the Polar Sink?")).continued).toBe(false);
    expect((await ask(CHANNEL, "and what about the Polar Sink?")).continued).toBe(true);
  });

  it("still treats a reply to an answer with Start fresh as talking to it after a restart", async () => {
    const service = new ChatbotService(fakeClient(), config({ access: "everyone", cooldownSeconds: 0 }), undefined, log);
    const withButton = message("tell me a joke", { reply: { authorId: BOT, id: "old-answer" } });
    const referenced = { id: "old-answer", author: { id: BOT, bot: true }, reference: { messageId: "x" }, embeds: [], content: "hi", components: [{ type: 1, components: [{ type: 2, customId: `chat:reset:${MEMBER}` }] }] };
    (withButton.fetchReference as ReturnType<typeof vi.fn>).mockResolvedValue(referenced);
    await service.handleMessage(withButton);
    expect(withButton.reply).toHaveBeenCalledTimes(1);

    const card = message("tell me a joke", { reply: { authorId: BOT, id: "card" } });
    (card.fetchReference as ReturnType<typeof vi.fn>).mockResolvedValue({ ...referenced, id: "card", components: [{ type: 1, components: [{ type: 2, customId: "notify:open" }] }] });
    await service.handleMessage(card);
    expect(card.reply).not.toHaveBeenCalled();
  });

  /** A DM from `author`, with the server's member list answering `members`. */
  function directMessage(content: string, author = MEMBER) {
    const dm = message(content, { author, id: `dm-${content}` });
    Object.assign(dm, { inGuild: () => false, guildId: null, guild: null, member: null, channelId: "dm-channel", channel: { type: 1, sendTyping: vi.fn(() => Promise.resolve()) } });
    return dm;
  }
  function guildWith(members: Record<string, string[]>) {
    const fetch = vi.fn((id: string) => (members[id] ? Promise.resolve({ id, displayName: "Member", roles: { cache: new Map(members[id]!.map((role) => [role, {}])) }, permissions: new PermissionsBitField(0n) }) : Promise.reject(new Error("Unknown Member"))));
    return { guilds: { cache: new Map([[GUILD, { id: GUILD, ownerId: OWNER, name: "Crimson Skies", members: { fetch } }]]) } };
  }

  it("answers server members in DMs under the same access rule, without a mention", async () => {
    const service = new ChatbotService(fakeClient(guildWith({ [MEMBER]: [STAFF_ROLE], [OWNER]: [] })), config({ cooldownSeconds: 0 }), undefined, log);
    const first = directMessage("what is the deep desert?");
    await service.handleMessage(first);
    expect((first.reply.mock.calls[0]![0] as { content: string }).content).toMatch(/deep desert/i);
    const second = directMessage("and what about the polar sink?");
    await service.handleMessage(second);
    const answer = second.reply.mock.calls[0]![0] as { content: string; allowedMentions: unknown };
    expect(answer.content).toContain("Polar Sink");
    expect(buttonIds(answer)).toEqual([`chat:reset:${MEMBER}`]);
    expect(answer.allowedMentions).toEqual({ parse: [], repliedUser: false });
    expect(service.resetConversation("dm-channel", MEMBER)).toBe(true);
  });

  it("ignores DMs from non-members, members without access, and when DMs are off", async () => {
    const client = fakeClient(guildWith({ [MEMBER]: [] }));
    const stranger = directMessage("hello", "999999999999999999");
    await new ChatbotService(client, config({ access: "everyone" }), undefined, log).handleMessage(stranger);
    expect(stranger.reply).not.toHaveBeenCalled();

    const noAccess = directMessage("hello");
    await new ChatbotService(client, config({ access: "staff" }), undefined, log).handleMessage(noAccess);
    expect(noAccess.reply).not.toHaveBeenCalled();

    const off = directMessage("hello");
    await new ChatbotService(client, config({ access: "everyone", directMessages: false }), undefined, log).handleMessage(off);
    expect(off.reply).not.toHaveBeenCalled();

    const group = directMessage("hello");
    Object.assign(group, { channel: { type: 3, sendTyping: vi.fn() } });
    await new ChatbotService(client, config({ access: "everyone" }), undefined, log).handleMessage(group);
    expect(group.reply).not.toHaveBeenCalled();
  });
});

describe("ChatbotService channels (#57)", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const CHAT_A = "900000000000000001";
  const CHAT_B = "900000000000000002";

  it("points a member who mentions it elsewhere to the chatbot channels they can see, once per 10 minutes", async () => {
    const service = new ChatbotService(fakeClient(), config({ access: "everyone", cooldownSeconds: 0, channelIds: [CHAT_A, CHAT_B, "900000000000000003"] }), undefined, log);
    const first = message(`<@${BOT}> what is spice?`, { id: "p1", visibleChannels: [CHAT_A, CHAT_B] });
    await service.handleMessage(first);
    expect(first.reply).toHaveBeenCalledWith({ content: `I answer questions in <#${CHAT_A}> and <#${CHAT_B}>. You can also message me directly.`, allowedMentions: { parse: [], repliedUser: false } });
    const again = message(`<@${BOT}> hello?`, { id: "p2", visibleChannels: [CHAT_A, CHAT_B] });
    await service.handleMessage(again);
    expect(again.reply).not.toHaveBeenCalled();
  });

  it("answers in a chatbot channel as before", async () => {
    const service = new ChatbotService(fakeClient(), config({ access: "everyone", cooldownSeconds: 0, channelIds: [CHANNEL] }), undefined, log);
    const inside = message(`<@${BOT}> hello`, { id: "p3" });
    await service.handleMessage(inside);
    expect(inside.reply).toHaveBeenCalledTimes(1);
    expect(String((inside.reply.mock.calls[0] as [{ content: string }])[0].content)).not.toContain("I answer questions in");
  });

  it("doesn't point members who may not use the chatbot", async () => {
    const service = new ChatbotService(fakeClient(), config({ access: "staff", channelIds: [CHAT_A] }), undefined, log);
    const member = message(`<@${BOT}> hi`, { id: "p4", visibleChannels: [CHAT_A] });
    await service.handleMessage(member);
    expect(member.reply).not.toHaveBeenCalled();
  });

  it("names three channels, then sums up the rest, and leaves out DMs when they are off", () => {
    expect(chatChannelPointer(["1"], false)).toBe("I answer questions in <#1>.");
    expect(chatChannelPointer(["1", "2", "3", "4", "5"], true)).toBe("I answer questions in <#1>, <#2>, <#3> and 2 more. You can also message me directly.");
  });
});
