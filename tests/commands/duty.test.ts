import { afterEach, describe, expect, it, vi } from "vitest";

import { execute } from "../../src/commands/community/duty/duty.js";

const interaction = (sub: string, has: string[]) => {
  const roles = { cache: new Map(has.map((id) => [id, {}])), add: vi.fn(() => Promise.resolve()), remove: vi.fn(() => Promise.resolve()) };
  return { roles, member: { roles }, guild: { members: { fetch: vi.fn() } }, user: { id: "u" }, inCachedGuild: () => true, inGuild: () => true, options: { getSubcommand: () => sub }, deferReply: vi.fn(() => Promise.resolve()), editReply: vi.fn(() => Promise.resolve()) };
};

vi.mock("../../src/support/access/staffAccess.js", () => ({
  resolveActingMember: (value: { member: unknown }) => Promise.resolve(value.member),
  hasStaffRole: (member: { roles: { cache: Map<string, unknown> } }) => member.roles.cache.has("staff"),
}));

describe("/duty", () => {
  afterEach(() => { delete process.env.DUTY_ROLE_ID; });

  it("gives and removes the duty role for staff only", async () => {
    process.env.DUTY_ROLE_ID = "duty";
    const on = interaction("on", ["staff"]);
    await execute(on as never);
    expect(on.roles.add).toHaveBeenCalledWith("duty", "/duty on");
    const off = interaction("off", ["staff", "duty"]);
    await execute(off as never);
    expect(off.roles.remove).toHaveBeenCalledWith("duty", "/duty off");
    const member = interaction("on", []);
    await execute(member as never);
    expect(member.roles.add).not.toHaveBeenCalled();
  });
});
