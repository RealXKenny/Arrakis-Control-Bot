import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  discordAdapter: { getCurrentPlayer: vi.fn() } as { getCurrentPlayer: ReturnType<typeof vi.fn> } | undefined,
  playerLinkRecords: undefined as unknown,
}));
vi.mock("@sapphire/framework", () => ({ container: { client, logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } } }));

import { groupedAction } from "../../../../src/command-actions/general/information/userinfo.js";

const STAFF_ROLE = "200000000000000001";
const target = { id: "300000000000000001", tag: "chani#0001", bot: false, createdAt: new Date("2025-01-01T00:00:00Z") };

function interaction(roles: string[]) {
  const actor = { id: "100000000000000001", roles: { cache: { has: (id: string) => roles.includes(id) } } };
  return {
    user: { id: actor.id, tag: "staff#0001" },
    member: actor,
    guild: { members: { cache: { get: () => null } } },
    inCachedGuild: () => true,
    options: { getUser: () => target, getMember: () => ({ joinedAt: new Date("2025-02-01T00:00:00Z") }) },
    reply: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
  };
}

describe("/userinfo link status (#112)", () => {
  beforeEach(() => {
    vi.stubEnv("MODERATOR_ROLE_ID", STAFF_ROLE);
    client.discordAdapter = { getCurrentPlayer: vi.fn().mockResolvedValue({ linked: true, characterName: "Chani", onlineStatus: "Offline" }) };
  });
  afterEach(() => vi.unstubAllEnvs());

  it("shows staff the linked character privately, read as the inspected member", async () => {
    const call = interaction([STAFF_ROLE]);
    await groupedAction.execute(call as never);
    expect(call.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(call.reply).not.toHaveBeenCalled();
    expect(client.discordAdapter!.getCurrentPlayer).toHaveBeenCalledWith({ userId: target.id, commandName: "userinfo" });
    const body = JSON.stringify(call.editReply.mock.calls[0]![0]);
    expect(body).toContain("Link status (staff only)");
    expect(body).toContain("**Linked character:** Chani (offline)");
    expect(body).toContain("Link last checked");
  });

  it("never reads or shows the character for members who are not staff", async () => {
    const call = interaction([]);
    await groupedAction.execute(call as never);
    expect(call.deferReply).not.toHaveBeenCalled();
    expect(client.discordAdapter!.getCurrentPlayer).not.toHaveBeenCalled();
    const body = JSON.stringify(call.reply.mock.calls[0]![0]);
    expect(body).not.toContain("Chani");
    expect(body).not.toContain("Link status");
    expect(body).toContain("chani#0001");
  });
});
