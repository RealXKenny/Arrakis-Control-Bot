import { describe, expect, it, vi } from "vitest";

import { execute } from "../../../../src/commands/community/giveaways/giveaway.js";

function interaction(prizes: string, create = vi.fn().mockResolvedValue({}), active = 0) {
  const editReply = vi.fn().mockResolvedValue({});
  const values: Record<string, string> = { prizes, starts: "3d" };
  return {
    create,
    editReply,
    value: {
      client: { giveaways: { create, listActive: () => Promise.resolve(Array.from({ length: active })) } },
      guildId: "g",
      channelId: "c",
      user: { id: "u" },
      memberPermissions: { has: () => true },
      member: null,
      inCachedGuild: () => true,
      guild: null,
      options: { getSubcommand: () => "series", getString: (name: string) => values[name], getChannel: () => null },
      deferReply: vi.fn().mockResolvedValue({}),
      editReply,
    } as never,
  };
}

describe("/giveaway series", () => {
  it("schedules one day-long giveaway per prize, a day apart", async () => {
    const run = interaction("Stillsuit; Ornithopter ;Solari;");
    await execute(run.value);
    const calls = run.create.mock.calls.map(([giveaway]) => giveaway as { prize: string; startsAt: Date; endsAt: Date });
    expect(calls.map((call) => call.prize)).toEqual(["Stillsuit", "Ornithopter", "Solari"]);
    expect(calls[1]!.startsAt.getTime() - calls[0]!.startsAt.getTime()).toBe(86_400_000);
    expect(calls[0]!.endsAt.getTime() - calls[0]!.startsAt.getTime()).toBe(86_400_000);
  });

  it("creates nothing when there are too few prizes or no room", async () => {
    for (const run of [interaction("Only one"), interaction("a; b", vi.fn(), 24)]) {
      await execute(run.value);
      expect(run.create).not.toHaveBeenCalled();
      expect(run.editReply).toHaveBeenCalledOnce();
    }
  });
});
