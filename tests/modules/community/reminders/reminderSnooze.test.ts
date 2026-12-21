import type { AutocompleteInteraction, ButtonInteraction } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { autocomplete } from "../../../../src/commands/community/reminders/remind.js";
import { ReminderLimitError, formatReminder, parseSnoozeId, reminderTextFrom, snoozeButtons } from "../../../../src/modules/community/reminders/ReminderService.js";
import { handleReminderSnooze } from "../../../../src/modules/community/reminders/reminderSnooze.js";

const userId = "323456789012345678";
const now = Date.parse("2026-11-28T23:00:00Z");
const reminder = { id: 7, guildId: "guild", channelId: "channel", userId, text: "Check the harvester\nand refuel", dueAt: new Date(now), createdAt: new Date(now - 3_600_000), private: false };

function snoozeInteraction(customId: string, presserId = userId, create = vi.fn().mockResolvedValue({ ...reminder, id: 8, dueAt: new Date(now + 600_000) })) {
  const edit = vi.fn().mockResolvedValue(undefined);
  const interaction = {
    customId, guildId: "guild", channelId: "channel", user: { id: presserId },
    client: { user: { id: "bot" }, reminders: { create } },
    message: { content: formatReminder(reminder, now), author: { id: "bot" }, edit },
    reply: vi.fn().mockResolvedValue(undefined), deferReply: vi.fn().mockResolvedValue(undefined), editReply: vi.fn().mockResolvedValue(undefined),
  };
  return { interaction, create, edit };
}

describe("reminder snooze", () => {
  it("encodes the member and only accepts the offered snooze lengths", () => {
    const ids = snoozeButtons(userId).components.map((button) => (button.toJSON() as { custom_id: string }).custom_id);
    expect(ids.map(parseSnoozeId)).toEqual([{ minutes: 10, userId }, { minutes: 60, userId }]);
    expect(parseSnoozeId(`reminder-snooze:5:${userId}`)).toBeNull();
    expect(parseSnoozeId(`reminder-snooze:60:${userId}:423456789012345678`)).toEqual({ minutes: 60, userId, guildId: "423456789012345678" });
    expect(parseSnoozeId("reminder-snooze:10:abc")).toBeNull();
  });

  it("reads the reminder text back from the delivered message", () => {
    expect(reminderTextFrom(formatReminder(reminder, now))).toBe("Check the harvester\nand refuel");
  });

  it("sets the reminder again for its owner and removes the buttons", async () => {
    const { interaction, create, edit } = snoozeInteraction(`reminder-snooze:10:${userId}`);
    await handleReminderSnooze(interaction as unknown as ButtonInteraction);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ guildId: "guild", channelId: "channel", userId, text: "Check the harvester\nand refuel", private: false }));
    const due = (create.mock.calls[0][0] as { dueAt: Date }).dueAt.getTime();
    expect(due - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(edit).toHaveBeenCalledWith({ components: [] });
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("#8") }));
  });

  it("snoozes a direct-message reminder back into a direct message for its server", async () => {
    const { interaction, create } = snoozeInteraction(`reminder-snooze:10:${userId}:423456789012345678`);
    (interaction as { guildId: string | null }).guildId = null;
    await handleReminderSnooze(interaction as unknown as ButtonInteraction);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ guildId: "423456789012345678", userId, private: true }));
  });

  it("refuses other members and reports the reminder limit", async () => {
    const other = snoozeInteraction(`reminder-snooze:10:${userId}`, "999999999999999999");
    await handleReminderSnooze(other.interaction as unknown as ButtonInteraction);
    expect(other.create).not.toHaveBeenCalled();
    expect(other.interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("Only the member") }));
    const full = snoozeInteraction(`reminder-snooze:60:${userId}`, userId, vi.fn().mockRejectedValue(new ReminderLimitError()));
    await handleReminderSnooze(full.interaction as unknown as ButtonInteraction);
    expect(full.edit).not.toHaveBeenCalled();
    expect(full.interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("25 reminders") }));
  });
});

describe("/remind cancel picker", () => {
  it("suggests only the member's own reminders, filtered by number or text", async () => {
    const list = vi.fn().mockResolvedValue([reminder, { ...reminder, id: 12, text: "Raid night" }]);
    const respond = vi.fn().mockResolvedValue(undefined);
    const interaction = { client: { reminders: { list } }, guildId: "guild", user: { id: userId }, options: { getFocused: () => "raid" }, respond };
    await autocomplete(interaction as unknown as AutocompleteInteraction);
    expect(list).toHaveBeenCalledWith("guild", userId);
    expect(respond).toHaveBeenCalledWith([{ name: "#12 · 2026-11-28 23:00 UTC · Raid night", value: 12 }]);
  });
});
