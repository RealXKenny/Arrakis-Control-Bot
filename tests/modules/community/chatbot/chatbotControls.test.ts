import type { ButtonInteraction } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { chatAnswerRows, chatFeedbackChoice, chatResetOwner, hasOnlyChatResetButtons, pressChatFeedbackButton, pressChatResetButton } from "../../../../src/modules/community/chatbot/chatbotControls.js";

const MEMBER = "300000000000000003";
const OTHER = "400000000000000004";

function press(customId: string, userId: string, chatbot: { resetConversation: ReturnType<typeof vi.fn> } | undefined) {
  const interaction = { customId, user: { id: userId }, channelId: "channel", client: { chatbot }, reply: vi.fn(), update: vi.fn(), followUp: vi.fn() };
  return { interaction, run: () => pressChatResetButton(interaction as unknown as ButtonInteraction) };
}

describe("chatbot Start fresh button (#56)", () => {
  it("is bound to one member", () => {
    const button = chatAnswerRows(MEMBER, { continued: true, feedback: false })[0]!.toJSON().components[0] as { custom_id: string; label: string };
    expect(button).toMatchObject({ custom_id: `chat:reset:${MEMBER}`, label: "Start fresh" });
    expect(chatResetOwner(button.custom_id)).toBe(MEMBER);
    expect(chatResetOwner("chat:reset:abc")).toBeNull();
    expect(chatResetOwner("notify:open")).toBeNull();
  });

  it("forgets the presser's conversation and removes the button", async () => {
    const chatbot = { resetConversation: vi.fn(() => true) };
    const { interaction, run } = press(`chat:reset:${MEMBER}`, MEMBER, chatbot);
    await run();
    expect(chatbot.resetConversation).toHaveBeenCalledWith("channel", MEMBER);
    expect(interaction.update).toHaveBeenCalledWith({ components: [] });
    expect(interaction.followUp).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("next question starts fresh") }));
  });

  it("changes nothing for anyone else, or when the chatbot is off", async () => {
    const chatbot = { resetConversation: vi.fn() };
    const other = press(`chat:reset:${MEMBER}`, OTHER, chatbot);
    await other.run();
    expect(chatbot.resetConversation).not.toHaveBeenCalled();
    expect(other.interaction.update).not.toHaveBeenCalled();
    expect(other.interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("member I was answering") }));

    const off = press(`chat:reset:${MEMBER}`, MEMBER, undefined);
    await off.run();
    expect(off.interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: "The chatbot is turned off on this server." }));
  });

  it("tells answers with only Start fresh apart from other cards", () => {
    expect(hasOnlyChatResetButtons({ components: [] } as never)).toBe(true);
    expect(hasOnlyChatResetButtons({ components: [{ type: 1, components: [{ type: 2, customId: `chat:reset:${MEMBER}` }] }] } as never)).toBe(true);
    expect(hasOnlyChatResetButtons({ components: [{ type: 1, components: [{ type: 2, customId: "notify:open" }] }] } as never)).toBe(false);
    expect(hasOnlyChatResetButtons({ components: [{ type: 17, components: [] }] } as never)).toBe(false);
  });
});

describe("chatbot answer feedback (#214)", () => {
  it("adds thumbs only when feedback is on, and no empty row", () => {
    expect(chatAnswerRows(MEMBER, { continued: false, feedback: false })).toEqual([]);
    const ids = chatAnswerRows(MEMBER, { continued: true, feedback: true })[0]!.toJSON().components.map((part) => (part as { custom_id: string }).custom_id);
    expect(ids).toEqual([`chat:reset:${MEMBER}`, `chat:fb:y:${MEMBER}`, `chat:fb:n:${MEMBER}`]);
    expect(chatFeedbackChoice(ids[2]!)).toEqual({ helpful: false, userId: MEMBER });
    expect(chatFeedbackChoice("chat:fb:x:1")).toBeNull();
  });

  it("saves the question and answer for the member who asked, and nothing for anyone else", async () => {
    const recordFeedback = vi.fn();
    const interaction = (userId: string) => ({
      customId: `chat:fb:n:${MEMBER}`,
      user: { id: userId },
      client: { chatbot: { collectsFeedback: true, recordFeedback } },
      message: { id: "answer", content: "> where is spice\nIn the Deep Desert.", reference: null },
      reply: vi.fn(),
      deferReply: vi.fn(),
      editReply: vi.fn(),
    });
    await pressChatFeedbackButton(interaction(OTHER) as unknown as ButtonInteraction);
    expect(recordFeedback).not.toHaveBeenCalled();
    await pressChatFeedbackButton(interaction(MEMBER) as unknown as ButtonInteraction);
    expect(recordFeedback).toHaveBeenCalledWith({ messageId: "answer", userId: MEMBER, helpful: false, question: "where is spice", answer: "In the Deep Desert." });
  });
});
