import { ChannelType, type Message, type TextChannel } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TicketAssistantConfig } from "../../../../src/infrastructure/config/ticketAssistant.js";
import type { TicketRecord } from "../../../../src/infrastructure/database/tickets/TicketRepository.js";
import type { KnowledgeMatch } from "../../../../src/modules/community/chatbot/chatbotKnowledge.js";
import { TicketAssistantService, parseHandoffTicketId, type TicketStore } from "../../../../src/modules/tickets/assistant/TicketAssistantService.js";
import type { TicketAdvisor } from "../../../../src/modules/tickets/assistant/ticketAssistantBrain.js";

const MEMBER = "300000000000000003";
const STAFF = "400000000000000004";
const STAFF_ROLE = "700000000000000007";
const CHANNEL = "900000000000000009";

const config: TicketAssistantConfig = { maxReplies: 2, staffRoleIds: [STAFF_ROLE], staffOnlyCategories: ["Report a Player"] };
const log = { info: vi.fn(), warn: vi.fn() };

function ticket(overrides: Partial<TicketRecord> = {}): TicketRecord {
  return {
    id: 7, guildId: "1", channelId: CHANNEL, ticketMessageId: "card-1", openerId: MEMBER, subject: "Can't link", category: "Account & Linking",
    description: "The link panel rejects my code.", stepsTried: "", impact: "Can't verify.", duneLookupStatus: "unlinked", duneAccount: null,
    status: "open", createdAt: new Date(0), closedAt: null, closedBy: null, claimedBy: null, claimedAt: null, transcript: null, transcriptCreatedAt: null,
    transcriptMessageCount: 0, reviewRating: null, reviewResolved: null, reviewComment: null, reviewedAt: null, archiveChannelId: null, archiveMessageId: null,
    assistantState: "off", assistantReplies: 0, handedOffAt: null, handoffReason: null, transcriptUrl: null, ...overrides,
  };
}

function memoryStore(initial: TicketRecord): TicketStore & { row: TicketRecord } {
  const store = {
    row: initial,
    findById: (id: number) => Promise.resolve(id === store.row.id ? { ...store.row } : null),
    listAssistantActive: () => Promise.resolve(store.row.assistantState === "active" ? [{ ...store.row }] : []),
    startAssistant: () => {
      if (store.row.assistantState !== "off" || store.row.claimedBy) return Promise.resolve(null);
      store.row = { ...store.row, assistantState: "active" };
      return Promise.resolve({ ...store.row });
    },
    recordAssistantReply: () => {
      if (store.row.assistantState !== "active") return Promise.resolve(null);
      store.row = { ...store.row, assistantReplies: store.row.assistantReplies + 1 };
      return Promise.resolve({ ...store.row });
    },
    handOff: (_id: number, reason: string) => {
      if (store.row.assistantState !== "active") return Promise.resolve(null);
      store.row = { ...store.row, assistantState: "handed_off", handoffReason: reason, handedOffAt: new Date(0) };
      return Promise.resolve({ ...store.row });
    },
  };
  return store as unknown as TicketStore & { row: TicketRecord };
}

function fakeChannel() {
  const channel = {
    id: CHANNEL,
    guildId: "1",
    type: ChannelType.GuildText,
    guild: { name: "Arrakis", roles: { cache: new Map([[STAFF_ROLE, {}]]) }, members: { cache: new Map() } },
    send: vi.fn((...args: unknown[]) => Promise.resolve({ args })),
    sendTyping: vi.fn(() => Promise.resolve()),
    messages: { edit: vi.fn(() => Promise.resolve({})) },
  };
  return channel;
}

function fakeMessage(channel: ReturnType<typeof fakeChannel>, authorId: string, content: string) {
  return {
    id: `m-${Math.random()}`, content, channelId: channel.id, channel, webhookId: null, system: false, member: null,
    author: { id: authorId, bot: false, displayName: "Chani" },
    inGuild: () => true,
    reply: vi.fn((...args: unknown[]) => Promise.resolve({ args })),
  } as unknown as Message & { reply: ReturnType<typeof vi.fn> };
}

const strong = (id: string): KnowledgeMatch => ({ entry: { id, source: "faq", title: `About ${id}`, answer: `The ${id} answer.` }, score: 0.9 });

describe("TicketAssistantService", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));
  afterEach(() => vi.useRealTimers());

  it("leaves staff-only categories alone", async () => {
    const store = memoryStore(ticket({ category: "Report a Player" }));
    const channel = fakeChannel();
    await new TicketAssistantService(config, store, () => ({ search: () => Promise.resolve([strong("link")]) }), log).onTicketCreated(store.row, channel as unknown as TextChannel);
    expect(store.row.assistantState).toBe("off");
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("answers the ticket form first, with Talk to staff and Solved buttons, and no pings", async () => {
    const store = memoryStore(ticket());
    const channel = fakeChannel();
    const service = new TicketAssistantService(config, store, () => ({ search: () => Promise.resolve([strong("link")]) }), log);
    await service.onTicketCreated(store.row, channel as unknown as TextChannel);
    expect(service.isActive(CHANNEL)).toBe(true);
    expect(store.row.assistantReplies).toBe(1);
    const payload = JSON.parse(JSON.stringify(channel.send.mock.calls[0]![0])) as { content: string; allowedMentions: { parse: string[] }; components: { components: { custom_id: string }[] }[] };
    expect(payload.content).toContain("The link answer.");
    expect(payload.allowedMentions.parse).toEqual([]);
    expect(payload.components[0]!.components.map((button) => button.custom_id)).toEqual(["ticket-assistant:handoff:7", "ticket-close"]);
  });

  it("hands an unanswerable ticket to staff once, pinging the staff role and marking the card", async () => {
    const store = memoryStore(ticket());
    const channel = fakeChannel();
    const service = new TicketAssistantService(config, store, () => ({ search: () => Promise.resolve([]) }), log);
    await service.onTicketCreated(store.row, channel as unknown as TextChannel);
    expect(store.row.assistantState).toBe("handed_off");
    expect(service.isActive(CHANNEL)).toBe(false);
    const payload = channel.send.mock.calls[0]![0] as { content: string; allowedMentions: { roles: string[] } };
    expect(payload.content).toContain(`<@&${STAFF_ROLE}>`);
    expect(payload.content).toContain("stay out of this ticket");
    expect(payload.allowedMentions.roles).toEqual([STAFF_ROLE]);
    expect(channel.messages.edit).toHaveBeenCalledWith("card-1", expect.anything());
    expect(JSON.stringify(channel.messages.edit.mock.calls[0])).toContain("Waiting for staff");
  });

  it("pings only the ticket category's own staff role on a hand-off (#77)", async () => {
    const TECH_ROLE = "710000000000000071";
    const store = memoryStore(ticket({ category: "Technical Support" }));
    const channel = fakeChannel();
    channel.guild.roles.cache.set(TECH_ROLE, {});
    const routed = Object.assign(channel, { client: { ticketRouting: { categoryRoles: { "technical-support": TECH_ROLE }, defaultRoleId: undefined, waitAlert: null } } });
    await new TicketAssistantService(config, store, () => ({ search: () => Promise.resolve([]) }), log).onTicketCreated(store.row, routed as unknown as TextChannel);
    const payload = channel.send.mock.calls[0]![0] as { content: string; allowedMentions: { roles: string[] } };
    expect(payload.content).toContain(`<@&${TECH_ROLE}>`);
    expect(payload.content).not.toContain(`<@&${STAFF_ROLE}>`);
    expect(payload.allowedMentions.roles).toEqual([TECH_ROLE]);
  });

  it("says up front whether it will answer a new ticket", () => {
    const service = new TicketAssistantService(config, memoryStore(ticket()), () => undefined, log);
    expect(service.willAnswer({ category: "Account & Linking" })).toBe(true);
    expect(service.willAnswer({ category: "Report a Player" })).toBe(false);
    service.stop();
    expect(service.willAnswer({ category: "Account & Linking" })).toBe(false);
  });

  it("hands over when the member asks for a person, then stays quiet", async () => {
    const store = memoryStore(ticket());
    const channel = fakeChannel();
    const service = new TicketAssistantService(config, store, () => ({ search: () => Promise.resolve([strong("link")]) }), log);
    await service.onTicketCreated(store.row, channel as unknown as TextChannel);
    await service.handleMessage(fakeMessage(channel, MEMBER, "can I talk to a human?"));
    expect(store.row.assistantState).toBe("handed_off");
    expect(channel.send).toHaveBeenCalledTimes(2);
    const later = fakeMessage(channel, MEMBER, "hello?");
    await service.handleMessage(later);
    expect(later.reply).not.toHaveBeenCalled();
    expect(channel.send).toHaveBeenCalledTimes(2);
  });

  it("steps back silently when staff write in the ticket", async () => {
    const store = memoryStore(ticket());
    const channel = fakeChannel();
    const service = new TicketAssistantService(config, store, () => ({ search: () => Promise.resolve([strong("link")]) }), log);
    await service.onTicketCreated(store.row, channel as unknown as TextChannel);
    await service.handleMessage(fakeMessage(channel, STAFF, "Hi, I'm looking at this now."));
    expect(store.row.assistantState).toBe("handed_off");
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it("hands over after its last answer instead of answering again", async () => {
    const store = memoryStore(ticket());
    const channel = fakeChannel();
    let next = 0;
    const advisor: TicketAdvisor = { search: () => Promise.resolve([strong(`entry-${next++}`)]) };
    const service = new TicketAssistantService(config, store, () => advisor, log);
    await service.onTicketCreated(store.row, channel as unknown as TextChannel);
    const second = fakeMessage(channel, MEMBER, "where do I find the code?");
    await service.handleMessage(second);
    expect(second.reply).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(second.reply.mock.calls[0])).toContain("pass you to staff next");
    await service.handleMessage(fakeMessage(channel, MEMBER, "and then?"));
    expect(store.row.assistantState).toBe("handed_off");
    expect(store.row.assistantReplies).toBe(2);
  });

  it("resumes its open tickets after a restart and the button is limited to the member and staff", async () => {
    const store = memoryStore(ticket({ assistantState: "active" }));
    const channel = fakeChannel();
    const service = new TicketAssistantService(config, store, () => undefined, log);
    await service.initialize();
    expect(service.isActive(CHANNEL)).toBe(true);
    await expect(service.requestStaff(7, "555555555555555555", false, channel as unknown as TextChannel)).resolves.toBe("not-allowed");
    await expect(service.requestStaff(7, MEMBER, false, channel as unknown as TextChannel)).resolves.toBe("handed-off");
    await expect(service.requestStaff(7, MEMBER, false, channel as unknown as TextChannel)).resolves.toBe("already");
    expect(parseHandoffTicketId("ticket-assistant:handoff:7")).toBe(7);
    expect(parseHandoffTicketId("ticket-assistant:handoff:x")).toBeNull();
  });
});
