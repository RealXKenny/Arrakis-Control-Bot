import { Collection, type Guild, type GuildMember } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { backfillVerifiedRole, grantVerifiedRole, readVerifiedRoleId } from "../../../../src/modules/community/verification/autoVerify.js";

const ROLE = "123456789012345678";

function member(id: string, options: { bot?: boolean; pending?: boolean; has?: boolean; add?: () => Promise<unknown> } = {}): GuildMember & { add: ReturnType<typeof vi.fn> } {
  const add = vi.fn(options.add ?? (() => Promise.resolve()));
  return {
    id,
    pending: options.pending ?? false,
    user: { bot: options.bot ?? false, tag: `user${id}` },
    roles: { cache: new Map(options.has ? [[ROLE, {}]] : []), add },
    add,
  } as unknown as GuildMember & { add: ReturnType<typeof vi.fn> };
}

const logger = () => ({ info: vi.fn(), warn: vi.fn() });

describe("automatic verification", () => {
  it("reads only a Discord ID from VERIFIED_MEMBER_ROLE_ID", () => {
    expect(readVerifiedRoleId({ VERIFIED_MEMBER_ROLE_ID: ` ${ROLE} ` })).toBe(ROLE);
    expect(readVerifiedRoleId({ VERIFIED_MEMBER_ROLE_ID: "replace_with_verified_member_role_id" })).toBeUndefined();
    expect(readVerifiedRoleId({})).toBeUndefined();
  });

  it("gives the role to new members, never to bots, members on the rules screen or members who have it", async () => {
    const log = logger();
    const fresh = member("1");
    expect(await grantVerifiedRole(fresh, ROLE, log)).toBe("granted");
    expect(fresh.add).toHaveBeenCalledWith(ROLE, expect.stringContaining("automatic verification"));
    for (const skipped of [member("2", { bot: true }), member("3", { pending: true }), member("4", { has: true })]) {
      expect(await grantVerifiedRole(skipped, ROLE, log)).toBe("skipped");
      expect(skipped.add).not.toHaveBeenCalled();
    }
  });

  it("logs a refused role change instead of throwing", async () => {
    const log = logger();
    expect(await grantVerifiedRole(member("1", { add: () => Promise.reject(new Error("Missing Permissions")) }), ROLE, log)).toBe("failed");
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("verifies existing members who miss the role and stops after the first refusal", async () => {
    const log = logger();
    const members = [member("1"), member("2", { has: true }), member("3", { add: () => Promise.reject(new Error("Missing Permissions")) }), member("4")];
    const guild = { name: "Test", roles: { cache: new Map([[ROLE, {}]]) }, members: { fetch: () => Promise.resolve(new Collection(members.map((entry) => [entry.id, entry]))) } } as unknown as Guild;
    expect(await backfillVerifiedRole(guild, ROLE, log)).toBe(1);
    expect(members[0]?.add).toHaveBeenCalled();
    expect(members[3]?.add).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("skips members raid mode holds for review (#79)", async () => {
    const held = member("1");
    const free = member("2");
    const guild = { name: "Test", roles: { cache: new Map([[ROLE, {}]]) }, members: { fetch: () => Promise.resolve(new Map([["1", held], ["2", free]])) } } as unknown as Guild;
    expect(await backfillVerifiedRole(guild, ROLE, logger(), (userId) => userId === "1")).toBe(1);
    expect(held.add).not.toHaveBeenCalled();
    expect(free.add).toHaveBeenCalled();
  });

  it("does nothing when the role is missing from the server", async () => {
    const log = logger();
    const fetch = vi.fn();
    const guild = { name: "Test", roles: { cache: new Map() }, members: { fetch } } as unknown as Guild;
    expect(await backfillVerifiedRole(guild, ROLE, log)).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(1);
  });
});
